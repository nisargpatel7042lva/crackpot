// The player's real wallet (deposits + payouts) and the per-vault session key (in-vault actions).
import { Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import type { Chain, WalletSigner } from "./chain";

interface PhantomProvider {
  isPhantom?: boolean;
  publicKey: PublicKey | null;
  connect(): Promise<{ publicKey: PublicKey }>;
  signTransaction(tx: Transaction): Promise<Transaction>;
}

function phantom(): PhantomProvider | null {
  const p = (window as any).phantom?.solana ?? (window as any).solana;
  return p?.isPhantom ? p : null;
}

export const hasPhantom = () => phantom() !== null;

/** Wallet apps' in-app browsers sometimes inject the provider a moment after the page loads. */
export async function waitForPhantom(ms = 2500): Promise<boolean> {
  const t0 = Date.now();
  while (!hasPhantom() && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 150));
  return hasPhantom();
}

export async function connectPhantom(): Promise<WalletSigner> {
  if (!(await waitForPhantom())) throw new Error("Phantom not found");
  const p = phantom()!;
  const { publicKey } = await p.connect();
  return { publicKey, signTransaction: (tx) => p.signTransaction(tx) };
}

/** A throwaway keypair kept in sessionStorage: one per browser tab, so two tabs are two players.
 *  Local stack: it airdrops itself. Devnet (`?dev=1`, for testing): fund it from the CLI wallet. */
export async function devWallet(chain: Chain): Promise<WalletSigner> {
  const key = `vh:devwallet:${chain.net.base}`;
  let kp: Keypair;
  const saved = sessionStorage.getItem(key);
  if (saved) kp = Keypair.fromSecretKey(bs58.decode(saved));
  else {
    kp = Keypair.generate();
    sessionStorage.setItem(key, bs58.encode(kp.secretKey));
  }
  if (!chain.net.tee && (await chain.base.getBalance(kp.publicKey)) < LAMPORTS_PER_SOL) {
    const sig = await chain.base.requestAirdrop(kp.publicKey, 5 * LAMPORTS_PER_SOL);
    await chain.base.confirmTransaction(sig);
  }
  return {
    publicKey: kp.publicKey,
    async signTransaction(tx) {
      tx.partialSign(kp);
      return tx;
    },
  };
}

/** The session key for one (vault, wallet) pair. It is the ONLY key that can read that seat's
 *  private feedback, so it lives in localStorage: losing it means losing the seat's history. */
export function sessionKey(vault: PublicKey, wallet: PublicKey): Keypair {
  const key = `vh:session:${vault.toBase58()}:${wallet.toBase58()}`;
  const saved = localStorage.getItem(key);
  if (saved) return Keypair.fromSecretKey(bs58.decode(saved));
  const kp = Keypair.generate();
  localStorage.setItem(key, bs58.encode(kp.secretKey));
  return kp;
}

/** The throwaway key that opens a vault (signs its rollup setup). Created before the vault exists. */
export function newSetupKey(): Keypair {
  return Keypair.generate();
}

/** Persists the setup key against the vault so an interrupted setup can be resumed. */
export function saveSetupKey(vault: PublicKey, kp: Keypair) {
  localStorage.setItem(`vh:setup:${vault.toBase58()}`, bs58.encode(kp.secretKey));
}

export function loadSetupKey(vault: PublicKey): Keypair | null {
  const saved = localStorage.getItem(`vh:setup:${vault.toBase58()}`);
  return saved ? Keypair.fromSecretKey(bs58.decode(saved)) : null;
}
