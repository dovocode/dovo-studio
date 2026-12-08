import type { CSSProperties } from 'react'
import {
  resolveStudioSkin,
  useAppPreferences,
  type CustomStudioSkin,
  type StudioSkinEffects,
} from '@dovo/studio-core'

const skinKeys = ['skin', 'skinEffects', 'customSkins'] as const

type FlakeTier = 'far' | 'mid' | 'near'

type FlakeSpec = {
  x: number
  y: number
  size: number
  duration: number
  delay: number
  drift: number
  opacity: number
  tier: FlakeTier
  crystal?: boolean
  reverse?: boolean
  livelyOnly?: boolean
}

type FireflySpec = {
  x: number
  y: number
  size: number
  duration: number
  delay: number
  driftX: number
  driftY: number
  opacity: number
  warmth: 'gold' | 'amber' | 'coral'
  livelyOnly?: boolean
}

type MatrixGlyphSpec = {
  x: number
  y: number
  glyph: string
  size: number
  duration: number
  delay: number
  opacity: number
  livelyOnly?: boolean
}

// Deterministic three-tier parallax snowfall (far blurred dust, mid crisp specks & crystals,
// near bokeh flakes) so animations stay smooth, GPU-composited, and flicker-free across renders.
const winterFlakes: readonly FlakeSpec[] = [
  { x: 3, y: 12, size: 2.5, duration: 24, delay: -3, drift: 14, opacity: 0.36, tier: 'far' },
  {
    x: 8,
    y: 40,
    size: 12,
    duration: 21,
    delay: -9,
    drift: -22,
    opacity: 0.42,
    tier: 'mid',
    crystal: true,
  },
  { x: 13, y: 74, size: 3, duration: 19, delay: -14, drift: 16, opacity: 0.48, tier: 'mid' },
  { x: 18, y: 24, size: 5.5, duration: 13, delay: -6, drift: -20, opacity: 0.56, tier: 'near' },
  { x: 23, y: 58, size: 2, duration: 26, delay: -11, drift: 12, opacity: 0.34, tier: 'far' },
  {
    x: 28,
    y: 16,
    size: 13,
    duration: 23,
    delay: -4,
    drift: 24,
    opacity: 0.38,
    tier: 'mid',
    crystal: true,
    reverse: true,
  },
  { x: 33, y: 66, size: 3.5, duration: 17, delay: -13, drift: -16, opacity: 0.52, tier: 'mid' },
  { x: 38, y: 34, size: 2.5, duration: 25, delay: -7, drift: 16, opacity: 0.36, tier: 'far' },
  { x: 43, y: 80, size: 6, duration: 12, delay: -2, drift: -18, opacity: 0.54, tier: 'near' },
  {
    x: 48,
    y: 20,
    size: 11,
    duration: 22,
    delay: -15,
    drift: -20,
    opacity: 0.38,
    tier: 'mid',
    crystal: true,
  },
  { x: 53, y: 52, size: 3, duration: 18, delay: -8, drift: 20, opacity: 0.46, tier: 'mid' },
  { x: 58, y: 28, size: 2, duration: 27, delay: -18, drift: -12, opacity: 0.34, tier: 'far' },
  { x: 63, y: 70, size: 4, duration: 15, delay: -5, drift: 18, opacity: 0.54, tier: 'mid' },
  {
    x: 68,
    y: 18,
    size: 13,
    duration: 24,
    delay: -12,
    drift: 22,
    opacity: 0.4,
    tier: 'mid',
    crystal: true,
    reverse: true,
  },
  { x: 73, y: 62, size: 3, duration: 18, delay: -10, drift: -18, opacity: 0.48, tier: 'mid' },
  { x: 78, y: 36, size: 5.5, duration: 13, delay: -1, drift: 16, opacity: 0.56, tier: 'near' },
  {
    x: 83,
    y: 78,
    size: 11,
    duration: 20,
    delay: -16,
    drift: -18,
    opacity: 0.4,
    tier: 'mid',
    crystal: true,
  },
  { x: 87, y: 22, size: 2.5, duration: 23, delay: -7, drift: -14, opacity: 0.38, tier: 'far' },
  { x: 91, y: 48, size: 4, duration: 16, delay: -11, drift: 18, opacity: 0.5, tier: 'mid' },
  {
    x: 95,
    y: 68,
    size: 10,
    duration: 22,
    delay: -3,
    drift: -16,
    opacity: 0.36,
    tier: 'mid',
    crystal: true,
    reverse: true,
  },
  { x: 21, y: 86, size: 3, duration: 20, delay: -17, drift: 15, opacity: 0.44, tier: 'mid' },
  { x: 46, y: 44, size: 2.5, duration: 25, delay: -20, drift: -15, opacity: 0.36, tier: 'far' },
  { x: 65, y: 42, size: 5, duration: 14, delay: -9, drift: 22, opacity: 0.52, tier: 'near' },
  { x: 85, y: 14, size: 3, duration: 19, delay: -4, drift: -14, opacity: 0.46, tier: 'mid' },
  // Lively flurry extras
  {
    x: 5,
    y: 55,
    size: 4.5,
    duration: 12,
    delay: -5,
    drift: 26,
    opacity: 0.56,
    tier: 'near',
    livelyOnly: true,
  },
  {
    x: 11,
    y: 18,
    size: 3,
    duration: 15,
    delay: -11,
    drift: -24,
    opacity: 0.5,
    tier: 'mid',
    livelyOnly: true,
  },
  {
    x: 16,
    y: 64,
    size: 12,
    duration: 18,
    delay: -2,
    drift: 28,
    opacity: 0.42,
    tier: 'mid',
    crystal: true,
    livelyOnly: true,
  },
  {
    x: 26,
    y: 38,
    size: 5,
    duration: 11,
    delay: -8,
    drift: -26,
    opacity: 0.58,
    tier: 'near',
    livelyOnly: true,
  },
  {
    x: 31,
    y: 82,
    size: 3,
    duration: 16,
    delay: -13,
    drift: 22,
    opacity: 0.48,
    tier: 'mid',
    livelyOnly: true,
  },
  {
    x: 36,
    y: 14,
    size: 2.5,
    duration: 21,
    delay: -6,
    drift: -18,
    opacity: 0.4,
    tier: 'far',
    livelyOnly: true,
  },
  {
    x: 41,
    y: 52,
    size: 14,
    duration: 17,
    delay: -10,
    drift: 30,
    opacity: 0.44,
    tier: 'near',
    crystal: true,
    reverse: true,
    livelyOnly: true,
  },
  {
    x: 50,
    y: 74,
    size: 4,
    duration: 13,
    delay: -4,
    drift: -24,
    opacity: 0.54,
    tier: 'mid',
    livelyOnly: true,
  },
  {
    x: 56,
    y: 12,
    size: 6,
    duration: 10.5,
    delay: -7,
    drift: 28,
    opacity: 0.6,
    tier: 'near',
    livelyOnly: true,
  },
  {
    x: 61,
    y: 58,
    size: 3,
    duration: 15,
    delay: -14,
    drift: -20,
    opacity: 0.48,
    tier: 'mid',
    livelyOnly: true,
  },
  {
    x: 70,
    y: 34,
    size: 11,
    duration: 19,
    delay: -3,
    drift: 26,
    opacity: 0.42,
    tier: 'mid',
    crystal: true,
    livelyOnly: true,
  },
  {
    x: 75,
    y: 84,
    size: 5,
    duration: 11.5,
    delay: -9,
    drift: -28,
    opacity: 0.56,
    tier: 'near',
    livelyOnly: true,
  },
  {
    x: 80,
    y: 26,
    size: 3.5,
    duration: 14,
    delay: -12,
    drift: 22,
    opacity: 0.52,
    tier: 'mid',
    livelyOnly: true,
  },
  {
    x: 86,
    y: 62,
    size: 13,
    duration: 16.5,
    delay: -1,
    drift: -26,
    opacity: 0.44,
    tier: 'near',
    crystal: true,
    reverse: true,
    livelyOnly: true,
  },
  {
    x: 90,
    y: 32,
    size: 4,
    duration: 13.5,
    delay: -6,
    drift: 24,
    opacity: 0.52,
    tier: 'mid',
    livelyOnly: true,
  },
  {
    x: 94,
    y: 16,
    size: 5.5,
    duration: 11,
    delay: -10,
    drift: -22,
    opacity: 0.58,
    tier: 'near',
    livelyOnly: true,
  },
  {
    x: 24,
    y: 10,
    size: 3.5,
    duration: 14.5,
    delay: -15,
    drift: 20,
    opacity: 0.5,
    tier: 'mid',
    livelyOnly: true,
  },
  {
    x: 67,
    y: 88,
    size: 2.5,
    duration: 20,
    delay: -8,
    drift: -18,
    opacity: 0.42,
    tier: 'far',
    livelyOnly: true,
  },
]

