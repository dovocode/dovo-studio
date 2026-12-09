import type { CSSProperties } from 'react'
import {
  resolveStudioSkin,
  useAppPreferences,
  type CustomSkinPattern,
  type CustomStudioSkin,
  type StudioSkinEffects,
} from '@dovo/studio-core'
import { SafeSkinSvg, SafeSkinSvgPattern } from './safe-skin-svg'
import { useSkinPreviewOverride } from './skin-preview-store'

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
      <polygon points="10,6.4 13.6,10 10,13.6 6.4,10" fill="var(--skin-wc-arcane)" />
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
      <path d="M12 12h5v5" stroke="var(--skin-cod-nvg)" strokeWidth="1.1" opacity="0.72" />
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
        <circle
          cx="94"
          cy="44"
          r="2.6"
          fill="var(--skin-cod-amber)"
          className="studio-flyer-strobe"
        />
        <circle cx="46" cy="86" r="2.1" fill="var(--skin-cod-nvg)" opacity="0.8" />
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
        stroke="var(--skin-lcars-lilac)"
        strokeWidth="1.6"
        strokeLinecap="round"
        opacity="0.48"
      />
      <path
        d="M18 13h26M18 37h26"
        stroke="var(--skin-lcars-periwinkle)"
        strokeWidth="2.4"
        strokeLinecap="round"
        opacity="0.72"
      />
      {/* Twin warp nacelles */}
      <rect
        x="38"
        y="10"
        width="38"
        height="5.5"
        rx="2.7"
        fill="var(--ink-secondary)"
        opacity="0.92"
      />
      <rect x="40" y="11.5" width="24" height="2.4" rx="1.2" fill="var(--skin-lcars-periwinkle)" />
      <circle cx="74" cy="12.7" r="2.2" fill="var(--skin-lcars-coral)" />
      <rect
        x="38"
        y="34.5"
        width="38"
        height="5.5"
        rx="2.7"
        fill="var(--ink-secondary)"
        opacity="0.92"
      />
      <rect x="40" y="36" width="24" height="2.4" rx="1.2" fill="var(--skin-lcars-periwinkle)" />
      <circle cx="74" cy="37.2" r="2.2" fill="var(--skin-lcars-coral)" />
      {/* Swept pylons + engineering hull */}
      <path
        d="M58 15L74 23M58 35L74 27"
        stroke="var(--ink-tertiary)"
        strokeWidth="2.8"
        strokeLinecap="round"
      />
      <path
        d="M54 25c0-3 12-5 28-5h14v10H82c-16 0-28-2-28-5Z"
        fill="var(--ink-primary)"
        opacity="0.88"
      />
      <circle cx="94" cy="25" r="2.2" fill="var(--skin-lcars-amber)" />
      {/* Iconic Galaxy-class oval saucer */}
      <ellipse cx="108" cy="25" rx="27" ry="11.5" fill="var(--ink-primary)" opacity="0.95" />
      <ellipse
        cx="108"
        cy="25"
        rx="20"
        ry="7.5"
        stroke="var(--ink-tertiary)"
        strokeWidth="0.9"
        opacity="0.55"
      />
      <ellipse cx="111" cy="25" rx="5.5" ry="2.4" fill="var(--skin-lcars-amber)" opacity="0.88" />
    </svg>
  )
}

function StarfleetShuttleSvg() {
  return (
    <svg viewBox="0 0 72 28" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M0 14h22"
        stroke="var(--skin-lcars-peach)"
        strokeWidth="1.6"
        strokeLinecap="round"
        opacity="0.55"
      />
      <rect x="18" y="6" width="22" height="3.2" rx="1.6" fill="var(--ink-tertiary)" />
      <rect x="20" y="7" width="12" height="1.4" rx="0.7" fill="var(--skin-lcars-periwinkle)" />
      <rect x="18" y="18.8" width="22" height="3.2" rx="1.6" fill="var(--ink-tertiary)" />
      <rect x="20" y="19.8" width="12" height="1.4" rx="0.7" fill="var(--skin-lcars-periwinkle)" />
      <path d="M22 10h26l14 4-14 4H22v-8Z" fill="var(--ink-primary)" opacity="0.92" />
      <path d="M46 11.5l10 2.5-10 2.5v-5Z" fill="var(--skin-lcars-amber)" opacity="0.88" />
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
      <circle cx="89" cy="19.5" r="1.4" fill="var(--skin-wc-arcane)" />
    </svg>
  )
}

function CodReconDroneSvg() {
  return (
    <svg viewBox="0 0 96 36" fill="none" aria-hidden="true" focusable="false">
      <path d="M8 18h64l14 0-14 2H18l-10-2Z" fill="currentColor" opacity="0.88" />
      <path d="M42 18L28 3h5l22 15-22 15h-5l14-15Z" fill="currentColor" opacity="0.82" />
      <path d="M18 18L10 10h4l10 8-10 8h-4l8-8Z" fill="currentColor" opacity="0.78" />
      <circle cx="72" cy="18" r="2" fill="var(--skin-cod-nvg)" className="studio-flyer-strobe" />
    </svg>
  )
}

