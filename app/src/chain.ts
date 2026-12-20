// Everything that talks to Solana and the (Private) Ephemeral Rollup.
//
// Three kinds of connection, never mixed up:
//   base   Solana devnet: create / delegate / join / settle (wallet signs, wallet pays)
//   er     the TEE rollup, authenticated as ONE identity: reads of private accounts only work for
//          the session key that the account's permission lists
//   Rollup transactions are signed and fee-paid by a session key alone: no wallet popups.
import { AnchorProvider, Program } from "@anchor-lang/core";
import {
  EPHEMERAL_VAULT_ID,
  MAGIC_CONTEXT_ID,
  MAGIC_PROGRAM_ID,
  PERMISSION_PROGRAM_ID,
  getAuthToken,
  permissionPdaFromAccount,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SYSVAR_CLOCK_PUBKEY,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import BN from "bn.js";
import nacl from "tweetnacl";
import idl from "./idl/vault_heist.json";
import type { VaultHeist } from "./idl/vault_heist";

export type Net = "local" | "devnet";

export interface NetConfig {
  base: string;
  baseWs: string;
  er: string;
  erWs: string;
  /** Rollup validator to delegate to. */
  validator: PublicKey;
  /** TEE rollup: connections need an auth token, and private accounts are hidden. */
  tee: boolean;
}

export const NETS: Record<Net, NetConfig> = {
  local: {
    base: "http://127.0.0.1:8899",
    baseWs: "ws://127.0.0.1:8900",
    er: "http://127.0.0.1:7799",
    erWs: "ws://127.0.0.1:7800",
    validator: new PublicKey("mAGicPQYBMvcYveUZA5F5UNNwyHvfYh5xkLS2Fr1mev"),
    tee: false,
  },
  devnet: {
    // MagicBlock's free devnet RPC: the public api.devnet.solana.com rate-limits hard (429s).
    base: "https://rpc.magicblock.app/devnet",
    baseWs: "wss://rpc.magicblock.app/devnet",
    er: "https://devnet-tee.magicblock.app",
    erWs: "wss://devnet-tee.magicblock.app",
    validator: new PublicKey("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo"),
    tee: true,
  },
};

export const PROGRAM_ID = new PublicKey(idl.address);
export const VRF_PROGRAM_ID = new PublicKey("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
export const EPHEMERAL_QUEUE = new PublicKey("5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc");
export const SLOT_HASHES = new PublicKey("SysvarS1otHashes111111111111111111111111111");
const PROGRAM_IDENTITY = PublicKey.findProgramAddressSync([Buffer.from("identity")], PROGRAM_ID)[0];

// Mirrors programs/vault_heist/src/state.rs.
export const MAX_CODE = 8;
export const MAX_SEATS = 8;
export const HISTORY = 16;
export const SESSION_TOPUP = 4_000_000;
export const GUESS_COOLDOWN_MS = 420;
export const Status = { Setup: 0, Active: 1, Cracked: 2, Expired: 3, Aborted: 4, Lobby: 5 } as const;
export const STATUS_NAMES = ["Opening", "Live", "Cracked", "Expired", "Called off", "Lobby"];
export const isFinal = (s: number) => s === Status.Cracked || s === Status.Expired || s === Status.Aborted;
/** How long a lobby waits for the host to press Start (mirrors LOBBY_TIMEOUT_SECS in state.rs). */
export const LOBBY_TIMEOUT_SECS = 3_600;

export interface VaultState {
  creator: PublicKey;
  vaultId: BN;
  status: number;
  codeLen: number;
  symbols: number;
  seedLamports: BN;
  guessFee: BN;
  feeStep: BN;
  creatorBps: number;
  consolationBps: number;
  durationSecs: number;
  createdAt: BN;
  expiresAt: BN;
  vrfRequested: boolean;
  expiryScheduled: boolean;
  fees: BN;
  guesses: number;
  bestBlack: number;
  bestBy: PublicKey;
  winner: PublicKey;
  revealed: number[];
  seatCount: number;
  seats: PublicKey[];
  settled: boolean;
}

export interface GuessRecord {
  guess: number[];
  black: number;
  white: number;
}

export interface SeatState {
  vault: PublicKey;
  player: PublicKey;
  session: PublicKey;
  registered: boolean;
  index: number;
  deposited: BN;
  spent: BN;
  guesses: number;
  historyHead: number;
  history: GuessRecord[];
}

export interface CreateOpts {
  seedLamports: number;
  guessFee: number;
  feeStep: number;
  creatorBps: number;
  consolationBps: number;
  durationSecs: number;
  codeLen: number;
  symbols: number;
}

/** Signs transactions for the player's real wallet (Phantom, or a dev keypair). */
export interface WalletSigner {
  publicKey: PublicKey;
  signTransaction(tx: Transaction): Promise<Transaction>;
}

export function vaultPda(creator: PublicKey, vaultId: BN): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("vault"), creator.toBuffer(), vaultId.toArrayLike(Buffer, "le", 8)], PROGRAM_ID)[0];
}
export function secretPda(vault: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("secret"), vault.toBuffer()], PROGRAM_ID)[0];
}
export function seatPda(vault: PublicKey, player: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("seat"), vault.toBuffer(), player.toBuffer()], PROGRAM_ID)[0];
}