const summerFireflies: readonly FireflySpec[] = [
  {
    x: 6,
    y: 78,
    size: 4,
    duration: 11,
    delay: -2,
    driftX: 28,
    driftY: -54,
    opacity: 0.65,
    warmth: 'gold',
  },
  {
    x: 14,
    y: 42,
    size: 3,
    duration: 14,
    delay: -7,
    driftX: -22,
    driftY: -44,
    opacity: 0.52,
    warmth: 'amber',
  },
  {
    x: 23,
    y: 84,
    size: 5,
    duration: 12,
    delay: -4,
    driftX: 34,
    driftY: -62,
    opacity: 0.68,
    warmth: 'gold',
  },
  {
    x: 35,
    y: 28,
    size: 3.5,
    duration: 15,
    delay: -10,
    driftX: -18,
    driftY: -38,
    opacity: 0.48,
    warmth: 'coral',
  },
  {
    x: 48,
    y: 76,
    size: 4.5,
    duration: 13,
    delay: -5,
    driftX: 26,
    driftY: -56,
    opacity: 0.62,
    warmth: 'amber',
  },
  {
    x: 61,
    y: 36,
    size: 3,
    duration: 14,
    delay: -8,
    driftX: -24,
    driftY: -46,
    opacity: 0.5,
    warmth: 'gold',
  },
  {
    x: 72,
    y: 82,
    size: 5,
    duration: 11.5,
    delay: -3,
    driftX: -30,
    driftY: -64,
    opacity: 0.7,
    warmth: 'gold',
  },
  {
    x: 81,
    y: 52,
    size: 4,
    duration: 13.5,
    delay: -9,
    driftX: 22,
    driftY: -50,
    opacity: 0.58,
    warmth: 'coral',
  },
  {
    x: 89,
    y: 72,
    size: 4.5,
    duration: 12,
    delay: -1,
    driftX: -26,
    driftY: -58,
    opacity: 0.66,
    warmth: 'amber',
  },
  {
    x: 94,
    y: 24,
    size: 3.5,
    duration: 15,
    delay: -12,
    driftX: -20,
    driftY: -40,
    opacity: 0.54,
    warmth: 'gold',
  },
  {
    x: 18,
    y: 62,
    size: 3,
    duration: 13,
    delay: -6,
    driftX: 20,
    driftY: -48,
    opacity: 0.54,
    warmth: 'amber',
  },
  {
    x: 66,
    y: 66,
    size: 4,
    duration: 12.5,
    delay: -11,
    driftX: 24,
    driftY: -52,
    opacity: 0.6,
    warmth: 'gold',
  },
  // Lively summer fireflies extras
  {
    x: 9,
    y: 26,
    size: 4.5,
    duration: 10.5,
    delay: -4,
    driftX: 30,
    driftY: -56,
    opacity: 0.68,
    warmth: 'gold',
    livelyOnly: true,
  },
  {
    x: 29,
    y: 54,
    size: 5.5,
    duration: 11,
    delay: -8,
    driftX: -28,
    driftY: -66,
    opacity: 0.72,
    warmth: 'amber',
    livelyOnly: true,
  },
  {
    x: 42,
    y: 86,
    size: 4,
    duration: 10,
    delay: -2,
    driftX: 36,
    driftY: -60,
    opacity: 0.66,
    warmth: 'coral',
    livelyOnly: true,
  },
  {
    x: 55,
    y: 20,
    size: 3.5,
    duration: 12,
    delay: -6,
    driftX: -24,
    driftY: -42,
    opacity: 0.56,
    warmth: 'gold',
    livelyOnly: true,
  },
  {
    x: 76,
    y: 34,
    size: 5,
    duration: 10.5,
    delay: -5,
    driftX: -32,
    driftY: -58,
    opacity: 0.7,
    warmth: 'amber',
    livelyOnly: true,
  },
  {
    x: 85,
    y: 84,
    size: 4.5,
    duration: 11.5,
    delay: -9,
    driftX: -22,
    driftY: -64,
    opacity: 0.68,
    warmth: 'gold',
    livelyOnly: true,
  },
  {
    x: 96,
    y: 58,
    size: 4,
    duration: 10.8,
    delay: -3,
    driftX: -26,
    driftY: -52,
    opacity: 0.62,
    warmth: 'coral',
    livelyOnly: true,
  },
  {
    x: 51,
    y: 48,
    size: 4.5,
    duration: 11.2,
    delay: -7,
    driftX: 28,
    driftY: -54,
    opacity: 0.64,
    warmth: 'gold',
    livelyOnly: true,
  },
]