function Gta6ChopperSvg() {
  return (
    <svg viewBox="0 0 112 52" fill="none" aria-hidden="true" focusable="false">
      {/* Vice searchlight cone */}
      <path d="M74 25L108 52H68L74 25Z" fill="var(--skin-gta-cyan)" opacity="0.18" />
      <rect x="24" y="6" width="66" height="1.8" rx="0.9" fill="currentColor" opacity="0.78" />
      <rect x="55" y="7" width="3" height="6" fill="currentColor" />
      <path d="M42 13h26c10 0 18 5 20 11H44l-6-4H14l-6-4h4l5 3h21l4-6Z" fill="currentColor" />
      <path d="M62 15h10c5 0 9 3 11 6H62v-6Z" fill="var(--skin-gta-cyan)" opacity="0.78" />
      <path
        d="M42 27h34M48 24v3M68 24v3"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle
        cx="10"
        cy="17"
        r="2"
        fill="var(--skin-gta-magenta)"
        className="studio-flyer-strobe"
      />
      <circle cx="74" cy="25" r="1.8" fill="var(--skin-gta-cyan)" />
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

function SakuraBranchSvg({ className }: { className: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 180 130"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M2 12C38 18 76 34 114 66M36 22C62 14 90 16 118 26M64 38C76 56 84 78 86 102M102 56C124 52 144 58 164 70"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      <circle cx="114" cy="66" r="6" fill="var(--skin-spring-petal)" opacity="0.56" />
      <circle cx="118" cy="26" r="5" fill="var(--skin-spring-blossom)" opacity="0.48" />
      <circle cx="86" cy="102" r="4.5" fill="var(--skin-spring-petal)" opacity="0.52" />
      <circle cx="164" cy="70" r="4.5" fill="var(--skin-spring-violet)" opacity="0.44" />
      <circle cx="70" cy="24" r="3.5" fill="var(--skin-spring-petal)" opacity="0.58" />
      <circle cx="136" cy="56" r="3.5" fill="var(--skin-spring-petal)" opacity="0.5" />
    </svg>
  )
}

function SakuraPetalSvg() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M12 2C15.8 5.2 18.2 9.4 17 14.4C16.2 18 13.6 20.5 12 22C10.4 20.5 7.8 18 7 14.4C5.8 9.4 8.2 5.2 12 2Z"
        fill="currentColor"
      />
      <path d="M12 4.5V16" stroke="currentColor" strokeWidth="0.9" opacity="0.45" />
    </svg>
  )
}

function BotanicalHorizonSvg() {
  return (
    <svg
      className="studio-spring-horizon"
      viewBox="0 0 1440 72"
      preserveAspectRatio="none"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M0 72V48C210 26 420 64 690 42C960 20 1200 58 1440 40V72H0Z"
        fill="var(--skin-spring-hill-back)"
      />
      <path
        d="M0 72V58C260 44 520 70 810 54C1080 38 1280 66 1440 52V72H0Z"
        fill="var(--skin-spring-hill-front)"
      />
    </svg>
  )
}

function AutumnLeafSvg() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M12 2L14.3 7.6L19.6 6.2L16.6 11.2L21 13.5L15.4 15.6L16 19.4L12 17.2L8 19.4L8.6 15.6L3 13.5L7.4 11.2L4.4 6.2L9.7 7.6L12 2Z"
        fill="currentColor"
      />
      <line
        x1="12"
        y1="17"
        x2="12"
        y2="22"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        opacity="0.7"
      />
    </svg>
  )
}

function AutumnHillsSvg() {
  return (
    <svg
      className="studio-autumn-hills"
      viewBox="0 0 1440 76"
      preserveAspectRatio="none"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M0 76V46C180 28 360 56 580 34C820 12 1080 54 1440 34V76H0Z"
        fill="var(--skin-autumn-ridge-back)"
      />
      <path
        d="M0 76V58C240 42 460 72 740 54C1020 36 1240 68 1440 50V76H0Z"
        fill="var(--skin-autumn-ridge-front)"
      />
    </svg>
  )
}

function SynthwaveGridSvg() {
  return (
    <>
      <svg
        className="studio-synth-sun"
        viewBox="0 0 180 90"
        fill="none"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <linearGradient id="studio-synth-sun-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--skin-synth-cyan, var(--skin-custom-secondary))" />
            <stop offset="55%" stopColor="var(--skin-synth-pink, var(--skin-custom-accent))" />
            <stop
              offset="100%"
              stopColor="var(--skin-synth-violet, var(--skin-custom-secondary))"
            />
          </linearGradient>
          <mask id="studio-synth-sun-slices">
            <rect width="180" height="90" fill="white" />
            <rect y="52" width="180" height="3" fill="black" />
            <rect y="62" width="180" height="4" fill="black" />
            <rect y="73" width="180" height="5" fill="black" />
            <rect y="83" width="180" height="6" fill="black" />
          </mask>
        </defs>
        <circle
          cx="90"
          cy="90"
          r="76"
          fill="url(#studio-synth-sun-grad)"
          mask="url(#studio-synth-sun-slices)"
        />
      </svg>
      <svg
        className="studio-synth-grid"
        viewBox="0 0 1440 90"
        preserveAspectRatio="none"
        fill="none"
        aria-hidden="true"
        focusable="false"
      >
        <path
          d="M0 16H1440M0 30H1440M0 48H1440M0 70H1440M720 16V90M620 16L420 90M520 16L180 90M420 16L0 76M820 16L1020 90M920 16L1260 90M1020 16L1440 76"
          stroke="currentColor"
          strokeWidth="1.2"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </>
  )
}

