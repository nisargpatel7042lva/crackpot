// Wallet picker built on the Solana wallet adapter (Wallet Standard): Phantom, Solflare, Backpack and
// friends on desktop, Mobile Wallet Adapter on Android, and "open in your wallet app" links for the
// phones that have neither. On a phone it is a bottom sheet, on desktop a dropdown: never a box
// parked in the middle of the game.
import { WalletReadyState } from "@solana/wallet-adapter-base";
import { useWallet } from "@solana/wallet-adapter-react";
import { net } from "./env";
import { createContext, useContext, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

const Ctx = createContext<{ open: () => void }>({ open: () => {} });
/** Lets any screen ask for the wallet picker ("Connect wallet to guess"). */
export const useConnectSheet = () => useContext(Ctx);
export const ConnectProvider = Ctx.Provider;

/** True when the picker is the bottom sheet (phones), false when it is the desktop dropdown. */
const phoneSheet = () => window.matchMedia("(max-width: 639px)").matches;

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

  // On a phone the sheet is a modal: freeze the page behind it. Without this, dragging the sheet
  // scrolls the page underneath, the browser toolbar slides in and out, and the whole layout jumps.
  useEffect(() => {
    if (!open || !phoneSheet()) return;
    const y = window.scrollY;
    const b = document.body;
    const prev = { position: b.style.position, top: b.style.top, width: b.style.width };
    b.style.position = "fixed";
    b.style.top = `-${y}px`;
    b.style.width = "100%";
    return () => {
      b.style.position = prev.position;
      b.style.top = prev.top;
      b.style.width = prev.width;
      window.scrollTo(0, y);
    };
  }, [open]);

  // Drag the handle down to dismiss. Dragging up does nothing: the sheet never leaves the bottom edge.
  const sheetRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y0: number; dy: number } | null>(null);
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!phoneSheet() || !sheetRef.current) return;
    drag.current = { y0: e.clientY, dy: 0 };
    e.currentTarget.setPointerCapture(e.pointerId);
    sheetRef.current.style.animation = "none";
    sheetRef.current.style.transition = "none";
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current || !sheetRef.current) return;
    drag.current.dy = Math.max(0, e.clientY - drag.current.y0);
    sheetRef.current.style.transform = `translateY(${drag.current.dy}px)`;
  };
  const onUp = () => {
    const el = sheetRef.current;
    if (!drag.current || !el) return;
    const { dy } = drag.current;
    drag.current = null;
    el.style.transition = "transform 0.2s ease";
    if (dy > 80) {
      el.style.transform = "translateY(105%)";
      setTimeout(onClose, 190);
    } else {
      el.style.transform = "";
    }
  };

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
  // On a phone, outside a wallet's own browser, the reliable way in is to reopen this page inside the wallet
  // app, where the wallet is built in and signing is a normal pop-up. Offer that first. (Inside Phantom's
  // browser the wallet is already detected, so these links disappear.)
  // The Android Mobile Wallet Adapter also reports itself as installed, so it does not count as a wallet browser.
  const inWalletBrowser = usable.some((w) => w.readyState === WalletReadyState.Installed && !/mobile wallet adapter/i.test(w.adapter.name));
  const showLinks = mobile && !inWalletBrowser;

  return (
    <>
      <div className="wbackdrop" onClick={onClose} />
      <div className="wsheet" ref={sheetRef} role="dialog" aria-label={address ? "Your wallet" : "Connect a wallet"}>
        <div className="grabzone" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} aria-hidden="true">
          <span className="grab" />
        </div>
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
            {net === "devnet" && (
              <p className="devnote">
                <b>Test coins only.</b> This game runs on Solana devnet. In Phantom, first open Settings → Developer Settings → turn on <b>Testnet Mode</b> and pick <b>Solana Devnet</b>, or it will refuse to sign.
              </p>
            )}
            <div className="wlist">
              {showLinks && (
                <>
                  <a className="wopt rec" href={inPhantom()}>
                    <span>Open in Phantom</span>
                    <small>Recommended: opens this page inside the app</small>
                  </a>
                  <a className="wopt" href={inSolflare()}>
                    <span>Open in Solflare</span>
                    <small>Opens this page inside the app</small>
                  </a>
                </>
              )}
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
            {showLinks && <p className="muted tiny">Already have a wallet app? Open this link inside its built-in browser and it connects in one tap.</p>}
          </>
        )}
      </div>
    </>
  );
}
