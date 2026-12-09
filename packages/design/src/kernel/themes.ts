/**
 * Axis A (Polarity) & Axis B (Perceptual Chromatic Theme) Compiler.
 *
 * Compiles all 17 Studio themes into:
 * - 12-step OKLCH hue-coupled neutral scales (C in [0.004, 0.018])
 * - 12-step OKLCH accent scales
 * - 5-tier Z-stratified surfaces (L0 Canvas < L1 Shell < L2 Module < L3 Raised < L4 Overlay in dark;
 *   subtly tinted L0 tray vs pure-white elevated L2/L3/L4 planes in light)
 * - Deterministic High-Contrast polarity (dark & light bases)
 * - Harmonized status tuples (info, success, warning, danger, done) for default + blue-orange vision
 * - 6-series perceptually distinct chart tokens + syntax tokens
 *
 * Every foreground/background pair is solved at compile time against APCA-W3 and WCAG 2.1 floors.
 */

import { CONTRAST_FLOORS } from './constants.js'
import {
  formatOklch,
  gamutMapOklch,
  oklchToHex,
  solveOklchLightness,
  solveOnAccentInk,
  wcagContrast,
  type OklchColor,
} from './oklch.js'

export const polarityIds = ['dark', 'light', 'high-contrast'] as const
export type PolarityId = (typeof polarityIds)[number]
export type PolarityBase = 'dark' | 'light'
export type ColorVisionMode = 'default' | 'blue-orange'

export const themeIds = [
  'dovo',
  'iris',
  'lagoon',
  'ember',
  'cobalt',
  'github',
  'tokyo',
  'catppuccin',
  'dracula',
  'vscode',
  'codex',
  'claude',
  't3code',
  'cursor',
  'nord',
  'rose-pine',
  'sand',
] as const
export type ThemeId = (typeof themeIds)[number]

/** Declarative single-file seed specification for an OKLCH perceptual theme. */
export type ThemeSeed = {
  readonly id: ThemeId
  readonly name: string
  readonly description: string
  readonly source: string
  readonly url?: string
  /** Neutral undertone hue angle (deg) phase-locked to the theme atmosphere. */
  readonly neutralHue: number
  /** Neutral micro-chroma in [0.004, 0.018] for dark/light surfaces. */
  readonly neutralChromaDark: number
  readonly neutralChromaLight: number
  /** Subtle surface lightness bias in dark mode (e.g., deeper obsidian vs warmer charcoal). */
  readonly darkLift?: number
  /** Primary brand / focus / interactive text accent hue & chroma. */
  readonly primaryHue: number
  readonly primaryChromaDark: number
  readonly primaryChromaLight: number
  /** Solid CTA button hue/chroma (optional; defaults to primary). */
  readonly actionHue?: number
  readonly actionChromaDark?: number
  readonly actionChromaLight?: number
  /** Monochrome CTA override (e.g., Codex white-on-dark / ink-on-light CTA). */
  readonly monochromeAction?: boolean
  /** Secondary signal accent hue (strings, secondary chart series, badges). */
  readonly signalHue: number
  readonly signalChroma: number
  /** Tertiary expressive accent hue (keywords, tertiary chart series). */
  readonly tertiaryHue: number
  readonly tertiaryChroma: number
  /** Optional distinct function syntax hue (defaults to primaryHue). */
  readonly syntaxFunctionHue?: number
  /** Optional distinct keyword syntax hue (defaults to tertiaryHue). */
  readonly syntaxKeywordHue?: number
}

