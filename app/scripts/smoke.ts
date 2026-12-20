// End-to-end devnet smoke test: create -> VRF opens it -> join -> guess -> expire -> end -> settle.
// Uses the CLI wallet (~/.config/solana/id.json) as creator and player. Spends a few cents of devnet SOL.
//   npx tsx scripts/smoke.ts
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { Chain, NETS, Status, orderedHistory, seatPda, secretPda } from "../src/chain";

const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(`${homedir()}/.config/solana/id.json`, "utf8"))));
const wallet = {
  publicKey: kp.publicKey,
  async signTransaction(tx: Transaction) {
    tx.partialSign(kp);
    return tx;
  },
};
const chain = new Chain(NETS.devnet);
const step = (m: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
const L = 1_000_000_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const before = await chain.base.getBalance(kp.publicKey);
  // SMOKE_RESUME=<vault>: close out a vault left over from a failed run. The session key of that
  // run is gone, but expiring, ending and settling need no seat key, so the wallet key stands in.
  let vault: PublicKey;
  let session: Keypair;
  /** SMOKE_CANCEL=1: the host calls the lobby off instead of starting it; the refund is checked at the end. */
  let cancelled = false;
  if (process.env.SMOKE_RESUME) {
    vault = new PublicKey(process.env.SMOKE_RESUME);
    session = kp;
    step(`resuming ${vault.toBase58()}`);
  } else {
    const setup = Keypair.generate();
    step("creating vault");
    ({ vault } = await chain.createVault(wallet, setup, {
      seedLamports: 0.05 * L,
      guessFee: 0.002 * L,
      feeStep: 0.001 * L,
      creatorBps: 1000,
      consolationBps: 3000,
      durationSecs: 60,
      codeLen: 4,
      symbols: 6,
    }));
    step(`vault ${vault.toBase58()} created, waiting for VRF`);
    await chain.syncClock();
    const v = await chain.waitForActive(vault);
    step(`opened with status ${v.status} (Lobby=${Status.Lobby}); lobby closes in ${(Number(v.expiresAt.toString()) - Date.now() / 1000).toFixed(0)}s`);
    if (v.status !== Status.Lobby) throw new Error("the vault should open in the lobby, with the clock stopped");

    session = Keypair.generate();
    step("joining");
    await chain.joinVault(wallet, session, vault, 0.02 * L);
    step("seat registered in the lobby");
    const refused = await chain.guess(session, vault, kp.publicKey, [0, 1, 2, 3]).then(() => false, () => true);
    step(`guess in the lobby refused: ${refused}`);
    if (!refused) throw new Error("a guess went through before the host started the game");

    if (process.env.SMOKE_CANCEL) {
      await chain.abortGame(session, vault, wallet);
      const called = (await chain.fetchVault(vault))!.state;
      step(`host called it off: status ${called.status} (Aborted=${Status.Aborted})`);
      if (called.status !== Status.Aborted) throw new Error("the lobby was not called off");
      cancelled = true;
    } else {
      await sleep(5000); // the lobby has no clock: waiting costs nothing
      await chain.startGame(session, vault, wallet);
      const started = (await chain.fetchVault(vault))!.state;
      step(`host started it: status ${started.status} (Active=${Status.Active}); expires in ${(Number(started.expiresAt.toString()) - Date.now() / 1000).toFixed(0)}s`);
      if (started.status !== Status.Active) throw new Error("the game did not start");
    }
  }
  if (!cancelled && !process.env.SMOKE_RESUME) {
    step("guessing");
    await chain.guess(session, vault, kp.publicKey, [0, 1, 2, 3]);
    await sleep(2000); // 36-slot cooldown
    await chain.guess(session, vault, kp.publicKey, [3, 3, 4, 4]);
    const seat = await chain.fetchSeat(vault, kp.publicKey, session);
    step(`private history: ${JSON.stringify(orderedHistory(seat!).map((h) => [h.guess.slice(0, 4), h.black, h.white]))}`);

    // The secret must be unreadable even to the seat's own session key.
    const secretRead = await (await chain.er(session)).getAccountInfo(secretPda(vault)).catch((e) => `err ${e.message}`);
    step(`secret read as the seat's session key: ${secretRead && typeof secretRead !== "string" ? "READABLE (BAD)" : "hidden"}`);
    // ...and an unrelated identity must not see the seat's private feedback.
    const stranger = await (await chain.er(Keypair.generate())).getAccountInfo(seatPda(vault, kp.publicKey)).catch(() => null);
    step(`seat read as a stranger: ${stranger ? "READABLE (BAD)" : "hidden"}`);
  }

  if (!cancelled) {
    step("waiting for the clock");
    for (;;) {
      const cur = (await chain.fetchVault(vault))!.state;
      if (Date.now() / 1000 + (await chain.syncClock()) >= Number(cur.expiresAt.toString())) break;
      await new Promise((r) => setTimeout(r, 3000));
    }
    await chain.expire(session, vault);
  }
  const ended = (await chain.fetchVault(vault))!.state;
  step(`status after expire: ${ended.status} (Expired=${Status.Expired}, Cracked=${Status.Cracked})`);
  await chain.endVault(session, vault, ended);
  step("end_vault sent, waiting for base");
  const landed = await chain.waitForBaseFinal(vault);
  step("landed on base; settling");
  await chain.settleVault(wallet, vault, landed);
  const final = await chain.fetchVault(vault);
  const after = await chain.base.getBalance(kp.publicKey);
  step(`settled=${final!.state.settled}; wallet delta ${(after - before) / L} SOL (includes session/setup top-ups left behind)`);
}

main().catch((e) => {
  console.error("SMOKE FAILED:", chain.describeError(e));
  process.exit(1);
});
