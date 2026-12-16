import { Keypair, PublicKey } from "@solana/web3.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Chain,
  CreateOpts,
  GUESS_COOLDOWN_MS,
  MAX_SEATS,
  NETS,
  Net,
  SeatState,
  Status,
  STATUS_NAMES,
  VaultState,
  WalletSigner,
  chainNow,
  feeFor,
  isFinal,
  orderedHistory,
  seatPda,
} from "./chain";
import { connectPhantom, devWallet, hasPhantom, loadSetupKey, newSetupKey, saveSetupKey, sessionKey } from "./wallet";

const LAMPORTS = 1_000_000_000;
const net: Net = new URLSearchParams(location.search).get("net") === "local" ? "local" : "devnet";
const DEV = new URLSearchParams(location.search).has("dev");
const chain = new Chain(NETS[net]);

const sol = (lamports: number | { toString(): string }) => (Number(lamports.toString()) / LAMPORTS).toFixed(3);
const short = (k: PublicKey | string) => {
  const s = k.toString();
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
};
const PALETTE = ["#ef4444", "#f97316", "#eab308", "#84cc16", "#22c55e", "#14b8a6", "#06b6d4", "#3b82f6", "#6366f1", "#8b5cf6", "#d946ef", "#ec4899", "#f43f5e", "#a8a29e", "#fafaf9", "#78716c"];