/** What the next guess costs a seat that has already made `made` guesses. */
export function feeFor(v: Pick<VaultState, "guessFee" | "feeStep">, made: number): BN {
  return v.guessFee.add(v.feeStep.muln(made));
}

/** The seat's guesses oldest-first (the on-chain history is a ring buffer). */
export function orderedHistory(seat: SeatState): GuessRecord[] {
  const n = Math.min(seat.guesses, HISTORY);
  if (seat.guesses <= HISTORY) return seat.history.slice(0, n);
  const head = seat.historyHead % HISTORY;
  return [...seat.history.slice(head), ...seat.history.slice(0, head)];
}

/** Rollup clock minus device clock, in seconds. */
export const chainClock = { skew: 0 };
export const chainNow = () => Date.now() / 1000 + chainClock.skew;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What to tell someone whose wallet refused a devnet transaction without a prompt. */
export const WALLET_NETWORK_HINT =
  "Your wallet is probably set to the real Solana network, but this game runs on devnet (test coins). In Phantom: open the menu, go to Settings, then Developer Settings, turn on Testnet Mode and choose Solana Devnet. Then reload this page and try again.";

/** Waits for a sent transaction by POLLING its status. `connection.confirmTransaction` waits on a
 *  websocket, and a phone browser drops that socket while a wallet app is in front (Phantom, MWA).
 *  After the user approves and comes back the promise never resolves and the page looks hung.
 *  Polling survives that. It also re-broadcasts the same bytes now and then in case the first send
 *  was dropped, which is safe: the signature is the same, so it can land only once. */
