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

type EmberSpec = {
  x: number
  y: number
  size: number
  duration: number
  delay: number
  driftX: number
  opacity: number
  kind: 'gold' | 'arcane'
  rune?: string
  livelyOnly?: boolean
}

type TacticalPingSpec = {
  x: number
  y: number
  glyph: string
  size: number
  duration: number
  delay: number
  opacity: number
  tone: 'amber' | 'nvg'
  livelyOnly?: boolean
}

type ViceBokehSpec = {
  x: number
  y: number
  size: number
  duration: number
  delay: number
  driftX: number
  driftY: number
  opacity: number
  tone: 'magenta' | 'cyan' | 'sunset'
  livelyOnly?: boolean
}

type StarSpec = {
  x: number
  y: number
  size: number
  duration: number
  delay: number
  opacity: number
  tone: 'white' | 'amber' | 'periwinkle'
  livelyOnly?: boolean
}

// Deterministic three-tier parallax snowfall so animations stay smooth and flicker-free.
const winterFlakes: readonly FlakeSpec[] = [
  { x: 4, y: 12, size: 2.5, duration: 24, delay: -3, drift: 14, opacity: 0.34, tier: 'far' },
  {
    x: 9,
    y: 40,
    size: 11,
    duration: 22,
    delay: -9,
    drift: -18,
    opacity: 0.36,
    tier: 'mid',
    crystal: true,
  },
  { x: 15, y: 74, size: 3, duration: 19, delay: -14, drift: 16, opacity: 0.44, tier: 'mid' },
  { x: 21, y: 24, size: 4.5, duration: 15, delay: -6, drift: -18, opacity: 0.48, tier: 'near' },
  { x: 27, y: 58, size: 2, duration: 26, delay: -11, drift: 12, opacity: 0.3, tier: 'far' },
  {
    x: 33,
    y: 16,
    size: 12,
    duration: 23,
    delay: -4,
    drift: 20,
    opacity: 0.34,
    tier: 'mid',
    crystal: true,
    reverse: true,
  },
  { x: 39, y: 66, size: 3, duration: 18, delay: -13, drift: -14, opacity: 0.44, tier: 'mid' },
  { x: 46, y: 34, size: 2.5, duration: 25, delay: -7, drift: 14, opacity: 0.32, tier: 'far' },
  { x: 52, y: 78, size: 4.5, duration: 14, delay: -2, drift: -16, opacity: 0.46, tier: 'near' },
  {
    x: 59,
    y: 20,
    size: 10,
    duration: 22,
    delay: -15,
    drift: -18,
    opacity: 0.34,
    tier: 'mid',
    crystal: true,
  },
  { x: 65, y: 52, size: 3, duration: 19, delay: -8, drift: 18, opacity: 0.42, tier: 'mid' },
  { x: 71, y: 28, size: 2, duration: 27, delay: -18, drift: -12, opacity: 0.3, tier: 'far' },
  { x: 77, y: 70, size: 3.5, duration: 16, delay: -5, drift: 16, opacity: 0.46, tier: 'mid' },
  {
    x: 83,
    y: 18,
    size: 11,
    duration: 24,
    delay: -12,
    drift: 18,
    opacity: 0.36,
    tier: 'mid',
    crystal: true,
    reverse: true,
  },
  { x: 88, y: 62, size: 3, duration: 18, delay: -10, drift: -16, opacity: 0.42, tier: 'mid' },
  { x: 93, y: 36, size: 4.5, duration: 14, delay: -1, drift: 14, opacity: 0.48, tier: 'near' },
  {
    x: 96,
    y: 72,
    size: 10,
    duration: 21,
    delay: -16,
    drift: -16,
    opacity: 0.34,
    tier: 'mid',
    crystal: true,
  },
  { x: 18, y: 86, size: 2.5, duration: 21, delay: -17, drift: 14, opacity: 0.38, tier: 'mid' },
  { x: 49, y: 44, size: 2.5, duration: 25, delay: -20, drift: -14, opacity: 0.32, tier: 'far' },
  { x: 74, y: 42, size: 4, duration: 15, delay: -9, drift: 18, opacity: 0.46, tier: 'near' },
  // Lively flurry extras
  {
    x: 6,
    y: 55,
    size: 4,
    duration: 12,
    delay: -5,
    drift: 22,
    opacity: 0.5,
    tier: 'near',
    livelyOnly: true,
  },
  {
    x: 12,
    y: 18,
    size: 3,
    duration: 15,
    delay: -11,
    drift: -20,
    opacity: 0.44,
    tier: 'mid',
    livelyOnly: true,
  },
  {
    x: 17,
    y: 64,
    size: 11,
    duration: 18,
    delay: -2,
    drift: 24,
    opacity: 0.38,
    tier: 'mid',
    crystal: true,
    livelyOnly: true,
  },
  {
    x: 25,
    y: 38,
    size: 4.5,
    duration: 12,
    delay: -8,
    drift: -22,
    opacity: 0.5,
    tier: 'near',
    livelyOnly: true,
  },
  {
    x: 31,
    y: 82,
    size: 3,
    duration: 16,
    delay: -13,
    drift: 18,
    opacity: 0.42,
    tier: 'mid',
    livelyOnly: true,
  },
  {
    x: 36,
    y: 14,
    size: 2.5,
    duration: 21,
    delay: -6,
    drift: -16,
    opacity: 0.36,
    tier: 'far',
    livelyOnly: true,
  },
  {
    x: 42,
    y: 52,
    size: 12,
    duration: 17,
    delay: -10,
    drift: 24,
    opacity: 0.38,
    tier: 'near',
    crystal: true,
    reverse: true,
    livelyOnly: true,
  },
  {
    x: 50,
    y: 74,
    size: 3.5,
    duration: 13,
    delay: -4,
    drift: -20,
    opacity: 0.46,
    tier: 'mid',
    livelyOnly: true,
  },
  {
    x: 56,
    y: 12,
    size: 5,
    duration: 11,
    delay: -7,
    drift: 24,
    opacity: 0.52,
    tier: 'near',
    livelyOnly: true,
  },
  {
    x: 62,
    y: 58,
    size: 3,
    duration: 15,
    delay: -14,
    drift: -18,
    opacity: 0.42,
    tier: 'mid',
    livelyOnly: true,
  },
  {
    x: 69,
    y: 34,
    size: 10,
    duration: 19,
    delay: -3,
    drift: 22,
    opacity: 0.38,
    tier: 'mid',
    crystal: true,
    livelyOnly: true,
  },
  {
    x: 75,
    y: 84,
    size: 4.5,
    duration: 12,
    delay: -9,
    drift: -24,
    opacity: 0.5,
    tier: 'near',
    livelyOnly: true,
  },
  {
    x: 81,
    y: 26,
    size: 3.5,
    duration: 14,
    delay: -12,
    drift: 20,
    opacity: 0.46,
    tier: 'mid',
    livelyOnly: true,
  },
  {
    x: 86,
    y: 62,
    size: 12,
    duration: 16.5,
    delay: -1,
    drift: -22,
    opacity: 0.4,
    tier: 'near',
    crystal: true,
    reverse: true,
    livelyOnly: true,
  },
  {
    x: 91,
    y: 32,
    size: 3.5,
    duration: 13.5,
    delay: -6,
    drift: 20,
    opacity: 0.46,
    tier: 'mid',
    livelyOnly: true,
  },
  {
    x: 95,
    y: 16,
    size: 5,
    duration: 11.5,
    delay: -10,
    drift: -20,
    opacity: 0.5,
    tier: 'near',
    livelyOnly: true,
  },
]

