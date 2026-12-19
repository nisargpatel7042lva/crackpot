// The game board: past guesses, the reaction to the newest one, the shelf you build a guess on,
// the cooler you pick drinks from, the big Guess button, and the curtain over the secret.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { VaultState, orderedHistory } from "./chain";
import { drinkName, drinkSound } from "./drinks";
import { sol } from "./env";
import { click, isMusicOn, isMuted, lift, react, setMusicOn, setMuted, swoosh, thud } from "./feel";
import { Feedback, Legend, Peg, Reaction, heat } from "./ui";

export type Hist = ReturnType<typeof orderedHistory>;

// ------------------------------------------------------------------ first-timer coach

const COACHED = "vh:coached";
const wasCoached = () => {
  try {
    return localStorage.getItem(COACHED) === "1";
  } catch {
    return false;
  }
};
const setCoached = () => {
  try {
    localStorage.setItem(COACHED, "1");
  } catch {
    /* private mode: the coach simply shows again next visit */
  }
};

/** One line of advice that follows what the player is doing, until they have the hang of it. */
function Coach({ len, draft, history, free, gated, onDone }: { len: number; draft: number[]; history: Hist; free: boolean; gated: boolean; onDone: () => void }) {
  let text: ReactNode;
  if (history.length === 0) {
    if (gated && !free) {
      text = (
        <>
          New here? <a href="#/practice">Play a free practice round</a> first. It takes a minute.
        </>
      );
    } else if (draft.length === 0) text = <>👆 Tap a drink below to put it on the shelf.</>;
    else if (draft.length < len) text = <>Nice! {len - draft.length} more to go. Each drink is used once, tap one on the shelf to take it back.</>;
    else text = <>Ready? Press <b>Guess</b> to lock it in.</>;
  } else if (history.length < 3) {
    text = (
      <>
        Read the reaction above. <i className="dot black" /> right drink, right spot. <i className="dot white" /> right drink, wrong spot. Change your row and go again!
      </>
    );
  } else {
    return null;
  }
  return (
    <div className="coach" role="note">
      <span>{text}</span>
      <button className="ghost" onClick={onDone}>Got it</button>
    </div>
  );
}

// ------------------------------------------------------------------ pieces

/** The guess log: oldest first, newest at the bottom, like a Mastermind board. */
function HistoryRows({ history, len, size = 56 }: { history: Hist; len: number; size?: number }) {
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [history.length]);
  if (history.length === 0) return null;
  return (
    <ol className="rows" ref={ref}>
      {history.map((h, i) => {
        const t = heat(h.black, h.white, len);
        return (
          <li key={i} className={t.cls}>
            <span className="n">{i + 1}</span>
            <span className="code">
              {h.guess.slice(0, len).map((n, j) => (
                <Peg key={j} n={n} size={size} />
              ))}
            </span>
            <Feedback black={h.black} white={h.white} len={len} />
            <em className="heat">
              <span aria-hidden="true">{t.face}</span> {t.label}
            </em>
          </li>
        );
      })}
    </ol>
  );
}

/** The sealed answer. A velvet curtain hides the code until the game is over, then it rolls aside. */
function Curtain({ len, code }: { len: number; code: number[] | null }) {
  const open = !!code;
  // Loaded with the answer already public (a finished game): show it, do not replay the reveal.
  const startedOpen = useRef(open);
  const was = useRef(open);
  useEffect(() => {
    if (open && !was.current) swoosh();
    was.current = open;
  }, [open]);
  return (
    <div className={`curtain${open ? " open" : ""}${startedOpen.current && open ? " instant" : ""}`} role="img" aria-label={open ? "The secret code" : "The secret code, hidden behind a curtain"}>
      <div className="valance" />
      <div className="stage">
        {Array.from({ length: len }, (_, i) => (
          <span className="cslot" key={i} style={{ "--i": i } as CSSProperties}>
            {code && code[i] !== undefined && <Peg n={code[i]} size={70} />}
          </span>
        ))}
      </div>
      <i className="drape l" />
      <i className="drape r" />
      <span className="seal">{open ? "The secret code" : "🔒 Secret code"}</span>
    </div>
  );
}

/** A drink dropped onto the shelf: falls, lands with a squash, bounces and settles. Its landing makes a sound. */
function Dropped({ n, onTake }: { n: number; onTake: () => void }) {
  const [tilt] = useState(() => (Math.random() - 0.5) * 24);
  useEffect(() => {
    thud(drinkSound(n), 0.3);
  }, [n]);
  return (
    <button className="slot filled" onClick={onTake} title="Tap to pick it back up" style={{ "--tilt": `${tilt}deg` } as CSSProperties}>
      <Peg n={n} size={116} />
    </button>
  );
}

/** Floating music switch, on every page. */
export function MusicButton() {
  const [on, setOn] = useState(isMusicOn());
  return (
    <button
      className={`fab-music${on ? " on" : ""}`}
      aria-label={on ? "Turn the music off" : "Turn the music on"}
      title={on ? "Music on" : "Music off"}
      onClick={() => {
        setMusicOn(!on);
        setOn(!on);
      }}
    >
      <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
        <path d="M8 4l8-1.6v10.2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
        <path d="M8 4v10" stroke="currentColor" strokeWidth="1.6" />
        <ellipse cx="5.8" cy="14.4" rx="2.6" ry="2" fill="currentColor" />
        <ellipse cx="13.8" cy="12.6" rx="2.6" ry="2" fill="currentColor" />
        {!on && <path d="M3 3l14 14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />}
      </svg>
    </button>
  );
}

function Speaker({ off }: { off: boolean }) {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
      <path d="M3 8h3l4-3.5v11L6 12H3z" fill="currentColor" />
      {off ? (
        <path d="M13 7.5l4.5 5M17.5 7.5l-4.5 5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none" />
      ) : (
        <path d="M13 7.2a4 4 0 010 5.6M15.2 5a7 7 0 010 10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none" />
      )}
    </svg>
  );
}