async function confirmPoll(
  conn: Connection,
  sig: string,
  o: { commitment: "processed" | "confirmed"; raw?: Uint8Array; lastValidBlockHeight?: number; timeoutMs?: number },
): Promise<{ value: { err: unknown } }> {
  const t0 = Date.now();
  const limit = o.timeoutMs ?? 90_000;
  let lastSend = t0;
  for (let i = 0; ; i++) {
    const st = (await conn.getSignatureStatuses([sig]).catch(() => null))?.value[0];
    if (st) {
      if (st.err) return { value: { err: st.err } };
      if (o.commitment === "processed" || st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized") return { value: { err: null } };
    }
    if (Date.now() - t0 > limit) {
      throw new Error(`The network has not confirmed the transaction yet (${sig}). It may still land: check the explorer, then try again if it did not.`);
    }
    if (o.lastValidBlockHeight && i % 3 === 2) {
      const h = await conn.getBlockHeight().catch(() => 0);
      if (h > o.lastValidBlockHeight) throw new Error("The transaction expired before it was confirmed (the wallet took too long). Nothing was charged. Please try again.");
    }
    if (o.raw && Date.now() - lastSend > 2500) {
      lastSend = Date.now();
      void conn.sendRawTransaction(o.raw, { skipPreflight: true }).catch(() => {});
    }
    await sleep(1000);
  }
}

export class Chain {
  readonly base: Connection;
  readonly program: Program<VaultHeist>;
  /** Identity for public reads on the TEE (any key can authenticate). */
  private readonly viewer = Keypair.generate();
  private erConns = new Map<string, Promise<Connection>>();
  private erNonce = 0;

  constructor(readonly net: NetConfig) {
    this.base = new Connection(net.base, { commitment: "confirmed", wsEndpoint: net.baseWs });
    // Instructions only: we sign and send ourselves, so the provider wallet is never used.
    const dummy = { publicKey: PublicKey.default, signTransaction: async (t: any) => t, signAllTransactions: async (t: any) => t };
    this.program = new Program<VaultHeist>(idl as any, new AnchorProvider(this.base, dummy as any, {}));
  }

  /** A rollup connection authenticated as `who`. On the TEE the identity signs an auth challenge
   *  locally; that token is what lets a seat's session key read its own private feedback. */
  er(who: Keypair = this.viewer): Promise<Connection> {
    const key = who.publicKey.toBase58();
    let c = this.erConns.get(key);
    if (!c) {
      c = (async () => {
        if (!this.net.tee) return new Connection(this.net.er, { commitment: "confirmed", wsEndpoint: this.net.erWs });
        const auth = await getAuthToken(this.net.er, who.publicKey, (m: Uint8Array) => Promise.resolve(nacl.sign.detached(m, who.secretKey)));
        return new Connection(`${this.net.er}?token=${auth.token}`, {
          commitment: "confirmed",
          wsEndpoint: `${this.net.erWs}?token=${auth.token}`,
        });
      })();
      c.catch(() => this.erConns.delete(key));
      this.erConns.set(key, c);
    }
    return c;
  }

  /** Measures the rollup clock against the device clock (half the round trip compensated). */
  async syncClock(): Promise<number> {
    const conn = await this.er();
    const t0 = Date.now();
    const info = await conn.getAccountInfo(SYSVAR_CLOCK_PUBKEY);
    const t1 = Date.now();
    if (!info) return chainClock.skew;
    const unix = Number(info.data.readBigInt64LE(32));
    chainClock.skew = unix - (t0 + t1) / 2000;
    return chainClock.skew;
  }

  // ---------- reading ----------

  decodeVault(data: Buffer): VaultState {
    return this.program.coder.accounts.decode("vault", data) as VaultState;
  }
  decodeSeat(data: Buffer): SeatState {
    return this.program.coder.accounts.decode("seat", data) as SeatState;
  }

  /** Reads the vault from wherever it lives: the rollup while delegated, else base. */
  async fetchVault(vault: PublicKey): Promise<{ state: VaultState; onEr: boolean } | null> {
    const baseInfo = await this.base.getAccountInfo(vault);
    if (!baseInfo) return null;
    if (!baseInfo.owner.equals(PROGRAM_ID)) {
      const erInfo = await (await this.er()).getAccountInfo(vault).catch(() => null);
      // Delegated but not readable on the rollup yet: fall back to the (stale, static) base copy.
      return erInfo ? { state: this.decodeVault(erInfo.data), onEr: true } : { state: this.decodeVault(baseInfo.data), onEr: true };
    }
    return { state: this.decodeVault(baseInfo.data), onEr: false };
  }

  /** A seat, read through `session`'s authenticated connection while it is delegated. */
  async fetchSeat(vault: PublicKey, player: PublicKey, session?: Keypair): Promise<SeatState | null> {
    const pda = seatPda(vault, player);
    const baseInfo = await this.base.getAccountInfo(pda);
    if (!baseInfo) return null;
    if (baseInfo.owner.equals(PROGRAM_ID)) return this.decodeSeat(baseInfo.data);
    if (!session) return null;
    const info = await (await this.er(session)).getAccountInfo(pda).catch(() => null);
    return info ? this.decodeSeat(info.data) : null;
  }

  subscribeVault(vault: PublicKey, onEr: boolean, cb: (s: VaultState) => void): () => void {
    let stop = () => {};
    let stopped = false;
    void (async () => {
      const c = onEr ? await this.er() : this.base;
      if (stopped) return;
      const id = c.onAccountChange(
        vault,
        (info) => {
          try {
            cb(this.decodeVault(info.data));
          } catch {
            /* mid-delegation: not a Vault we can decode yet */
          }
        },
        { commitment: "processed" },
      );
      stop = () => void c.removeAccountChangeListener(id);
    })();
    return () => {
      stopped = true;
      stop();
    };
  }

  subscribeSeat(vault: PublicKey, player: PublicKey, session: Keypair, cb: (s: SeatState) => void): () => void {
    let stop = () => {};
    let stopped = false;
    void (async () => {
      const c = await this.er(session);
      if (stopped) return;
      const id = c.onAccountChange(
        seatPda(vault, player),
        (info) => {
          try {
            cb(this.decodeSeat(info.data));
          } catch {
            /* ignore */
          }
        },
        { commitment: "processed" },
      );
      stop = () => void c.removeAccountChangeListener(id);
    })();
    return () => {
      stopped = true;
      stop();
    };
  }

  /** Human text for a failed transaction ("Custom(6013)" becomes the program's own message). */
  describeError(e: unknown): string {
    const raw = (e as Error)?.message ?? String(e);
    const m = /Custom"?:?\(?\s*(\d{4})/.exec(raw) ?? /"Custom":\s*(\d{4})/.exec(raw) ?? /custom program error: 0x([0-9a-f]+)/i.exec(raw);
    if (m) {
      const code = m[0].includes("0x") ? parseInt(m[1], 16) : Number(m[1]);
      const err = (idl as any).errors?.find((x: any) => x.code === code);
      if (err) return err.msg;
    }
    if (/simulation failed/i.test(raw) && !/Program log|custom program error/i.test(raw)) {
      return "The network refused that transaction before running it, and gave no reason. It should not have been charged (check your credit). Wait a few seconds and try again; if it keeps happening, reload the page.";
    }
    // Wallet-side refusals. Phantom checks a transaction against the network selected INSIDE Phantom (mainnet
    // unless Testnet Mode is on), and this game runs on devnet, so it refuses with a blockhash error or just
    // closes without a prompt. Say what to change instead of showing the raw message.
    const name = (e as Error)?.name ?? "";
    if (!/Program log|custom program error/i.test(raw)) {
      if (/blockhash|could not be validated|unable to validate|failed to validate/i.test(raw)) return WALLET_NETWORK_HINT;
      if (/user (rejected|declined|denied|cancel)|declined|rejected the request|request.*(rejected|cancel)|cancell?ed by (the )?user/i.test(raw)) {
        return "You cancelled it in your wallet. Nothing was sent and nothing was charged.";
      }
      if (/SolanaMobileWalletAdapter|ERROR_(SESSION|NOT_SIGNED|AUTHORIZATION|ATTEST)/i.test(name + raw)) {
        return `The wallet app closed without signing${raw ? ` (${raw.slice(0, 120)})` : ""}. ${WALLET_NETWORK_HINT}`;
      }
    }
    return raw;
  }

  // ---------- sending ----------

  private async sendBase(wallet: WalletSigner, ixs: TransactionInstruction[], extraSigners: Keypair[] = []): Promise<string> {
    // An unfunded fee payer makes the network reject the transaction with no logs at all: say so plainly.
    const bal = await this.base.getBalance(wallet.publicKey);
    if (bal < 20_000) {
      throw new Error(
        `This wallet (${wallet.publicKey.toBase58()}) has ${(bal / 1e9).toFixed(3)} SOL on ${this.net.tee ? "devnet" : "the local network"}, so it cannot pay network fees. Add some SOL and try again.`,
      );
    }
    const tx = new Transaction().add(...ixs);
    tx.feePayer = wallet.publicKey;
    const { blockhash, lastValidBlockHeight } = await this.base.getLatestBlockhash();
    tx.recentBlockhash = blockhash;
    for (const k of extraSigners) tx.partialSign(k);
    const signed = await wallet.signTransaction(tx);
    const raw = signed.serialize();
    const sig = await this.base.sendRawTransaction(raw);
    const res = await confirmPoll(this.base, sig, { commitment: "confirmed", raw, lastValidBlockHeight });
    if (res.value.err) throw new Error(`tx ${sig} failed: ${JSON.stringify(res.value.err)}`);
    return sig;
  }

  /** Rollup transactions: signed and fee-paid by the session key. Rollup blockhashes change
   *  slowly, so two identical calls would serialize to the same bytes and the second would be
   *  dropped as "already processed"; a rotating compute-unit limit makes each one unique. */
  private async sendEr(session: Keypair, ixs: TransactionInstruction[], asWallet?: WalletSigner): Promise<string> {
    const conn = await this.er(session);
    const build = async () => {
      const nonce = ComputeBudgetProgram.setComputeUnitLimit({ units: 150_000 + (this.erNonce++ % 50_000) });
      const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash();
      let tx = new Transaction().add(nonce, ...ixs);
      tx.recentBlockhash = blockhash;
      if (asWallet) {
        // The host's wallet signs and pays (its signature is what authorises Start and Cancel). The
        // session key only authenticates the rollup connection.
        tx.feePayer = asWallet.publicKey;
        tx = await asWallet.signTransaction(tx);
      } else {
        tx.feePayer = session.publicKey;
        tx.sign(session);
      }
      return { tx, blockhash, lastValidBlockHeight };
    };
    // A rejected send often hides its reason: pull the program logs out of the error when it has them.
    const withLogs = async (e: unknown) => {
      const logs: string[] | null = await (e as any)?.getLogs?.(conn).catch(() => null);
      if (logs?.length) console.error("rollup tx logs:\n" + logs.join("\n"));
      return logs?.length ? new Error(`${(e as Error).message}\n${logs.join("\n")}`) : e;
    };
    let built = await build();
    let sig: string;
    try {
      sig = await conn.sendRawTransaction(built.tx.serialize(), { skipPreflight: true });
    } catch (e) {
      if (!/blockhash not found/i.test((e as Error)?.message ?? "")) throw await withLogs(e);
      built = await build();
      try {
        sig = await conn.sendRawTransaction(built.tx.serialize(), { skipPreflight: true });
      } catch (e2) {
        throw await withLogs(e2);
      }
    }
    // Rollup block heights are not comparable to the base chain's, so this one is bounded by time only.
    const res = await confirmPoll(conn, sig, { commitment: "processed", timeoutMs: 45_000 });
    if (res.value.err) throw new Error(`tx ${sig} failed: ${JSON.stringify(res.value.err)}`);
    return sig;
  }

  /** Retries a rollup call that depends on the rollup having cloned freshly delegated accounts. */
  private async retryEr<T>(f: () => Promise<T>, what: string, timeoutMs = 40_000): Promise<T> {
    const t0 = Date.now();
    for (;;) {
      try {
        return await f();
      } catch (e) {
        if (Date.now() - t0 > timeoutMs) throw new Error(`${what}: ${this.describeError(e)}`);
        await sleep(800);
      }
    }
  }

  // ---------- creating a vault ----------

  /** create_vault + delegate_vault + the setup key's top-up in ONE wallet approval, then the
   *  rollup-side setup (lock the secret, ask the VRF for the code). Safe to call again with the
   *  same `setup` key if the page was closed half-way (`resumeOpen`). */
  async createVault(
    wallet: WalletSigner,
    setup: Keypair,
    o: CreateOpts,
    /** Called with the vault address before anything is sent, so the caller can persist `setup`. */
    onPrepared?: (vault: PublicKey) => void,
  ): Promise<{ vault: PublicKey; vaultId: BN }> {
    const vaultId = new BN(Date.now());
    const vault = vaultPda(wallet.publicKey, vaultId);
    const secret = secretPda(vault);
    onPrepared?.(vault);
    const create = await this.program.methods
      .createVault(vaultId, {
        codeLen: o.codeLen,
        symbols: o.symbols,
        seedLamports: new BN(o.seedLamports),
        guessFee: new BN(o.guessFee),
        feeStep: new BN(o.feeStep),
        creatorBps: o.creatorBps,
        consolationBps: o.consolationBps,
        durationSecs: o.durationSecs,
      })
      .accountsPartial({ authority: wallet.publicKey, vault, secret })
      .instruction();
    const delegate = await this.program.methods
      .delegateVault(vaultId)
      .accountsPartial({ authority: wallet.publicKey, vault, secret })
      .remainingAccounts([{ pubkey: this.net.validator, isSigner: false, isWritable: false }])
      .instruction();
    const topup = SystemProgram.transfer({ fromPubkey: wallet.publicKey, toPubkey: setup.publicKey, lamports: SESSION_TOPUP });
    await this.sendBase(wallet, [create, delegate, topup]);
    await this.resumeOpen(setup, vault);
    return { vault, vaultId };
  }

  /** Rollup-side setup, idempotent: public permission, locked secret, then the VRF request. The
   *  program refuses the VRF request until the secret's permission exists, so the code can never
   *  land in an account anyone could read. */
  async resumeOpen(setup: Keypair, vault: PublicKey): Promise<void> {
    const secret = secretPda(vault);
    const permissionAccounts = (account: PublicKey) => ({
      permission: permissionPdaFromAccount(account),
      permissionProgram: PERMISSION_PROGRAM_ID,
      ephemeralVault: EPHEMERAL_VAULT_ID,
      magicProgram: MAGIC_PROGRAM_ID,
    });
    const vaultPerm = await this.program.methods
      .initVaultPermission()
      .accountsPartial({ signer: setup.publicKey, vault, ...permissionAccounts(vault) })
      .instruction();
    await this.retryEr(() => this.sendEr(setup, [vaultPerm]), "vault permission");
    const secretPerm = await this.program.methods
      .initSecretPermission()
      .accountsPartial({ signer: setup.publicKey, secret, ...permissionAccounts(secret) })
      .instruction();
    await this.retryEr(() => this.sendEr(setup, [secretPerm]), "secret permission");

    const state = await this.fetchVault(vault);
    if (state?.state.vrfRequested) return;
    const request = await this.program.methods
      .requestSecret()
      .accountsPartial({
        payer: setup.publicKey,
        vault,
        secret,
        secretPermission: permissionPdaFromAccount(secret),
        oracleQueue: EPHEMERAL_QUEUE,
        programIdentity: PROGRAM_IDENTITY,
        vrfProgram: VRF_PROGRAM_ID,
        slotHashes: SLOT_HASHES,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
    await this.retryEr(() => this.sendEr(setup, [request]), "request secret");
  }

  /** Waits for the VRF callback to open the vault (it opens in the lobby; the host starts the clock). */
  async waitForActive(vault: PublicKey, timeoutMs = 60_000): Promise<VaultState> {
    const t0 = Date.now();
    for (;;) {
      const v = await this.fetchVault(vault).catch(() => null);
      if (v && v.state.status !== Status.Setup) return v.state;
      if (Date.now() - t0 > timeoutMs) throw new Error("timed out waiting for the VRF to open the vault");
      await sleep(500);
    }
  }

  // ---------- joining ----------

  /** join_vault + delegate_seat in ONE wallet approval, then the rollup-side seat setup. */
  async joinVault(wallet: WalletSigner, session: Keypair, vault: PublicKey, depositLamports: number): Promise<void> {
    const seat = seatPda(vault, wallet.publicKey);
    const join = await this.program.methods
      .joinVault(session.publicKey, new BN(depositLamports))
      .accountsPartial({ player: wallet.publicKey, vault, session: session.publicKey, seat })
      .instruction();
    const delegate = await this.program.methods
      .delegateSeat()
      .accountsPartial({ payer: wallet.publicKey, vault, seat })
      .remainingAccounts([{ pubkey: this.net.validator, isSigner: false, isWritable: false }])
      .instruction();
    await this.sendBase(wallet, [join, delegate]);
    await this.resumeSeat(session, vault, seat);
  }

  /** Seat-side rollup setup, idempotent: private permission, then the roster. */
  async resumeSeat(session: Keypair, vault: PublicKey, seat: PublicKey): Promise<void> {
    const perm = await this.program.methods
      .initSeatPermission()
      .accountsPartial({
        signer: session.publicKey,
        seat,
        permission: permissionPdaFromAccount(seat),
        permissionProgram: PERMISSION_PROGRAM_ID,
        ephemeralVault: EPHEMERAL_VAULT_ID,
        magicProgram: MAGIC_PROGRAM_ID,
      })
      .instruction();
    await this.retryEr(() => this.sendEr(session, [perm]), "seat permission");
    const reg = await this.program.methods.registerSeat().accountsPartial({ signer: session.publicKey, vault, seat }).instruction();
    await this.retryEr(() => this.sendEr(session, [reg]), "register seat").catch((e) => {
      if (!/already on the roster/i.test((e as Error).message)) throw e;
    });
  }

  // ---------- playing ----------

  /** One paid guess. Pads the code to the fixed on-chain width. */
  async guess(session: Keypair, vault: PublicKey, player: PublicKey, code: number[]): Promise<string> {
    const padded = Array.from({ length: MAX_CODE }, (_, i) => code[i] ?? 0);
    const ix = await this.program.methods
      .submitGuess(padded)
      .accountsPartial({ signer: session.publicKey, vault, secret: secretPda(vault), seat: seatPda(vault, player) })
      .instruction();
    return this.sendEr(session, [ix]);
  }

  /** No signer needed on-chain; the session key only pays the (zero) fee. Anyone can call it. */
  async expire(session: Keypair, vault: PublicKey): Promise<string> {
    const ix = await this.program.methods.expireVault().accountsPartial({ vault }).instruction();
    return this.sendEr(session, [ix]);
  }

  /** Host (the creator's wallet): ends the lobby and starts the clock. One wallet approval. Also hands
   *  the clock to the rollup's crank (best effort; clients still close an expired game themselves). */
  async startGame(session: Keypair, vault: PublicKey, wallet: WalletSigner): Promise<void> {
    const ix = await this.program.methods.startGame().accountsPartial({ creator: wallet.publicKey, vault }).instruction();
    await this.sendEr(session, [ix], wallet);
    await this.scheduleExpiry(session, vault).catch(() => {});
  }

  /** Host: calls off a game that has not started. Everyone's credit and the seed are refunded at payout. */
  async abortGame(session: Keypair, vault: PublicKey, wallet: WalletSigner): Promise<void> {
    const ix = await this.program.methods.abortVault().accountsPartial({ creator: wallet.publicKey, vault }).instruction();
    await this.sendEr(session, [ix], wallet);
  }

  /** Hands the clock to the rollup's scheduler (a crank). A bonus: clients still call `expire`. */
  async scheduleExpiry(session: Keypair, vault: PublicKey): Promise<string> {
    const ix = await this.program.methods
      .scheduleExpiry()
      .accountsPartial({ payer: session.publicKey, vault, magicProgram: MAGIC_PROGRAM_ID })
      .instruction();
    return this.sendEr(session, [ix]);
  }

  // ---------- closing ----------

  private seatMetas(state: VaultState, writable = true) {
    return state.seats.slice(0, state.seatCount).map((pubkey) => ({ pubkey, isSigner: false, isWritable: writable }));
  }

  /** Commits and undelegates the vault, its secret and every registered seat (anyone can call). */
  async endVault(session: Keypair, vault: PublicKey, state: VaultState): Promise<string> {
    const ix = await this.program.methods
      .endVault()
      .accountsPartial({ payer: session.publicKey, vault, secret: secretPda(vault), magicProgram: MAGIC_PROGRAM_ID, magicContext: MAGIC_CONTEXT_ID })
      .remainingAccounts(this.seatMetas(state))
      .instruction();
    return this.sendEr(session, [ix]);
  }

  /** Waits until the vault is back on base with a final status. */
  async waitForBaseFinal(vault: PublicKey, timeoutMs = 45_000): Promise<VaultState> {
    const t0 = Date.now();
    for (;;) {
      const info = await this.base.getAccountInfo(vault);
      if (info && info.owner.equals(PROGRAM_ID)) {
        const s = this.decodeVault(info.data);
        const seats = await this.base.getMultipleAccountsInfo(s.seats.slice(0, s.seatCount));
        if (isFinal(s.status) && seats.every((a) => a && a.owner.equals(PROGRAM_ID))) return s;
      }
      if (Date.now() - t0 > timeoutMs) throw new Error("timed out waiting for the vault to land on base");
      await sleep(600);
    }
  }

  /** Pays out the pot and refunds every seat (anyone can call). Seats are read in roster order. */
  async settleVault(wallet: WalletSigner, vault: PublicKey, state: VaultState): Promise<string> {
    const seatKeys = state.seats.slice(0, state.seatCount);
    const seatInfos = await this.base.getMultipleAccountsInfo(seatKeys);
    const wallets = seatInfos.map((a) => {
      if (!a) throw new Error("a seat is missing on base");
      return { pubkey: this.decodeSeat(a.data).player, isSigner: false, isWritable: true };
    });
    const ix = await this.program.methods
      .settleVault()
      .accountsPartial({ caller: wallet.publicKey, vault, secret: secretPda(vault), creator: state.creator })
      .remainingAccounts([...this.seatMetas(state), ...wallets])
      .instruction();
    return this.sendBase(wallet, [ix]);
  }

  /** The newest successful base transaction that touched a paid-out vault: its settlement. */
  async settlementSignature(vault: PublicKey): Promise<string | null> {
    const sigs = await this.base.getSignaturesForAddress(vault, { limit: 6 });
    return sigs.find((s) => !s.err)?.signature ?? null;
  }

  /** Explorer link for a transaction or an account (guesses run inside the private rollup, so only base-layer activity appears there). */
  explorer(kind: "tx" | "address", id: string): string {
    const cluster = this.net.tee ? "devnet" : `custom&customUrl=${encodeURIComponent(this.net.base)}`;
    return `https://explorer.solana.com/${kind}/${id}?cluster=${cluster}`;
  }

  /** Sends a session key's base balance (minus the fee) back to the wallet. */
  async sweepSession(session: Keypair, to: PublicKey): Promise<string | null> {
    const bal = await this.base.getBalance(session.publicKey);
    const FEE = 5000;
    if (bal <= FEE) return null;
    const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: session.publicKey, toPubkey: to, lamports: bal - FEE }));
    tx.feePayer = session.publicKey;
    const { blockhash, lastValidBlockHeight } = await this.base.getLatestBlockhash();
    tx.recentBlockhash = blockhash;
    tx.sign(session);
    const raw = tx.serialize();
    const sig = await this.base.sendRawTransaction(raw);
    await confirmPoll(this.base, sig, { commitment: "confirmed", raw, lastValidBlockHeight });
    return sig;
  }
}