const summerFireflies: readonly FireflySpec[] = [
  {
    x: 6,
    y: 78,
    size: 3.5,
    duration: 12,
    delay: -2,
    driftX: 24,
    driftY: -48,
    opacity: 0.62,
    warmth: 'gold',
  },
  {
    x: 14,
    y: 42,
    size: 3,
    duration: 14,
    delay: -7,
    driftX: -20,
    driftY: -42,
    opacity: 0.48,
    warmth: 'amber',
  },
  {
    x: 23,
    y: 84,
    size: 4.5,
    duration: 12.5,
    delay: -4,
    driftX: 30,
    driftY: -56,
    opacity: 0.64,
    warmth: 'gold',
  },
  {
    x: 35,
    y: 28,
    size: 3,
    duration: 15,
    delay: -10,
    driftX: -18,
    driftY: -36,
    opacity: 0.44,
    warmth: 'coral',
  },
  {
    x: 48,
    y: 76,
    size: 4,
    duration: 13,
    delay: -5,
    driftX: 24,
    driftY: -50,
    opacity: 0.58,
    warmth: 'amber',
  },
  {
    x: 61,
    y: 36,
    size: 3,
    duration: 14,
    delay: -8,
    driftX: -22,
    driftY: -44,
    opacity: 0.46,
    warmth: 'gold',
  },
  {
    x: 72,
    y: 82,
    size: 4.5,
    duration: 11.5,
    delay: -3,
    driftX: -26,
    driftY: -58,
    opacity: 0.66,
    warmth: 'gold',
  },
  {
    x: 81,
    y: 52,
    size: 3.5,
    duration: 13.5,
    delay: -9,
    driftX: 20,
    driftY: -46,
    opacity: 0.54,
    warmth: 'coral',
  },
  {
    x: 89,
    y: 72,
    size: 4,
    duration: 12,
    delay: -1,
    driftX: -24,
    driftY: -54,
    opacity: 0.62,
    warmth: 'amber',
  },
  {
    x: 94,
    y: 24,
    size: 3,
    duration: 15,
    delay: -12,
    driftX: -18,
    driftY: -38,
    opacity: 0.5,
    warmth: 'gold',
  },
  {
    x: 18,
    y: 62,
    size: 3,
    duration: 13,
    delay: -6,
    driftX: 18,
    driftY: -44,
    opacity: 0.5,
    warmth: 'amber',
  },
  {
    x: 66,
    y: 66,
    size: 3.5,
    duration: 12.5,
    delay: -11,
    driftX: 22,
    driftY: -48,
    opacity: 0.56,
    warmth: 'gold',
  },
  // Lively summer fireflies extras
  {
    x: 9,
    y: 26,
    size: 4,
    duration: 10.5,
    delay: -4,
    driftX: 26,
    driftY: -52,
    opacity: 0.64,
    warmth: 'gold',
    livelyOnly: true,
  },
  {
    x: 29,
    y: 54,
    size: 5,
    duration: 11,
    delay: -8,
    driftX: -24,
    driftY: -60,
    opacity: 0.68,
    warmth: 'amber',
    livelyOnly: true,
  },
  {
    x: 42,
    y: 86,
    size: 3.5,
    duration: 10,
    delay: -2,
    driftX: 30,
    driftY: -56,
    opacity: 0.62,
    warmth: 'coral',
    livelyOnly: true,
  },
  {
    x: 55,
    y: 20,
    size: 3.5,
    duration: 12,
    delay: -6,
    driftX: -22,
    driftY: -40,
    opacity: 0.52,
    warmth: 'gold',
    livelyOnly: true,
  },
  {
    x: 76,
    y: 34,
    size: 4.5,
    duration: 10.5,
    delay: -5,
    driftX: -28,
    driftY: -54,
    opacity: 0.66,
    warmth: 'amber',
    livelyOnly: true,
  },
  {
    x: 85,
    y: 84,
    size: 4,
    duration: 11.5,
    delay: -9,
    driftX: -20,
    driftY: -58,
    opacity: 0.64,
    warmth: 'gold',
    livelyOnly: true,
  },
  {
    x: 96,
    y: 58,
    size: 3.5,
    duration: 10.8,
    delay: -3,
    driftX: -24,
    driftY: -48,
    opacity: 0.58,
    warmth: 'coral',
    livelyOnly: true,
  },
  {
    x: 51,
    y: 48,
    size: 4,
    duration: 11.2,
    delay: -7,
    driftX: 24,
    driftY: -50,
    opacity: 0.6,
    warmth: 'gold',
    livelyOnly: true,
  },
]

const terminalGlyphs: readonly MatrixGlyphSpec[] = [
  { x: 1.5, y: 12, glyph: '01λ>', size: 11, duration: 15, delay: -3, opacity: 0.36 },
  { x: 4.5, y: 58, glyph: '0xAF', size: 10, duration: 18, delay: -11, opacity: 0.3 },
  { x: 8, y: 30, glyph: '1011', size: 10, duration: 16, delay: -6, opacity: 0.28 },
  { x: 91, y: 20, glyph: '$_[]', size: 11, duration: 17, delay: -4, opacity: 0.34 },
  { x: 94, y: 66, glyph: '~/sh', size: 11, duration: 14, delay: -9, opacity: 0.3 },
  { x: 97.5, y: 38, glyph: '1100', size: 11, duration: 16, delay: -12, opacity: 0.36 },
  { x: 2.5, y: 76, glyph: '//>>', size: 10, duration: 19, delay: -14, opacity: 0.28 },
  { x: 95.5, y: 14, glyph: '#39F', size: 10, duration: 15, delay: -2, opacity: 0.3 },
  {
    x: 14,
    y: 12,
    glyph: '0110>',
    size: 11,
    duration: 11,
    delay: -4,
    opacity: 0.42,
    livelyOnly: true,
  },
  {
    x: 21,
    y: 48,
    glyph: '>_sh',
    size: 11,
    duration: 10,
    delay: -7,
    opacity: 0.38,
    livelyOnly: true,
  },
  {
    x: 28,
    y: 22,
    glyph: '0x7F',
    size: 11,
    duration: 12,
    delay: -2,
    opacity: 0.4,
    livelyOnly: true,
  },
  {
    x: 36,
    y: 66,
    glyph: 'λ::0',
    size: 12,
    duration: 10.5,
    delay: -9,
    opacity: 0.42,
    livelyOnly: true,
  },
  {
    x: 44,
    y: 30,
    glyph: '1001',
    size: 11,
    duration: 11.5,
    delay: -5,
    opacity: 0.38,
    livelyOnly: true,
  },
  {
    x: 52,
    y: 74,
    glyph: '[OK]',
    size: 11,
    duration: 12.5,
    delay: -8,
    opacity: 0.4,
    livelyOnly: true,
  },
  {
    x: 59,
    y: 18,
    glyph: '101>',
    size: 12,
    duration: 10,
    delay: -3,
    opacity: 0.42,
    livelyOnly: true,
  },
  {
    x: 66,
    y: 54,
    glyph: '::01',
    size: 11,
    duration: 11,
    delay: -10,
    opacity: 0.4,
    livelyOnly: true,
  },
  {
    x: 73,
    y: 28,
    glyph: '0x2A',
    size: 11,
    duration: 12,
    delay: -6,
    opacity: 0.38,
    livelyOnly: true,
  },
  {
    x: 79,
    y: 68,
    glyph: '110λ',
    size: 12,
    duration: 10.5,
    delay: -1,
    opacity: 0.42,
    livelyOnly: true,
  },
  {
    x: 85,
    y: 40,
    glyph: '/dev',
    size: 11,
    duration: 11.5,
    delay: -8,
    opacity: 0.38,
    livelyOnly: true,
  },
  {
    x: 48,
    y: 14,
    glyph: '0011',
    size: 10,
    duration: 9.5,
    delay: -4,
    opacity: 0.36,
    livelyOnly: true,
  },
]

