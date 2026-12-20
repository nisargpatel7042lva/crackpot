// Waits until the rollup (the TEE validator) is running the program that is on devnet right now.
// After `solana program deploy` the rollup keeps executing the OLD binary for a couple of minutes, and a
// transaction sent in that window fails with errors that look like a bug in the new code. deploy-devnet.sh
// waits a fixed minimum first and then runs this. It compares the program-data account the rollup holds with
// devnet's. It cannot see the rollup's executable cache, so treat it as a second check, not a replacement for
// the minimum wait.
//   npx tsx scripts/rollup-ready.ts [timeoutSeconds]     exit 0 = rollup has the new binary, 1 = timed out
import { createHash } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { Chain, NETS, PROGRAM_ID } from "../src/chain";

const LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const timeoutS = Number(process.argv[2] ?? 360);
const chain = new Chain(NETS.devnet);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const say = (m: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

// The upgradeable loader keeps the binary in a separate "program data" account, 45 bytes of header first.
const [programData] = PublicKey.findProgramAddressSync([PROGRAM_ID.toBuffer()], LOADER);
const trimmed = (data: Buffer) => {
  let end = data.length;
  while (end > 45 && data[end - 1] === 0) end--; // the account is padded with zeros after an extend
  return data.subarray(45, end);
};
const hash = (data: Buffer) => createHash("sha256").update(trimmed(data)).digest("hex").slice(0, 12);

const base = await chain.base.getAccountInfo(programData);
if (!base) {
  say("program data not found on devnet: nothing to wait for");
  process.exit(1);
}
const want = hash(base.data as Buffer);
say(`devnet binary ${want} (${trimmed(base.data as Buffer).length} bytes); waiting for the rollup to match`);

const er = await chain.er();
const t0 = Date.now();
for (;;) {
  const info = await er.getAccountInfo(programData).catch(() => null);
  const got = info ? hash(info.data as Buffer) : "(not cloned yet)";
  if (got === want) {
    say(`rollup is running the new binary after ${Math.round((Date.now() - t0) / 1000)}s`);
    process.exit(0);
  }
  if (Date.now() - t0 > timeoutS * 1000) {
    say(`gave up after ${timeoutS}s: rollup has ${got}, devnet has ${want}`);
    process.exit(1);
  }
  await sleep(5000);
}