export const themeSeeds: Record<ThemeId, ThemeSeed> = {
  dovo: {
    id: 'dovo',
    name: 'Dovo',
    description: 'Graphite & ice blue',
    source: 'OKLCH-compiled canonical Dovo Studio graphite & atmospheric ice-blue palette.',
    url: 'https://dovocode.com',
    neutralHue: 252,
    neutralChromaDark: 0.007,
    neutralChromaLight: 0.007,
    darkLift: -0.005,
    primaryHue: 236,
    primaryChromaDark: 0.095,
    primaryChromaLight: 0.115,
    signalHue: 220,
    signalChroma: 0.09,
    tertiaryHue: 245,
    tertiaryChroma: 0.095,
  },
  iris: {
    id: 'iris',
    name: 'Iris',
    description: 'Electric violet',
    source: 'Original Dovo OKLCH palette · ultraviolet accents over twilight-tinted graphite.',
    neutralHue: 286,
    neutralChromaDark: 0.012,
    neutralChromaLight: 0.01,
    darkLift: -0.006,
    primaryHue: 292,
    primaryChromaDark: 0.165,
    primaryChromaLight: 0.21,
    actionHue: 288,
    actionChromaDark: 0.22,
    actionChromaLight: 0.22,
    signalHue: 196,
    signalChroma: 0.115,
    tertiaryHue: 342,
    tertiaryChroma: 0.165,
  },
  lagoon: {
    id: 'lagoon',
    name: 'Lagoon',
    description: 'Mint & cyan',
    source: 'Original Dovo OKLCH palette · deep marine neutrals with luminous mint-cyan accents.',
    neutralHue: 196,
    neutralChromaDark: 0.011,
    neutralChromaLight: 0.009,
    darkLift: -0.006,
    primaryHue: 175,
    primaryChromaDark: 0.145,
    primaryChromaLight: 0.13,
    signalHue: 215,
    signalChroma: 0.125,
    tertiaryHue: 295,
    tertiaryChroma: 0.145,
  },
  ember: {
    id: 'ember',
    name: 'Ember',
    description: 'Tangerine & amber',
    source: 'Original Dovo OKLCH palette · hearth-warmed slate with molten tangerine controls.',
    neutralHue: 52,
    neutralChromaDark: 0.01,
    neutralChromaLight: 0.01,
    darkLift: -0.004,
    primaryHue: 52,
    primaryChromaDark: 0.16,
    primaryChromaLight: 0.17,
    actionHue: 48,
    actionChromaDark: 0.175,
    actionChromaLight: 0.175,
    signalHue: 84,
    signalChroma: 0.135,
    tertiaryHue: 292,
    tertiaryChroma: 0.145,
  },
  cobalt: {
    id: 'cobalt',
    name: 'Cobalt',
    description: 'Electric blue',
    source: 'Original Dovo OKLCH palette · deep midnight slate with cobalt-cyan electric accents.',
    neutralHue: 256,
    neutralChromaDark: 0.014,
    neutralChromaLight: 0.01,
    darkLift: -0.006,
    primaryHue: 258,
    primaryChromaDark: 0.155,
    primaryChromaLight: 0.19,
    actionHue: 260,
    actionChromaDark: 0.21,
    actionChromaLight: 0.2,
    signalHue: 204,
    signalChroma: 0.125,
    tertiaryHue: 294,
    tertiaryChroma: 0.15,
  },
  github: {
    id: 'github',
    name: 'GitHub',
    description: 'Blue & green',
    source: 'OKLCH adaptation inspired by GitHub Primer surfaces with crisp blue & emerald CTA.',
    url: 'https://primer-docs-preview.github.com/product/getting-started/foundations/color-usage/',
    neutralHue: 250,
    neutralChromaDark: 0.012,
    neutralChromaLight: 0.008,
    darkLift: 0.0,
    primaryHue: 252,
    primaryChromaDark: 0.15,
    primaryChromaLight: 0.175,
    actionHue: 146,
    actionChromaDark: 0.145,
    actionChromaLight: 0.155,
    signalHue: 234,
    signalChroma: 0.12,
    tertiaryHue: 22,
    tertiaryChroma: 0.16,
  },
  tokyo: {
    id: 'tokyo',
    name: 'Tokyo Night',
    description: 'Midnight & cyan',
    source: 'OKLCH adaptation of Tokyo Night with calibrated APCA surface & ink separation.',
    url: 'https://github.com/tokyo-night/tokyo-night-vscode-theme',
    neutralHue: 268,
    neutralChromaDark: 0.016,
    neutralChromaLight: 0.011,
    darkLift: 0.0,
    primaryHue: 262,
    primaryChromaDark: 0.145,
    primaryChromaLight: 0.15,
    signalHue: 215,
    signalChroma: 0.11,
    tertiaryHue: 294,
    tertiaryChroma: 0.145,
  },
  catppuccin: {
    id: 'catppuccin',
    name: 'Catppuccin',
    description: 'Lavender & peach',
    source: 'OKLCH adaptation of Catppuccin Mocha / Latte with guaranteed APCA contrast floors.',
    url: 'https://catppuccin.com/palette/',
    neutralHue: 276,
    neutralChromaDark: 0.017,
    neutralChromaLight: 0.011,
    darkLift: 0.008,
    primaryHue: 296,
    primaryChromaDark: 0.14,
    primaryChromaLight: 0.2,
    signalHue: 184,
    signalChroma: 0.095,
    tertiaryHue: 48,
    tertiaryChroma: 0.13,
  },
  dracula: {
    id: 'dracula',
    name: 'Dracula',
    description: 'Purple & pink',
    source: 'OKLCH adaptation of Dracula / Alucard with deepened obsidian & luminous violet-pink.',
    url: 'https://draculatheme.com/spec',
    neutralHue: 278,
    neutralChromaDark: 0.015,
    neutralChromaLight: 0.011,
    darkLift: 0.004,
    primaryHue: 295,
    primaryChromaDark: 0.155,
    primaryChromaLight: 0.18,
    signalHue: 204,
    signalChroma: 0.11,
    tertiaryHue: 344,
    tertiaryChroma: 0.175,
  },
  vscode: {
    id: 'vscode',
    name: 'VS Code',
    description: 'Dark & Light Modern',
    source: 'OKLCH adaptation of VS Code Modern with restored surface stratification & APCA ink.',
    url: 'https://github.com/microsoft/vscode/tree/main/extensions/theme-defaults/themes',
    neutralHue: 250,
    neutralChromaDark: 0.004,
    neutralChromaLight: 0.004,
    darkLift: 0.018,
    primaryHue: 248,
    primaryChromaDark: 0.145,
    primaryChromaLight: 0.16,
    actionHue: 248,
    actionChromaDark: 0.17,
    actionChromaLight: 0.17,
    signalHue: 40,
    signalChroma: 0.11,
    tertiaryHue: 244,
    tertiaryChroma: 0.13,
    syntaxFunctionHue: 95,
  },
  codex: {
    id: 'codex',
    name: 'Codex',
    description: 'Neutral & monochrome',
    source: 'OKLCH monochrome architectural palette with subtle cool graphite undertone.',
    url: 'https://learn.chatgpt.com/docs/reference/settings',
    neutralHue: 255,
    neutralChromaDark: 0.004,
    neutralChromaLight: 0.004,
    darkLift: 0.012,
    primaryHue: 248,
    primaryChromaDark: 0.11,
    primaryChromaLight: 0.15,
    monochromeAction: true,
    signalHue: 155,
    signalChroma: 0.125,
    tertiaryHue: 292,
    tertiaryChroma: 0.135,
  },
  claude: {
    id: 'claude',
    name: 'Claude',
    description: 'Warm & terracotta',
    source: 'OKLCH warm limestone & terracotta palette with clear selection & module contrast.',
    url: 'https://claude.com',
    neutralHue: 78,
    neutralChromaDark: 0.008,
    neutralChromaLight: 0.012,
    darkLift: 0.022,
    primaryHue: 40,
    primaryChromaDark: 0.125,
    primaryChromaLight: 0.145,
    actionHue: 36,
    actionChromaDark: 0.14,
    actionChromaLight: 0.15,
    signalHue: 246,
    signalChroma: 0.11,
    tertiaryHue: 296,
    tertiaryChroma: 0.115,
  },
  t3code: {
    id: 't3code',
    name: 'T3 Code',
    description: 'Obsidian & electric blue',
    source:
      'OKLCH adaptation of T3 Code with repaired selection contrast, border clarity, and APCA ink.',
    url: 'https://github.com/pingdotgg/t3code/blob/main/packages/shared/src/themePalettes.ts',
    neutralHue: 258,
    neutralChromaDark: 0.005,
    neutralChromaLight: 0.005,
    darkLift: -0.014,
    primaryHue: 255,
    primaryChromaDark: 0.16,
    primaryChromaLight: 0.195,
    actionHue: 262,
    actionChromaDark: 0.21,
    actionChromaLight: 0.2,
    signalHue: 165,
    signalChroma: 0.12,
    tertiaryHue: 292,
    tertiaryChroma: 0.145,
  },
  cursor: {
    id: 'cursor',
    name: 'Cursor',
    description: 'Graphite & slate blue',
    source: 'OKLCH adaptation of Cursor graphite & steel-blue palette.',
    url: 'https://github.com/evanlong-me/cursor-themes-vscode',
    neutralHue: 250,
    neutralChromaDark: 0.005,
    neutralChromaLight: 0.005,
    darkLift: 0.01,
    primaryHue: 244,
    primaryChromaDark: 0.08,
    primaryChromaLight: 0.155,
    signalHue: 320,
    signalChroma: 0.12,
    tertiaryHue: 186,
    tertiaryChroma: 0.095,
    syntaxFunctionHue: 52,
  },
  nord: {
    id: 'nord',
    name: 'Nord',
    description: 'Arctic slate & frost',
    source: 'OKLCH adaptation of Arctic Nord with deep polar slate and crisp frost-cyan accents.',
    url: 'https://www.nordtheme.com',
    neutralHue: 244,
    neutralChromaDark: 0.016,
    neutralChromaLight: 0.011,
    darkLift: 0.006,
    primaryHue: 215,
    primaryChromaDark: 0.085,
    primaryChromaLight: 0.1,
    signalHue: 130,
    signalChroma: 0.085,
    tertiaryHue: 325,
    tertiaryChroma: 0.085,
  },
  'rose-pine': {
    id: 'rose-pine',
    name: 'Rosé Pine',
    description: 'Moonlit rose & muted gold',
    source: 'OKLCH adaptation of Rosé Pine Moon and Dawn with calibrated rose-quartz legibility.',
    url: 'https://rosepinetheme.com/palette/',
    neutralHue: 286,
    neutralChromaDark: 0.018,
    neutralChromaLight: 0.014,
    darkLift: 0.012,
    primaryHue: 18,
    primaryChromaDark: 0.068,
    primaryChromaLight: 0.125,
    signalHue: 76,
    signalChroma: 0.115,
    tertiaryHue: 294,
    tertiaryChroma: 0.105,
    syntaxFunctionHue: 205,
  },
  sand: {
    id: 'sand',
    name: 'Sand',
    description: 'Warm stone & bronze',
    source: 'Original Dovo OKLCH palette · architectural warm stone with burnished bronze accents.',
    neutralHue: 74,
    neutralChromaDark: 0.011,
    neutralChromaLight: 0.014,
    darkLift: 0.002,
    primaryHue: 74,
    primaryChromaDark: 0.082,
    primaryChromaLight: 0.105,
    signalHue: 122,
    signalChroma: 0.085,
    tertiaryHue: 306,
    tertiaryChroma: 0.085,
  },
}