const terminalGlyphs: readonly MatrixGlyphSpec[] = [
  { x: 2, y: 18, glyph: '0', size: 11, duration: 15, delay: -3, opacity: 0.28 },
  { x: 6, y: 62, glyph: '>', size: 12, duration: 18, delay: -11, opacity: 0.24 },
  { x: 11, y: 34, glyph: '1', size: 10, duration: 16, delay: -6, opacity: 0.22 },
  { x: 89, y: 26, glyph: 'λ', size: 12, duration: 17, delay: -4, opacity: 0.26 },
  { x: 93, y: 70, glyph: '_', size: 11, duration: 14, delay: -9, opacity: 0.24 },
  { x: 97, y: 44, glyph: '1', size: 11, duration: 16, delay: -12, opacity: 0.28 },
  { x: 4, y: 80, glyph: '/', size: 10, duration: 19, delay: -14, opacity: 0.22 },
  { x: 95, y: 16, glyph: '0', size: 10, duration: 15, delay: -2, opacity: 0.24 },
  // Lively Matrix rain extras across the viewport
  { x: 16, y: 12, glyph: '01', size: 11, duration: 11, delay: -4, opacity: 0.34, livelyOnly: true },
  { x: 22, y: 48, glyph: '>', size: 12, duration: 10, delay: -7, opacity: 0.3, livelyOnly: true },
  { x: 29, y: 22, glyph: '10', size: 11, duration: 12, delay: -2, opacity: 0.32, livelyOnly: true },
  {
    x: 36,
    y: 66,
    glyph: 'λ',
    size: 12,
    duration: 10.5,
    delay: -9,
    opacity: 0.34,
    livelyOnly: true,
  },
  { x: 43, y: 30, glyph: '0', size: 11, duration: 11.5, delay: -5, opacity: 0.3, livelyOnly: true },
  {
    x: 51,
    y: 74,
    glyph: '◈',
    size: 11,
    duration: 12.5,
    delay: -8,
    opacity: 0.32,
    livelyOnly: true,
  },
  { x: 58, y: 18, glyph: '1', size: 12, duration: 10, delay: -3, opacity: 0.34, livelyOnly: true },
  {
    x: 65,
    y: 54,
    glyph: '>_',
    size: 11,
    duration: 11,
    delay: -10,
    opacity: 0.32,
    livelyOnly: true,
  },
  { x: 72, y: 28, glyph: '01', size: 11, duration: 12, delay: -6, opacity: 0.3, livelyOnly: true },
  {
    x: 78,
    y: 68,
    glyph: '1',
    size: 12,
    duration: 10.5,
    delay: -1,
    opacity: 0.34,
    livelyOnly: true,
  },
  { x: 84, y: 40, glyph: '/', size: 11, duration: 11.5, delay: -8, opacity: 0.3, livelyOnly: true },
  { x: 48, y: 14, glyph: '0', size: 10, duration: 9.5, delay: -4, opacity: 0.28, livelyOnly: true },
]