const warcraftEmbers: readonly EmberSpec[] = [
  { x: 5, y: 82, size: 3.5, duration: 11, delay: -2, driftX: 22, opacity: 0.62, kind: 'gold' },
  {
    x: 12,
    y: 68,
    size: 11,
    duration: 17,
    delay: -8,
    driftX: -16,
    opacity: 0.34,
    kind: 'arcane',
    rune: '✦',
  },
  { x: 19, y: 88, size: 3, duration: 12.5, delay: -5, driftX: 18, opacity: 0.56, kind: 'gold' },
  { x: 29, y: 76, size: 4, duration: 13.5, delay: -10, driftX: -24, opacity: 0.58, kind: 'gold' },
  {
    x: 38,
    y: 62,
    size: 10,
    duration: 18,
    delay: -3,
    driftX: 14,
    opacity: 0.3,
    kind: 'arcane',
    rune: '❖',
  },
  { x: 47, y: 86, size: 3.5, duration: 11.5, delay: -6, driftX: 26, opacity: 0.6, kind: 'gold' },
  { x: 58, y: 74, size: 3, duration: 14, delay: -11, driftX: -20, opacity: 0.52, kind: 'gold' },
  {
    x: 67,
    y: 84,
    size: 11,
    duration: 16.5,
    delay: -4,
    driftX: 18,
    opacity: 0.34,
    kind: 'arcane',
    rune: '✧',
  },
  { x: 76, y: 78, size: 4, duration: 12, delay: -7, driftX: -22, opacity: 0.62, kind: 'gold' },
  { x: 84, y: 88, size: 3.5, duration: 10.5, delay: -1, driftX: 20, opacity: 0.64, kind: 'gold' },
  {
    x: 91,
    y: 70,
    size: 10,
    duration: 17.5,
    delay: -9,
    driftX: -14,
    opacity: 0.32,
    kind: 'arcane',
    rune: '✦',
  },
  { x: 95, y: 84, size: 3, duration: 13, delay: -12, driftX: -18, opacity: 0.54, kind: 'gold' },
  // Lively forge embers extras
  {
    x: 8,
    y: 92,
    size: 4.5,
    duration: 9.5,
    delay: -3,
    driftX: 28,
    opacity: 0.68,
    kind: 'gold',
    livelyOnly: true,
  },
  {
    x: 16,
    y: 80,
    size: 3.5,
    duration: 10.2,
    delay: -6,
    driftX: -24,
    opacity: 0.62,
    kind: 'gold',
    livelyOnly: true,
  },
  {
    x: 24,
    y: 90,
    size: 4,
    duration: 11,
    delay: -1,
    driftX: 30,
    opacity: 0.66,
    kind: 'gold',
    livelyOnly: true,
  },
  {
    x: 33,
    y: 84,
    size: 11,
    duration: 15,
    delay: -8,
    driftX: -18,
    opacity: 0.38,
    kind: 'arcane',
    rune: '❖',
    livelyOnly: true,
  },
  {
    x: 43,
    y: 94,
    size: 4.5,
    duration: 9.8,
    delay: -5,
    driftX: 26,
    opacity: 0.7,
    kind: 'gold',
    livelyOnly: true,
  },
  {
    x: 53,
    y: 82,
    size: 3.5,
    duration: 10.8,
    delay: -9,
    driftX: -22,
    opacity: 0.6,
    kind: 'gold',
    livelyOnly: true,
  },
  {
    x: 63,
    y: 92,
    size: 4,
    duration: 9.6,
    delay: -2,
    driftX: 24,
    opacity: 0.68,
    kind: 'gold',
    livelyOnly: true,
  },
  {
    x: 72,
    y: 86,
    size: 10,
    duration: 14.5,
    delay: -7,
    driftX: -20,
    opacity: 0.36,
    kind: 'arcane',
    rune: '✦',
    livelyOnly: true,
  },
  {
    x: 81,
    y: 90,
    size: 4.5,
    duration: 10,
    delay: -4,
    driftX: -26,
    opacity: 0.68,
    kind: 'gold',
    livelyOnly: true,
  },
  {
    x: 89,
    y: 84,
    size: 3.5,
    duration: 11.2,
    delay: -10,
    driftX: 22,
    opacity: 0.62,
    kind: 'gold',
    livelyOnly: true,
  },
  {
    x: 96,
    y: 92,
    size: 4,
    duration: 9.4,
    delay: -6,
    driftX: -24,
    opacity: 0.66,
    kind: 'gold',
    livelyOnly: true,
  },
]

const codPings: readonly TacticalPingSpec[] = [
  { x: 5, y: 22, glyph: '+', size: 10, duration: 9, delay: -2, opacity: 0.34, tone: 'amber' },
  { x: 11, y: 74, glyph: '·', size: 12, duration: 11, delay: -6, opacity: 0.3, tone: 'nvg' },
  { x: 88, y: 18, glyph: '+', size: 10, duration: 10, delay: -4, opacity: 0.34, tone: 'nvg' },
  { x: 94, y: 66, glyph: '×', size: 10, duration: 12, delay: -8, opacity: 0.32, tone: 'amber' },
  { x: 92, y: 38, glyph: '+', size: 9, duration: 9.5, delay: -1, opacity: 0.28, tone: 'amber' },
  { x: 4, y: 54, glyph: '·', size: 12, duration: 10.5, delay: -5, opacity: 0.28, tone: 'nvg' },
  { x: 18, y: 86, glyph: '+', size: 10, duration: 11, delay: -9, opacity: 0.28, tone: 'amber' },
  { x: 82, y: 84, glyph: '+', size: 10, duration: 10, delay: -3, opacity: 0.3, tone: 'nvg' },
  // Lively radar extras
  {
    x: 24,
    y: 24,
    glyph: '×',
    size: 10,
    duration: 8.5,
    delay: -2,
    opacity: 0.36,
    tone: 'amber',
    livelyOnly: true,
  },
  {
    x: 35,
    y: 62,
    glyph: '+',
    size: 10,
    duration: 9,
    delay: -5,
    opacity: 0.32,
    tone: 'nvg',
    livelyOnly: true,
  },
  {
    x: 48,
    y: 16,
    glyph: '+',
    size: 10,
    duration: 8,
    delay: -1,
    opacity: 0.34,
    tone: 'amber',
    livelyOnly: true,
  },
  {
    x: 57,
    y: 76,
    glyph: '×',
    size: 10,
    duration: 9.5,
    delay: -7,
    opacity: 0.34,
    tone: 'nvg',
    livelyOnly: true,
  },
  {
    x: 68,
    y: 28,
    glyph: '+',
    size: 10,
    duration: 8.8,
    delay: -4,
    opacity: 0.34,
    tone: 'amber',
    livelyOnly: true,
  },
  {
    x: 76,
    y: 58,
    glyph: '·',
    size: 13,
    duration: 9.2,
    delay: -6,
    opacity: 0.32,
    tone: 'nvg',
    livelyOnly: true,
  },
  {
    x: 31,
    y: 42,
    glyph: '+',
    size: 9,
    duration: 8.4,
    delay: -3,
    opacity: 0.3,
    tone: 'amber',
    livelyOnly: true,
  },
  {
    x: 64,
    y: 46,
    glyph: '+',
    size: 9,
    duration: 9.6,
    delay: -8,
    opacity: 0.3,
    tone: 'nvg',
    livelyOnly: true,
  },
]