/** A vault link: #/v/<address>. */
function useRoute(): [string | null, (v: string | null) => void] {
  const read = () => /^#\/v\/(\w+)/.exec(location.hash)?.[1] ?? null;
  const [r, setR] = useState(read);
  useEffect(() => {
    const on = () => setR(read());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return [r, (v) => (location.hash = v ? `#/v/${v}` : "#/")];
}

function useNow(ms = 250) {
  const [t, setT] = useState(chainNow());
  useEffect(() => {
    const id = setInterval(() => setT(chainNow()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return t;
}

function Peg({ n, size = 28 }: { n: number; size?: number }) {
  return (
    <span className="peg" style={{ background: PALETTE[n % PALETTE.length], width: size, height: size }} title={`symbol ${n}`}>
      {n}
    </span>
  );
}

function Feedback({ black, white }: { black: number; white: number }) {
  return (
    <span className="feedback" title={`${black} right place, ${white} right symbol elsewhere`}>
      {Array.from({ length: black }, (_, i) => (
        <i key={`b${i}`} className="dot black" />
      ))}
      {Array.from({ length: white }, (_, i) => (
        <i key={`w${i}`} className="dot white" />
      ))}
      {black + white === 0 && <em>nothing</em>}
    </span>
  );
}

export default function App() {
  const [wallet, setWallet] = useState<WalletSigner | null>(null);
  const [route, go] = useRoute();
  const [error, setError] = useState<string | null>(null);

  const connect = async (dev: boolean) => {
    try {
      setWallet(dev ? await devWallet(chain) : await connectPhantom());
      setError(null);
    } catch (e) {
      setError(chain.describeError(e));
    }
  };

  return (
    <div className="app">
      <header>
        <a href="#/" className="brand">
          VAULT<span>HEIST</span>
        </a>
        <span className="net">{net}</span>
        <span className="spacer" />
        {wallet ? (
          <code className="who">{short(wallet.publicKey)}</code>
        ) : (
          <>
            <button onClick={() => connect(false)}>{hasPhantom() ? "Connect Phantom" : "Phantom not found"}</button>
            {DEV && <button className="ghost" onClick={() => connect(true)}>Dev wallet</button>}
          </>
        )}
      </header>
      {error && <p className="error">{error}</p>}
      <main>
        {route ? (
          (() => {
            try {
              return <VaultView key={route} wallet={wallet} vault={new PublicKey(route)} />;
            } catch {
              return <p className="error">That is not a valid vault address. <a href="#/">Back</a></p>;
            }
          })()
        ) : (
          <Home wallet={wallet} open={(v) => go(v)} />
        )}
      </main>
    </div>
  );
}

// -------------------------------------------------------------------- home

function Home({ wallet, open }: { wallet: WalletSigner | null; open: (vault: string) => void }) {
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [f, setF] = useState({ seed: "0.5", fee: "0.01", step: "0.002", codeLen: 4, symbols: 6, minutes: 30, creatorPct: 10, consolationPct: 30 });

  const create = async () => {
    if (!wallet) return setError("Connect a wallet first");
    setBusy("Creating the vault and handing it to the rollup…");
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
    try {
      const { vault } = await chain.createVault(wallet, setup, o, (v) => saveSetupKey(v, setup));
      open(vault.toBase58());
    } catch (e) {
      setError(chain.describeError(e));
    } finally {
      setBusy(null);
    }
  };

  const space = f.symbols ** f.codeLen;
  return (
    <div className="grid2">
      <section className="card">
        <h2>Crack a vault</h2>
        <p className="muted">Paste a vault address or open a shared link. Every guess costs real money; the first exact match takes the pot.</p>
        <input placeholder="Vault address" value={address} onChange={(e) => setAddress(e.target.value.trim())} />
        <button disabled={!address} onClick={() => open(address)}>Open vault</button>
      </section>
      <section className="card">
        <h2>Lock a vault</h2>
        <p className="muted">You stake the seed. A VRF picks the code inside the TEE: you never see it either.</p>
        <div className="form">
          <label>Seed (SOL)<input value={f.seed} onChange={(e) => setF({ ...f, seed: e.target.value })} /></label>
          <label>First guess (SOL)<input value={f.fee} onChange={(e) => setF({ ...f, fee: e.target.value })} /></label>
          <label>Each guess costs more by (SOL)<input value={f.step} onChange={(e) => setF({ ...f, step: e.target.value })} /></label>
          <label>Code length<input type="number" min={3} max={8} value={f.codeLen} onChange={(e) => setF({ ...f, codeLen: +e.target.value })} /></label>
          <label>Symbols<input type="number" min={4} max={16} value={f.symbols} onChange={(e) => setF({ ...f, symbols: +e.target.value })} /></label>
          <label>Minutes open<input type="number" min={1} max={1440} value={f.minutes} onChange={(e) => setF({ ...f, minutes: +e.target.value })} /></label>
          <label>Your cut if cracked (%)<input type="number" min={0} max={30} value={f.creatorPct} onChange={(e) => setF({ ...f, creatorPct: +e.target.value })} /></label>
          <label>Closest player if not (%)<input type="number" min={0} max={50} value={f.consolationPct} onChange={(e) => setF({ ...f, consolationPct: +e.target.value })} /></label>
        </div>
        <p className="muted">{space.toLocaleString()} possible codes{space < 1000 ? " — too easy, the program will refuse it" : ""}.</p>
        <button disabled={!!busy || space < 1000} onClick={create}>{busy ?? "Create vault"}</button>
        {error && <p className="error">{error}</p>}
      </section>
    </div>
  );
}

// -------------------------------------------------------------------- vault

function VaultView({ wallet, vault }: { wallet: WalletSigner | null; vault: PublicKey }) {
  const [v, setV] = useState<VaultState | null>(null);
  /** The vault is still delegated: `revealed` is only filled once end_vault lands it on base. */
  const [onEr, setOnEr] = useState(true);
  const [seat, setSeat] = useState<SeatState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<number[]>([]);
  const [deposit, setDeposit] = useState("0.1");
  const lastGuessAt = useRef(0);
  const now = useNow();

  const session: Keypair | null = useMemo(() => (wallet ? sessionKey(vault, wallet.publicKey) : null), [vault, wallet]);
  const isCreator = !!wallet && !!v && v.creator.equals(wallet.publicKey);

  const refresh = useCallback(async () => {
    const found = await chain.fetchVault(vault).catch(() => null);
    if (found) {
      setV(found.state);
      setOnEr(found.onEr);
    }
    if (wallet && session) setSeat(await chain.fetchSeat(vault, wallet.publicKey, session).catch(() => null));
  }, [vault, wallet, session]);

  useEffect(() => {
    void chain.syncClock().catch(() => {});
    void refresh();
    const id = setInterval(() => void refresh(), 1500);
    return () => clearInterval(id);
  }, [refresh]);

  // Anyone seated (or the creator) closes the clock: the program ignores calls that are not due.
  const expired = !!v && v.status === Status.Active && now >= Number(v.expiresAt.toString());
  useEffect(() => {
    if (expired && session && (seat?.registered || isCreator)) void chain.expire(session, vault).catch(() => {});
  }, [expired, session, seat?.registered, isCreator, vault]);

  const act = async (label: string, f: () => Promise<unknown>) => {
    setBusy(label);
    setError(null);
    try {
      await f();
      await refresh();
    } catch (e) {
      setError(chain.describeError(e));
    } finally {
      setBusy(null);
    }
  };

  if (!v) return <p className="muted">Loading vault {short(vault)}…</p>;

  const left = Math.max(0, Number(v.expiresAt.toString()) - now);
  const mine = seat && v.seats.slice(0, v.seatCount).some((s) => s.equals(seatPda(vault, wallet!.publicKey)));
  const fee = feeFor(v, seat?.guesses ?? 0);
  const credit = seat ? Number(seat.deposited.toString()) - Number(seat.spent.toString()) : 0;
  const final = isFinal(v.status);
  const code = v.revealed.slice(0, v.codeLen);

  const join = () =>
    act("Taking your seat…", () => chain.joinVault(wallet!, session!, vault, Math.round(Number(deposit) * LAMPORTS)));
  const submit = () =>
    act("Guessing…", async () => {
      lastGuessAt.current = Date.now();
      await chain.guess(session!, vault, wallet!.publicKey, draft);
      setDraft([]);
    });
  const settle = () =>
    act("Ending the heist and paying out…", async () => {
      if (v.status !== Status.Setup && !expired) {
        /* already final */
      }
      await chain.endVault(session!, vault, v);
      const landed = await chain.waitForBaseFinal(vault);
      await chain.settleVault(wallet!, vault, landed);
    });
  const resume = () =>
    act("Resuming setup…", async () => {
      const setup = loadSetupKey(vault);
      if (!setup) throw new Error("This browser does not hold the setup key for this vault");
      await chain.resumeOpen(setup, vault);
    });

  return (
    <div className="vault">
      <section className="card hero">
        <div className="row">
          <span className={`badge s${v.status}`}>{expired ? "Time up" : STATUS_NAMES[v.status]}</span>
          <code>{short(vault)}</code>
          <button className="ghost" onClick={() => navigator.clipboard?.writeText(location.href)}>Copy link</button>
        </div>
        <div className="pot">
          <div className="amount">{sol(Number(v.seedLamports.toString()) + Number(v.fees.toString()))}<small> SOL</small></div>
          <div className="muted">pot · seed {sol(v.seedLamports)} + fees {sol(v.fees)}</div>
        </div>
        <div className="stats">
          <div><b>{v.guesses}</b><span>guesses</span></div>
          <div><b>{v.status === Status.Active ? `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, "0")}` : "—"}</b><span>left</span></div>
          <div>
            <b>{v.bestBlack}/{v.codeLen}</b>
            <span>closest{v.guesses > 0 ? ` · ${short(v.bestBy)}` : ""}</span>
          </div>
          <div><b>{v.seatCount}/{MAX_SEATS}</b><span>crew</span></div>
        </div>
        <p className="muted">
          {v.codeLen} symbols from {v.symbols} · first guess {sol(v.guessFee)} SOL, +{sol(v.feeStep)} each after · cracker keeps the pot less{" "}
          {v.creatorBps / 100}% of fees
        </p>
      </section>

      {v.status === Status.Setup && (
        <section className="card">
          <p>The vault is opening: the rollup is asking the VRF for a code nobody will ever see.</p>
          {isCreator && !v.vrfRequested && <button onClick={resume} disabled={!!busy}>{busy ?? "Resume setup"}</button>}
        </section>
      )}

      {final && (
        <section className="card">
          <h3>{v.status === Status.Cracked ? `Cracked by ${short(v.winner)}` : v.status === Status.Expired ? "Nobody cracked it" : "Called off"}</h3>
          {v.status !== Status.Aborted && !onEr && (
            <div className="code">{code.map((n, i) => <Peg key={i} n={n} size={36} />)}</div>
          )}
          {v.status !== Status.Aborted && onEr && <p className="muted">The code is revealed when the vault is paid out.</p>}
          {!v.settled && (isCreator || mine) && wallet && (
            <button onClick={settle} disabled={!!busy}>{busy ?? "Pay out"}</button>
          )}
          {v.settled && <p className="muted">Settled on-chain.</p>}
        </section>
      )}

      {!final && v.status === Status.Active && wallet && !mine && (
        <section className="card">
          <h3>Join the crew</h3>
          <p className="muted">Prepay guess credit. What you do not spend comes back when the vault ends.</p>
          <label>Credit (SOL)<input value={deposit} onChange={(e) => setDeposit(e.target.value)} /></label>
          <button onClick={join} disabled={!!busy || v.seatCount >= MAX_SEATS}>{busy ?? (v.seatCount >= MAX_SEATS ? "Crew is full" : "Take a seat")}</button>
        </section>
      )}

      {!final && v.status === Status.Active && mine && seat && (
        <section className="card">
          <h3>Your guess</h3>
          <div className="code">
            {Array.from({ length: v.codeLen }, (_, i) =>
              draft[i] !== undefined ? (
                <button key={i} className="slot filled" onClick={() => setDraft(draft.filter((_, j) => j !== i))}><Peg n={draft[i]} size={36} /></button>
              ) : (
                <span key={i} className="slot" />
              ),
            )}
          </div>
          <div className="palette">
            {Array.from({ length: v.symbols }, (_, n) => (
              <button key={n} className="palette-peg" disabled={draft.length >= v.codeLen} onClick={() => setDraft([...draft, n])}>
                <Peg n={n} size={34} />
              </button>
            ))}
          </div>
          <button onClick={submit} disabled={!!busy || draft.length !== v.codeLen || credit < Number(fee.toString()) || Date.now() - lastGuessAt.current < GUESS_COOLDOWN_MS}>
            {busy ?? `Guess · ${sol(fee)} SOL`}
          </button>
          <p className="muted">Credit left {sol(credit)} SOL · {seat.guesses} guesses made</p>
          <h4>Only you can read this</h4>
          <ul className="history">
            {orderedHistory(seat).map((h, i) => (
              <li key={i}>
                <span className="n">#{i + 1}</span>
                <span className="code">{h.guess.slice(0, v.codeLen).map((n, j) => <Peg key={j} n={n} size={22} />)}</span>
                <Feedback black={h.black} white={h.white} />
              </li>
            )).reverse()}
          </ul>
        </section>
      )}

      {!wallet && <p className="muted">Connect a wallet to join this heist.</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