function CornerFrostSvg({ className }: { className: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 140 140"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M4 4L56 56M4 4L38 4M4 4L4 38M22 22L44 22M22 22L22 44M40 40L58 40M40 40L40 58M56 56L70 56M56 56L56 70"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
      <path
        d="M14 4L24 14L34 4M4 14L14 24L4 34M32 32L50 32M32 32L32 50M64 12L72 20M12 64L20 72"
        stroke="currentColor"
        strokeWidth="0.9"
        strokeLinecap="round"
        opacity="0.72"
      />
      <circle cx="56" cy="56" r="2.2" fill="currentColor" opacity="0.7" />
      <circle cx="76" cy="18" r="1.6" fill="currentColor" opacity="0.55" />
      <circle cx="18" cy="76" r="1.6" fill="currentColor" opacity="0.55" />
      <circle cx="94" cy="10" r="1.2" fill="currentColor" opacity="0.4" />
      <circle cx="10" cy="94" r="1.2" fill="currentColor" opacity="0.4" />
    </svg>
  )
}

function IcicleFringeSvg() {
  return (
    <svg
      className="studio-winter-icicles"
      viewBox="0 0 1200 18"
      preserveAspectRatio="none"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="studio-winter-icicle-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.95" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.08" />
        </linearGradient>
      </defs>
      <path
        d="M0 0H1200V1.5L1184 2L1178 9.5L1174 2L1150 1.5L1142 6.5L1138 1.5L1104 1.5L1097 13L1092 2L1062 1.5L1056 7L1052 1.5L1014 1.5L1008 10.5L1004 2L968 1.5L962 6L958 1.5L916 1.5L909 14.5L904 2L874 1.5L868 7.5L864 1.5L822 1.5L816 11L812 2L774 1.5L768 6.5L764 1.5L720 1.5L713 15.5L708 2L678 1.5L672 7L668 1.5L626 1.5L620 10L616 2L578 1.5L572 6L568 1.5L524 1.5L517 14L512 2L482 1.5L476 7.5L472 1.5L430 1.5L424 11L420 2L382 1.5L376 6.5L372 1.5L328 1.5L321 15L316 2L286 1.5L280 7L276 1.5L234 1.5L228 10.5L224 2L186 1.5L180 6L176 1.5L132 1.5L125 13.5L120 2L90 1.5L84 7L80 1.5L38 1.5L32 9.5L28 1.5L0 1.5V0Z"
        fill="url(#studio-winter-icicle-grad)"
      />
    </svg>
  )
}

