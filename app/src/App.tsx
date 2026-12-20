import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  GUESS_COOLDOWN_MS,
  MAX_SEATS,
  PROGRAM_ID,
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
import { useWallet } from "@solana/wallet-adapter-react";
import { Board, MusicButton, type Hist } from "./Board";
import { ConnectProvider, ConnectSheet, useConnectSheet } from "./connect";
import { DRINKS } from "./drinks";
import { DEV, LAMPORTS, chain, codeSpace, fmtTime, net, short, sol } from "./env";
import { armMusic } from "./feel";
import { Home } from "./Home";
import { HowToPlay } from "./How";
import { Confetti, CopyButton, EnclaveBadge } from "./ui";
import { devWallet, loadSetupKey, sessionKey } from "./wallet";

/** How long the host has to press "Reveal & pay out" before their page does it for them, and when a player's page steps in. */
const AUTO_HOST_MS = 5_000;
const AUTO_PLAYER_MS = 7_000;

/** The slice of a Wallet Standard wallet that we call directly (see the signer in App). */
type StdWallet = {
  accounts: readonly { address: string; chains: readonly string[] }[];
  features: Record<
    string,
    | {
        signTransaction(input: { account: unknown; chain: string; transaction: Uint8Array }): Promise<readonly { signedTransaction: Uint8Array }[]>;
      }
    | undefined
  >;
};

