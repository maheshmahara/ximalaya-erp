'use client';

import { useId } from 'react';

/**
 * Product colours and drawn pictures (transparent SVG) for the Field intake product chips.
 * Text colours are chosen for ≥4.5:1 contrast on each product's own background.
 */
export const PRODUCT_THEME: Record<
  string,
  { bg: string; soft: string; text: string; softText: string; ring: string }
> = {
  RED_CHERRY: {
    bg: 'linear-gradient(140deg, #d23b2e 0%, #9e1c14 100%)',
    soft: 'linear-gradient(140deg, rgba(210,59,46,0.16) 0%, rgba(158,28,20,0.08) 100%)',
    text: '#ffffff',
    softText: '#7d1410',
    ring: '#9e1c14',
  },
  DRY_CHERRY: {
    bg: 'linear-gradient(140deg, #8a4a2c 0%, #45200f 100%)',
    soft: 'linear-gradient(140deg, rgba(138,74,44,0.18) 0%, rgba(69,32,15,0.08) 100%)',
    text: '#ffffff',
    softText: '#4a2216',
    ring: '#45200f',
  },
  PARCHMENT: {
    bg: 'linear-gradient(140deg, #f5e7c4 0%, #d4b77c 100%)',
    soft: 'linear-gradient(140deg, rgba(245,231,196,0.75) 0%, rgba(212,183,124,0.25) 100%)',
    text: '#3d2f12',
    softText: '#6b5323',
    ring: '#a88a4c',
  },
  GREEN_BEANS: {
    bg: 'linear-gradient(140deg, #bccb93 0%, #7a905c 100%)',
    soft: 'linear-gradient(140deg, rgba(188,203,147,0.45) 0%, rgba(122,144,92,0.14) 100%)',
    text: '#1f2a12',
    softText: '#3f5228',
    ring: '#5d7344',
  },
};

/* ---------------------------------------------------------------- drawings */

function RedCherry({ id }: { id: string }) {
  const cherry = (cx: number, cy: number, r: number) => (
    <g key={`${cx}-${cy}`}>
      <circle cx={cx} cy={cy} r={r} fill={`url(#${id}-r)`} />
      <circle cx={cx} cy={cy} r={r} fill={`url(#${id}-rs)`} />
      <ellipse cx={cx - r * 0.38} cy={cy - r * 0.42} rx={r * 0.26} ry={r * 0.16} fill="#fff" opacity={0.7} transform={`rotate(-30 ${cx - r * 0.38} ${cy - r * 0.42})`} />
      {/* calyx dimple */}
      <circle cx={cx + r * 0.05} cy={cy - r * 0.86} r={r * 0.13} fill="#3a120c" opacity={0.85} />
    </g>
  );
  return (
    <>
      <defs>
        <radialGradient id={`${id}-r`} cx="35%" cy="30%" r="75%">
          <stop offset="0%" stopColor="#ff8f78" />
          <stop offset="45%" stopColor="#d9301f" />
          <stop offset="100%" stopColor="#6e0f0a" />
        </radialGradient>
        <radialGradient id={`${id}-rs`} cx="70%" cy="80%" r="60%">
          <stop offset="0%" stopColor="#000" stopOpacity="0.25" />
          <stop offset="100%" stopColor="#000" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}-leaf`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#6f9a3e" />
          <stop offset="100%" stopColor="#2f5a1c" />
        </linearGradient>
      </defs>
      {/* branch and leaves */}
      <path d="M6 20 C 30 14, 60 14, 92 22" stroke="#5a3d23" strokeWidth={2.4} fill="none" strokeLinecap="round" />
      <path d="M70 18 C 78 4, 92 4, 94 8 C 90 16, 80 20, 70 18 Z" fill={`url(#${id}-leaf)`} />
      <path d="M70 18 C 80 12, 88 9, 94 8" stroke="#244514" strokeWidth={0.8} fill="none" />
      <path d="M14 19 C 6 8, 0 6, -2 8 C 2 16, 8 20, 14 19 Z" fill={`url(#${id}-leaf)`} opacity={0.9} />
      {cherry(26, 40, 13)}
      {cherry(68, 42, 12.5)}
      {cherry(47, 36, 14)}
    </>
  );
}