function BlueprintFrameSvg() {
  return (
    <>
      <svg
        className="studio-blueprint-frame"
        viewBox="0 0 1440 900"
        preserveAspectRatio="none"
        fill="none"
        aria-hidden="true"
        focusable="false"
      >
        <path
          d="M16 64V16H64M1424 64V16H1376M16 836V884H64M1424 836V884H1376"
          stroke="currentColor"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d="M36 28H52M44 20V36M1388 28H1404M1396 20V36"
          stroke="currentColor"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <svg
        className="studio-blueprint-ruler"
        viewBox="0 0 1440 22"
        preserveAspectRatio="none"
        fill="none"
        aria-hidden="true"
        focusable="false"
      >
        <line x1="0" y1="20" x2="1440" y2="20" stroke="currentColor" strokeWidth="1.2" />
        <path
          d="M60 20V12M120 20V16M180 20V10M240 20V16M300 20V12M360 20V16M420 20V10M480 20V16M540 20V12M600 20V16M660 20V10M720 20V8M780 20V16M840 20V10M900 20V16M960 20V12M1020 20V16M1080 20V10M1140 20V16M1200 20V12M1260 20V16M1320 20V10M1380 20V16"
          stroke="currentColor"
          strokeWidth="1"
        />
      </svg>
    </>
  )
}

function SpringOverlay({ skinEffects }: { skinEffects: StudioSkinEffects }) {
  const activePetals =
    skinEffects === 'minimal'
      ? []
      : skinEffects === 'lively'
        ? winterFlakes.slice(0, 34)
        : winterFlakes.slice(0, 16)
  return (
    <div
      className="studio-skin-overlay"
      data-skin-overlay="spring"
      data-skin-effects={skinEffects}
      aria-hidden="true"
    >
      <div className="studio-spring-mist" />
      <SakuraBranchSvg className="studio-spring-branch studio-spring-branch-left" />
      <SakuraBranchSvg className="studio-spring-branch studio-spring-branch-right" />
      <BotanicalHorizonSvg />
      {activePetals.length > 0 && (
        <div className="studio-spring-petals" data-petals={skinEffects}>
          {activePetals.map((flake, index) => {
            const style = {
              '--petal-x': `${flake.x}%`,
              '--petal-y': `${flake.y}%`,
              '--petal-size': `${Math.max(9, Math.min(16, flake.size * 2.1))}px`,
              '--petal-duration': `${flake.duration}s`,
              '--petal-delay': `${flake.delay}s`,
              '--petal-drift': `${Math.abs(flake.drift) + 22}px`,
              '--petal-opacity': String(Math.min(0.72, flake.opacity + 0.14)),
            } as CSSProperties
            return (
              <span key={index} className="studio-spring-petal" style={style}>
                <SakuraPetalSvg />
              </span>
            )
          })}
        </div>
      )}
    </div>
  )
}

function AutumnOverlay({ skinEffects }: { skinEffects: StudioSkinEffects }) {
  const activeLeaves =
    skinEffects === 'minimal'
      ? []
      : skinEffects === 'lively'
        ? winterFlakes.slice(0, 30)
        : winterFlakes.slice(0, 14)
  const tones = ['amber', 'rust', 'gold'] as const
  return (
    <div
      className="studio-skin-overlay"
      data-skin-overlay="autumn"
      data-skin-effects={skinEffects}
      aria-hidden="true"
    >
      <div className="studio-autumn-canopy" />
      <AutumnHillsSvg />
      {activeLeaves.length > 0 && (
        <div className="studio-autumn-leaves" data-leaves={skinEffects}>
          {activeLeaves.map((flake, index) => {
            const style = {
              '--leaf-x': `${flake.x}%`,
              '--leaf-y': `${flake.y}%`,
              '--leaf-size': `${Math.max(11, Math.min(18, flake.size * 2.4))}px`,
              '--leaf-duration': `${flake.duration + 1}s`,
              '--leaf-delay': `${flake.delay}s`,
              '--leaf-drift': `${Math.abs(flake.drift) + 28}px`,
              '--leaf-opacity': String(Math.min(0.7, flake.opacity + 0.12)),
            } as CSSProperties
            return (
              <span
                key={index}
                data-leaf-tone={tones[index % tones.length]}
                className="studio-autumn-leaf"
                style={style}
              >
                <AutumnLeafSvg />
              </span>
            )
          })}
        </div>
      )}
    </div>
  )
}

function SynthwaveOverlay({ skinEffects }: { skinEffects: StudioSkinEffects }) {
  const activeSparks =
    skinEffects === 'minimal'
      ? []
      : skinEffects === 'lively'
        ? summerFireflies
        : summerFireflies.filter((item) => !item.livelyOnly)
  return (
    <div
      className="studio-skin-overlay"
      data-skin-overlay="synthwave"
      data-skin-effects={skinEffects}
      aria-hidden="true"
    >
      <div className="studio-synth-horizon-glow" />
      <SynthwaveGridSvg />
      {activeSparks.length > 0 && (
        <div className="studio-synth-sparks" data-sparks={skinEffects}>
          {activeSparks.map((spark, index) => {
            const style = {
              '--spark-x': `${spark.x}%`,
              '--spark-y': `${spark.y}%`,
              '--spark-size': `${Math.max(4, spark.size + 1)}px`,
              '--spark-duration': `${Math.max(6, spark.duration - 3)}s`,
              '--spark-delay': `${spark.delay}s`,
              '--spark-opacity': String(spark.opacity),
            } as CSSProperties
            return (
              <span
                key={index}
                data-spark-tone={index % 2 === 0 ? 'cyan' : 'pink'}
                className="studio-synth-spark"
                style={style}
              />
            )
          })}
        </div>
      )}
    </div>
  )
}

