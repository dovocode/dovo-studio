import { studioThemes } from '@dovo/studio-core'
import type { CustomSkinPalette, CustomStudioSkin } from '@dovo/studio-core/skins'

export type WcagGrade = 'AAA' | 'AA' | 'AA Large' | 'Fail'

export type ContrastCheckItem = {
  readonly id: string
  readonly label: string
  readonly fg: string
  readonly bg: string
  readonly ratio: number
  readonly grade: WcagGrade
}

/** Parse a 3- or 6-digit hex color string into linear RGB relative luminance per WCAG 2.1. */
export function hexToRelativeLuminance(hex: string): number | null {
  if (typeof hex !== 'string') return null
  const trimmed = hex.trim()
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed)
  if (!match) return null
  const raw = match[1]!
  const full = raw.length === 3 ? `${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}` : raw
  const r = parseInt(full.slice(0, 2), 16) / 255
  const g = parseInt(full.slice(2, 4), 16) / 255
  const b = parseInt(full.slice(4, 6), 16) / 255
  const linear = (channel: number) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

/** Compute the WCAG 2.1 contrast ratio (1..21) between two hex colors. */
export function wcagContrastRatio(fgHex: string, bgHex: string): number | null {
  const l1 = hexToRelativeLuminance(fgHex)
  const l2 = hexToRelativeLuminance(bgHex)
  if (l1 === null || l2 === null) return null
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}

export function wcagContrastGrade(ratio: number): WcagGrade {
  if (ratio >= 7) return 'AAA'
  if (ratio >= 4.5) return 'AA'
  if (ratio >= 3) return 'AA Large'
  return 'Fail'
}

/** Evaluate key foreground/background color pairs for a Skin Studio palette in dark or light mode. */
export function evaluateSkinPaletteContrast(
  palette: Partial<CustomSkinPalette>,
  mode: 'dark' | 'light',
): ContrastCheckItem[] {
  const base = studioThemes.dovo[mode]
  const bg = palette.background ?? base.background
  const fg = palette.foreground ?? base.foreground
  const mutedFg = palette.mutedForeground ?? base['muted-foreground']
  const accent = palette.accent ?? base.primary
  const actionBg = palette.action ?? accent
  const actionFg =
    palette.actionForeground ??
    base['action-foreground'] ??
    (mode === 'dark' ? '#0b0d10' : '#ffffff')

  const pairs: Array<{ id: string; label: string; fg: string; bg: string }> = [
    { id: 'body', label: 'Primary text / Canvas', fg, bg },
    { id: 'muted', label: 'Muted text / Canvas', fg: mutedFg, bg },
    { id: 'accent', label: 'Accent / Canvas', fg: accent, bg },
    { id: 'action', label: 'Action label / Button', fg: actionFg, bg: actionBg },
  ]

  const results: ContrastCheckItem[] = []
  for (const pair of pairs) {
    const ratio = wcagContrastRatio(pair.fg, pair.bg)
    if (ratio === null) continue
    results.push({
      ...pair,
      ratio: Math.round(ratio * 100) / 100,
      grade: wcagContrastGrade(ratio),
    })
  }
  return results
}

export type SkinHistoryState = {
  readonly past: readonly CustomStudioSkin[]
  readonly present: CustomStudioSkin
  readonly future: readonly CustomStudioSkin[]
}

const MAX_SKIN_HISTORY = 40

export function createSkinHistory(initial: CustomStudioSkin): SkinHistoryState {
  return { past: [], present: structuredClone(initial), future: [] }
}

export function pushSkinHistory(state: SkinHistoryState, next: CustomStudioSkin): SkinHistoryState {
  if (JSON.stringify(state.present) === JSON.stringify(next)) return state
  const past = [...state.past, structuredClone(state.present)].slice(-MAX_SKIN_HISTORY)
  return { past, present: structuredClone(next), future: [] }
}

export function undoSkinHistory(state: SkinHistoryState): SkinHistoryState {
  if (state.past.length === 0) return state
  const previous = state.past[state.past.length - 1]!
  return {
    past: state.past.slice(0, -1),
    present: structuredClone(previous),
    future: [structuredClone(state.present), ...state.future].slice(0, MAX_SKIN_HISTORY),
  }
}