// ------------------------------------------------------------------ the board

export function Board(p: {
  v: VaultState;
  draft: number[];
  setDraft: (d: number[]) => void;
  history: Hist;
  credit: number;
  fee: number;
  guessesLeft: number;
  busy: string | null;
  ready: boolean;
  onGuess: () => void;
  /** Replaces the Guess button while you cannot guess yet (no wallet, no seat, game still opening). */
  gate?: ReactNode;
  /** The finished-game panel: replaces the cooler and the Guess button. */
  end?: ReactNode;
  /** The code, once it is public: the curtain rolls aside to show it. */
  reveal?: number[] | null;
  outOfCredit?: ReactNode;
  /** Practice board: no money, no credit meter. */
  free?: boolean;
}) {
  const { v, draft, setDraft, history, credit, fee, guessesLeft, busy, ready, onGuess, gate, end, reveal, outOfCredit, free } = p;
  const len = v.codeLen;
  const over = !!end;
  const broke = !over && !gate && credit < fee;
  const canGuess = !over && !gate && !broke && !busy && ready && draft.length === len;
  const latest = history[history.length - 1];
  const latestHeat = latest ? heat(latest.black, latest.white, len) : null;
  const [muted, setMutedState] = useState(isMuted());
  const [coached, setCoachedState] = useState(wasCoached);

  const guess = () => {
    click();
    onGuess();
  };
  const take = (i: number) => {
    lift();
    setDraft(draft.filter((_, j) => j !== i));
  };
  const doneCoaching = () => {
    setCoached();
    setCoachedState(true);
  };

  // A finished game means they know how it works.
  useEffect(() => {
    if (over) doneCoaching();
  }, [over]);

  // The newest clue makes a sound that matches how hot it was. Nothing plays for guesses that were already there.
  const seen = useRef(history.length);
  useEffect(() => {
    if (history.length > seen.current && latestHeat && latestHeat.cls !== "win") react(latestHeat.cls);
    seen.current = history.length;
  }, [history.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Backspace takes the last drink off the shelf, Enter guesses.
  useEffect(() => {
    if (over || broke) return;
    const on = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input,textarea,select")) return;
      if (e.key === "Backspace") setDraft(draft.slice(0, -1));
      else if (e.key === "Enter" && canGuess && document.activeElement === document.body) guess();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [over, broke, draft, canGuess, setDraft, onGuess]);

  return (
    <section className="machine" data-heat={latestHeat && !over ? latestHeat.cls : "idle"}>
      <div className="machine-top">
        <span className="marquee">{over ? "Game over" : history.length ? `Guess #${history.length + 1}` : "Your move"}</span>
        {free ? (
          <span className="chip">Free practice</span>
        ) : (
          !over &&
          !gate &&
          !broke && (
            <span className="chip" title="How many more guesses your credit pays for">
              {guessesLeft} guess{guessesLeft === 1 ? "" : "es"} left
            </span>
          )
        )}
        <button
          className="mute"
          aria-label={muted ? "Turn sound on" : "Turn sound off"}
          title={muted ? "Sound is off" : "Sound is on"}
          onClick={() => {
            setMuted(!muted);
            setMutedState(!muted);
          }}
        >
          <Speaker off={muted} />
        </button>
      </div>

      <HistoryRows history={history} len={len} />

      {latest && !over && <Reaction key={history.length} black={latest.black} white={latest.white} len={len} />}

      {!over && !coached && <Coach len={len} draft={draft} history={history} free={!!free} gated={!!gate} onDone={doneCoaching} />}

      {!over && (
        <div className="code shelf">
          {Array.from({ length: len }, (_, i) =>
            draft[i] !== undefined ? (
              <Dropped key={`${i}-${draft[i]}`} n={draft[i]} onTake={() => take(i)} />
            ) : (
              <span key={i} className={`slot${i === draft.length ? " next" : ""}`} />
            ),
          )}
        </div>
      )}

      {/* The sealed answer is the box the guess stands on, and stays shut until the game is over. */}
      <Curtain len={len} code={reveal ?? null} />

      {!over &&
        (broke ? (
          outOfCredit
        ) : (
          <>
            <div className="palette" aria-label="Pick a drink">
              {Array.from({ length: v.symbols }, (_, n) => (
                <button
                  key={n}
                  className="palette-peg"
                  disabled={draft.length >= len || draft.includes(n)}
                  onClick={() => setDraft([...draft, n])}
                  title={draft.includes(n) ? `${drinkName(n)}: already on the shelf` : drinkName(n)}
                >
                  <Peg n={n} size={86} />
                </button>
              ))}
              <i className="plank" aria-hidden="true" />
            </div>
            {gate ?? (
              <button className="go" onClick={guess} disabled={!canGuess}>
                {busy ?? (draft.length === len ? (free ? "Guess" : `Guess · ${sol(fee)} SOL`) : `Pick ${len - draft.length} more`)}
              </button>
            )}
          </>
        ))}

      {over && end}
      <Legend />
    </section>
  );
}