export type StatusTuple = {
  readonly surfaceSoft: string
  readonly surfaceSolid: string
  readonly border: string
  readonly ink: string
  readonly icon: string
  readonly onSolid: string
  /** Hex projection of `ink` for legacy JS/TS & Shiki/RN consumers. */
  readonly hex: string
  /** Hex projection of `onSolid` for legacy consumers. */
  readonly onSolidHex: string
  /** Hex projection of `surfaceSoft` for contrast verification. */
  readonly surfaceSoftHex: string
}

export type StatusMatrix = {
  readonly info: StatusTuple
  readonly success: StatusTuple
  readonly warning: StatusTuple
  readonly danger: StatusTuple
  readonly done: StatusTuple
}

export type CompiledThemeMode = {
  readonly polarity: PolarityId
  readonly base: PolarityBase
  readonly neutralHue: number
  readonly primaryHue: number
  /** 12-step OKLCH neutral ramp (index 0 = step 1 .. index 11 = step 12). */
  readonly neutralScale: readonly string[]
  /** 12-step OKLCH accent ramp (index 0 = step 1 .. index 11 = step 12). */
  readonly accentScale: readonly string[]
  /** Tier 2 semantic OKLCH CSS tokens. */
  readonly tokens: {
    readonly surfaceL0Canvas: string
    readonly surfaceL1Shell: string
    readonly surfaceL2Module: string
    readonly surfaceL3Raised: string
    readonly surfaceL4Overlay: string
    readonly surfaceInset: string
    readonly surfaceSelection: string
    readonly controlBg: string
    readonly controlBgHover: string
    readonly controlBgActive: string
    readonly controlBgSelected: string
    readonly controlBgDisabled: string
    readonly borderHairline: string
    readonly borderDefault: string
    readonly borderStrong: string
    readonly borderInteractive: string
    readonly borderSpecularTop: string
    readonly borderFocus: string
    readonly inkPrimary: string
    readonly inkSecondary: string
    readonly inkTertiary: string
    readonly inkDisabled: string
    readonly inkOnAccent: string
    readonly inkAccent: string
    readonly inkInverse: string
    readonly actionSolid: string
    readonly actionSolidHover: string
    readonly actionSolidActive: string
    readonly actionOnSolid: string
    readonly signal: string
    readonly tertiary: string
    readonly syntaxFunction: string
    readonly syntaxKeyword: string
    readonly chart: readonly [string, string, string, string, string, string]
  }
  /** Exact sRGB hex projections for TS/Shiki/Electron/React Native interoperability. */
  readonly hex: {
    readonly background: string
    readonly foreground: string
    readonly sidebar: string
    readonly card: string
    readonly popover: string
    readonly secondary: string
    readonly 'muted-foreground': string
    readonly border: string
    readonly primary: string
    readonly 'primary-foreground': string
    readonly selection: string
    readonly action: string
    readonly 'action-foreground': string
    readonly signal: string
    readonly pink: string
    readonly 'syntax-function': string
    readonly 'syntax-keyword': string
    readonly surfaceL3: string
    readonly borderHairline: string
    readonly borderStrong: string
  }
}

