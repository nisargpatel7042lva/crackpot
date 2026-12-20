// The landing page: what the game is in ten seconds, a free way in, and joining or hosting a real game.
import { useRef, useState, type CSSProperties } from "react";
import type { PublicKey } from "@solana/web3.js";
import type { CreateOpts, WalletSigner } from "./chain";
import { useConnectSheet } from "./connect";
import { DRINKS } from "./drinks";
import { LAMPORTS, chain, codeSpace } from "./env";
import { newSetupKey, saveSetupKey } from "./wallet";
import { EnclaveBadge, Peg } from "./ui";

const STEPS = [
  { icon: 0, title: "Fill the shelf", text: "Tap drinks to line up 4 on the shelf. Every drink in the code is different." },
  { icon: 3, title: "Feel the heat", text: "Every guess comes back from 🥶 ice cold to 🔥 burning, with dots for exact spots." },
  { icon: 5, title: "Crack it first", text: "Nail the whole row and the entire pot is yours." },
];

export function Home({ wallet, open }: { wallet: WalletSigner | null; open: (vault: string) => void }) {
  const connect = useConnectSheet();
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [f, setF] = useState({ seed: "0.1", fee: "0.01", step: "0.002", codeLen: 4, symbols: 6, minutes: 30, creatorPct: 10, consolationPct: 30 });

  const create = async () => {
    if (!wallet) return connect.open();
    setBusy("Setting up your game…");
    setError(null);
    const o: CreateOpts = {
      seedLamports: Math.round(Number(f.seed) * LAMPORTS),
      guessFee: Math.round(Number(f.fee) * LAMPORTS),
      feeStep: Math.round(Number(f.step) * LAMPORTS),
      creatorBps: f.creatorPct * 100,
      consolationBps: f.consolationPct * 100,
      durationSecs: f.minutes * 60,
      codeLen: f.codeLen,
      symbols: f.symbols,
    };
    const setup = newSetupKey();
    const made: { vault: PublicKey | null } = { vault: null };
    try {
      const { vault } = await chain.createVault(wallet, setup, o, (v) => {
        made.vault = v;
        saveSetupKey(v, setup);
      });
      open(vault.toBase58());
    } catch (e) {
      // The wallet step can succeed and a later rollup step stall (slow network, phone switching apps).
      // If the game already exists on-chain, take the host to it: its page has a "Resume setup" button
      // and the setup key is saved in this browser, so nothing is lost and nothing needs paying twice.
      const vault = made.vault;
      const exists = vault ? await chain.fetchVault(vault).catch(() => null) : null;
      if (vault && exists) open(vault.toBase58());
      else setError(chain.describeError(e));
    } finally {
      setBusy(null);
    }
  };

  // The hero buttons "Join a real game" and "Host a game": bring that card into view, flash it, and put
  // the cursor in its first box.
  const joinRef = useRef<HTMLElement>(null);
  const joinInput = useRef<HTMLInputElement>(null);
  const hostRef = useRef<HTMLElement>(null);
  const hostInput = useRef<HTMLInputElement>(null);
  const [pinged, setPinged] = useState<"join" | "host" | null>(null);
  const goTo = (which: "join" | "host") => {
    // The host card is tall: line its top up with the screen so the heading and first box are what you see.
    (which === "join" ? joinRef : hostRef).current?.scrollIntoView({ behavior: "smooth", block: which === "join" ? "center" : "start" });
    setPinged(which);
    setTimeout(() => {
      (which === "join" ? joinInput : hostInput).current?.focus({ preventScroll: true });
      setPinged(null);
    }, 700);
  };

  const space = codeSpace(f.symbols, f.codeLen);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: typeof f[k] === "number" ? +e.target.value : e.target.value });

  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">A code-cracking game for 1 to 8 players</p>
          <h1>
            Crack the shelf.
            <br />
            <em>Take the pot.</em>
          </h1>
          <p className="lede">
            A secret row of drinks is hidden where nobody can peek, not even the host. Guess the row, follow the hot and cold clues, and the first to nail it wins the whole pot.
          </p>
          <div className="cta">
            <button className="btn play" onClick={() => goTo("join")}>Join a real game</button>
            <button className="btn" onClick={() => goTo("host")}>Host a game</button>
            <a className="btn alt" href="#/how">How it works</a>
          </div>
          <EnclaveBadge />
        </div>
        <div className="hero-art" aria-hidden="true">
          {[0, 3, 5].map((n, i) => (
            <span key={n} className="float" style={{ "--i": i } as CSSProperties}>
              <Peg n={n} size={176} />
            </span>
          ))}
          <span className="float mystery" style={{ "--i": 3 } as CSSProperties}>?</span>
          <i className="plank" />
        </div>
      </section>

      <section className="steps">
        {STEPS.map((s, i) => (
          <div key={s.title} className="step">
            <span className="step-art"><Peg n={s.icon} size={84} /></span>
            <h3><b>{i + 1}</b> {s.title}</h3>
            <p>{s.text}</p>
          </div>
        ))}
      </section>

      <div className="rooms">
        <section className={`card${pinged === "join" ? " ping" : ""}`} ref={joinRef}>
          <h2>Join a game</h2>
          <p className="muted">Got an invite link or a game address from a friend? Drop it here.</p>
          <input ref={joinInput} placeholder="Paste the game address" value={address} onChange={(e) => setAddress(e.target.value.trim().replace(/^.*#\/v\//, ""))} />
          <button disabled={!address} onClick={() => open(address)}>Open game</button>
        </section>

        <section className={`card${pinged === "host" ? " ping" : ""}`} ref={hostRef}>
          <h2>Host a game</h2>
          <p className="muted">You put up the prize. Players pay to guess and every guess grows the pot. You never see the code either.</p>
          <p className="muted">Your game opens in a lobby. The clock only starts when you press Start, so your friends can join first. If you change your mind you can call it off and everyone is refunded.</p>
          <div className="form">
            <label>Prize you put up (SOL)<input ref={hostInput} value={f.seed} inputMode="decimal" onChange={set("seed")} /></label>
            <label>First guess costs (SOL)<input value={f.fee} inputMode="decimal" onChange={set("fee")} /></label>
            <label>Game length (minutes)<input type="number" min={1} max={1440} value={f.minutes} onChange={set("minutes")} /></label>
          </div>
          <details className="more">
            <summary>More settings</summary>
            <div className="form">
              <label>Each guess costs more by (SOL)<input value={f.step} inputMode="decimal" onChange={set("step")} /></label>
              <label>Drinks in the code<input type="number" min={3} max={8} value={f.codeLen} onChange={set("codeLen")} /></label>
              <label>Kinds of drink (4 to {DRINKS.length})<input type="number" min={4} max={DRINKS.length} value={f.symbols} onChange={set("symbols")} /></label>
              <label>Your cut if cracked (%)<input type="number" min={0} max={30} value={f.creatorPct} onChange={set("creatorPct")} /></label>
              <label>Closest player if not (%)<input type="number" min={0} max={50} value={f.consolationPct} onChange={set("consolationPct")} /></label>
            </div>
          </details>
          <p className="muted">
            {f.symbols < f.codeLen
              ? "You need at least as many kinds of drink as drinks in the code."
              : `${space.toLocaleString()} possible codes${space < 300 ? ": too easy, the game will refuse it" : ""}.`}
          </p>
          <button className="go" disabled={!!busy || space < 300} onClick={create}>{busy ?? (wallet ? "Create game" : "Connect wallet to host")}</button>
          {error && <p className="error">{error}</p>}
        </section>
      </div>
      <p className="muted center fine">Real money on a public blockchain (currently {chain.net.tee ? "devnet, so test coins" : "a local network"}). Only play what you can afford to lose.</p>
    </>
  );
}