function WindowSnowbankSvg() {
  return (
    <svg
      className="studio-winter-snowbank"
      viewBox="0 0 1440 88"
      preserveAspectRatio="none"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="studio-winter-bank-back" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--skin-winter-bank-back)" stopOpacity="0.85" />
          <stop offset="100%" stopColor="var(--skin-winter-bank-back)" stopOpacity="0.28" />
        </linearGradient>
        <linearGradient id="studio-winter-bank-front" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--skin-winter-bank-top)" stopOpacity="0.96" />
          <stop offset="55%" stopColor="var(--skin-winter-bank-mid)" stopOpacity="0.82" />
          <stop offset="100%" stopColor="var(--skin-winter-bank-base)" stopOpacity="0.92" />
        </linearGradient>
      </defs>
      <path
        d="M0 88V58L118 38L235 55L378 24L520 50L675 34L825 56L975 22L1125 48L1270 30L1380 49L1440 42V88H0Z"
        fill="var(--skin-winter-horizon-color)"
      />
      <path
        d="M0 88V52C95 44 195 62 325 68C475 75 610 66 760 72C915 78 1065 62 1210 56C1315 51 1385 45 1440 48V88H0Z"
        fill="url(#studio-winter-bank-back)"
      />
      <path
        d="M0 88V58C72 52 146 66 238 73C355 82 475 78 605 79C730 80 845 83 975 76C1105 69 1215 72 1315 62C1368 57 1410 54 1440 56V88H0Z"
        fill="url(#studio-winter-bank-front)"
      />
      <path
        d="M0 58C72 52 146 66 238 73C355 82 475 78 605 79C730 80 845 83 975 76C1105 69 1215 72 1315 62C1368 57 1410 54 1440 56"
        stroke="var(--skin-winter-bank-rim)"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx="96" cy="68" r="1.5" fill="var(--skin-winter-bank-rim)" opacity="0.7" />
      <circle cx="285" cy="79" r="1.2" fill="var(--skin-winter-bank-rim)" opacity="0.55" />
      <circle cx="1175" cy="74" r="1.4" fill="var(--skin-winter-bank-rim)" opacity="0.6" />
      <circle cx="1348" cy="66" r="1.6" fill="var(--skin-winter-bank-rim)" opacity="0.75" />
    </svg>
  )
}

function CrystalFlakeSvg() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M12 2v20M2 12h20M4.93 4.93l14.14 14.14M19.07 4.93L4.93 19.07M12 5l-2-2m2 2l2-2M12 19l-2 2m2-2l2 2M5 12l-2-2m2 2l-2 2M19 12l2-2m-2 2l2 2"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  )
}

