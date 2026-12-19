// Small shared pieces: the drink peg, clue dots, the hot/cold reaction, the enclave badge, confetti.
import { verifyTeeRpcIntegrity } from "@magicblock-labs/ephemeral-rollups-sdk";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { NETS } from "./chain";
import { Drink, drinkName } from "./drinks";
import { fanfare } from "./feel";
import { net } from "./env";

export function Check() {
  return (
    <svg className="check" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d="M3 8.5l3.2 3.2L13 4.8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Copies `text` and flips to a "Copied" state for a couple of seconds. */
export function CopyButton({ text, label = "Copy link", className = "ghost" }: { text: () => string; label?: string; className?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text());
      setState("copied");
    } catch {
      setState("failed");
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), 2200);
  };
  return (
    <button className={`${className} copy ${state}`} onClick={copy} aria-live="polite">
      {state === "copied" ? (
        <>
          <Check /> Copied
        </>
      ) : state === "failed" ? (
        "Copy failed: use the address bar"
      ) : (
        label
      )}
    </button>
  );
}

/** One drink (n is the symbol index the program uses). */
export function Peg({ n, size = 28 }: { n: number; size?: number }) {
  return (
    <span className="peg" title={drinkName(n)}>
      <Drink n={n} size={size} />
    </span>
  );
}

// ------------------------------------------------------------------ clues

/** The clue in plain words. */
export function clueText(black: number, white: number, len: number) {
  if (black === len) return "Cracked!";
  if (black + white === 0) return "None of these drinks are in the code";
  const parts: string[] = [];
  if (black) parts.push(`${black} in the right spot`);
  if (white) parts.push(`${white} right ${white === 1 ? "drink" : "drinks"}, wrong spot`);
  return parts.join(" · ");
}

export function Feedback({ black, white, text = false, len = 0 }: { black: number; white: number; text?: boolean; len?: number }) {
  return (
    <span className="feedback" title={clueText(black, white, len)}>
      {Array.from({ length: black }, (_, i) => (
        <i key={`b${i}`} className="dot black" />
      ))}
      {Array.from({ length: white }, (_, i) => (
        <i key={`w${i}`} className="dot white" />
      ))}
      {black + white === 0 && <em>no match</em>}
      {text && <small>{clueText(black, white, len)}</small>}
    </span>
  );
}

/** What the two kinds of dot mean: the one thing every new player needs. */
export function Legend() {
  return (
    <div className="legend">
      <span><i className="dot black" /> right drink, right spot</span>
      <span><i className="dot white" /> right drink, wrong spot</span>
    </div>
  );
}

export type HeatClass = "ice" | "cold" | "warm" | "hot" | "fire" | "win";
export interface Heat {
  label: string;
  cls: HeatClass;
  face: string;
  /** 0 to 5 thermometer segments. */
  level: number;
  tip: string;
}

/** How hot a guess was: every guess should feel like it moved you somewhere. */
export function heat(black: number, white: number, len: number): Heat {
  if (black === len) return { label: "Cracked!", cls: "win", face: "🎉", level: 5, tip: "That is the code!" };
  const s = (black * 2 + white) / (len * 2);
  if (s === 0) return { label: "Ice cold", cls: "ice", face: "🥶", level: 0, tip: "None of these are in the code. Swap them all out." };
  if (s < 0.3) return { label: "Cold", cls: "cold", face: "😬", level: 1, tip: "Barely anything lines up. Try different drinks." };
  if (s < 0.55) return { label: "Warm", cls: "warm", face: "🙂", level: 3, tip: "You are on to something. Keep what works." };
  if (s < 0.8) return { label: "Hot", cls: "hot", face: "🔥", level: 4, tip: "Really close. Shuffle one or two." };
  return { label: "Burning", cls: "fire", face: "🌋", level: 5, tip: "One move away!" };
}

export function Thermo({ level }: { level: number }) {
  return (
    <span className="thermo" aria-hidden="true">
      {Array.from({ length: 5 }, (_, i) => (
        <i key={i} className={i < level ? "on" : ""} />
      ))}
    </span>
  );
}

/** The big reaction to the newest guess. Remount it (change `key`) to replay the animation. */
export function Reaction({ black, white, len }: { black: number; white: number; len: number }) {
  const h = heat(black, white, len);
  return (
    <div className={`reaction ${h.cls}`} aria-live="polite">
      <span className="face" aria-hidden="true">{h.face}</span>
      <div className="rtext">
        <b>{h.label}</b>
        <span>{h.tip}</span>
      </div>
      <Thermo level={h.level} />
      <div className="rclue">
        <Feedback black={black} white={white} len={len} />
        <small>{clueText(black, white, len)}</small>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ trust

/** One check per page load, shared by every badge. */
let attestation: Promise<void> | null = null;
function attest(): Promise<void> {
  attestation ??= verifyTeeRpcIntegrity(NETS[net].er).then(() => undefined);
  return attestation;
}

/** Asks the rollup's secure hardware for a fresh signed quote and checks it in this browser. */
export function EnclaveBadge({ className = "" }: { className?: string }) {
  const tee = NETS[net].tee;
  const [state, setState] = useState<"checking" | "ok" | "failed">("checking");
  useEffect(() => {
    if (!tee) return;
    let alive = true;
    attest().then(
      () => alive && setState("ok"),
      () => alive && setState("failed"),
    );
    return () => {
      alive = false;
    };
  }, [tee]);
  if (!tee) return null;
  const text = state === "ok" ? "Secret sealed in a verified secure enclave" : state === "checking" ? "Checking the secure enclave…" : "Could not verify the enclave right now";
  return (
    <span
      className={`enclave ${state} ${className}`}
      title="Your browser just asked the rollup's Intel TDX hardware for a fresh signed attestation and checked it. That proves the rollup runs in a genuine secure enclave."
    >
      <i aria-hidden="true">{state === "ok" ? "✓" : state === "failed" ? "!" : ""}</i>
      {text}
    </span>
  );
}

// ------------------------------------------------------------------ celebration

/** Pure-CSS confetti burst for the winner. */
export function Confetti() {
  const bits = useMemo(
    () =>
      Array.from({ length: 44 }, (_, i) => ({
        dx: (Math.random() - 0.5) * 640,
        dy: -(140 + Math.random() * 300),
        rot: Math.random() * 720 - 360,
        delay: Math.random() * 0.2,
        color: ["#e5412d", "#2a5bd7", "#ffc83d", "#22a05a", "#fff7e8", "#ec4899"][i % 6],
      })),
    [],
  );
  useEffect(() => {
    fanfare();
  }, []);
  return (
    <div className="confetti" aria-hidden="true">
      {bits.map((b, i) => (
        <i
          key={i}
          style={{ "--dx": `${b.dx}px`, "--dy": `${b.dy}px`, "--rot": `${b.rot}deg`, background: b.color, animationDelay: `${b.delay}s` } as CSSProperties}
        />
      ))}
    </div>
  );
}