export function redoSkinHistory(state: SkinHistoryState): SkinHistoryState {
  if (state.future.length === 0) return state
  const [next, ...rest] = state.future
  return {
    past: [...state.past, structuredClone(state.present)].slice(-MAX_SKIN_HISTORY),
    present: structuredClone(next!),
    future: rest,
  }
}

export type CvdSimulationMode = 'none' | 'deuteranopia' | 'protanopia' | 'tritanopia'

export const CVD_COLOR_MATRICES: Record<Exclude<CvdSimulationMode, 'none'>, string> = {
  deuteranopia: '0.367 0.861 -0.228 0 0 0.280 0.673 0.047 0 0 -0.012 0.043 0.969 0 0 0 0 0 1 0',
  protanopia: '0.152 1.053 -0.205 0 0 0.115 0.786 0.099 0 0 -0.004 -0.048 1.052 0 0 0 0 0 1 0',
  tritanopia: '1.256 -0.077 -0.179 0 0 -0.078 0.931 0.148 0 0 0.005 0.691 0.304 0 0 0 0 0 1 0',
}

function parseHexRgb(hex: string): readonly [number, number, number] | null {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim())
  if (!match) return null
  const raw = match[1]!
  const full = raw.length === 3 ? `${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}` : raw
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ]
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)))
  return `#${[clamp(r), clamp(g), clamp(b)].map((c) => c.toString(16).padStart(2, '0')).join('')}`
}

function blendHex(hex: string, target: readonly [number, number, number], amount: number): string {
  const rgb = parseHexRgb(hex)
  if (!rgb) return hex
  return rgbToHex(
    rgb[0] + (target[0] - rgb[0]) * amount,
    rgb[1] + (target[1] - rgb[1]) * amount,
    rgb[2] + (target[2] - rgb[2]) * amount,
  )
}

/** Nudge a foreground hex color toward white or black until it meets the target WCAG ratio. */
export function nudgeHexForContrast(fgHex: string, bgHex: string, targetRatio = 4.5): string {
  const initial = wcagContrastRatio(fgHex, bgHex)
  if (initial === null || initial >= targetRatio) return fgHex
  const whiteRatio = wcagContrastRatio('#ffffff', bgHex) ?? 1
  const blackRatio = wcagContrastRatio('#000000', bgHex) ?? 1
  const target: readonly [number, number, number] =
    whiteRatio >= blackRatio ? [255, 255, 255] : [0, 0, 0]

  let low = 0
  let high = 1
  let best = rgbToHex(target[0], target[1], target[2])
  for (let step = 0; step < 14; step++) {
    const mid = (low + high) / 2
    const candidate = blendHex(fgHex, target, mid)
    const ratio = wcagContrastRatio(candidate, bgHex) ?? 1
    if (ratio >= targetRatio) {
      best = candidate
      high = mid
    } else {
      low = mid
    }
  }
  return best
}

/** Return an updated palette with failing foreground pairs nudged to satisfy WCAG AA. */
export function autoFixSkinPaletteContrast(
  palette: CustomSkinPalette,
  mode: 'dark' | 'light',
  targetRatio = 4.5,
): CustomSkinPalette {
  const base = studioThemes.dovo[mode]
  const bg = palette.background ?? base.background
  const next: CustomSkinPalette = { ...palette }

  const fg = palette.foreground ?? base.foreground
  const fixedFg = nudgeHexForContrast(fg, bg, targetRatio)
  if (fixedFg !== fg) next.foreground = fixedFg

  const mutedFg = palette.mutedForeground ?? base['muted-foreground']
  const fixedMuted = nudgeHexForContrast(mutedFg, bg, targetRatio)
  if (fixedMuted !== mutedFg) next.mutedForeground = fixedMuted

  const accent = palette.accent ?? base.primary
  const fixedAccent = nudgeHexForContrast(accent, bg, targetRatio)
  if (fixedAccent !== accent) next.accent = fixedAccent

  const actionBg = next.action ?? next.accent ?? base.primary
  const actionFg =
    palette.actionForeground ??
    base['action-foreground'] ??
    (mode === 'dark' ? '#0b0d10' : '#ffffff')
  const fixedActionFg = nudgeHexForContrast(actionFg, actionBg, targetRatio)
  if (fixedActionFg !== actionFg) next.actionForeground = fixedActionFg

  return next
}
