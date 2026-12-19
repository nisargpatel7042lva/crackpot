// The player's real wallet (deposits + payouts) and the per-vault session key (in-vault actions).
import { Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import type { Chain, WalletSigner } from "./chain";

// Real wallets (Phantom, Solflare, Backpack, Android Mobile Wallet Adapter) come from the Solana
// wallet adapter: see connect.tsx and main.tsx. This file only holds the test wallet and the keys.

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
  if ((await chain.base.getBalance(kp.publicKey)) < 0.3 * LAMPORTS_PER_SOL) {
    try {
      // The devnet faucet caps one request at 1 SOL and is sometimes rate limited.
      const sig = await chain.base.requestAirdrop(kp.publicKey, (chain.net.tee ? 1 : 5) * LAMPORTS_PER_SOL);
      await chain.base.confirmTransaction(sig);
    } catch (e) {
      // Local stack: this is fatal. Devnet: carry on, the header shows the address and balance so it can be funded.
      if (!chain.net.tee) throw e;
    }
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