function buildStatusTuple(options: {
  readonly hue: number
  readonly chromaDark: number
  readonly chromaLight: number
  readonly base: PolarityBase
  readonly highContrast: boolean
  readonly cardHex: string
  readonly neutralHue: number
}): StatusTuple {
  const { hue, chromaDark, chromaLight, base, highContrast, cardHex, neutralHue } = options
  const dark = base === 'dark'
  const c = dark ? chromaDark : chromaLight
  const softL = dark ? (highContrast ? 0.24 : 0.24) : highContrast ? 0.92 : 0.945
  const softC = dark ? Math.min(0.055, c * 0.42) : Math.min(0.038, c * 0.28)
  const soft = gamutMapOklch({ l: softL, c: softC, h: hue })
  const softHex = oklchToHex(soft)
  const inkL = dark ? (highContrast ? 0.87 : 0.79) : highContrast ? 0.36 : 0.45
  const ink = solveOklchLightness({
    base: { l: inkL, c: highContrast ? c * 1.1 : c, h: hue },
    backgrounds: [cardHex, softHex],
    direction: dark ? 'lighter' : 'darker',
    minWcag: highContrast ? 7.0 : 4.7,
    minApca: highContrast ? 75 : 60,
  })
  const solidL = dark ? 0.62 : 0.5
  const solid = gamutMapOklch({ l: solidL, c: Math.min(0.22, c * 1.12), h: hue })
  const onSolid = solveOnAccentInk(solid, neutralHue)
  const borderL = dark ? (highContrast ? 0.76 : 0.46) : highContrast ? 0.38 : 0.74
  const borderC = dark ? Math.min(0.11, c * 0.75) : Math.min(0.09, c * 0.6)

  return {
    surfaceSoft: formatOklch(soft),
    surfaceSolid: formatOklch(solid),
    border: formatOklch({ l: borderL, c: borderC, h: hue }),
    ink: formatOklch(ink),
    icon: formatOklch(ink),
    onSolid: formatOklch(onSolid),
    hex: oklchToHex(ink),
    onSolidHex: oklchToHex(onSolid),
    surfaceSoftHex: softHex,
  }
}