const gta6Bokeh: readonly ViceBokehSpec[] = [
  {
    x: 7,
    y: 72,
    size: 5,
    duration: 13,
    delay: -2,
    driftX: 24,
    driftY: -36,
    opacity: 0.5,
    tone: 'magenta',
  },
  {
    x: 16,
    y: 34,
    size: 4,
    duration: 15,
    delay: -7,
    driftX: -20,
    driftY: -28,
    opacity: 0.44,
    tone: 'cyan',
  },
  {
    x: 28,
    y: 82,
    size: 6,
    duration: 14,
    delay: -4,
    driftX: 26,
    driftY: -44,
    opacity: 0.48,
    tone: 'sunset',
  },
  {
    x: 44,
    y: 24,
    size: 4,
    duration: 16,
    delay: -10,
    driftX: -18,
    driftY: -30,
    opacity: 0.42,
    tone: 'magenta',
  },
  {
    x: 62,
    y: 78,
    size: 5.5,
    duration: 13.5,
    delay: -5,
    driftX: 22,
    driftY: -42,
    opacity: 0.5,
    tone: 'cyan',
  },
  {
    x: 75,
    y: 38,
    size: 4.5,
    duration: 14.5,
    delay: -9,
    driftX: -22,
    driftY: -36,
    opacity: 0.46,
    tone: 'sunset',
  },
  {
    x: 86,
    y: 68,
    size: 5,
    duration: 12.5,
    delay: -1,
    driftX: -24,
    driftY: -40,
    opacity: 0.52,
    tone: 'magenta',
  },
  {
    x: 93,
    y: 28,
    size: 4,
    duration: 15.5,
    delay: -12,
    driftX: -16,
    driftY: -32,
    opacity: 0.44,
    tone: 'cyan',
  },
  {
    x: 21,
    y: 58,
    size: 4,
    duration: 14,
    delay: -6,
    driftX: 18,
    driftY: -34,
    opacity: 0.44,
    tone: 'cyan',
  },
  {
    x: 81,
    y: 84,
    size: 5.5,
    duration: 13,
    delay: -3,
    driftX: -20,
    driftY: -46,
    opacity: 0.5,
    tone: 'sunset',
  },
  // Lively Vice nights extras
  {
    x: 11,
    y: 22,
    size: 5,
    duration: 11,
    delay: -4,
    driftX: 24,
    driftY: -38,
    opacity: 0.56,
    tone: 'cyan',
    livelyOnly: true,
  },
  {
    x: 34,
    y: 52,
    size: 6.5,
    duration: 12,
    delay: -8,
    driftX: -26,
    driftY: -46,
    opacity: 0.54,
    tone: 'magenta',
    livelyOnly: true,
  },
  {
    x: 52,
    y: 86,
    size: 5,
    duration: 11.5,
    delay: -2,
    driftX: 28,
    driftY: -48,
    opacity: 0.56,
    tone: 'sunset',
    livelyOnly: true,
  },
  {
    x: 68,
    y: 20,
    size: 4.5,
    duration: 13,
    delay: -6,
    driftX: -20,
    driftY: -32,
    opacity: 0.48,
    tone: 'magenta',
    livelyOnly: true,
  },
  {
    x: 79,
    y: 54,
    size: 6,
    duration: 11.2,
    delay: -5,
    driftX: -24,
    driftY: -44,
    opacity: 0.56,
    tone: 'cyan',
    livelyOnly: true,
  },
  {
    x: 90,
    y: 80,
    size: 5,
    duration: 12.2,
    delay: -9,
    driftX: -22,
    driftY: -46,
    opacity: 0.54,
    tone: 'sunset',
    livelyOnly: true,
  },
  {
    x: 40,
    y: 70,
    size: 5.5,
    duration: 11.8,
    delay: -7,
    driftX: 22,
    driftY: -42,
    opacity: 0.52,
    tone: 'cyan',
    livelyOnly: true,
  },
  {
    x: 58,
    y: 42,
    size: 4.5,
    duration: 12.6,
    delay: -3,
    driftX: 20,
    driftY: -38,
    opacity: 0.5,
    tone: 'magenta',
    livelyOnly: true,
  },
]