function DryCherry({ id }: { id: string }) {
  const pod = (cx: number, cy: number, rx: number, ry: number, rot: number) => (
    <g key={`${cx}-${cy}`} transform={`rotate(${rot} ${cx} ${cy})`}>
      <ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill={`url(#${id}-d)`} />
      {/* wrinkles of the dried skin */}
      <path
        d={`M${cx - rx * 0.7} ${cy - ry * 0.2} q ${rx * 0.35} ${-ry * 0.5} ${rx * 0.7} 0 t ${rx * 0.7} ${ry * 0.05}`}
        stroke="#1f0b05" strokeWidth={1.1} fill="none" opacity={0.65} strokeLinecap="round"
      />
      <path
        d={`M${cx - rx * 0.55} ${cy + ry * 0.35} q ${rx * 0.3} ${ry * 0.35} ${rx * 0.6} 0 t ${rx * 0.5} ${-ry * 0.1}`}
        stroke="#1f0b05" strokeWidth={1} fill="none" opacity={0.55} strokeLinecap="round"
      />
      <path
        d={`M${cx - rx * 0.1} ${cy - ry * 0.8} q ${rx * 0.15} ${ry * 0.6} ${-rx * 0.05} ${ry * 1.5}`}
        stroke="#1f0b05" strokeWidth={0.9} fill="none" opacity={0.45} strokeLinecap="round"
      />
      <ellipse cx={cx - rx * 0.35} cy={cy - ry * 0.45} rx={rx * 0.25} ry={ry * 0.14} fill="#e9b48c" opacity={0.35} />
    </g>
  );
  return (
    <>
      <defs>
        <radialGradient id={`${id}-d`} cx="35%" cy="30%" r="80%">
          <stop offset="0%" stopColor="#9a5636" />
          <stop offset="55%" stopColor="#5e2a17" />
          <stop offset="100%" stopColor="#2b0f07" />
        </radialGradient>
      </defs>
      {pod(26, 38, 15, 12, -18)}
      {pod(70, 40, 14, 11.5, 20)}
      {pod(48, 30, 15, 12, 6)}
    </>
  );
}

function Parchment({ id }: { id: string }) {
  const bean = (cx: number, cy: number, rot: number) => (
    <g key={`${cx}-${cy}`} transform={`rotate(${rot} ${cx} ${cy})`}>
      <ellipse cx={cx} cy={cy} rx={14} ry={9.5} fill={`url(#${id}-p)`} stroke="#b0925a" strokeWidth={0.8} />
      {/* the seam of the bean showing through the papery husk */}
      <path d={`M${cx - 10} ${cy + 1} C ${cx - 4} ${cy - 2}, ${cx + 4} ${cy + 3}, ${cx + 10} ${cy - 1}`} stroke="#a3844b" strokeWidth={1.4} fill="none" strokeLinecap="round" />
      <path d={`M${cx - 9} ${cy - 5} C ${cx - 3} ${cy - 8}, ${cx + 5} ${cy - 8}, ${cx + 9} ${cy - 5}`} stroke="#fffaf0" strokeWidth={1.2} fill="none" opacity={0.8} strokeLinecap="round" />
    </g>
  );
  return (
    <>
      <defs>
        <radialGradient id={`${id}-p`} cx="40%" cy="30%" r="80%">
          <stop offset="0%" stopColor="#fdf6e3" />
          <stop offset="60%" stopColor="#ead6a6" />
          <stop offset="100%" stopColor="#c7a96d" />
        </radialGradient>
      </defs>
      {bean(26, 40, -20)}
      {bean(70, 42, 18)}
      {bean(48, 30, 4)}
      {/* loose husk flake */}
      <path d="M84 22 c 4 -2, 8 0, 7 4 c -3 1, -6 0, -7 -4 z" fill="#f3e6c4" stroke="#c4a86f" strokeWidth={0.6} />
    </>
  );
}

function GreenBean({ id }: { id: string }) {
  const bean = (cx: number, cy: number, rot: number) => (
    <g key={`${cx}-${cy}`} transform={`rotate(${rot} ${cx} ${cy})`}>
      <ellipse cx={cx} cy={cy} rx={13} ry={9.5} fill={`url(#${id}-g)`} />
      {/* the S-shaped centre cut of a green coffee bean */}
      <path d={`M${cx - 10} ${cy + 1.5} C ${cx - 5} ${cy - 3}, ${cx - 1} ${cy + 3.5}, ${cx + 3} ${cy - 0.5} S ${cx + 8} ${cy - 2}, ${cx + 10} ${cy}`} stroke="#4f6238" strokeWidth={1.8} fill="none" strokeLinecap="round" />
      <ellipse cx={cx - 4} cy={cy - 5} rx={5} ry={1.8} fill="#eef3dc" opacity={0.55} />
    </g>
  );
  return (
    <>
      <defs>
        <radialGradient id={`${id}-g`} cx="38%" cy="30%" r="80%">
          <stop offset="0%" stopColor="#dfe6c3" />
          <stop offset="55%" stopColor="#a7b783" />
          <stop offset="100%" stopColor="#6d8251" />
        </radialGradient>
      </defs>
      {bean(24, 40, -25)}
      {bean(48, 30, 8)}
      {bean(72, 41, 22)}
    </>
  );
}

const ART: Record<string, (p: { id: string }) => JSX.Element> = {
  RED_CHERRY: RedCherry,
  DRY_CHERRY: DryCherry,
  PARCHMENT: Parchment,
  GREEN_BEANS: GreenBean,
};

export function ProductArt({ product, className = '' }: { product: string; className?: string }) {
  const id = useId().replace(/:/g, '');
  const Art = ART[product];
  if (!Art) return null;
  return (
    <svg viewBox="0 0 96 60" className={className} aria-hidden style={{ filter: 'drop-shadow(0 3px 3px rgba(0,0,0,0.25))' }}>
      <Art id={`a${id}`} />
    </svg>
  );
}