export function compileStatusMatrix(
  base: PolarityBase,
  colorVision: ColorVisionMode = 'default',
  highContrast = false,
  cardHex = base === 'dark' ? '#171719' : '#fbfcfd',
  neutralHue = 252,
): StatusMatrix {
  const specs =
    colorVision === 'blue-orange'
      ? {
          info: { hue: 245, chromaDark: 0.14, chromaLight: 0.17 },
          success: { hue: 244, chromaDark: 0.145, chromaLight: 0.175 },
          warning: { hue: 82, chromaDark: 0.145, chromaLight: 0.145 },
          danger: { hue: 46, chromaDark: 0.165, chromaLight: 0.165 },
          done: { hue: 295, chromaDark: 0.13, chromaLight: 0.165 },
        }
      : {
          info: { hue: 238, chromaDark: 0.125, chromaLight: 0.155 },
          success: { hue: 158, chromaDark: 0.12, chromaLight: 0.135 },
          warning: { hue: 82, chromaDark: 0.125, chromaLight: 0.135 },
          danger: { hue: 12, chromaDark: 0.165, chromaLight: 0.175 },
          done: { hue: 292, chromaDark: 0.135, chromaLight: 0.165 },
        }

  return {
    info: buildStatusTuple({ ...specs.info, base, highContrast, cardHex, neutralHue }),
    success: buildStatusTuple({ ...specs.success, base, highContrast, cardHex, neutralHue }),
    warning: buildStatusTuple({ ...specs.warning, base, highContrast, cardHex, neutralHue }),
    danger: buildStatusTuple({ ...specs.danger, base, highContrast, cardHex, neutralHue }),
    done: buildStatusTuple({ ...specs.done, base, highContrast, cardHex, neutralHue }),
  }
}