function SummerPalmSvg({ className }: { className: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 160 120"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M158 4C128 8 98 22 72 48M158 4C138 22 120 46 108 78M158 4C120 2 84 6 52 22M134 14L118 8M118 22L100 18M102 32L84 30M88 42L72 42M142 26L128 34M132 42L118 52M122 58L110 68"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path
        d="M158 4C144 4 134 10 124 18C136 16 146 14 158 4Z"
        fill="currentColor"
        opacity="0.35"
      />
    </svg>
  )
}

function SummerWavesSvg() {
  return (
    <svg
      className="studio-summer-waves"
      viewBox="0 0 1440 84"
      preserveAspectRatio="none"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="studio-summer-wave-back" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--skin-summer-wave-back)" stopOpacity="0.88" />
          <stop offset="100%" stopColor="var(--skin-summer-wave-back)" stopOpacity="0.25" />
        </linearGradient>
        <linearGradient id="studio-summer-wave-front" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="var(--skin-summer-wave-teal)" stopOpacity="0.72" />
          <stop offset="50%" stopColor="var(--skin-summer-wave-gold)" stopOpacity="0.65" />
          <stop offset="100%" stopColor="var(--skin-summer-wave-teal)" stopOpacity="0.78" />
        </linearGradient>
      </defs>
      <path
        d="M0 84V56C125 46 250 66 390 62C535 58 655 44 795 54C940 64 1090 48 1235 54C1330 58 1395 50 1440 48V84H0Z"
        fill="url(#studio-summer-wave-back)"
      />
      <path
        d="M0 84V64C110 56 215 72 340 74C475 76 595 66 725 72C860 78 995 66 1135 70C1255 73 1355 58 1440 60V84H0Z"
        fill="url(#studio-summer-wave-front)"
      />
      <path
        d="M0 64C110 56 215 72 340 74C475 76 595 66 725 72C860 78 995 66 1135 70C1255 73 1355 58 1440 60"
        stroke="var(--skin-summer-wave-rim)"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <ellipse cx="180" cy="74" rx="16" ry="1.4" fill="var(--skin-summer-wave-rim)" opacity="0.6" />
      <ellipse
        cx="740"
        cy="77"
        rx="22"
        ry="1.4"
        fill="var(--skin-summer-wave-rim)"
        opacity="0.55"
      />
      <ellipse
        cx="1275"
        cy="71"
        rx="18"
        ry="1.4"
        fill="var(--skin-summer-wave-rim)"
        opacity="0.65"
      />
    </svg>
  )
}

function TerminalFrameSvg() {
  return (
    <>
      <svg
        className="studio-terminal-brackets"
        viewBox="0 0 1440 900"
        preserveAspectRatio="none"
        fill="none"
        aria-hidden="true"
        focusable="false"
      >
        <path
          d="M14 42V14H42M1426 42V14H1398M14 858V886H42M1426 858V886H1398"
          stroke="currentColor"
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <svg
        className="studio-terminal-bottom-bezel"
        viewBox="0 0 1440 24"
        preserveAspectRatio="none"
        fill="none"
        aria-hidden="true"
        focusable="false"
      >
        <line
          x1="0"
          y1="22"
          x2="1440"
          y2="22"
          stroke="currentColor"
          strokeWidth="1.5"
          opacity="0.5"
        />
        <path
          d="M80 22V15M160 22V18M240 22V14M320 22V18M400 22V15M480 22V18M560 22V13M640 22V18M720 22V12M800 22V18M880 22V13M960 22V18M1040 22V15M1120 22V18M1200 22V14M1280 22V18M1360 22V15"
          stroke="currentColor"
          strokeWidth="1.2"
          opacity="0.45"
        />
      </svg>
    </>
  )
}