const starTrekStars: readonly StarSpec[] = [
  { x: 6, y: 14, size: 2, duration: 9, delay: -2, opacity: 0.55, tone: 'white' },
  { x: 14, y: 48, size: 2.5, duration: 11, delay: -6, opacity: 0.48, tone: 'periwinkle' },
  { x: 22, y: 26, size: 2, duration: 10, delay: -4, opacity: 0.45, tone: 'white' },
  { x: 31, y: 74, size: 2.5, duration: 12, delay: -8, opacity: 0.5, tone: 'amber' },
  { x: 42, y: 18, size: 2, duration: 9.5, delay: -1, opacity: 0.52, tone: 'white' },
  { x: 51, y: 62, size: 2, duration: 11.5, delay: -5, opacity: 0.42, tone: 'periwinkle' },
  { x: 63, y: 28, size: 2.5, duration: 10.5, delay: -7, opacity: 0.54, tone: 'white' },
  { x: 72, y: 82, size: 2, duration: 12.5, delay: -3, opacity: 0.46, tone: 'amber' },
  { x: 81, y: 20, size: 2.5, duration: 9, delay: -9, opacity: 0.56, tone: 'periwinkle' },
  { x: 89, y: 54, size: 2, duration: 11, delay: -4, opacity: 0.48, tone: 'white' },
  { x: 94, y: 32, size: 2.5, duration: 10, delay: -6, opacity: 0.54, tone: 'amber' },
  { x: 18, y: 84, size: 2, duration: 12, delay: -10, opacity: 0.46, tone: 'white' },
  { x: 57, y: 12, size: 2, duration: 10, delay: -2, opacity: 0.5, tone: 'white' },
  { x: 86, y: 76, size: 2.5, duration: 11.5, delay: -8, opacity: 0.52, tone: 'periwinkle' },
  // Lively warp stars extras
  {
    x: 9,
    y: 34,
    size: 2.5,
    duration: 5.2,
    delay: -1.5,
    opacity: 0.62,
    tone: 'white',
    livelyOnly: true,
  },
  {
    x: 26,
    y: 58,
    size: 2.5,
    duration: 4.8,
    delay: -3.2,
    opacity: 0.58,
    tone: 'periwinkle',
    livelyOnly: true,
  },
  {
    x: 37,
    y: 40,
    size: 2,
    duration: 5.6,
    delay: -0.8,
    opacity: 0.56,
    tone: 'amber',
    livelyOnly: true,
  },
  {
    x: 48,
    y: 78,
    size: 2.5,
    duration: 4.6,
    delay: -2.4,
    opacity: 0.62,
    tone: 'white',
    livelyOnly: true,
  },
  {
    x: 60,
    y: 44,
    size: 2.5,
    duration: 5.1,
    delay: -4.1,
    opacity: 0.58,
    tone: 'periwinkle',
    livelyOnly: true,
  },
  {
    x: 69,
    y: 16,
    size: 2,
    duration: 4.9,
    delay: -1.9,
    opacity: 0.6,
    tone: 'white',
    livelyOnly: true,
  },
  {
    x: 77,
    y: 64,
    size: 2.5,
    duration: 5.4,
    delay: -3.6,
    opacity: 0.62,
    tone: 'amber',
    livelyOnly: true,
  },
  {
    x: 92,
    y: 14,
    size: 2.5,
    duration: 4.7,
    delay: -0.6,
    opacity: 0.64,
    tone: 'white',
    livelyOnly: true,
  },
  {
    x: 33,
    y: 10,
    size: 2,
    duration: 5.5,
    delay: -2.8,
    opacity: 0.56,
    tone: 'periwinkle',
    livelyOnly: true,
  },
  {
    x: 66,
    y: 88,
    size: 2.5,
    duration: 5.0,
    delay: -1.2,
    opacity: 0.6,
    tone: 'white',
    livelyOnly: true,
  },
]

function CrystalFlakeSvg() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M12 2v20M2 12h20M4.93 4.93l14.14 14.14M19.07 4.93L4.93 19.07M12 5l-2-2m2 2l2-2M12 19l-2 2m2-2l2 2M5 12l-2-2m2 2l-2 2M19 12l2-2m-2 2l2 2"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  )
}

function SummerPalmSilhouetteSvg() {
  return (
    <svg
      className="studio-summer-palm-canopy"
      viewBox="0 0 240 160"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M240 0C205 14 176 34 150 64C178 46 206 32 240 24V0Z"
        fill="currentColor"
        opacity="0.32"
      />
      <path
        d="M240 0C196 4 152 16 112 40C146 24 188 16 240 14V0Z"
        fill="currentColor"
        opacity="0.24"
      />
      <path
        d="M240 6C218 32 200 62 190 98C208 66 222 42 240 26V6Z"
        fill="currentColor"
        opacity="0.28"
      />
      <path
        d="M240 0C200 18 164 42 134 74M240 0C188 8 140 22 98 48M240 4C214 36 196 72 184 114"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
        opacity="0.48"
      />
    </svg>
  )
}

function WinterCornerFrost({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" fill="none" aria-hidden="true" focusable="false">
      <path d="M2 52V10a8 8 0 0 1 8-8h42" stroke="currentColor" strokeWidth="1.2" opacity="0.45" />
      <path
        d="M12 12l14 14M18 12l-6 6M12 18l6-6M22 6l4 4M6 22l4 4M26 26l6 2m-6-2l2 6"
        stroke="currentColor"
        strokeWidth="1.15"
        strokeLinecap="round"
        opacity="0.62"
      />
      <circle cx="12" cy="12" r="2.2" fill="currentColor" opacity="0.82" />
      <circle cx="26" cy="26" r="1.4" fill="currentColor" opacity="0.7" />
    </svg>
  )
}

function WarcraftCornerClasp({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 56 56" fill="none" aria-hidden="true" focusable="false">
      {/* Outer forged gold bracket */}
      <path
        d="M3 46V9a6 6 0 0 1 6-6h37"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="square"
      />
      {/* Inner ironwork bevel */}
      <path d="M9 36V12a3 3 0 0 1 3-3h24" stroke="currentColor" strokeWidth="1.2" opacity="0.62" />
      {/* Forged filigree diagonal & fleur tips */}
      <path
        d="M9 9l10 10M15 9l4 4M9 15l4 4"
        stroke="currentColor"
        strokeWidth="1.2"
        opacity="0.72"
      />
      <path d="M46 3l-4 4M3 46l4-4" stroke="currentColor" strokeWidth="1.4" opacity="0.75" />
      {/* Corner arcane sapphire gemstone inlaid in gold setting */}
      <polygon points="10,4 16,10 10,16 4,10" fill="currentColor" opacity="0.92" />
      <polygon points="10,6.4 13.6,10 10,13.6 6.4,10" fill="#38bdf8" />
      {/* Forged rivets */}
      <circle cx="28" cy="3.5" r="1.6" fill="currentColor" opacity="0.9" />
      <circle cx="42" cy="3.5" r="1.4" fill="currentColor" opacity="0.8" />
      <circle cx="3.5" cy="28" r="1.6" fill="currentColor" opacity="0.9" />
      <circle cx="3.5" cy="42" r="1.4" fill="currentColor" opacity="0.8" />
    </svg>
  )
}

function CodCornerReticle({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 40 40" fill="none" aria-hidden="true" focusable="false">
      <path d="M2 30V2h28" stroke="currentColor" strokeWidth="1.8" />
      <path
        d="M2 12h6M12 2v6M2 22h4M22 2v4"
        stroke="currentColor"
        strokeWidth="1.15"
        opacity="0.65"
      />
      <rect x="5" y="5" width="3.5" height="3.5" fill="currentColor" opacity="0.9" />
      <path d="M12 12h5v5" stroke="#84cc16" strokeWidth="1.1" opacity="0.72" />
    </svg>
  )
}

function CodTacticalRadarSvg() {
  return (
    <div className="studio-cod-radar-scope" aria-hidden="true">
      <svg viewBox="0 0 140 140" fill="none" focusable="false">
        <circle cx="70" cy="70" r="62" stroke="currentColor" strokeWidth="1" opacity="0.28" />
        <circle
          cx="70"
          cy="70"
          r="42"
          stroke="currentColor"
          strokeWidth="0.9"
          strokeDasharray="3 4"
          opacity="0.24"
        />
        <circle cx="70" cy="70" r="22" stroke="currentColor" strokeWidth="0.9" opacity="0.22" />
        <path d="M70 8v124M8 70h124" stroke="currentColor" strokeWidth="0.8" opacity="0.2" />
        <circle cx="94" cy="44" r="2.6" fill="#f59e0b" className="studio-flyer-strobe" />
        <circle cx="46" cy="86" r="2.1" fill="#84cc16" opacity="0.8" />
      </svg>
      <div className="studio-cod-radar-beam" />
    </div>
  )
}

