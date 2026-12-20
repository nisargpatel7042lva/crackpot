// The code symbols: six easy-to-tell-apart drinks, each with its own silhouette AND colour.
//
// Each drink is a product photo from `public/drinks/<file>` (transparent WebP, 360px tall, about
// 10-20 KB each, the object standing upright). The files are preloaded in index.html so they are
// already downloading before this script runs. If a file is ever missing, a drawn version is used.
// `scale` sizes the drinks against each other so a cup does not tower over a can.
import { useState } from "react";

export const DRINKS = [
  { name: "red cola can", file: "red-cola-can.webp", w: 168, scale: 0.86, sound: "can" },
  { name: "beer bottle", file: "beer-bottle.webp", w: 88, scale: 1, sound: "glass" },
  { name: "blue cola can", file: "blue-cola-can.webp", w: 148, scale: 0.86, sound: "can" },
  { name: "coffee cup", file: "coffee-cup.webp", w: 218, scale: 0.78, sound: "cup" },
  { name: "lemon-lime bottle", file: "lemon-lime-bottle.webp", w: 102, scale: 1, sound: "plastic" },
  { name: "orange juice carton", file: "orange-juice-carton.webp", w: 120, scale: 0.92, sound: "cup" },
] as const;

export type Sound = (typeof DRINKS)[number]["sound"];

export const drinkName = (n: number) => DRINKS[n % DRINKS.length].name;
export const drinkSound = (n: number): Sound => DRINKS[n % DRINKS.length].sound;

/** file -> whether the photo loaded; remembered so a missing photo is only requested once. */
const photoState = new Map<string, "bad">();

const INK = "#141414";
const edge = { stroke: INK, strokeOpacity: 0.55, strokeWidth: 0.9, strokeLinejoin: "round" as const };