function BlueprintOverlay({ skinEffects }: { skinEffects: StudioSkinEffects }) {
  const telemetry =
    skinEffects === 'minimal'
      ? []
      : skinEffects === 'lively'
        ? terminalGlyphs
        : terminalGlyphs.filter((item) => !item.livelyOnly)
  const bpSymbols = ['+', '⌖', '┼', '△', '□', '01', '◇']
  return (
    <div
      className="studio-skin-overlay"
      data-skin-overlay="blueprint"
      data-skin-effects={skinEffects}
      aria-hidden="true"
    >
      <div className="studio-blueprint-grid" />
      <BlueprintFrameSvg />
      {telemetry.length > 0 && (
        <div className="studio-terminal-rain" data-blueprint-telemetry={skinEffects}>
          {telemetry.map((item, index) => {
            const style = {
              '--glyph-x': `${item.x}%`,
              '--glyph-y': `${item.y}%`,
              '--glyph-size': `${item.size}px`,
              '--glyph-duration': `${item.duration + 3}s`,
              '--glyph-delay': `${item.delay}s`,
              '--glyph-opacity': String(item.opacity),
              color: 'var(--skin-bp-cyan)',
              textShadow: '0 0 6px color-mix(in oklch, var(--skin-bp-cyan) 45%, transparent)',
            } as CSSProperties
            return (
              <span key={index} className="studio-terminal-glyph" style={style}>
                {bpSymbols[index % bpSymbols.length]}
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

function PaperOverlay({ skinEffects }: { skinEffects: StudioSkinEffects }) {
  const activeMotes =
    skinEffects === 'minimal'
      ? []
      : skinEffects === 'lively'
        ? summerFireflies
        : summerFireflies.slice(0, 10)
  return (
    <div
      className="studio-skin-overlay"
      data-skin-overlay="paper"
      data-skin-effects={skinEffects}
      aria-hidden="true"
    >
      <div className="studio-paper-texture" />
      <div className="studio-paper-frame" />
      {activeMotes.length > 0 && (
        <div className="studio-paper-motes" data-paper-motes={skinEffects}>
          {activeMotes.map((mote, index) => {
            const style = {
              '--mote-x': `${mote.x}%`,
              '--mote-y': `${mote.y}%`,
              '--mote-size': `${Math.max(3, mote.size)}px`,
              '--mote-duration': `${mote.duration + 4}s`,
              '--mote-delay': `${mote.delay}s`,
              '--mote-opacity': String(Math.min(0.48, mote.opacity)),
            } as CSSProperties
            return <span key={index} className="studio-paper-mote" style={style} />
          })}
        </div>
      )}
    </div>
  )
}

function ObsidianOverlay({ skinEffects }: { skinEffects: StudioSkinEffects }) {
  const activeMotes =
    skinEffects === 'minimal'
      ? []
      : skinEffects === 'lively'
        ? summerFireflies
        : summerFireflies.slice(0, 12)
  return (
    <div
      className="studio-skin-overlay"
      data-skin-overlay="obsidian"
      data-skin-effects={skinEffects}
      aria-hidden="true"
    >
      <div className="studio-obsidian-spotlight" />
      <div className="studio-obsidian-frame" />
      {activeMotes.length > 0 && (
        <div className="studio-obsidian-motes" data-obsidian-motes={skinEffects}>
          {activeMotes.map((mote, index) => {
            const style = {
              '--mote-x': `${mote.x}%`,
              '--mote-y': `${mote.y}%`,
              '--mote-size': `${Math.max(2.5, mote.size * 0.9)}px`,
              '--mote-duration': `${mote.duration + 3}s`,
              '--mote-delay': `${mote.delay}s`,
              '--mote-opacity': String(Math.min(0.55, mote.opacity)),
            } as CSSProperties
            return <span key={index} className="studio-obsidian-mote" style={style} />
          })}
        </div>
      )}
    </div>
  )
}

function OceanicOverlay({ skinEffects }: { skinEffects: StudioSkinEffects }) {
  const activeBubbles =
    skinEffects === 'minimal'
      ? []
      : skinEffects === 'lively'
        ? winterFlakes.slice(0, 30)
        : winterFlakes.slice(0, 14)
  return (
    <div
      className="studio-skin-overlay"
      data-skin-overlay="oceanic"
      data-skin-effects={skinEffects}
      aria-hidden="true"
    >
      <div className="studio-oceanic-caustics" />
      <svg
        className="studio-oceanic-waves"
        viewBox="0 0 1440 72"
        preserveAspectRatio="none"
        fill="none"
        aria-hidden="true"
        focusable="false"
      >
        <path
          d="M0 72V42C240 16 480 58 760 36C1040 14 1240 50 1440 30V72H0Z"
          fill="var(--skin-ocean-wave-back)"
        />
        <path
          d="M0 72V54C260 38 520 66 840 48C1080 34 1280 58 1440 46V72H0Z"
          fill="var(--skin-ocean-wave-front)"
        />
      </svg>
      {activeBubbles.length > 0 && (
        <div className="studio-oceanic-bubbles" data-ocean-bubbles={skinEffects}>
          {activeBubbles.map((flake, index) => {
            const style = {
              '--bubble-x': `${flake.x}%`,
              '--bubble-size': `${Math.max(5, Math.min(14, flake.size * 1.9))}px`,
              '--bubble-duration': `${flake.duration + 1}s`,
              '--bubble-delay': `${flake.delay}s`,
              '--particle-drift': `${flake.drift}px`,
              '--bubble-opacity': String(Math.min(0.68, flake.opacity + 0.14)),
            } as CSSProperties
            return <span key={index} className="studio-oceanic-bubble" style={style} />
          })}
        </div>
      )}
    </div>
  )
}

function ArcadeOverlay({ skinEffects }: { skinEffects: StudioSkinEffects }) {
  const glyphs =
    skinEffects === 'minimal'
      ? []
      : skinEffects === 'lively'
        ? terminalGlyphs
        : terminalGlyphs.filter((item) => !item.livelyOnly)
  const amberChars = ['0', '1', '>', '█', '▒', ':', 'λ']
  return (
    <div
      className="studio-skin-overlay"
      data-skin-overlay="arcade"
      data-skin-effects={skinEffects}
      aria-hidden="true"
    >
      <div className="studio-arcade-scanlines" />
      <div className="studio-terminal-vignette" />
      {skinEffects !== 'minimal' && <div className="studio-arcade-sweep" />}
      <span className="studio-terminal-corner studio-terminal-corner-tl" />
      <span className="studio-terminal-corner studio-terminal-corner-tr" />
      <span className="studio-terminal-corner studio-terminal-corner-bl" />
      <span className="studio-terminal-corner studio-terminal-corner-br" />
      {glyphs.length > 0 && (
        <div className="studio-arcade-glyphs" data-arcade-glyphs={skinEffects}>
          {glyphs.map((item, index) => {
            const style = {
              '--glyph-x': `${item.x}%`,
              '--glyph-y': `${item.y}%`,
              '--glyph-duration': `${item.duration}s`,
              '--glyph-delay': `${item.delay}s`,
              '--glyph-opacity': String(item.opacity),
            } as CSSProperties
            return (
              <span key={index} className="studio-arcade-glyph" style={style}>
                {amberChars[index % amberChars.length]}
              </span>
            )
          })}
        </div>
      )}
    </div>
  )
}

function BuiltinSvgPattern({ pattern, skinId }: { pattern: CustomSkinPattern; skinId: string }) {
  const scale = pattern.scale ?? 36
  const opacity = pattern.opacity ?? 0.14
  const style = { '--skin-pattern-opacity': String(opacity) } as CSSProperties
  const pid = `skin-pat-${skinId.replace(/[^a-z0-9-]/gi, '')}-${pattern.kind}`

  if (pattern.kind === 'custom-svg' && pattern.svg) {
    return (
      <SafeSkinSvgPattern
        markup={pattern.svg}
        patternId={pid}
        scale={scale}
        className="studio-custom-pattern-svg"
        style={style}
      />
    )
  }

  if (pattern.kind === 'hex') {
    const h = Math.round(scale * 0.866)
    return (
      <svg className="studio-custom-pattern-svg" style={style} aria-hidden="true" focusable="false">
        <defs>
          <pattern id={pid} width={scale} height={h} patternUnits="userSpaceOnUse">
            <path
              d={`M${scale * 0.25} 0L${scale * 0.75} 0L${scale} ${h * 0.5}L${scale * 0.75} ${h}L${scale * 0.25} ${h}L0 ${h * 0.5}Z`}
              fill="none"
              stroke="var(--skin-custom-accent)"
              strokeWidth="0.9"
            />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${pid})`} />
      </svg>
    )
  }

  if (pattern.kind === 'waves') {
    const half = Math.max(10, Math.round(scale / 2))
    return (
      <svg className="studio-custom-pattern-svg" style={style} aria-hidden="true" focusable="false">
        <defs>
          <pattern id={pid} width={scale} height={half} patternUnits="userSpaceOnUse">
            <path
              d={`M0 ${half}A${half} ${half} 0 0 1 ${scale} ${half}M${scale * 0.2} ${half}A${scale * 0.3} ${scale * 0.3} 0 0 1 ${scale * 0.8} ${half}`}
              fill="none"
              stroke="var(--skin-custom-accent)"
              strokeWidth="1"
            />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${pid})`} />
      </svg>
    )
  }

  if (pattern.kind === 'circuit') {
    const mid = Math.round(scale / 2)
    return (
      <svg className="studio-custom-pattern-svg" style={style} aria-hidden="true" focusable="false">
        <defs>
          <pattern id={pid} width={scale} height={scale} patternUnits="userSpaceOnUse">
            <path
              d={`M0 ${mid}H${Math.round(scale * 0.35)}L${mid} ${Math.round(scale * 0.35)}H${scale}M${mid} 0V${Math.round(scale * 0.35)}`}
              fill="none"
              stroke="var(--skin-custom-accent)"
              strokeWidth="0.9"
            />
            <circle
              cx={mid}
              cy={Math.round(scale * 0.35)}
              r="2"
              fill="var(--skin-custom-secondary)"
            />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${pid})`} />
      </svg>
    )
  }

  if (pattern.kind === 'topography') {
    return (
      <svg className="studio-custom-pattern-svg" style={style} aria-hidden="true" focusable="false">
        <defs>
          <pattern id={pid} width={scale} height={scale} patternUnits="userSpaceOnUse">
            <path
              d={`M0 ${scale * 0.3}Q${scale * 0.25} ${scale * 0.1} ${scale * 0.5} ${scale * 0.3}T${scale} ${scale * 0.3}M0 ${scale * 0.72}Q${scale * 0.3} ${scale * 0.92} ${scale * 0.6} ${scale * 0.72}T${scale} ${scale * 0.72}`}
              fill="none"
              stroke="var(--skin-custom-accent)"
              strokeWidth="0.9"
            />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${pid})`} />
      </svg>
    )
  }

  if (pattern.kind === 'isometric') {
    const h = Math.round(scale * 1.15)
    return (
      <svg className="studio-custom-pattern-svg" style={style} aria-hidden="true" focusable="false">
        <defs>
          <pattern id={pid} width={scale} height={h} patternUnits="userSpaceOnUse">
            <path
              d={`M${scale * 0.5} 0L${scale} ${h * 0.25}V${h * 0.75}L${scale * 0.5} ${h}L0 ${h * 0.75}V${h * 0.25}Z M${scale * 0.5} ${h * 0.5}L${scale} ${h * 0.25} M${scale * 0.5} ${h * 0.5}L0 ${h * 0.25} M${scale * 0.5} ${h * 0.5}V${h}`}
              fill="none"
              stroke="var(--skin-custom-accent)"
              strokeWidth="0.85"
            />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${pid})`} />
      </svg>
    )
  }

  if (pattern.kind === 'stars') {
    const mid = Math.round(scale / 2)
    return (
      <svg className="studio-custom-pattern-svg" style={style} aria-hidden="true" focusable="false">
        <defs>
          <pattern id={pid} width={scale} height={scale} patternUnits="userSpaceOnUse">
            <circle
              cx={Math.round(scale * 0.2)}
              cy={Math.round(scale * 0.25)}
              r="1.2"
              fill="var(--skin-custom-particle)"
            />
            <circle
              cx={Math.round(scale * 0.78)}
              cy={Math.round(scale * 0.65)}
              r="0.9"
              fill="var(--skin-custom-accent)"
            />
            <path
              d={`M${mid} ${Math.round(scale * 0.14)}L${mid + 1.5} ${Math.round(scale * 0.2)}L${mid + 4} ${Math.round(scale * 0.22)}L${mid + 1.5} ${Math.round(scale * 0.24)}L${mid} ${Math.round(scale * 0.3)}L${mid - 1.5} ${Math.round(scale * 0.24)}L${mid - 4} ${Math.round(scale * 0.22)}L${mid - 1.5} ${Math.round(scale * 0.2)}Z`}
              fill="var(--skin-custom-rim)"
            />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${pid})`} />
      </svg>
    )
  }

  return (
    <div
      className={`studio-custom-pattern studio-custom-pattern-${pattern.kind}`}
      style={
        {
          '--skin-pattern-scale': `${scale}px`,
          '--skin-pattern-opacity': String(opacity),
        } as CSSProperties
      }
    />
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
    (particleKind === 'fireflies' ||
    particleKind === 'embers' ||
    particleKind === 'bubbles' ||
    particleKind === 'sparks'
      ? 'up'
      : particleKind === 'stars' || particleKind === 'diamonds'
        ? 'float'
        : particleKind === 'rings'
          ? 'swirl'
          : particleKind === 'petals' || particleKind === 'leaves'
            ? 'diagonal'
            : 'down')
  const customGlyphs = skin.particles.glyphs?.length
    ? skin.particles.glyphs
    : particleKind === 'matrix'
      ? ['0', '1', 'λ', '>', '█', '▒']
      : ['✦', '·', '◈', '✧']
  const density = skin.particles.density ?? 1
  const speed = skin.particles.speed ?? 1
  const sizeScale = skin.particles.sizeScale ?? 1
  const opacityScale = skin.particles.opacity ?? 1
  const particleGlow = skin.particles.glow ?? true
  const baseCount = skinEffects === 'lively' ? 30 : 16
  const targetCount = Math.max(0, Math.min(winterFlakes.length, Math.round(baseCount * density)))
  const activeParticles =
    skinEffects === 'minimal' || particleKind === 'none' ? [] : winterFlakes.slice(0, targetCount)
  const svgSlots = skin.svg
  const surfaces = skin.surfaces
  const cornerMirror = svgSlots?.cornerMirror ?? true
  const cornerSize = svgSlots?.cornerSize ?? 116
  const bottomHeight = svgSlots?.windowBottomHeight ?? 68
  const watermarkSize = svgSlots?.watermarkSize ?? 220
  const watermarkOpacity = svgSlots?.watermarkOpacity ?? 0.06
  const watermarkPosition = svgSlots?.watermarkPosition ?? 'bottom-right'
  const dividerHeight = svgSlots?.dividerHeight ?? 14
  const windowFrame = surfaces?.windowFrame ?? 'none'

  return (
    <div
      className="studio-skin-overlay studio-custom-overlay"
      data-skin-overlay={skin.id}
      data-skin-custom="true"
      data-skin-effects={skinEffects}
      data-skin-backdrop={skin.backdrop}
      aria-hidden="true"
    >
      <div className="studio-custom-backdrop-layer">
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
        {skin.backdrop === 'grid' && <div className="studio-custom-grid-backdrop" />}
        {skin.backdrop === 'sunset' && <div className="studio-custom-sunset" />}
        {skin.backdrop === 'vignette' && <div className="studio-custom-vignette" />}
        {skin.backdrop === 'radial-glow' && <div className="studio-custom-radial-glow" />}
        {skin.backdrop === 'paper-wash' && <div className="studio-custom-paper-wash" />}
        {skin.backdrop === 'mesh-gradient' && <div className="studio-custom-mesh-gradient" />}
        {skin.backdrop === 'nebula' && <div className="studio-custom-nebula" />}
        {skin.backdrop === 'prism' && <div className="studio-custom-prism" />}
        {skin.backdrop === 'spotlight' && <div className="studio-custom-spotlight" />}
        {skin.backdrop === 'halftone' && <div className="studio-custom-halftone" />}
      </div>

      {surfaces?.grain !== undefined && surfaces.grain > 0 && (
        <div className="studio-custom-grain" />
      )}

      {skin.pattern && skin.pattern.kind !== 'none' && (
        <BuiltinSvgPattern pattern={skin.pattern} skinId={skin.id} />
      )}

      {windowFrame === 'top-bar' && <div className="studio-custom-window-frame-top-bar" />}
      {windowFrame === 'inset-border' && <div className="studio-custom-window-frame-inset" />}
      {windowFrame === 'double-frame' && <div className="studio-custom-window-frame-double" />}
      {windowFrame === 'corner-brackets' && <div className="studio-custom-window-frame-brackets" />}

      {svgSlots?.topBanner && (
        <SafeSkinSvg
          markup={svgSlots.topBanner}
          idPrefix={`${skin.id}-banner`}
          className="studio-custom-top-banner"
          preserveAspectRatio="none"
        />
      )}

      {svgSlots?.divider && (
        <SafeSkinSvg
          markup={svgSlots.divider}
          idPrefix={`${skin.id}-divider`}
          className="studio-custom-divider"
          preserveAspectRatio="none"
          style={{ '--skin-divider-height': `${dividerHeight}px` } as CSSProperties}
        />
      )}

      {svgSlots?.corner && (
        <>
          <SafeSkinSvg
            markup={svgSlots.corner}
            idPrefix={`${skin.id}-corner-l`}
            className="studio-custom-corner studio-custom-corner-left"
            style={{ '--skin-corner-size': `${cornerSize}px` } as CSSProperties}
          />
          {cornerMirror && (
            <SafeSkinSvg
              markup={svgSlots.corner}
              idPrefix={`${skin.id}-corner-r`}
              className="studio-custom-corner studio-custom-corner-right"
              style={{ '--skin-corner-size': `${cornerSize}px` } as CSSProperties}
            />
          )}
        </>
      )}

      {svgSlots?.watermark && (
        <div
          className="studio-custom-watermark"
          data-position={watermarkPosition}
          style={
            {
              '--skin-watermark-size': `${watermarkSize}px`,
              '--skin-watermark-opacity': String(watermarkOpacity),
            } as CSSProperties
          }
        >
          <SafeSkinSvg
            markup={svgSlots.watermark}
            idPrefix={`${skin.id}-watermark`}
            className="size-full"
          />
        </div>
      )}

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
      {skin.windowBottom === 'synth-grid' && <SynthwaveGridSvg />}
      {skin.windowBottom === 'hills' && <AutumnHillsSvg />}
      {skin.windowBottom === 'botanical' && <BotanicalHorizonSvg />}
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
      {skin.windowBottom === 'cityscape' && (
        <svg
          className="studio-custom-horizon"
          viewBox="0 0 1440 84"
          preserveAspectRatio="none"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M0 84V58H58V38H98V52H154V24H202V54H272V34H324V60H418V18H466V50H548V38H620V62H728V22H784V52H872V32H928V58H1030V16H1084V46H1174V36H1242V60H1326V30H1384V52H1440V84H0Z"
            fill="var(--skin-custom-surface-tint)"
            opacity="0.45"
          />
          <path
            d="M0 58H58V38H98V52H154V24H202V54H272V34H324V60H418V18H466V50H548V38H620V62H728V22H784V52H872V32H928V58H1030V16H1084V46H1174V36H1242V60H1326V30H1384V52H1440"
            stroke="var(--skin-custom-accent)"
            strokeWidth="1.3"
            opacity="0.45"
          />
        </svg>
      )}
      {skin.windowBottom === 'mountains' && (
        <svg
          className="studio-custom-horizon"
          viewBox="0 0 1440 88"
          preserveAspectRatio="none"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M0 88V58L140 24L270 54L430 16L610 58L790 22L970 56L1140 18L1300 48L1440 32V88H0Z"
            fill="var(--skin-custom-secondary)"
            opacity="0.2"
          />
          <path
            d="M0 88V72L190 42L360 70L560 34L740 68L920 38L1110 72L1290 40L1440 62V88H0Z"
            fill="var(--skin-custom-accent)"
            opacity="0.22"
          />
        </svg>
      )}
      {skin.windowBottom === 'dunes' && (
        <svg
          className="studio-custom-horizon"
          viewBox="0 0 1440 80"
          preserveAspectRatio="none"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M0 80V48C220 22 440 66 700 40C960 16 1200 58 1440 38V80H0Z"
            fill="var(--skin-custom-secondary)"
            opacity="0.2"
          />
          <path
            d="M0 80V60C260 40 520 74 840 54C1080 38 1280 68 1440 52V80H0Z"
            fill="var(--skin-custom-accent)"
            opacity="0.22"
          />
        </svg>
      )}
      {skin.windowBottom === 'circuit-floor' && (
        <svg
          className="studio-custom-horizon"
          viewBox="0 0 1440 72"
          preserveAspectRatio="none"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M0 64H240L270 40H480L510 58H820L852 34H1080L1112 56H1440M140 72V50H340M640 72V48H940M1220 72V44H1360"
            stroke="var(--skin-custom-accent)"
            strokeWidth="1.2"
            opacity="0.42"
          />
          <circle cx="270" cy="40" r="3" fill="var(--skin-custom-rim)" opacity="0.7" />
          <circle cx="852" cy="34" r="3" fill="var(--skin-custom-secondary)" opacity="0.7" />
          <circle cx="1112" cy="56" r="3" fill="var(--skin-custom-accent)" opacity="0.7" />
        </svg>
      )}
      {skin.windowBottom === 'custom-svg' && svgSlots?.windowBottom && (
        <SafeSkinSvg
          markup={svgSlots.windowBottom}
          idPrefix={`${skin.id}-bottom`}
          className="studio-custom-window-bottom"
          preserveAspectRatio="none"
          style={{ '--skin-bottom-height': `${bottomHeight}px` } as CSSProperties}
        />
      )}

      {activeParticles.length > 0 && (
        <div
          className="studio-custom-particles"
          data-particle-kind={particleKind}
          data-particle-direction={direction}
          data-particle-glow={String(particleGlow)}
        >
          {activeParticles.map((item, index) => {
            const baseSize =
              particleKind === 'svg'
                ? Math.max(10, item.size * 2)
                : particleKind === 'petals' || particleKind === 'leaves'
                  ? Math.max(7, item.size * 1.45)
                  : particleKind === 'glyphs' || particleKind === 'matrix'
                    ? 12
                    : particleKind === 'bubbles' || particleKind === 'rings'
                      ? Math.max(7, item.size * 1.6)
                      : particleKind === 'confetti'
                        ? Math.max(6, item.size * 1.3)
                        : Math.max(3, item.size)
            const scaledSize = Math.max(2, Math.round(baseSize * sizeScale * 10) / 10)
            const duration = Math.max(3, Math.round((item.duration / speed) * 10) / 10)
            const finalOpacity = Math.min(
              0.95,
              Math.max(0.08, (item.opacity + 0.14) * opacityScale),
            )
            const style = {
              '--particle-x': `${item.x}%`,
              '--particle-y': `${item.y}%`,
              '--particle-size': `${scaledSize}px`,
              '--particle-duration': `${duration}s`,
              '--particle-delay': `${item.delay}s`,
              '--particle-drift': `${item.drift}px`,
              '--particle-opacity': String(finalOpacity),
            } as CSSProperties
            const useSvgParticle = particleKind === 'svg' && !!svgSlots?.particle
            return (
              <span
                key={index}
                className={`studio-custom-particle studio-custom-particle-${useSvgParticle ? 'svg' : particleKind}`}
                style={style}
              >
                {useSvgParticle ? (
                  <SafeSkinSvg markup={svgSlots.particle!} idPrefix={`${skin.id}-p-${index}`} />
                ) : particleKind === 'glyphs' || particleKind === 'matrix' ? (
                  customGlyphs[index % customGlyphs.length]
                ) : null}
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
  const previewSkin = useSkinPreviewOverride()
  if (previewSkin) {
    return <CustomSkinOverlay skin={previewSkin} skinEffects={skinEffects} />
  }
  const resolved = resolveStudioSkin(skin, customSkins)
  if (resolved.kind === 'custom') {
    return <CustomSkinOverlay skin={resolved.skin} skinEffects={skinEffects} />
  }
  if (resolved.id === 'winter') return <WinterOverlay skinEffects={skinEffects} />
  if (resolved.id === 'spring') return <SpringOverlay skinEffects={skinEffects} />
  if (resolved.id === 'summer') return <SummerOverlay skinEffects={skinEffects} />
  if (resolved.id === 'autumn') return <AutumnOverlay skinEffects={skinEffects} />
  if (resolved.id === 'terminal') return <TerminalOverlay skinEffects={skinEffects} />
  if (resolved.id === 'synthwave') return <SynthwaveOverlay skinEffects={skinEffects} />
  if (resolved.id === 'blueprint') return <BlueprintOverlay skinEffects={skinEffects} />
  if (resolved.id === 'paper') return <PaperOverlay skinEffects={skinEffects} />
  if (resolved.id === 'obsidian') return <ObsidianOverlay skinEffects={skinEffects} />
  if (resolved.id === 'oceanic') return <OceanicOverlay skinEffects={skinEffects} />
  if (resolved.id === 'arcade') return <ArcadeOverlay skinEffects={skinEffects} />
  if (resolved.id === 'warcraft') return <WarcraftOverlay skinEffects={skinEffects} />
  if (resolved.id === 'call-of-duty') return <CallOfDutyOverlay skinEffects={skinEffects} />
  if (resolved.id === 'gta-6') return <Gta6Overlay skinEffects={skinEffects} />
  if (resolved.id === 'star-trek-tng') return <StarTrekTngOverlay skinEffects={skinEffects} />
  return null
}
