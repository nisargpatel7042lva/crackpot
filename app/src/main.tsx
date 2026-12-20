import "./polyfill"; // must stay the first import: web3.js needs Buffer when it loads
import { WalletProvider } from "@solana/wallet-adapter-react";
import {
  createDefaultAuthorizationCache,
  createDefaultChainSelector,
  createDefaultWalletNotFoundHandler,
  registerMwa,
} from "@solana-mobile/wallet-standard-mobile";
import { inject } from "@vercel/analytics";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./style.css";

// Anonymous page-view counts on Vercel (no cookies, no wallet or game data is sent).
inject();

// Android: lets the browser hand the transaction to any installed wallet app (Mobile Wallet Adapter).
// It only activates on Android Chrome over https, so on desktop and iOS it simply does nothing.
try {
  registerMwa({
    // The icon path is relative to uri. Without one the wallet shows a blank, "unverified" app.
    appIdentity: { name: "Crackpot", uri: location.origin, icon: "apple-touch-icon.png" },
    authorizationCache: createDefaultAuthorizationCache(),
    chains: ["solana:devnet"],
    chainSelector: createDefaultChainSelector(),
    onWalletNotFound: createDefaultWalletNotFoundHandler(),
  });
} catch (e) {
  console.warn("Mobile Wallet Adapter unavailable:", e);
}

createRoot(document.getElementById("root")!).render(
  // Wallet Standard wallets (Phantom, Solflare, Backpack, ...) register themselves, so the list starts empty.
  <WalletProvider
    wallets={[]}
    autoConnect
    localStorageKey="vh:wallet"
    onError={(e) => window.dispatchEvent(new CustomEvent("vh:walleterror", { detail: e.message || e.name }))}
  >
    <App />
  </WalletProvider>,
);