function Gta6LeftPalmSilhouetteSvg() {
  return (
    <svg
      className="studio-gta6-palm-left"
      viewBox="0 0 180 180"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M22 180C32 138 46 102 64 68"
        stroke="currentColor"
        strokeWidth="4.5"
        strokeLinecap="round"
        opacity="0.34"
      />
      <path d="M64 68C94 56 126 60 150 76C122 68 94 68 66 76Z" fill="currentColor" opacity="0.32" />
      <path d="M64 68C88 44 116 36 142 44C114 48 90 56 66 72Z" fill="currentColor" opacity="0.28" />
      <path d="M64 68C60 40 44 22 22 14C40 28 52 46 60 70Z" fill="currentColor" opacity="0.28" />
      <path d="M64 68C38 52 16 54 0 66C20 62 42 64 62 74Z" fill="currentColor" opacity="0.3" />
    </svg>
  )
}

function StarTrekLcarsElbowSvg({ className }: { className: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 148 58"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      {/* Classic sweeping Enterprise-D LCARS inner-radius elbow */}
      <path d="M0 0H148V12H36C22 12 14 20 14 34V58H0V0Z" fill="currentColor" />
      <rect x="116" y="0" width="4" height="12" fill="var(--skin-lcars-gap)" />
      <rect x="0" y="42" width="14" height="3.5" fill="var(--skin-lcars-gap)" />
    </svg>
  )
}

function Gta6PalmSilhouetteSvg() {
  return (
    <svg
      className="studio-gta6-palm"
      viewBox="0 0 220 200"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M174 200C166 154 152 114 134 78"
        stroke="currentColor"
        strokeWidth="5"
        strokeLinecap="round"
        opacity="0.34"
      />
      <path
        d="M134 78C104 68 74 72 48 90C76 80 104 80 134 86Z"
        fill="currentColor"
        opacity="0.32"
      />
      <path
        d="M134 78C108 54 78 46 50 54C80 56 106 64 132 82Z"
        fill="currentColor"
        opacity="0.28"
      />
      <path
        d="M134 78C136 48 152 28 178 18C158 34 146 54 138 80Z"
        fill="currentColor"
        opacity="0.3"
      />
      <path
        d="M134 78C162 58 190 56 214 68C188 64 162 68 136 84Z"
        fill="currentColor"
        opacity="0.32"
      />
      <path
        d="M134 78C156 80 176 94 192 118C172 100 154 90 132 86Z"
        fill="currentColor"
        opacity="0.26"
      />
    </svg>
  )
}

function StarfleetGalaxyShipSvg() {
  return (
    <svg viewBox="0 0 140 52" fill="none" aria-hidden="true" focusable="false">
      {/* Warp plasma trail */}
      <path
        d="M0 13h44M4 37h40"
        stroke="#9999ff"
        strokeWidth="1.6"
        strokeLinecap="round"
        opacity="0.48"
      />
      <path
        d="M18 13h26M18 37h26"
        stroke="#38bdf8"
        strokeWidth="2.4"
        strokeLinecap="round"
        opacity="0.72"
      />
      {/* Twin warp nacelles */}
      <rect x="38" y="10" width="38" height="5.5" rx="2.7" fill="#cbd5e1" opacity="0.92" />
      <rect x="40" y="11.5" width="24" height="2.4" rx="1.2" fill="#38bdf8" />
      <circle cx="74" cy="12.7" r="2.2" fill="#ff6644" />
      <rect x="38" y="34.5" width="38" height="5.5" rx="2.7" fill="#cbd5e1" opacity="0.92" />
      <rect x="40" y="36" width="24" height="2.4" rx="1.2" fill="#38bdf8" />
      <circle cx="74" cy="37.2" r="2.2" fill="#ff6644" />
      {/* Swept pylons + engineering hull */}
      <path d="M58 15L74 23M58 35L74 27" stroke="#94a3b8" strokeWidth="2.8" strokeLinecap="round" />
      <path d="M54 25c0-3 12-5 28-5h14v10H82c-16 0-28-2-28-5Z" fill="#e2e8f0" opacity="0.9" />
      <circle cx="94" cy="25" r="2.2" fill="#ff9933" />
      {/* Iconic Galaxy-class oval saucer */}
      <ellipse cx="108" cy="25" rx="27" ry="11.5" fill="#f1f5f9" opacity="0.95" />
      <ellipse
        cx="108"
        cy="25"
        rx="20"
        ry="7.5"
        stroke="#94a3b8"
        strokeWidth="0.9"
        opacity="0.55"
      />
      <ellipse cx="111" cy="25" rx="5.5" ry="2.4" fill="#ff9933" opacity="0.88" />
    </svg>
  )
}

function StarfleetShuttleSvg() {
  return (
    <svg viewBox="0 0 72 28" fill="none" aria-hidden="true" focusable="false">
      <path d="M0 14h22" stroke="#ffcc99" strokeWidth="1.6" strokeLinecap="round" opacity="0.55" />
      <rect x="18" y="6" width="22" height="3.2" rx="1.6" fill="#94a3b8" />
      <rect x="20" y="7" width="12" height="1.4" rx="0.7" fill="#38bdf8" />
      <rect x="18" y="18.8" width="22" height="3.2" rx="1.6" fill="#94a3b8" />
      <rect x="20" y="19.8" width="12" height="1.4" rx="0.7" fill="#38bdf8" />
      <path d="M22 10h26l14 4-14 4H22v-8Z" fill="#e2e8f0" opacity="0.92" />
      <path d="M46 11.5l10 2.5-10 2.5v-5Z" fill="#ff9933" opacity="0.88" />
    </svg>
  )
}

function WarcraftGryphonSvg() {
  return (
    <svg viewBox="0 0 108 46" fill="none" aria-hidden="true" focusable="false">
      {/* Swept rear wing */}
      <path d="M44 21C34 11 22 5 8 4C16 11 24 16 32 20L44 21Z" fill="currentColor" opacity="0.58" />
      {/* Soaring primary feathered wing */}
      <path d="M52 22C46 10 38 3 24 2C31 9 35 14 37 19L52 22Z" fill="currentColor" opacity="0.88" />
      {/* Lion body, tail tuft, eagle crest & beak */}
      <path
        d="M14 29C22 28 28 24 36 22C46 19 60 19 72 20C79 18 85 15 92 17C96 18 99 20 102 22C97 23 93 23 89 22C84 25 76 28 65 28C57 31 46 34 36 33C29 33 21 32 14 29Z"
        fill="currentColor"
      />
      {/* Swept lower wing tip */}
      <path d="M54 27C46 34 36 39 24 42C34 36 42 32 48 27H54Z" fill="currentColor" opacity="0.72" />
      <circle cx="89" cy="19.5" r="1.4" fill="#38bdf8" />
    </svg>
  )
}