/** Routes: #/v/<address> is a vault, #/how is the rules page, anything else is home. */
function useRoute(): [string | null, "how" | "practice" | null, (v: string | null) => void] {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => {
      setHash(location.hash);
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return [
    /^#\/v\/(\w+)/.exec(hash)?.[1] ?? null,
    (/^#\/(how|practice)$/.exec(hash)?.[1] as "how" | "practice" | undefined) ?? null,
    (v) => (location.hash = v ? `#/v/${v}` : "#/"),
  ];
}


function useNow(ms = 250) {
  const [t, setT] = useState(chainNow());
  useEffect(() => {
    const id = setInterval(() => setT(chainNow()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return t;
}


export default function App() {
  const adapter = useWallet();
  const [dev, setDev] = useState<WalletSigner | null>(null);
  const [route, page, go] = useRoute();
  const [error, setError] = useState<string | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [sheet, setSheet] = useState(false);

  // The chain code wants a plain { publicKey, signTransaction }. Keep that object's identity tied to the
  // address so effects that depend on `wallet` do not re-run on every render.
  const signRef = useRef(adapter.signTransaction);
  signRef.current = adapter.signTransaction;
  const walletRef = useRef(adapter.wallet);
  walletRef.current = adapter.wallet;
  const adapterKey = adapter.publicKey?.toBase58() ?? null;
  const adapterSigner = useMemo<WalletSigner | null>(
    () =>
      adapter.publicKey
        ? {
            publicKey: adapter.publicKey,
            signTransaction: async (tx) => {
              // The adapter's own signTransaction never says which network the transaction is for, so the
              // wallet falls back to the network selected inside it. Phantom is on mainnet by default, where
              // our devnet blockhash does not exist: "blockhash invalid / cannot be validated". Call the
              // wallet's Wallet Standard signer directly and name the chain.
              const std = (walletRef.current?.adapter as { wallet?: StdWallet } | undefined)?.wallet;
              const feature = std?.features["solana:signTransaction"];
              const account = std?.accounts.find((a) => a.address === adapterKey);
              const chainId = net === "devnet" ? "solana:devnet" : "solana:localnet";
              if (feature && account && account.chains.includes(chainId)) {
                const [out] = await feature.signTransaction({
                  account,
                  chain: chainId,
                  transaction: new Uint8Array(tx.serialize({ requireAllSignatures: false, verifySignatures: false })),
                });
                return Transaction.from(out.signedTransaction);
              }
              const sign = signRef.current;
              if (!sign) throw new Error("This wallet cannot sign transactions. Try another wallet.");
              return sign(tx);
            },
          }
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [adapterKey],
  );
  const wallet = dev ?? adapterSigner;
  const connectUi = useMemo(() => ({ open: () => setSheet(true) }), []);

  useEffect(() => armMusic(), []);
  useEffect(() => {
    const on = (e: Event) => setError((e as CustomEvent<string>).detail);
    window.addEventListener("vh:walleterror", on);
    return () => window.removeEventListener("vh:walleterror", on);
  }, []);
  useEffect(() => {
    if (wallet) setError(null);
  }, [wallet]);

  // Show the wallet's SOL so an empty wallet is obvious before a transaction fails.
  useEffect(() => {
    if (!wallet) return setBalance(null);
    let alive = true;
    const tick = () => chain.base.getBalance(wallet.publicKey).then((b) => alive && setBalance(b), () => {});
    void tick();
    const id = setInterval(tick, 5000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [wallet]);

  const connectDev = async () => {
    try {
      setDev(await devWallet(chain));
      setError(null);
    } catch (e) {
      setError(chain.describeError(e));
    }
  };
  const disconnect = async () => {
    setDev(null);
    await adapter.disconnect().catch(() => {});
  };

  return (
    <ConnectProvider value={connectUi}>
    <div className="app">
      <header className="topbar">
        <a href="#/" className="brand">
          <img src="/logo-512.png" alt="" width="36" height="36" />
          <b>Crack<span>pot</span></b>
        </a>
        <span className="net">{net === "devnet" ? "test coins" : net}</span>
        <a href="#/practice" className={`navlink${page === "practice" ? " on" : ""}`}>Play free</a>
        <a href="#/how" className={`navlink${page === "how" ? " on" : ""}`}>How to play</a>
        <span className="spacer" />
        {wallet ? (
          <>
            {balance !== null && <span className={`bal${balance < 0.05 * LAMPORTS ? " low" : ""}`}>{sol(balance)} SOL</span>}
            <button className="who" onClick={() => setSheet(true)} title="Your wallet">{short(wallet.publicKey)}</button>
          </>
        ) : (
          <button onClick={() => setSheet(true)} disabled={adapter.connecting}>{adapter.connecting ? "Connecting…" : "Connect wallet"}</button>
        )}
      </header>
      <MusicButton />
      <nav className="mnav" aria-label="Pages">
        <a href="#/practice" className={`navlink${page === "practice" ? " on" : ""}`}>Play free</a>
        <a href="#/how" className={`navlink${page === "how" ? " on" : ""}`}>How to play</a>
      </nav>
      <ConnectSheet
        open={sheet}
        onClose={() => setSheet(false)}
        devAvailable={DEV}
        devActive={!!dev}
        onDev={connectDev}
        onDisconnect={disconnect}
        address={wallet ? wallet.publicKey.toBase58() : null}
        onCopy={() => void navigator.clipboard?.writeText(wallet!.publicKey.toBase58()).catch(() => {})}
      />
      {error && <p className="error">{error}</p>}
      {wallet && balance !== null && balance < 0.05 * LAMPORTS && (
        <div className="notice">
          <span>
            Your wallet has {sol(balance)} SOL on {net}, not enough to play. {net === "devnet" ? "Devnet SOL is free: copy your address and paste it at faucet.solana.com." : "Airdrop some SOL to it."}
          </span>
          <CopyButton text={() => wallet.publicKey.toBase58()} label="Copy wallet address" />
        </div>
      )}
      <main>
        {page === "how" ? (
          <HowToPlay />
        ) : page === "practice" ? (
          <Practice />
        ) : route ? (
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
    </ConnectProvider>
  );
}

/** Same board, random local code, no wallet and no money: learn the game before paying for guesses. */
function Practice() {
  const LEN = 4;
  const KINDS = DRINKS.length;
  // Same rule as a live game: every drink in the code is different (a random shuffle, first LEN picked).
  const fresh = () => {
    const pool = Array.from({ length: KINDS }, (_, i) => i);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, LEN);
  };
  const [secret, setSecret] = useState(fresh);
  const [draft, setDraft] = useState<number[]>([]);
  const [history, setHistory] = useState<Hist>([]);
  const [gaveUp, setGaveUp] = useState(false);
  // Suspense: the last guess lands, a beat passes, the curtain rolls aside, then the result card appears.
  const [curtainUp, setCurtainUp] = useState(false);
  const [card, setCard] = useState(false);
  const v = useMemo(() => ({ codeLen: LEN, symbols: KINDS }) as unknown as VaultState, [LEN, KINDS]);

  const score = (g: number[]) => {
    let black = 0;
    const s = new Array(KINDS).fill(0);
    const q = new Array(KINDS).fill(0);
    g.forEach((x, i) => (x === secret[i] ? black++ : (s[secret[i]]++, q[x]++)));
    return { black, white: s.reduce((a, c, i) => a + Math.min(c, q[i]), 0) };
  };
  const guess = () => {
    const { black, white } = score(draft);
    setHistory([...history, { guess: [...draft], black, white } as Hist[number]]);
    setDraft([]);
  };
  const won = history.length > 0 && history[history.length - 1].black === LEN;
  const over = won || gaveUp;
  const again = () => {
    setSecret(fresh());
    setHistory([]);
    setDraft([]);
    setGaveUp(false);
  };

  useEffect(() => {
    if (!over) {
      setCurtainUp(false);
      setCard(false);
      return;
    }
    const a = setTimeout(() => setCurtainUp(true), won ? 650 : 100);
    const b = setTimeout(() => setCard(true), won ? 2300 : 1500);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, [over, won]);

  const n = history.length;
  const end = over ? (
    card ? (
      <div className={`endcard${won ? " won" : ""}`}>
        {won && <Confetti />}
        <h2>{won ? `Cracked in ${n} ${n === 1 ? "guess" : "guesses"}!` : "That was the code"}</h2>
        <p className="muted">
          {!won
            ? "Not every code falls. Open with guesses that test different drinks."
            : n <= 5
              ? "That is real safe-cracker speed."
              : n <= 8
                ? "Solid. In a real game fewer guesses means less spent."
                : "You got there. In a real game every extra guess costs more, so test different drinks early."}
        </p>
        <button className="go" onClick={again}>Play again</button>
        <p className="muted">Ready for a prize? <a className="inline" href="#/">Join or host a real game</a></p>
      </div>
    ) : (
      <p className="suspense" aria-live="polite">{won ? "Lock cracked…" : "Opening the curtain…"}</p>
    )
  ) : undefined;

  return (
    <div className="vault">
      <header className="scoreboard">
        <span className="badge s1">Practice</span>
        <div className="sb-pot"><small>Prize</small><b>Free<i> play</i></b></div>
        <div className="sb-stats">
          <div><b>{n}</b><span>guesses</span></div>
          <div><b>{LEN}</b><span>slots</span></div>
          <div><b>{KINDS}</b><span>kinds</span></div>
        </div>
      </header>
      <Board v={v} draft={draft} setDraft={setDraft} history={history} credit={1} fee={0} guessesLeft={99} busy={null} ready onGuess={guess} free end={end} reveal={curtainUp ? secret : null} />
      {!over && (
        <p className="muted center">
          Nothing here costs money.{" "}
          <button className="linklike" onClick={again}>New code</button> · <button className="linklike" onClick={() => setGaveUp(true)}>Give up and reveal</button>
        </p>
      )}
    </div>
  );
}

/** Who got what once a game is paid out, worked out with the same rules the program pays by. */
function PayoutTable({ v, wallet }: { v: VaultState; wallet: WalletSigner | null }) {
  const seed = Number(v.seedLamports.toString());
  const fees = Number(v.fees.toString());
  const cut = Math.floor((fees * v.creatorBps) / 10_000);
  const consolation = Math.floor((fees * v.consolationBps) / 10_000);
  const hasClosest = v.guesses > 0 && v.bestBlack > 0;
  const rows: { role: string; who: PublicKey; lamports: number }[] = [];
  if (v.status === Status.Cracked) {
    rows.push({ role: "Winner", who: v.winner, lamports: seed + fees - cut }, { role: "Host", who: v.creator, lamports: cut });
  } else if (v.status === Status.Expired) {
    if (hasClosest) rows.push({ role: "Closest player", who: v.bestBy, lamports: consolation });
    rows.push({ role: "Host", who: v.creator, lamports: seed + fees - (hasClosest ? consolation : 0) });
  } else {
    rows.push({ role: "Host", who: v.creator, lamports: seed });
  }
  return (
    <div className="payouts">
      {rows.map((r) => (
        <div key={r.role}>
          <span>{r.role}</span>
          <a href={chain.explorer("address", r.who.toBase58())} target="_blank" rel="noreferrer">
            {wallet?.publicKey.equals(r.who) ? "You" : short(r.who)} ↗
          </a>
          <b>{sol(r.lamports)} SOL</b>
        </div>
      ))}
    </div>
  );
}

function VaultView({ wallet, vault }: { wallet: WalletSigner | null; vault: PublicKey }) {
  const [v, setV] = useState<VaultState | null>(null);
  /** The payout transaction, for the explorer link. */
  const [settleSig, setSettleSig] = useState<string | null>(null);
  /** The vault is still delegated: `revealed` is only filled once end_vault lands it on base. */
  const [onEr, setOnEr] = useState(true);
  const [seat, setSeat] = useState<SeatState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<number[]>([]);
  const [deposit, setDeposit] = useState<string | null>(null);
  const lastGuessAt = useRef(0);
  const now = useNow();
  const connectUi = useConnectSheet();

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

  // A game that was paid out earlier (or by someone else): find its payout transaction for the explorer link.
  const paidOut = !!v?.settled;
  useEffect(() => {
    if (paidOut && !settleSig) void chain.settlementSignature(vault).then(setSettleSig, () => {});
  }, [paidOut, settleSig, vault]);

  // Anyone seated (or the creator) closes the clock: the program ignores calls that are not due. The same
  // call also calls off a lobby the host never started, so nobody's money waits on a vanished host.
  const expired = !!v && v.status === Status.Active && now >= Number(v.expiresAt.toString());
  const lobbyOver = !!v && v.status === Status.Lobby && now >= Number(v.expiresAt.toString());
  useEffect(() => {
    if ((expired || lobbyOver) && session && (seat?.registered || isCreator)) void chain.expire(session, vault).catch(() => {});
  }, [expired, lobbyOver, session, seat?.registered, isCreator, vault]);
  const [sureCancel, setSureCancel] = useState(false);

  // Reveal and payout belong to the host. If the host does not press the button within AUTO_HOST_MS of the
  // game ending, their page runs it by itself; a seated player's page steps in AUTO_PLAYER_MS after the end
  // if the host is away. The program lets anyone call both steps, so this is only about who goes first.
  const finalSeen = useRef<number | null>(null);
  const autoTried = useRef(false);
  const settleRef = useRef<() => void>(() => {});
  const isOver = !!v && isFinal(v.status) && !v.settled;
  useEffect(() => {
    if (isOver) finalSeen.current ??= Date.now();
    else {
      finalSeen.current = null;
      autoTried.current = false;
    }
  }, [isOver]);
  const involved = isCreator || !!seat?.registered;
  useEffect(() => {
    if (!isOver || !wallet || !session || !involved || busy || autoTried.current) return;
    const delay = isCreator ? AUTO_HOST_MS : AUTO_PLAYER_MS;
    const wait = Math.max(0, delay - (Date.now() - (finalSeen.current ?? Date.now())));
    const id = setTimeout(() => {
      autoTried.current = true;
      settleRef.current();
    }, wait);
    return () => clearTimeout(id);
  }, [isOver, wallet, session, involved, busy, isCreator]);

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

  if (!v) return <p className="muted center">Finding the game {short(vault)}…</p>;

  const left = Math.max(0, Number(v.expiresAt.toString()) - now);
  const mine = !!seat && v.seats.slice(0, v.seatCount).some((s) => s.equals(seatPda(vault, wallet!.publicKey)));
  const fee = Number(feeFor(v, seat?.guesses ?? 0).toString());
  const credit = seat ? Number(seat.deposited.toString()) - Number(seat.spent.toString()) : 0;
  const history = seat ? orderedHistory(seat) : [];
  const final = isFinal(v.status);
  const code = v.revealed.slice(0, v.codeLen);
  const pot = sol(Number(v.seedLamports.toString()) + Number(v.fees.toString()));
  const iWon = v.status === Status.Cracked && !!wallet && v.winner.equals(wallet.publicKey);

  // How many more guesses the remaining credit pays for (fees rise with every guess).
  let guessesLeft = 0;
  for (let c = credit, g = seat?.guesses ?? 0; guessesLeft < 200; g++) {
    const f = Number(feeFor(v, g).toString());
    if (c < f) break;
    c -= f;
    guessesLeft++;
  }

  // Joining: presets in guesses, so nobody runs dry after two tries.
  const costOf = (n: number) => Math.ceil((n * Number(v.guessFee.toString()) + Number(v.feeStep.toString()) * ((n * (n - 1)) / 2)) / 1e6) / 1e3;
  const presets = [5, 8, 12].map((n) => ({ n, sol: costOf(n) }));
  const dep = deposit ?? String(presets[1].sol);

  const join = () => act("Joining the game…", () => chain.joinVault(wallet!, session!, vault, Math.round(Number(dep) * LAMPORTS)));
  const submit = () =>
    act("Guessing…", async () => {
      lastGuessAt.current = Date.now();
      await chain.guess(session!, vault, wallet!.publicKey, draft);
      setDraft([]);
    });
  // Who signs the base-layer payout: the host's setup key (funded at creation, same browser) or this
  // seat's session key when it holds enough for the network fee, so the automatic run needs no wallet
  // pop-up. Otherwise the connected wallet (it will ask).
  const pickPayer = async (): Promise<WalletSigner> => {
    const keys = [isCreator ? loadSetupKey(vault) : null, session].filter((k): k is Keypair => !!k);
    for (const kp of keys) {
      if ((await chain.base.getBalance(kp.publicKey).catch(() => 0)) >= 20_000) {
        return { publicKey: kp.publicKey, signTransaction: async (tx) => (tx.partialSign(kp), tx) };
      }
    }
    return wallet!;
  };
  const settle = () =>
    act("Revealing the code and paying out…", async () => {
      try {
        await chain.endVault(session!, vault, v);
      } catch (e) {
        // Another page may have got there first: that is fine once the vault is off the rollup.
        const now = await chain.fetchVault(vault).catch(() => null);
        if (!now || now.onEr) throw e;
      }
      const landed = await chain.waitForBaseFinal(vault);
      if (landed.settled) return;
      setSettleSig(await chain.settleVault(await pickPayer(), vault, landed));
      // Hand the host's leftover setup funds back to their wallet (best effort).
      const setup = isCreator ? loadSetupKey(vault) : null;
      if (setup) void chain.sweepSession(setup, wallet!.publicKey).catch(() => {});
    });
  settleRef.current = settle;
  const autoLeft = (ms: number) => Math.max(0, Math.ceil((ms - (Date.now() - (finalSeen.current ?? Date.now()))) / 1000));
  const resume = () =>
    act("Resuming setup…", async () => {
      const setup = loadSetupKey(vault);
      if (!setup) throw new Error("This browser does not hold the setup key for this vault");
      await chain.resumeOpen(setup, vault);
    });
  // Start and Cancel belong to the host: the creator's wallet signs them (one approval each).
  const start = () => act("Starting the game…", () => chain.startGame(session!, vault, wallet!));
  const callOff = () =>
    act("Calling the game off…", async () => {
      await chain.abortGame(session!, vault, wallet!);
      setSureCancel(false);
    });
  const mins = Math.max(1, Math.round(v.durationSecs / 60));

  // What replaces the Guess button while you cannot guess yet. The board itself stays fully visible.
  let gate: ReactNode = undefined;
  if (v.status === Status.Setup) {
    gate = (
      <div className="gate">
        <b>Hiding the secret code…</b>
        <span className="muted">The game is picking a code nobody will ever see, not even the host. A few seconds.</span>
        {isCreator && !v.vrfRequested && <button onClick={resume} disabled={!!busy}>{busy ?? "Resume setup"}</button>}
      </div>
    );
  } else if (v.status === Status.Lobby && mine) {
    gate = (
      <div className="gate">
        <b>You are in. Waiting for the host to start.</b>
        <span className="muted">
          {isCreator
            ? "Press Start above once your friends have joined."
            : `The ${mins}-minute clock has not started and nothing is charged while you wait. You will be able to guess the moment the host starts.`}
        </span>
      </div>
    );
  } else if ((v.status === Status.Active || v.status === Status.Lobby) && !mine) {
    gate = !wallet ? (
      <div className="gate">
        <b>Connect a wallet to play for the pot</b>
        <span className="muted">Your wallet pays for guesses and receives any winnings. New here? Try it free first.</span>
        <button className="go" onClick={connectUi.open}>Connect wallet</button>
        <a className="inline" href="#/practice">Play a free practice round</a>
      </div>
    ) : (
      <div className="gate">
        <b>Buy a pack of guesses to join</b>
        <span className="muted">
          {v.status === Status.Lobby && `The ${mins}-minute clock starts when the host presses Start, so you have time to get in. `}
          Each guess costs a bit more than the last. Pick enough now, as it cannot be topped up. Whatever you do not spend comes back when the game ends{v.status === Status.Lobby ? ", and all of it comes back if the game is called off" : ""}.
        </span>
        <div className="chips">
          {presets.map((p) => (
            <button key={p.n} className={`chipbtn${dep === String(p.sol) ? " on" : ""}`} onClick={() => setDeposit(String(p.sol))}>
              {p.n} guesses <small>{p.sol} SOL</small>
            </button>
          ))}
        </div>
        <label>Credit (SOL)<input value={dep} inputMode="decimal" onChange={(e) => setDeposit(e.target.value)} /></label>
        <button className="go" onClick={join} disabled={!!busy || v.seatCount >= MAX_SEATS}>{busy ?? (v.seatCount >= MAX_SEATS ? "Game is full" : "Join the game")}</button>
      </div>
    );
  }

  const outOfCredit = (
    <div className="broke">
      <h3>Out of credit</h3>
      <p>
        Your next guess costs <b>{sol(fee)} SOL</b> and you have <b>{sol(credit)}</b> left. Credit cannot be topped up once you have a seat.
      </p>
      <p>
        The code stays hidden while the game is live. When someone cracks it or the clock hits 0:00 ({fmtTime(left)} from now), come back here to see the answer and get any leftover credit back.
      </p>
      <p className="muted">Other players can still crack it before then. Next time, buy 8 or more guesses.</p>
    </div>
  );

  // Once the vault is over the board stays put. The curtain stays down until it is paid out, then rolls aside.
  const revealed = final && v.status !== Status.Aborted && !onEr;
  const end = final ? (
    <div className={`endcard${iWon ? " won" : ""}`}>
      {iWon && <Confetti />}
      <p className="kicker">{v.status === Status.Cracked ? "Cracked" : v.status === Status.Expired ? "Time is up" : "Game called off"}</p>
      {v.status === Status.Aborted && v.guesses === 0 && (
        <p className="muted">The game was called off before it started, by the host or because the lobby timed out. Nobody was charged for guesses: every player's credit and the host's prize go back to them when you press Collect.</p>
      )}
      <h2>{iWon ? "You cracked it!" : v.status === Status.Cracked ? `${short(v.winner)} cracked it` : v.status === Status.Expired ? "Nobody cracked it" : "Nothing was played"}</h2>
      {v.status !== Status.Aborted && onEr && (
        <p className="muted">The code is still behind the curtain. The host reveals it and pays out. {autoTried.current || busy ? "" : "If they do not, it starts by itself in a few seconds."}</p>
      )}
      {!v.settled && isCreator && wallet && (
        <>
          <button className="go" onClick={settle} disabled={!!busy}>{busy ?? (v.status === Status.Aborted ? "Collect" : "Reveal the code & pay out")}</button>
          {!busy && !autoTried.current && <p className="muted tiny">Press it now, or it runs by itself in {autoLeft(AUTO_HOST_MS)}s.</p>}
        </>
      )}
      {!v.settled && !isCreator && mine && wallet && (
        busy ? (
          <p className="muted"><b>{busy}</b></p>
        ) : autoTried.current ? (
          <button className="go" onClick={settle}>{v.status === Status.Aborted ? "Collect" : "Reveal the code & pay out"}</button>
        ) : (
          <p className="muted">Waiting for the host to reveal the code and pay out. If they are away it starts by itself in {autoLeft(AUTO_PLAYER_MS)}s.</p>
        )
      )}
      {!v.settled && isCreator && !wallet && <p className="muted">Connect your wallet to reveal the code and pay out.</p>}
      {v.settled && (
        <>
          <p className="muted">Paid out on Solana. Anyone can check it on the explorer. Unspent credit went back to each player.</p>
          <PayoutTable v={v} wallet={wallet} />
          <div className="proof">
            {settleSig ? (
              <a className="btn alt" href={chain.explorer("tx", settleSig)} target="_blank" rel="noreferrer">Payout transaction ↗</a>
            ) : (
              <span className="muted">Finding the payout transaction…</span>
            )}
            <a className="btn alt" href={chain.explorer("address", vault.toBase58())} target="_blank" rel="noreferrer">Game account ↗</a>
            <a className="btn alt" href={chain.explorer("address", PROGRAM_ID.toBase58())} target="_blank" rel="noreferrer">Program ↗</a>
          </div>
          <p className="muted tiny">Guesses ran privately inside the rollup, so the explorer shows the opening and the payout, not each guess.</p>
        </>
      )}
      <p className="muted">Want another go? <a className="inline" href="#/">Join or host a game</a></p>
    </div>
  ) : undefined;

  const urgent = v.status === Status.Active && left > 0 && left < 60;

  return (
    <div className="vault">
      <header className="scoreboard">
        <span className={`badge s${v.status}`}>{expired ? "Time up" : lobbyOver ? "Closing" : STATUS_NAMES[v.status]}</span>
        <div className="sb-pot">
          <small>Prize pot</small>
          <b key={pot} className="flash">{pot}<i> SOL</i></b>
        </div>
        <div className="sb-stats">
          <div className={urgent ? "urgent" : ""}>
            {v.status === Status.Lobby ? (
              <><b>{fmtTime(v.durationSecs)}</b><span>once started</span></>
            ) : (
              <><b>{v.status === Status.Active ? fmtTime(left) : "—"}</b><span>left</span></>
            )}
          </div>
          <div><b>{v.guesses}</b><span>guesses</span></div>
          <div title={v.guesses > 0 ? `Closest: ${short(v.bestBy)}` : ""}><b>{v.bestBlack}/{v.codeLen}</b><span>best match</span></div>
          <div><b>{v.seatCount}/{MAX_SEATS}</b><span>players</span></div>
        </div>
        <CopyButton text={() => location.href} label="Invite a friend" className="alt" />
      </header>
      {(v.status === Status.Active || v.status === Status.Lobby) && <EnclaveBadge className="block" />}

      {v.status === Status.Lobby && (
        <section className="lobby" aria-live="polite">
          <div className="lobby-head">
            <b>Lobby</b>
            <span>{v.seatCount} of {MAX_SEATS} players in</span>
          </div>
          {isCreator ? (
            <>
              <p>
                Send the invite link and let your friends join. The {mins}-minute clock does <b>not</b> run yet: it starts the moment you press Start.
              </p>
              {wallet && (
                <div className="lobby-actions">
                  <button className="go" onClick={start} disabled={!!busy || lobbyOver}>{busy ?? `Start the ${mins}-minute game`}</button>
                  {sureCancel ? (
                    <>
                      <button className="alt" onClick={callOff} disabled={!!busy}>Yes, call it off</button>
                      <button className="ghost" onClick={() => setSureCancel(false)} disabled={!!busy}>Keep waiting</button>
                    </>
                  ) : (
                    <button className="alt" onClick={() => setSureCancel(true)} disabled={!!busy}>Call it off</button>
                  )}
                </div>
              )}
              <p className="muted tiny">
                {lobbyOver
                  ? "The lobby timed out, so the game is being called off."
                  : `Calling it off, or leaving it unstarted for ${fmtTime(left)} more, refunds every player and returns your prize. Nobody is charged while the lobby is open.`}
              </p>
            </>
          ) : (
            <p>
              Waiting for the host to press Start. The {mins}-minute clock has not started, so there is no rush, and nothing is charged while you wait.
              {lobbyOver
                ? " The host did not start in time, so the game is being called off and credit goes back to every player."
                : ` If the host does not start within ${fmtTime(left)}, the game is called off and every player gets their credit back.`}
            </p>
          )}
        </section>
      )}

      <Board
        v={v}
        draft={draft}
        setDraft={setDraft}
        history={history}
        credit={credit}
        fee={fee}
        guessesLeft={guessesLeft}
        busy={busy}
        ready={Date.now() - lastGuessAt.current >= GUESS_COOLDOWN_MS}
        onGuess={submit}
        gate={gate}
        end={end}
        reveal={revealed ? code : null}
        outOfCredit={outOfCredit}
      />

      {error && <p className="error">{error}</p>}

      <details className="meta">
        <summary>Game details</summary>
        <p className="muted">
          <a className="inline" href={chain.explorer("address", vault.toBase58())} target="_blank" rel="noreferrer">{short(vault)} ↗</a> · {v.codeLen} slots, {v.symbols} kinds of drink ({codeSpace(v.symbols, v.codeLen).toLocaleString()} possible rows) · first guess {sol(v.guessFee)} SOL, +{sol(v.feeStep)} each after ·
          host keeps {v.creatorBps / 100}% of fees if it is cracked · <a className="inline" href="#/how">Read the rules</a>
        </p>
      </details>
    </div>
  );
}
