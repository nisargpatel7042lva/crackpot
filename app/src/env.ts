// Shared setup: which network we are on, the one Chain instance, and small formatting helpers.
import type { PublicKey } from "@solana/web3.js";
import { Chain, NETS, type Net } from "./chain";

export const LAMPORTS = 1_000_000_000;
export const net: Net = new URLSearchParams(location.search).get("net") === "local" ? "local" : "devnet";
/** `?dev` adds a throwaway test wallet to the wallet picker. */
export const DEV = new URLSearchParams(location.search).has("dev");
export const chain = new Chain(NETS[net]);

/** How many different codes exist when a drink can appear only once: kinds × (kinds−1) × … for each slot. */
export const codeSpace = (kinds: number, slots: number) => {
  if (kinds < slots) return 0;
  let n = 1;
  for (let k = 0; k < slots; k++) n *= kinds - k;
  return n;
};

export const sol =(lamports: number | { toString(): string }) => (Number(lamports.toString()) / LAMPORTS).toFixed(3);

export const short = (k: PublicKey | string) => {
  const s = k.toString();
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
};

export const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