function CodReconDroneSvg() {
  return (
    <svg viewBox="0 0 96 36" fill="none" aria-hidden="true" focusable="false">
      <path d="M8 18h64l14 0-14 2H18l-10-2Z" fill="currentColor" opacity="0.88" />
      <path d="M42 18L28 3h5l22 15-22 15h-5l14-15Z" fill="currentColor" opacity="0.82" />
      <path d="M18 18L10 10h4l10 8-10 8h-4l8-8Z" fill="currentColor" opacity="0.78" />
      <circle cx="72" cy="18" r="2" fill="#84cc16" className="studio-flyer-strobe" />
    </svg>
  )
}

function Gta6ChopperSvg() {
  return (
    <svg viewBox="0 0 112 52" fill="none" aria-hidden="true" focusable="false">
      {/* Vice searchlight cone */}
      <path d="M74 25L108 52H68L74 25Z" fill="#22d3ee" opacity="0.18" />
      <rect x="24" y="6" width="66" height="1.8" rx="0.9" fill="currentColor" opacity="0.78" />
      <rect x="55" y="7" width="3" height="6" fill="currentColor" />
      <path d="M42 13h26c10 0 18 5 20 11H44l-6-4H14l-6-4h4l5 3h21l4-6Z" fill="currentColor" />
      <path d="M62 15h10c5 0 9 3 11 6H62v-6Z" fill="#22d3ee" opacity="0.78" />
      <path
        d="M42 27h34M48 24v3M68 24v3"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx="10" cy="17" r="2" fill="#ff2e97" className="studio-flyer-strobe" />
      <circle cx="74" cy="25" r="1.8" fill="#22d3ee" />
    </svg>
  )
}