/** Drawn stand-ins, shaded so they read as objects rather than icons. 32x40 box. */
function Drawn({ n }: { n: number }) {
  const id = `d${n}`;
  const cylinder = (a: string, b: string, c: string) => (
    <linearGradient id={`${id}-body`} x1="0" x2="1" y1="0" y2="0">
      <stop offset="0" stopColor={a} />
      <stop offset="0.35" stopColor={b} />
      <stop offset="0.7" stopColor={b} />
      <stop offset="1" stopColor={c} />
    </linearGradient>
  );
  const metal = (
    <linearGradient id={`${id}-metal`} x1="0" x2="1" y1="0" y2="0">
      <stop offset="0" stopColor="#8d9096" />
      <stop offset="0.4" stopColor="#f2f3f5" />
      <stop offset="1" stopColor="#8d9096" />
    </linearGradient>
  );
  switch (n % DRINKS.length) {
    case 0: // red cola can
      return (
        <>
          <defs>{cylinder("#7d0c0c", "#e5282b", "#8f0f12")}{metal}</defs>
          <rect x="9" y="2.8" width="14" height="4" rx="1.4" fill={`url(#${id}-metal)`} {...edge} />
          <rect x="8" y="6" width="16" height="31" rx="2.6" fill={`url(#${id}-body)`} {...edge} />
          <rect x="9.5" y="36" width="13" height="2.6" rx="1.2" fill={`url(#${id}-metal)`} {...edge} />
          <path d="M8 19.5 C12 15.5 17 23.5 24 18.5 L24 23.8 C17 28.6 12 20.6 8 24.6 Z" fill="#fff" />
          <rect x="10.4" y="8" width="1.8" height="27" rx="0.9" fill="#fff" fillOpacity="0.3" />
        </>
      );
    case 1: // long-neck beer bottle
      return (
        <>
          <defs>{cylinder("#2a1608", "#7a4a1d", "#26140a")}</defs>
          <path d="M13.2 7 V15 C13.2 18.5 8.4 19.5 8.4 25 V35.4 a2.6 2.6 0 0 0 2.6 2.6 H21 a2.6 2.6 0 0 0 2.6-2.6 V25 C23.6 19.5 18.8 18.5 18.8 15 V7 Z" fill={`url(#${id}-body)`} {...edge} />
          <rect x="12.6" y="2.6" width="6.8" height="4.6" rx="1.2" fill="#c9a227" {...edge} />
          <rect x="8.9" y="22.6" width="14.2" height="10.6" fill="#efe4c4" />
          <rect x="8.9" y="25.6" width="14.2" height="3" fill="#b42318" />
          <rect x="12.4" y="9" width="1.3" height="9" rx="0.6" fill="#fff" fillOpacity="0.3" />
        </>
      );
    case 2: // blue cola can
      return (
        <>
          <defs>{cylinder("#06214f", "#1c58c9", "#071d45")}{metal}</defs>
          <rect x="9" y="2.8" width="14" height="4" rx="1.4" fill={`url(#${id}-metal)`} {...edge} />
          <rect x="8" y="6" width="16" height="31" rx="2.6" fill={`url(#${id}-body)`} {...edge} />
          <rect x="9.5" y="36" width="13" height="2.6" rx="1.2" fill={`url(#${id}-metal)`} {...edge} />
          <circle cx="16" cy="21" r="5.6" fill="#fff" />
          <path d="M10.4 21 a5.6 5.6 0 0 1 11.2 0 C19 19.4 13 22.6 10.4 21 Z" fill="#d7263d" />
          <path d="M10.4 21 C13 22.6 19 19.4 21.6 21 a5.6 5.6 0 0 1-11.2 0 Z" fill="#1c58c9" />
          <rect x="10.4" y="8" width="1.8" height="27" rx="0.9" fill="#fff" fillOpacity="0.28" />
        </>
      );
    case 3: // coffee cup
      return (
        <>
          <defs>
            <linearGradient id={`${id}-body`} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor="#d6d3cc" />
              <stop offset="0.35" stopColor="#ffffff" />
              <stop offset="1" stopColor="#cfcbc2" />
            </linearGradient>
          </defs>
          <path d="M7 11 H25 L22.8 36 a2.4 2.4 0 0 1-2.4 2.2 H11.6 a2.4 2.4 0 0 1-2.4-2.2 Z" fill={`url(#${id}-body)`} {...edge} />
          <path d="M7.9 19 H24.1 L23.3 29.4 H8.7 Z" fill="#1e6b4a" />
          <circle cx="16" cy="24.2" r="2.6" fill="#fff" fillOpacity="0.92" />
          <rect x="5.6" y="8.2" width="20.8" height="3.8" rx="1.9" fill="#2c2c2c" {...edge} />
          <rect x="8" y="4.8" width="16" height="3.6" rx="1.8" fill="#3a3a3a" {...edge} />
        </>
      );
    case 4: // lemon-lime plastic bottle
      return (
        <>
          <defs>
            <linearGradient id={`${id}-body`} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor="#6fb82a" />
              <stop offset="0.4" stopColor="#d7f59a" />
              <stop offset="1" stopColor="#62a824" />
            </linearGradient>
          </defs>
          <path d="M12.6 6 V11 C12.6 14.4 7.6 15.6 7.6 21 V35.6 a2.6 2.6 0 0 0 2.6 2.6 H21.8 a2.6 2.6 0 0 0 2.6-2.6 V21 C24.4 15.6 19.4 14.4 19.4 11 V6 Z" fill={`url(#${id}-body)`} {...edge} />
          <rect x="12" y="2.2" width="8" height="4.2" rx="1.2" fill="#1f9d3a" {...edge} />
          <path d="M7.9 22 H24.1 V31 H7.9 Z" fill="#fff" fillOpacity="0.9" />
          <path d="M7.9 26 C12 23 18 29 24.1 25.6 V28.6 C18 31.6 12 25.8 7.9 29 Z" fill="#1f9d3a" />
          <rect x="9.4" y="15" width="1.5" height="19" rx="0.7" fill="#fff" fillOpacity="0.5" />
        </>
      );
    default: // orange juice carton
      return (
        <>
          <defs>
            <linearGradient id={`${id}-body`} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor="#d86a00" />
              <stop offset="0.4" stopColor="#ff9a1f" />
              <stop offset="1" stopColor="#cf6400" />
            </linearGradient>
          </defs>
          <rect x="10" y="2.8" width="12" height="4.2" rx="1" fill="#ffb347" {...edge} />
          <path d="M5.6 17 L9 7 H23 L26.4 17 Z" fill="#ffb347" {...edge} />
          <rect x="5.6" y="17" width="20.8" height="21" rx="1.2" fill={`url(#${id}-body)`} {...edge} />
          <rect x="6.3" y="22" width="19.4" height="11" fill="#fff" fillOpacity="0.92" />
          <circle cx="16" cy="27.5" r="3.6" fill="#ff8a00" />
          <path d="M16 23.9 q2.2-2.2 3.6-1.4" stroke="#2a9d3a" strokeWidth="1.4" fill="none" strokeLinecap="round" />
        </>
      );
  }
}

/** One drink. `size` is the height of the tallest drink in px; each drink is scaled against it. */
export function Drink({ n, size = 36 }: { n: number; size?: number }) {
  const d = DRINKS[n % DRINKS.length];
  const [, force] = useState(0);
  const h = Math.round(size * d.scale);
  if (!photoState.has(d.file)) {
    return (
      <img
        className="drink photo"
        src={`/drinks/${d.file}`}
        alt={d.name}
        width={Math.round((h * d.w) / 360)}
        height={h}
        style={{ height: h, width: "auto", maxWidth: size }}
        draggable={false}
        loading="eager"
        decoding="async"
        fetchPriority="high"
        onError={() => {
          photoState.set(d.file, "bad");
          force((x) => x + 1);
        }}
      />
    );
  }
  return (
    <svg viewBox="0 0 32 40" width={(h * 32) / 40} height={h} role="img" aria-label={d.name} className="drink">
      <Drawn n={n} />
    </svg>
  );
}
