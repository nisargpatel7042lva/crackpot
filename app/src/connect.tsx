// Wallet picker built on the Solana wallet adapter (Wallet Standard): Phantom, Solflare, Backpack and
// friends on desktop, Mobile Wallet Adapter on Android, and "open in your wallet app" links for the
// phones that have neither. On a phone it is a bottom sheet, on desktop a dropdown: never a box
// parked in the middle of the game.
import { WalletReadyState } from "@solana/wallet-adapter-base";
import { useWallet } from "@solana/wallet-adapter-react";
import { createContext, useContext, useEffect, useState } from "react";

const Ctx = createContext<{ open: () => void }>({ open: () => {} });
/** Lets any screen ask for the wallet picker ("Connect wallet to guess"). */
export const useConnectSheet = () => useContext(Ctx);
export const ConnectProvider = Ctx.Provider;

export const isMobileUA = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

/** The same page, opened inside a wallet's own in-app browser, where the wallet is injected. */
const inPhantom = () => `https://phantom.app/ul/browse/${encodeURIComponent(location.href)}?ref=${encodeURIComponent(location.origin)}`;
const inSolflare = () => `https://solflare.com/ul/v1/browse/${encodeURIComponent(location.href)}?ref=${encodeURIComponent(location.origin)}`;

export function ConnectSheet({
  open,
  onClose,
  devAvailable,
  devActive,
  onDev,
  onDisconnect,
  address,
  onCopy,
}: {
  open: boolean;
  onClose: () => void;
  devAvailable: boolean;
  devActive: boolean;
  onDev: () => void;
  onDisconnect: () => void;
  address: string | null;
  onCopy: () => void;
}) {
  const { wallets, select, connecting, connected } = useWallet();
  const [picked, setPicked] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    const on = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [open, onClose]);

  // Close itself once the connection lands.
  useEffect(() => {
    if (open && picked && connected) {
      setPicked(null);
      onClose();
    }
  }, [open, picked, connected, onClose]);

  if (!open) return null;

  const usable = wallets.filter((w) => w.readyState === WalletReadyState.Installed || w.readyState === WalletReadyState.Loadable);
  const mobile = isMobileUA();

  return (
    <>
      <div className="wbackdrop" onClick={onClose} />
      <div className="wsheet" role="dialog" aria-label={address ? "Your wallet" : "Connect a wallet"}>
        <span className="grab" aria-hidden="true" />
        {address ? (
          <>
            <h3>{devActive ? "Dev wallet" : "Wallet connected"}</h3>
            <code className="addr">{address}</code>
            <div className="wlist">
              <button
                className="wopt"
                onClick={() => {
                  onCopy();
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1800);
                }}
              >
                {copied ? "✓ Address copied" : "Copy address"}
              </button>
              <button
                className="wopt"
                onClick={() => {
                  onDisconnect();
                  onClose();
                }}
              >
                Disconnect
              </button>
            </div>
          </>
        ) : (
          <>
            <h3>Connect a wallet</h3>
            <p className="muted">Your wallet pays your guess credit and gets your winnings. Nothing is spent until you take a seat.</p>
            <div className="wlist">
              {usable.map((w) => (
                <button
                  key={w.adapter.name}
                  className="wopt"
                  disabled={connecting}
                  onClick={() => {
                    setPicked(w.adapter.name);
                    select(w.adapter.name);
                  }}
                >
                  <img src={w.adapter.icon} alt="" width="26" height="26" />
                  <span>{w.adapter.name}</span>
                  <small>{picked === w.adapter.name && connecting ? "Check your wallet…" : w.readyState === WalletReadyState.Loadable ? "On this phone" : "Detected"}</small>
                </button>
              ))}
              {usable.length === 0 && mobile && (
                <>
                  <a className="wopt" href={inPhantom()}>
                    <span>Open in Phantom</span>
                    <small>Opens this page inside the app</small>
                  </a>
                  <a className="wopt" href={inSolflare()}>
                    <span>Open in Solflare</span>
                    <small>Opens this page inside the app</small>
                  </a>
                </>
              )}
              {usable.length === 0 && !mobile && (
                <a className="wopt" href="https://phantom.app/download" target="_blank" rel="noreferrer">
                  <span>Get a Solana wallet</span>
                  <small>Phantom, Solflare or Backpack, then reload</small>
                </a>
              )}
              {devAvailable && (
                <button
                  className="wopt ghosty"
                  onClick={() => {
                    onDev();
                    onClose();
                  }}
                >
                  <span>Dev wallet</span>
                  <small>Throwaway test key</small>
                </button>
              )}
            </div>
            {usable.length === 0 && mobile && <p className="muted tiny">Already have a wallet app? Open this link inside its built-in browser and it connects in one tap.</p>}
          </>
        )}
      </div>
    </>
  );
}