function SummerSeagullSvg() {
  return (
    <svg viewBox="0 0 64 22" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M2 14C10 6 20 6 32 14C44 6 54 6 62 14C52 10 42 11 32 17C22 11 12 10 2 14Z"
        fill="currentColor"
      />
    </svg>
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
      <div className="studio-winter-aurora-curtain" />
      <WinterCornerFrost className="studio-winter-frost studio-winter-frost-bl" />
      <WinterCornerFrost className="studio-winter-frost studio-winter-frost-br" />
      <div className="studio-winter-edge-glow" />
      {skinEffects !== 'minimal' && (
        <div className="studio-skin-flyer studio-winter-comet" aria-hidden="true" />
      )}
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
      <div className="studio-summer-sun-rays" />
      <div className="studio-summer-sun-ribbon" />
      <div className="studio-summer-sun-orb" />
      <SummerPalmSilhouetteSvg />
      <div className="studio-summer-water-shimmer" />
      <div className="studio-summer-coastal-rim" />
      {skinEffects !== 'minimal' && (
        <>
          <div className="studio-skin-flyer studio-summer-gull studio-summer-gull-1">
            <SummerSeagullSvg />
          </div>
          <div className="studio-skin-flyer studio-summer-gull studio-summer-gull-2">
            <SummerSeagullSvg />
          </div>
        </>
      )}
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
      {skinEffects !== 'minimal' && (
        <>
          <div className="studio-terminal-sweep" />
          <div className="studio-skin-flyer studio-terminal-packet">0x7F -&gt; ACK [OK]</div>
        </>
      )}
      <span className="studio-terminal-corner studio-terminal-corner-tl" />
      <span className="studio-terminal-corner studio-terminal-corner-tr" />
      <span className="studio-terminal-corner studio-terminal-corner-bl" />
      <span className="studio-terminal-corner studio-terminal-corner-br" />
      <span className="studio-terminal-tty-meta studio-terminal-tty-left">tty0 // P31-CRT</span>
      <span className="studio-terminal-tty-meta studio-terminal-tty-right">UTF-8 · LF</span>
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

function WarcraftOverlay({ skinEffects }: { skinEffects: StudioSkinEffects }) {
  const activeEmbers =
    skinEffects === 'minimal'
      ? []
      : skinEffects === 'lively'
        ? warcraftEmbers
        : warcraftEmbers.filter((ember) => !ember.livelyOnly)

  return (
    <div
      className="studio-skin-overlay"
      data-skin-overlay="warcraft"
      data-skin-effects={skinEffects}
      aria-hidden="true"
    >
      <div className="studio-warcraft-atmosphere" />
      <div className="studio-warcraft-hearth-underglow" />
      <div className="studio-warcraft-forge-glow" />
      <WarcraftCornerClasp className="studio-warcraft-corner studio-warcraft-corner-tr" />
      <WarcraftCornerClasp className="studio-warcraft-corner studio-warcraft-corner-bl" />
      <WarcraftCornerClasp className="studio-warcraft-corner studio-warcraft-corner-br" />
      {skinEffects !== 'minimal' && (
        <div className="studio-skin-flyer studio-warcraft-gryphon">
          <WarcraftGryphonSvg />
        </div>
      )}
      {activeEmbers.length > 0 && (
        <div className="studio-warcraft-embers" data-warcraft-embers={skinEffects}>
          {activeEmbers.map((ember, index) => {
            const style = {
              '--ember-x': `${ember.x}%`,
              '--ember-y': `${ember.y}%`,
              '--ember-size': `${ember.size}px`,
              '--ember-duration': `${ember.duration}s`,
              '--ember-delay': `${ember.delay}s`,
              '--ember-drift-x': `${ember.driftX}px`,
              '--ember-opacity': String(ember.opacity),
            } as CSSProperties
            return (
              <span
                key={index}
                data-ember-kind={ember.kind}
                className={
                  ember.rune
                    ? 'studio-warcraft-ember studio-warcraft-ember-rune'
                    : 'studio-warcraft-ember'
                }
                style={style}
              >
                {ember.rune ?? null}
              </span>
            )
          })}
        </div>
      )}
    </div>
  )
}

function CallOfDutyOverlay({ skinEffects }: { skinEffects: StudioSkinEffects }) {
  const activePings =
    skinEffects === 'minimal'
      ? []
      : skinEffects === 'lively'
        ? codPings
        : codPings.filter((ping) => !ping.livelyOnly)

  return (
    <div
      className="studio-skin-overlay"
      data-skin-overlay="call-of-duty"
      data-skin-effects={skinEffects}
      aria-hidden="true"
    >
      <div className="studio-cod-grid" />
      <div className="studio-cod-vignette" />
      <div className="studio-cod-compass" aria-hidden="true">
        <span>330</span>
        <span>·</span>
        <span>NW</span>
        <span>·</span>
        <span>000</span>
        <span className="studio-cod-compass-heading">N</span>
        <span>015</span>
        <span>·</span>
        <span>030</span>
        <span>·</span>
        <span>NE</span>
        <span>·</span>
        <span>060</span>
      </div>
      {skinEffects !== 'minimal' && <div className="studio-cod-radar-sweep" />}
      {skinEffects !== 'minimal' && <CodTacticalRadarSvg />}
      <CodCornerReticle className="studio-cod-corner studio-cod-corner-tr" />
      <CodCornerReticle className="studio-cod-corner studio-cod-corner-bl" />
      <CodCornerReticle className="studio-cod-corner studio-cod-corner-br" />
      <span className="studio-cod-meta studio-cod-meta-left">OP-DOVO // SEC-04</span>
      <span className="studio-cod-meta studio-cod-meta-right">
        <span className="studio-cod-live-dot" />
        SAT-LINK · NVG READY
      </span>
      {skinEffects !== 'minimal' && (
        <div className="studio-skin-flyer studio-cod-drone">
          <CodReconDroneSvg />
        </div>
      )}
      {activePings.length > 0 && (
        <div className="studio-cod-telemetry" data-cod-telemetry={skinEffects}>
          {activePings.map((ping, index) => {
            const style = {
              '--ping-x': `${ping.x}%`,
              '--ping-y': `${ping.y}%`,
              '--ping-size': `${ping.size}px`,
              '--ping-duration': `${ping.duration}s`,
              '--ping-delay': `${ping.delay}s`,
              '--ping-opacity': String(ping.opacity),
            } as CSSProperties
            return (
              <span
                key={index}
                data-ping-tone={ping.tone}
                className="studio-cod-ping"
                style={style}
              >
                {ping.glyph}
              </span>
            )
          })}
        </div>
      )}
    </div>
  )
}

function Gta6Overlay({ skinEffects }: { skinEffects: StudioSkinEffects }) {
  const activeBokeh =
    skinEffects === 'minimal'
      ? []
      : skinEffects === 'lively'
        ? gta6Bokeh
        : gta6Bokeh.filter((item) => !item.livelyOnly)

  return (
    <div
      className="studio-skin-overlay"
      data-skin-overlay="gta-6"
      data-skin-effects={skinEffects}
      aria-hidden="true"
    >
      <div className="studio-gta6-atmosphere" />
      <div className="studio-gta6-horizon-grid" />
      <div className="studio-gta6-sun" />
      <Gta6LeftPalmSilhouetteSvg />
      <Gta6PalmSilhouetteSvg />
      <div className="studio-gta6-horizon-line" />
      {skinEffects !== 'minimal' && (
        <div className="studio-skin-flyer studio-gta6-chopper">
          <Gta6ChopperSvg />
        </div>
      )}
      {activeBokeh.length > 0 && (
        <div className="studio-gta6-lights" data-gta6-lights={skinEffects}>
          {activeBokeh.map((item, index) => {
            const style = {
              '--bokeh-x': `${item.x}%`,
              '--bokeh-y': `${item.y}%`,
              '--bokeh-size': `${item.size}px`,
              '--bokeh-duration': `${item.duration}s`,
              '--bokeh-delay': `${item.delay}s`,
              '--bokeh-drift-x': `${item.driftX}px`,
              '--bokeh-drift-y': `${item.driftY}px`,
              '--bokeh-opacity': String(item.opacity),
            } as CSSProperties
            return (
              <span
                key={index}
                data-bokeh-tone={item.tone}
                className="studio-gta6-bokeh"
                style={style}
              />
            )
          })}
        </div>
      )}
    </div>
  )
}

function StarTrekTngOverlay({ skinEffects }: { skinEffects: StudioSkinEffects }) {
  const activeStars =
    skinEffects === 'minimal'
      ? []
      : skinEffects === 'lively'
        ? starTrekStars
        : starTrekStars.filter((star) => !star.livelyOnly)

  return (
    <div
      className="studio-skin-overlay"
      data-skin-overlay="star-trek-tng"
      data-skin-effects={skinEffects}
      aria-hidden="true"
    >
      <div className="studio-startrek-atmosphere" />
      <StarTrekLcarsElbowSvg className="studio-startrek-lcars-elbow-bottom" />
      <div className="studio-startrek-lcars-rail">
        <span className="studio-startrek-lcars-seg studio-startrek-lcars-seg-amber" />
        <span className="studio-startrek-lcars-seg studio-startrek-lcars-seg-peach" />
        <span className="studio-startrek-lcars-seg studio-startrek-lcars-seg-lilac" />
        <span className="studio-startrek-lcars-seg studio-startrek-lcars-seg-periwinkle" />
        <span className="studio-startrek-lcars-seg studio-startrek-lcars-seg-coral" />
      </div>
      <div className="studio-startrek-lcars-bottom">
        <span className="studio-startrek-lcars-cap studio-startrek-lcars-cap-amber" />
        <span className="studio-startrek-lcars-cap studio-startrek-lcars-cap-peach" />
        <span className="studio-startrek-lcars-cap studio-startrek-lcars-cap-lilac" />
        <span className="studio-startrek-lcars-cap studio-startrek-lcars-cap-periwinkle" />
      </div>
      <span className="studio-startrek-meta">LCARS 47634.4 · DECK 01</span>
      {skinEffects !== 'minimal' && (
        <>
          <div className="studio-skin-flyer studio-startrek-ship studio-startrek-enterprise">
            <StarfleetGalaxyShipSvg />
          </div>
          <div className="studio-skin-flyer studio-startrek-ship studio-startrek-shuttle">
            <StarfleetShuttleSvg />
          </div>
          {skinEffects === 'lively' && (
            <div className="studio-skin-flyer studio-startrek-ship studio-startrek-cruiser">
              <StarfleetGalaxyShipSvg />
            </div>
          )}
        </>
      )}
      {activeStars.length > 0 && (
        <div
          className="studio-startrek-stars"
          data-startrek-stars={skinEffects}
          data-warp={skinEffects === 'lively' ? 'true' : undefined}
        >
          {activeStars.map((star, index) => {
            const style = {
              '--star-x': `${star.x}%`,
              '--star-y': `${star.y}%`,
              '--star-size': `${star.size}px`,
              '--star-duration': `${star.duration}s`,
              '--star-delay': `${star.delay}s`,
              '--star-opacity': String(star.opacity),
            } as CSSProperties
            return (
              <span
                key={index}
                data-star-tone={star.tone}
                className="studio-startrek-star"
                style={style}
              />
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
        ? winterFlakes.slice(0, 30)
        : winterFlakes.slice(0, 14)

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

      {skin.windowBottom === 'snowbank' && <div className="studio-winter-edge-glow" />}
      {skin.windowBottom === 'waves' && <div className="studio-summer-coastal-rim" />}
      {skin.windowBottom === 'bezel' && (
        <>
          <span className="studio-terminal-corner studio-terminal-corner-tl" />
          <span className="studio-terminal-corner studio-terminal-corner-tr" />
          <span className="studio-terminal-corner studio-terminal-corner-bl" />
          <span className="studio-terminal-corner studio-terminal-corner-br" />
        </>
      )}
      {skin.windowBottom === 'horizon' && <div className="studio-custom-horizon-glow" />}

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
              '--particle-size': `${particleKind === 'petals' ? Math.max(7, item.size * 1.3) : particleKind === 'glyphs' ? 12 : Math.max(3, item.size)}px`,
              '--particle-duration': `${item.duration}s`,
              '--particle-delay': `${item.delay}s`,
              '--particle-drift': `${item.drift}px`,
              '--particle-opacity': String(Math.min(0.7, item.opacity + 0.14)),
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
  if (resolved.id === 'warcraft') return <WarcraftOverlay skinEffects={skinEffects} />
  if (resolved.id === 'call-of-duty') return <CallOfDutyOverlay skinEffects={skinEffects} />
  if (resolved.id === 'gta-6') return <Gta6Overlay skinEffects={skinEffects} />
  if (resolved.id === 'star-trek-tng') return <StarTrekTngOverlay skinEffects={skinEffects} />
  return null
}