function WinterOverlay({ skinEffects }: { skinEffects: StudioSkinEffects }) {
  const activeFlakes =
    skinEffects === 'minimal'
      ? []
      : skinEffects === 'lively'
        ? winterFlakes
        : winterFlakes.filter((flake) => !flake.livelyOnly)

  return (
    <div
      className="studio-skin-overlay"
      data-skin-overlay="winter"
      data-skin-effects={skinEffects}
      aria-hidden="true"
    >
      <div className="studio-winter-aurora" />
      <div className="studio-winter-aurora-ribbon" />
      <IcicleFringeSvg />
      <CornerFrostSvg className="studio-winter-corner studio-winter-corner-left" />
      <CornerFrostSvg className="studio-winter-corner studio-winter-corner-right" />
      <WindowSnowbankSvg />
      {activeFlakes.length > 0 && (
        <div className="studio-winter-snow" data-snowfall={skinEffects}>
          {activeFlakes.map((flake, index) => {
            const style = {
              '--flake-x': `${flake.x}%`,
              '--flake-y': `${flake.y}%`,
              '--flake-size': `${flake.size}px`,
              '--flake-duration': `${flake.duration}s`,
              '--flake-delay': `${flake.delay}s`,
              '--flake-drift': `${flake.drift}px`,
              '--flake-opacity': String(flake.opacity),
            } as CSSProperties
            return (
              <span
                key={index}
                data-flake-tier={flake.tier}
                data-flake-reverse={flake.reverse ? 'true' : undefined}
                className={
                  flake.crystal
                    ? 'studio-winter-flake studio-winter-flake-crystal'
                    : 'studio-winter-flake'
                }
                style={style}
              >
                {flake.crystal && <CrystalFlakeSvg />}
              </span>
            )
          })}
        </div>
      )}
    </div>
  )
}

function SummerOverlay({ skinEffects }: { skinEffects: StudioSkinEffects }) {
  const activeFireflies =
    skinEffects === 'minimal'
      ? []
      : skinEffects === 'lively'
        ? summerFireflies
        : summerFireflies.filter((firefly) => !firefly.livelyOnly)

  return (
    <div
      className="studio-skin-overlay"
      data-skin-overlay="summer"
      data-skin-effects={skinEffects}
      aria-hidden="true"
    >
      <div className="studio-summer-sunbeam" />
      <div className="studio-summer-sun-ribbon" />
      <div className="studio-summer-sun-orb" />
      <SummerPalmSvg className="studio-summer-palm studio-summer-palm-right" />
      <SummerPalmSvg className="studio-summer-palm studio-summer-palm-left" />
      <SummerWavesSvg />
      {activeFireflies.length > 0 && (
        <div className="studio-summer-fireflies" data-fireflies={skinEffects}>
          {activeFireflies.map((firefly, index) => {
            const style = {
              '--firefly-x': `${firefly.x}%`,
              '--firefly-y': `${firefly.y}%`,
              '--firefly-size': `${firefly.size}px`,
              '--firefly-duration': `${firefly.duration}s`,
              '--firefly-delay': `${firefly.delay}s`,
              '--firefly-drift-x': `${firefly.driftX}px`,
              '--firefly-drift-y': `${firefly.driftY}px`,
              '--firefly-opacity': String(firefly.opacity),
            } as CSSProperties
            return (
              <span
                key={index}
                data-firefly-warmth={firefly.warmth}
                className="studio-summer-firefly"
                style={style}
              />
            )
          })}
        </div>
      )}
    </div>
  )
}

function TerminalOverlay({ skinEffects }: { skinEffects: StudioSkinEffects }) {
  const activeGlyphs =
    skinEffects === 'minimal'
      ? []
      : skinEffects === 'lively'
        ? terminalGlyphs
        : terminalGlyphs.filter((glyph) => !glyph.livelyOnly)

  return (
    <div
      className="studio-skin-overlay"
      data-skin-overlay="terminal"
      data-skin-effects={skinEffects}
      aria-hidden="true"
    >
      <div className="studio-terminal-scanlines" />
      <div className="studio-terminal-vignette" />
      {skinEffects !== 'minimal' && <div className="studio-terminal-sweep" />}
      <TerminalFrameSvg />
      {activeGlyphs.length > 0 && (
        <div className="studio-terminal-rain" data-terminal-rain={skinEffects}>
          {activeGlyphs.map((item, index) => {
            const style = {
              '--glyph-x': `${item.x}%`,
              '--glyph-y': `${item.y}%`,
              '--glyph-size': `${item.size}px`,
              '--glyph-duration': `${item.duration}s`,
              '--glyph-delay': `${item.delay}s`,
              '--glyph-opacity': String(item.opacity),
            } as CSSProperties
            return (
              <span key={index} className="studio-terminal-glyph" style={style}>
                {item.glyph}
              </span>
            )
          })}
        </div>
      )}
    </div>
  )
}

