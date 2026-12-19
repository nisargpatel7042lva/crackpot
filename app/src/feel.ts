// Tactile feedback: small synthesised sounds (no audio files) and phone vibration.
// Each material gets its own thud so dropping a can does not sound like dropping a cup.
import type { Sound } from "./drinks";

const KEY = "vh:muted";
let ctx: AudioContext | null = null;
let muted = typeof localStorage !== "undefined" && localStorage.getItem(KEY) === "1";

export const isMuted = () => muted;
export function setMuted(m: boolean) {
  muted = m;
  try {
    localStorage.setItem(KEY, m ? "1" : "0");
  } catch {
    /* private mode: the choice just will not persist */
  }
}

/** One shared audio context. Browsers only allow audio after a tap, which is always how this is reached. */
function context(): AudioContext | null {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx ??= new AC();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** The context for sound effects: nothing when effects are muted. */
function audio(): AudioContext | null {
  return muted ? null : context();
}

function noise(c: AudioContext, seconds: number) {
  const buf = c.createBuffer(1, Math.max(1, Math.floor(c.sampleRate * seconds)), c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource();
  src.buffer = buf;
  return src;
}

/** A decaying sine: the "body" of a thud or the ring of glass. */
function tone(c: AudioContext, at: number, from: number, to: number, len: number, gain: number, type: OscillatorType = "sine") {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(from, at);
  o.frequency.exponentialRampToValueAtTime(Math.max(to, 20), at + len);
  g.gain.setValueAtTime(gain, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  o.connect(g).connect(c.destination);
  o.start(at);
  o.stop(at + len + 0.02);
}

/** A short filtered burst of noise: the "contact" part of an impact. */
function hit(c: AudioContext, at: number, freq: number, q: number, len: number, gain: number, kind: BiquadFilterType = "bandpass") {
  const n = noise(c, len);
  const f = c.createBiquadFilter();
  const g = c.createGain();
  f.type = kind;
  f.frequency.value = freq;
  f.Q.value = q;
  g.gain.setValueAtTime(gain, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  n.connect(f).connect(g).connect(c.destination);
  n.start(at);
  n.stop(at + len);
}

const buzz = (ms: number | number[]) => {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* not supported (iOS Safari): fine */
  }
};

/** A drink landing on the shelf. Plays the landing at `delay` seconds, after the drop. */
export function thud(kind: Sound, delay = 0.16) {
  const c = audio();
  if (c) {
    const t = c.currentTime + delay;
    if (kind === "can") {
      tone(c, t, 210, 70, 0.14, 0.5);
      hit(c, t, 2400, 1.4, 0.07, 0.35);
      tone(c, t + 0.01, 3300, 3100, 0.12, 0.05, "triangle"); // the thin ring of aluminium
    } else if (kind === "glass") {
      tone(c, t, 150, 80, 0.12, 0.55);
      hit(c, t, 4200, 3, 0.05, 0.3);
      tone(c, t, 4400, 4300, 0.3, 0.07); // clink
    } else if (kind === "plastic") {
      tone(c, t, 130, 60, 0.16, 0.5);
      hit(c, t, 900, 0.8, 0.1, 0.25, "lowpass");
    } else {
      tone(c, t, 95, 55, 0.12, 0.4);
      hit(c, t, 600, 0.7, 0.08, 0.18, "lowpass");
    }
  }
  setTimeout(() => buzz(kind === "cup" ? 8 : 14), delay * 1000);
}

/** Lifting a drink back off the shelf. */
export function lift() {
  const c = audio();
  if (c) hit(c, c.currentTime, 1500, 1, 0.05, 0.12);
  buzz(6);
}

/** The curtain going up: a soft rising rustle. */
export function swoosh(seconds = 1.5) {
  const c = audio();
  if (!c) return;
  const t = c.currentTime;
  const n = noise(c, seconds);
  const f = c.createBiquadFilter();
  const g = c.createGain();
  f.type = "bandpass";
  f.Q.value = 0.6;
  f.frequency.setValueAtTime(300, t);
  f.frequency.exponentialRampToValueAtTime(2600, t + seconds);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.22, t + seconds * 0.35);
  g.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
  n.connect(f).connect(g).connect(c.destination);
  n.start(t);
  n.stop(t + seconds);
  buzz([20, 40, 20]);
}

/** A guess was sent. */
export function click() {
  const c = audio();
  if (c) {
    tone(c, c.currentTime, 520, 260, 0.08, 0.18, "triangle");
  }
  buzz(18);
}

/** The clue came back: a sad slide down when it is cold, a bright rising chirp when it is hot. */
export function react(level: "ice" | "cold" | "warm" | "hot" | "fire") {
  const c = audio();
  const t = c?.currentTime ?? 0;
  if (c) {
    if (level === "ice") tone(c, t, 300, 120, 0.42, 0.16, "sine");
    else if (level === "cold") tone(c, t, 380, 220, 0.3, 0.14, "sine");
    else if (level === "warm") tone(c, t, 440, 560, 0.2, 0.13, "triangle");
    else if (level === "hot") [523.25, 659.25].forEach((hz, i) => tone(c, t + i * 0.07, hz, hz * 1.04, 0.16, 0.14, "triangle"));
    else [523.25, 659.25, 783.99].forEach((hz, i) => tone(c, t + i * 0.06, hz, hz * 1.05, 0.18, 0.15, "triangle"));
  }
  buzz(level === "fire" ? [20, 30, 40] : level === "hot" ? 28 : level === "ice" ? [12, 40, 12] : 14);
}

/** Cracked it. */
export function fanfare() {
  const c = audio();
  if (c) {
    [523.25, 659.25, 783.99, 1046.5].forEach((hz, i) => tone(c, c.currentTime + i * 0.09, hz, hz, 0.32, 0.16, "triangle"));
  }
  buzz([30, 50, 30, 50, 90]);
}

// ---------------------------------------------------------------- background music
// A relaxed lo-fi loop played by the browser itself (no audio file, nothing to license):
// soft electric-piano chords, a round bass, a little pluck melody and a light beat.
// Dmaj7 - Bm7 - Gmaj7 - A7, 78 bpm, swung.

const MKEY = "vh:music";
let musicOn = typeof localStorage === "undefined" || localStorage.getItem(MKEY) !== "0";
let playing = false;
let timer: number | undefined;
let nextTime = 0;
let stepNo = 0;
let bus: GainNode | null = null;

export const isMusicOn = () => musicOn;

const BPM = 78;
const STEP = 60 / BPM / 2; // an eighth note
const midi = (m: number) => 440 * 2 ** ((m - 69) / 12);
const BARS = [
  { root: 38, chord: [62, 66, 69, 73] }, // Dmaj7
  { root: 35, chord: [59, 62, 66, 69] }, // Bm7
  { root: 43, chord: [59, 62, 66, 67] }, // Gmaj7
  { root: 45, chord: [55, 61, 64, 67] }, // A7
];
const ARP = [0, 2, 1, 3, 2, 1, 3, 2];

function note(c: AudioContext, t: number, freq: number, len: number, gain: number, type: OscillatorType, cutoff: number, attack = 0.01) {
  const o = c.createOscillator();
  const f = c.createBiquadFilter();
  const g = c.createGain();
  o.type = type;
  o.frequency.value = freq;
  f.type = "lowpass";
  f.frequency.value = cutoff;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(f).connect(g).connect(bus!);
  o.start(t);
  o.stop(t + len + 0.05);
}

function burst(c: AudioContext, t: number, freq: number, len: number, gain: number, kind: BiquadFilterType) {
  const n = noise(c, len);
  const f = c.createBiquadFilter();
  const g = c.createGain();
  f.type = kind;
  f.frequency.value = freq;
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  n.connect(f).connect(g).connect(bus!);
  n.start(t);
  n.stop(t + len);
}

function playStep(c: AudioContext, s: number, at: number) {
  const bar = BARS[Math.floor(s / 8) % BARS.length];
  const i = s % 8;
  const t = at + (i % 2 ? STEP * 0.18 : 0); // swing
  if (i === 0) {
    bar.chord.forEach((m, k) => note(c, t + k * 0.012, midi(m), STEP * 8, 0.05, "triangle", 1500, 0.35));
    note(c, t, midi(bar.root), STEP * 3.6, 0.24, "sine", 600, 0.02);
  }
  if (i === 5) note(c, t, midi(bar.root), STEP * 2, 0.18, "sine", 600, 0.02);
  if (i !== 0 && i !== 2) {
    const m = bar.chord[ARP[i]] + (i === 7 ? 12 : 0);
    note(c, t, midi(m), STEP * 2.4, 0.06, "triangle", 2600, 0.008);
  }
  if (i === 0 || i === 5) {
    // a soft kick
    const o = c.createOscillator();
    const g = c.createGain();
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.16);
    g.gain.setValueAtTime(0.3, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    o.connect(g).connect(bus!);
    o.start(t);
    o.stop(t + 0.22);
  }
  if (i === 2 || i === 6) burst(c, t, 1800, 0.12, 0.09, "bandpass"); // snare-ish brush
  if (i % 2 === 1) burst(c, t, 7000, 0.04, 0.035, "highpass"); // hat
}

function ensureBus(c: AudioContext) {
  if (bus) return;
  bus = c.createGain();
  bus.gain.value = 0;
  const tone = c.createBiquadFilter();
  tone.type = "lowpass";
  tone.frequency.value = 5200;
  // a little echo to make the room feel bigger
  const delay = c.createDelay(1);
  delay.delayTime.value = STEP * 3;
  const fb = c.createGain();
  fb.gain.value = 0.28;
  const wet = c.createGain();
  wet.gain.value = 0.22;
  bus.connect(tone);
  bus.connect(delay);
  delay.connect(fb).connect(delay);
  delay.connect(wet).connect(tone);
  tone.connect(c.destination);
}

function startLoop() {
  const c = context();
  if (!c || playing) return;
  ensureBus(c);
  playing = true;
  nextTime = c.currentTime + 0.15;
  const pump = () => {
    while (nextTime < c.currentTime + 0.5) {
      playStep(c, stepNo, nextTime);
      nextTime += STEP;
      stepNo = (stepNo + 1) % (BARS.length * 8);
    }
  };
  pump();
  timer = window.setInterval(pump, 150);
  bus!.gain.cancelScheduledValues(c.currentTime);
  bus!.gain.setValueAtTime(bus!.gain.value, c.currentTime);
  bus!.gain.linearRampToValueAtTime(0.5, c.currentTime + 2.5); // fade in
}

function stopLoop() {
  if (!playing) return;
  playing = false;
  const c = ctx;
  if (c && bus) {
    bus.gain.cancelScheduledValues(c.currentTime);
    bus.gain.setValueAtTime(bus.gain.value, c.currentTime);
    bus.gain.linearRampToValueAtTime(0, c.currentTime + 0.6); // fade out
  }
  window.clearInterval(timer);
}

export function setMusicOn(on: boolean) {
  musicOn = on;
  try {
    localStorage.setItem(MKEY, on ? "1" : "0");
  } catch {
    /* private mode */
  }
  if (on) startLoop();
  else stopLoop();
}

/** Starts the music on the player's first tap or key press (browsers block sound before that),
 *  and pauses it while the tab is hidden. Call once. */
export function armMusic() {
  const go = () => {
    window.removeEventListener("pointerdown", go);
    window.removeEventListener("keydown", go);
    if (musicOn) startLoop();
  };
  window.addEventListener("pointerdown", go);
  window.addEventListener("keydown", go);
  document.addEventListener("visibilitychange", () => {
    if (!ctx) return;
    if (document.hidden) void ctx.suspend();
    else void ctx.resume();
  });
}