export function compileThemeMode(
  seed: ThemeSeed,
  base: PolarityBase,
  highContrast = false,
): CompiledThemeMode {
  const dark = base === 'dark'
  const polarity: PolarityId = highContrast ? 'high-contrast' : base
  const nH = seed.neutralHue
  const nC = highContrast ? 0.002 : dark ? seed.neutralChromaDark : seed.neutralChromaLight
  const lift = highContrast ? 0 : dark ? (seed.darkLift ?? 0) : 0

  // 12-Step Perceptual Neutral Ramp
  // Dark: strict L0 < L1 < L2 < L3 < L4 elevation ascent.
  // Light: cool/warm tinted L0 tray -> L1 rail -> pure-white L2/L3/L4 planes.
  const neutralLightnesses: readonly number[] = highContrast
    ? dark
      ? [0.0, 0.1, 0.145, 0.195, 0.22, 0.56, 0.68, 0.8, 0.72, 0.82, 0.88, 1.0]
      : [0.955, 0.978, 1.0, 1.0, 1.0, 0.42, 0.34, 0.24, 0.4, 0.3, 0.28, 0.0]
    : dark
      ? [
          0.118 + lift, // 1: L0 canvas — deep obsidian window chrome
          0.148 + lift, // 2: L1 shell / docked chrome
          0.2 + lift, // 3: L2 module / inset work pane (clear tonal lift over L0)
          0.232 + lift, // 4: L3 raised / settings card / active pill
          0.252 + lift, // 5: L4 overlay / popover / modal
          0.248 + lift, // 6: hairline border (whisper-quiet divider)
          0.288 + lift, // 7: default border (calm perimeter)
          0.362 + lift, // 8: strong border
          0.52, // 9: muted solid
          0.6, // 10: muted solid hover
          0.735, // 11: secondary ink
          0.935, // 12: primary ink (crisp strong titles)
        ]
      : [
          0.918, // 1: L0 structural stone canvas chrome (clear contrast under L2 pane)
          0.942, // 2: L1 shell / docked nav chrome
          0.986, // 3: L2 module / luminous matte work pane
          0.996, // 4: L3 raised card / elevated control
          1.0, // 5: L4 overlay / popover / modal
          0.922, // 6: hairline border (whisper-quiet divider)
          0.872, // 7: default border (calm perimeter)
          0.748, // 8: strong border
          0.55, // 9: muted solid
          0.48, // 10: muted solid hover
          0.448, // 11: secondary ink
          0.21, // 12: primary ink
        ]

  const neutralChromaMultipliers: readonly number[] = [
    0.85, 0.95, 1.0, 1.05, 1.05, 1.0, 1.05, 1.0, 0.9, 0.9, 0.85, 0.65,
  ]

  const neutralColors: OklchColor[] = neutralLightnesses.map((l, idx) =>
    gamutMapOklch({
      l,
      c: highContrast ? 0 : nC * neutralChromaMultipliers[idx]!,
      h: nH,
    }),
  )

  const l0 = neutralColors[0]!
  const l1 = neutralColors[1]!
  const l2 = neutralColors[2]!
  const l3 = neutralColors[3]!
  const l4 = neutralColors[4]!

  const l0Hex = oklchToHex(l0)
  const l1Hex = oklchToHex(l1)
  const l2Hex = oklchToHex(l2)
  const l3Hex = oklchToHex(l3)
  const l4Hex = oklchToHex(l4)

  // Selection surface: guaranteed perceptible contrast delta against L0/L1/L2
  const pH = seed.primaryHue
  const pC = dark ? seed.primaryChromaDark : seed.primaryChromaLight
  const selectionColor = gamutMapOklch(
    highContrast
      ? { l: dark ? 0.22 : 0.93, c: 0.035, h: pH }
      : dark
        ? { l: 0.285 + lift, c: Math.min(0.068, Math.max(0.024, pC * 0.4)), h: pH }
        : { l: 0.915, c: Math.min(0.045, Math.max(0.018, pC * 0.26)), h: pH },
  )
  const selectionHex = oklchToHex(selectionColor)

  // All reading surfaces that ink must remain readable over
  const readingSurfaces = [l0Hex, l1Hex, l2Hex, l3Hex, l4Hex, selectionHex]

  // Solve primary, secondary, and tertiary inks against EVERY surface tier
  const inkPrimary = solveOklchLightness({
    base: neutralColors[11]!,
    backgrounds: readingSurfaces,
    direction: dark ? 'lighter' : 'darker',
    minWcag: highContrast
      ? CONTRAST_FLOORS.highContrastPrimaryWcag
      : CONTRAST_FLOORS.primaryInkWcag,
    minApca: highContrast ? 95 : CONTRAST_FLOORS.primaryInkApca,
  })
  const inkSecondary = solveOklchLightness({
    base: neutralColors[10]!,
    backgrounds: readingSurfaces,
    direction: dark ? 'lighter' : 'darker',
    minWcag: highContrast
      ? CONTRAST_FLOORS.highContrastSecondaryWcag
      : CONTRAST_FLOORS.secondaryInkWcag,
    minApca: highContrast ? 80 : CONTRAST_FLOORS.secondaryInkApca,
  })
  const inkTertiary = solveOklchLightness({
    base: {
      l: dark ? 0.695 : 0.495,
      c: highContrast ? 0 : nC * 0.8,
      h: nH,
    },
    backgrounds: readingSurfaces,
    direction: dark ? 'lighter' : 'darker',
    minWcag: highContrast ? CONTRAST_FLOORS.highContrastMutedWcag : CONTRAST_FLOORS.mutedInkWcag,
    minApca: highContrast ? 70 : CONTRAST_FLOORS.mutedInkApca,
  })
  const inkDisabled = gamutMapOklch({
    l: dark ? 0.5 : 0.62,
    c: highContrast ? 0 : nC * 0.5,
    h: nH,
  })

  // Guarantee high-contrast border meets >= 4.5:1 against L2 card
  const borderDefault = highContrast
    ? solveOklchLightness({
        base: neutralColors[6]!,
        backgrounds: [l2Hex],
        direction: dark ? 'lighter' : 'darker',
        minWcag: CONTRAST_FLOORS.highContrastBorderWcag,
      })
    : neutralColors[6]!
  const borderHairline = highContrast ? borderDefault : neutralColors[5]!
  const borderStrong = highContrast
    ? solveOklchLightness({
        base: neutralColors[7]!,
        backgrounds: [l2Hex],
        direction: dark ? 'lighter' : 'darker',
        minWcag: 6.0,
      })
    : neutralColors[7]!

  // 12-Step Perceptual Accent Ramp
  const accentLightnesses: readonly number[] = dark
    ? [0.17, 0.21, 0.25, 0.29, 0.34, 0.4, 0.48, 0.56, 0.68, 0.74, 0.8, 0.9]
    : [0.985, 0.96, 0.92, 0.87, 0.81, 0.74, 0.65, 0.56, 0.51, 0.46, 0.42, 0.28]
  const accentChromaFactors: readonly number[] = [
    0.15, 0.22, 0.35, 0.46, 0.56, 0.68, 0.8, 0.92, 1.0, 1.05, 0.95, 0.65,
  ]
  const accentColors = accentLightnesses.map((l, idx) =>
    gamutMapOklch({ l, c: pC * accentChromaFactors[idx]!, h: pH }),
  )

  // Accessible primary accent text (step 11 equivalent, contrast-solved over all surfaces)
  const primaryText = solveOklchLightness({
    base: highContrast
      ? { l: dark ? 0.84 : 0.42, c: dark ? 0.11 : 0.14, h: 242 }
      : { l: dark ? 0.77 : 0.47, c: pC, h: pH },
    backgrounds: [l0Hex, l1Hex, l2Hex, selectionHex],
    direction: dark ? 'lighter' : 'darker',
    minWcag: highContrast ? 7.0 : CONTRAST_FLOORS.accentOnSurfaceWcag,
    minApca: highContrast ? 75 : CONTRAST_FLOORS.accentOnSurfaceApca,
  })

  // Solid CTA action color
  const aH = seed.actionHue ?? pH
  const aC = dark ? (seed.actionChromaDark ?? pC) : (seed.actionChromaLight ?? pC)
  let actionSolid: OklchColor
  let actionOnSolid: OklchColor
  if (highContrast || seed.monochromeAction) {
    actionSolid = gamutMapOklch({ l: dark ? 0.98 : 0.14, c: 0, h: nH })
    actionOnSolid = gamutMapOklch({ l: dark ? 0.1 : 0.99, c: 0, h: nH })
  } else {
    const rawAction = gamutMapOklch({
      l: dark ? (seed.actionHue ? 0.56 : 0.74) : 0.48,
      c: aC,
      h: aH,
    })
    actionOnSolid = solveOnAccentInk(rawAction, nH)
    // Verify solid vs ink >= 4.5
    actionSolid =
      wcagContrast(oklchToHex(rawAction), oklchToHex(actionOnSolid)) >=
      CONTRAST_FLOORS.actionOnSolidWcag
        ? rawAction
        : solveOklchLightness({
            base: rawAction,
            backgrounds: [oklchToHex(actionOnSolid)],
            direction: actionOnSolid.l > 0.5 ? 'darker' : 'lighter',
            minWcag: 4.8,
          })
  }
  const actionHover = gamutMapOklch({
    l: actionSolid.l + (dark ? 0.045 : -0.045),
    c: actionSolid.c,
    h: actionSolid.h,
  })
  const actionActive = gamutMapOklch({
    l: actionSolid.l + (dark ? -0.035 : -0.085),
    c: actionSolid.c,
    h: actionSolid.h,
  })

  // Signal, Tertiary (pink), and Syntax tokens — contrast-verified on card + diff highlight lines
  const signalBackdrops = seed.id === 'dovo' ? [l2Hex, dark ? '#455f57' : '#ffcecd'] : [l2Hex]
  const signalColor = solveOklchLightness({
    base: { l: dark ? 0.83 : 0.44, c: seed.signalChroma, h: seed.signalHue },
    backgrounds: signalBackdrops,
    direction: dark ? 'lighter' : 'darker',
    minWcag: 4.7,
    minApca: 56,
  })
  const tertiaryColor = solveOklchLightness({
    base: { l: dark ? 0.78 : 0.46, c: seed.tertiaryChroma, h: seed.tertiaryHue },
    backgrounds: [l2Hex],
    direction: dark ? 'lighter' : 'darker',
    minWcag: 4.7,
    minApca: 56,
  })
  const syntaxFunction =
    seed.syntaxFunctionHue !== undefined
      ? solveOklchLightness({
          base: { l: dark ? 0.8 : 0.46, c: Math.max(0.09, pC), h: seed.syntaxFunctionHue },
          backgrounds: [l2Hex],
          direction: dark ? 'lighter' : 'darker',
          minWcag: 4.7,
        })
      : primaryText
  const syntaxKeyword =
    seed.syntaxKeywordHue !== undefined
      ? solveOklchLightness({
          base: { l: dark ? 0.78 : 0.46, c: seed.tertiaryChroma, h: seed.syntaxKeywordHue },
          backgrounds: [l2Hex],
          direction: dark ? 'lighter' : 'darker',
          minWcag: 4.7,
        })
      : tertiaryColor

  // 6-Series Perceptually Uniform Chart Palette (60deg harmonic spread anchored at primaryHue)
  const chartSeries = [0, 58, 128, 185, 245, 305].map((offset) => {
    const cColor = solveOklchLightness({
      base: {
        l: dark ? 0.74 : 0.52,
        c: highContrast ? 0.17 : 0.14,
        h: (pH + offset) % 360,
      },
      backgrounds: [l2Hex],
      direction: dark ? 'lighter' : 'darker',
      minWcag: 3.5,
    })
    return formatOklch(cColor)
  }) as unknown as readonly [string, string, string, string, string, string]

  // Interactive control state surfaces (computed in OKLCH, never naive opacity hacks)
  const controlBg = gamutMapOklch({
    l: dark ? l2.l + 0.028 : 1.0,
    c: nC,
    h: nH,
  })
  const controlBgHover = gamutMapOklch({
    l: dark ? l2.l + 0.058 : l2.l - 0.036,
    c: nC * 1.1,
    h: nH,
  })
  const controlBgActive = gamutMapOklch({
    l: dark ? l2.l + 0.085 : l2.l - 0.062,
    c: nC * 1.2,
    h: nH,
  })
  const controlBgDisabled = gamutMapOklch({
    l: dark ? l2.l - 0.015 : l0.l + 0.02,
    c: nC * 0.4,
    h: nH,
  })
  const surfaceInset = gamutMapOklch({
    l: dark ? Math.max(0.145, l2.l - 0.032) : l2.l - 0.036,
    c: nC * 0.9,
    h: nH,
  })
  const borderInteractive = gamutMapOklch({
    l: dark ? borderDefault.l + 0.055 : borderDefault.l - 0.065,
    c: highContrast ? 0 : nC * 1.15,
    h: nH,
  })
  const borderSpecularTop = highContrast
    ? 'transparent'
    : dark
      ? formatOklch({ l: 0.98, c: 0.01, h: nH }, 0.09)
      : formatOklch({ l: 1, c: 0, h: nH }, 0.85)
  const primaryOnAccent = solveOnAccentInk(primaryText, nH)
  const inkInverse = gamutMapOklch({ l: dark ? 0.14 : 0.98, c: nC * 0.5, h: nH })

  const finalNeutralScale = neutralColors.map((c, idx) => {
    if (idx === 10) return formatOklch(inkSecondary)
    if (idx === 11) return formatOklch(inkPrimary)
    return formatOklch(c)
  })

  return {
    polarity,
    base,
    neutralHue: nH,
    primaryHue: pH,
    neutralScale: finalNeutralScale,
    accentScale: accentColors.map((c) => formatOklch(c)),
    tokens: {
      surfaceL0Canvas: formatOklch(l0),
      surfaceL1Shell: formatOklch(l1),
      surfaceL2Module: formatOklch(l2),
      surfaceL3Raised: formatOklch(l3),
      surfaceL4Overlay: formatOklch(l4),
      surfaceInset: formatOklch(surfaceInset),
      surfaceSelection: formatOklch(selectionColor),
      controlBg: formatOklch(controlBg),
      controlBgHover: formatOklch(controlBgHover),
      controlBgActive: formatOklch(controlBgActive),
      controlBgSelected: formatOklch(selectionColor),
      controlBgDisabled: formatOklch(controlBgDisabled),
      borderHairline: formatOklch(borderHairline),
      borderDefault: formatOklch(borderDefault),
      borderStrong: formatOklch(borderStrong),
      borderInteractive: formatOklch(borderInteractive),
      borderSpecularTop,
      borderFocus: formatOklch(primaryText),
      inkPrimary: formatOklch(inkPrimary),
      inkSecondary: formatOklch(inkSecondary),
      inkTertiary: formatOklch(inkTertiary),
      inkDisabled: formatOklch(inkDisabled),
      inkOnAccent: formatOklch(primaryOnAccent),
      inkAccent: formatOklch(primaryText),
      inkInverse: formatOklch(inkInverse),
      actionSolid: formatOklch(actionSolid),
      actionSolidHover: formatOklch(actionHover),
      actionSolidActive: formatOklch(actionActive),
      actionOnSolid: formatOklch(actionOnSolid),
      signal: formatOklch(signalColor),
      tertiary: formatOklch(tertiaryColor),
      syntaxFunction: formatOklch(syntaxFunction),
      syntaxKeyword: formatOklch(syntaxKeyword),
      chart: chartSeries,
    },
    hex: {
      background: l0Hex,
      foreground: oklchToHex(inkPrimary),
      sidebar: l1Hex,
      card: l2Hex,
      popover: l4Hex,
      secondary: selectionHex,
      'muted-foreground': oklchToHex(inkSecondary),
      border: oklchToHex(borderDefault),
      primary: oklchToHex(primaryText),
      'primary-foreground': oklchToHex(primaryOnAccent),
      selection: selectionHex,
      action: oklchToHex(actionSolid),
      'action-foreground': oklchToHex(actionOnSolid),
      signal: oklchToHex(signalColor),
      pink: oklchToHex(tertiaryColor),
      'syntax-function': oklchToHex(syntaxFunction),
      'syntax-keyword': oklchToHex(syntaxKeyword),
      surfaceL3: l3Hex,
      borderHairline: oklchToHex(borderHairline),
      borderStrong: oklchToHex(borderStrong),
    },
  }
}

export type CompiledTheme = {
  readonly seed: ThemeSeed
  readonly dark: CompiledThemeMode
  readonly light: CompiledThemeMode
  readonly highContrastDark: CompiledThemeMode
  readonly highContrastLight: CompiledThemeMode
}

export const compiledThemes: Record<ThemeId, CompiledTheme> = Object.fromEntries(
  themeIds.map((id) => {
    const seed = themeSeeds[id]
    return [
      id,
      {
        seed,
        dark: compileThemeMode(seed, 'dark', false),
        light: compileThemeMode(seed, 'light', false),
        highContrastDark: compileThemeMode(seed, 'dark', true),
        highContrastLight: compileThemeMode(seed, 'light', true),
      } satisfies CompiledTheme,
    ]
  }),
) as Record<ThemeId, CompiledTheme>