function CustomSkinOverlay({
  skin,
  skinEffects,
}: {
  skin: CustomStudioSkin
  skinEffects: StudioSkinEffects
}) {
  const particleKind = skin.particles.kind
  const direction =
    skin.particles.direction ??
    (particleKind === 'fireflies' || particleKind === 'embers'
      ? 'up'
      : particleKind === 'stars'
        ? 'float'
        : 'down')
  const customGlyphs = skin.particles.glyphs?.length ? skin.particles.glyphs : ['✦', '·', '◈', '✧']
  const activeParticles =
    skinEffects === 'minimal' || particleKind === 'none'
      ? []
      : skinEffects === 'lively'
        ? winterFlakes.slice(0, 32)
        : winterFlakes.slice(0, 16)

  return (
    <div
      className="studio-skin-overlay studio-custom-overlay"
      data-skin-overlay={skin.id}
      data-skin-custom="true"
      data-skin-effects={skinEffects}
      data-skin-backdrop={skin.backdrop}
      aria-hidden="true"
    >
      {skin.backdrop === 'aurora' && (
        <>
          <div className="studio-custom-aurora" />
          <div className="studio-custom-aurora-ribbon" />
        </>
      )}
      {skin.backdrop === 'sunbeam' && (
        <>
          <div className="studio-custom-sunbeam" />
          <div className="studio-custom-sun-orb" />
        </>
      )}
      {skin.backdrop === 'scanlines' && (
        <>
          <div className="studio-custom-scanlines" />
          <div className="studio-terminal-vignette" />
          {skinEffects !== 'minimal' && <div className="studio-custom-sweep" />}
        </>
      )}
      {skin.backdrop === 'starfield' && <div className="studio-custom-starfield" />}
      {skin.backdrop === 'mist' && <div className="studio-custom-mist" />}

      {skin.windowBottom === 'snowbank' && <WindowSnowbankSvg />}
      {skin.windowBottom === 'waves' && <SummerWavesSvg />}
      {skin.windowBottom === 'bezel' && <TerminalFrameSvg />}
      {skin.windowBottom === 'horizon' && (
        <svg
          className="studio-custom-horizon"
          viewBox="0 0 1440 72"
          preserveAspectRatio="none"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M0 72V48L180 28L360 44L560 20L760 42L980 24L1180 44L1340 30L1440 38V72H0Z"
            fill="var(--skin-custom-secondary)"
            opacity="0.18"
          />
          <path
            d="M0 72V58C240 48 480 66 720 56C960 46 1200 64 1440 54V72H0Z"
            fill="var(--skin-custom-accent)"
            opacity="0.16"
          />
        </svg>
      )}

      {activeParticles.length > 0 && (
        <div
          className="studio-custom-particles"
          data-particle-kind={particleKind}
          data-particle-direction={direction}
        >
          {activeParticles.map((item, index) => {
            const style = {
              '--particle-x': `${item.x}%`,
              '--particle-y': `${item.y}%`,
              '--particle-size': `${particleKind === 'petals' ? Math.max(7, item.size * 1.4) : particleKind === 'glyphs' ? 12 : Math.max(3, item.size)}px`,
              '--particle-duration': `${item.duration}s`,
              '--particle-delay': `${item.delay}s`,
              '--particle-drift': `${item.drift}px`,
              '--particle-opacity': String(Math.min(0.75, item.opacity + 0.14)),
            } as CSSProperties
            return (
              <span
                key={index}
                className={`studio-custom-particle studio-custom-particle-${particleKind}`}
                style={style}
              >
                {particleKind === 'glyphs' ? customGlyphs[index % customGlyphs.length] : null}
              </span>
            )
          })}
        </div>
      )}
    </div>
  )
}

/** Ambient non-interactive visual layer for the active opt-in Studio skin. */
export function StudioSkinOverlay() {
  const { skin, skinEffects, customSkins } = useAppPreferences(skinKeys)
  const resolved = resolveStudioSkin(skin, customSkins)
  if (resolved.kind === 'custom') {
    return <CustomSkinOverlay skin={resolved.skin} skinEffects={skinEffects} />
  }
  if (resolved.id === 'winter') return <WinterOverlay skinEffects={skinEffects} />
  if (resolved.id === 'summer') return <SummerOverlay skinEffects={skinEffects} />
  if (resolved.id === 'terminal') return <TerminalOverlay skinEffects={skinEffects} />
  return null
}
