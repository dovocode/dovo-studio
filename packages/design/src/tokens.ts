/**
 * Public Design Token Exports compiled from the OKLCH Psychophysical Kernel.
 * Retains backward-compatible export names while deriving every color mathematically.
 */

import {
  BASE_RADII_PX,
  FOCUS_RING_WIDTH_PX,
  FONT_STACKS,
  SPACING_STEPS,
  TOUCH_TARGET_MIN_PX,
  TYPOGRAPHY_ROLES,
} from './kernel/constants.js'
import { compileFullKernelCss, compileTokensCss } from './kernel/compile-css.js'
import { compileStatusMatrix, compiledThemes } from './kernel/themes.js'

const dovoDark = compiledThemes.dovo.dark
const dovoLight = compiledThemes.dovo.light

/** Canonical Dovo palette (OKLCH-compiled sRGB projections). */
export const dovoColors = {
  dark: {
    background: dovoDark.hex.background,
    foreground: dovoDark.hex.foreground,
    sidebar: dovoDark.hex.sidebar,
    card: dovoDark.hex.card,
    popover: dovoDark.hex.popover,
    secondary: dovoDark.hex.secondary,
    'muted-foreground': dovoDark.hex['muted-foreground'],
    border: dovoDark.hex.border,
    primary: dovoDark.hex.primary,
    'primary-foreground': dovoDark.hex['primary-foreground'],
    selection: dovoDark.hex.selection,
    action: dovoDark.hex.action,
    'action-foreground': dovoDark.hex['action-foreground'],
    signal: dovoDark.hex.signal,
    pink: dovoDark.hex.pink,
    'syntax-function': dovoDark.hex['syntax-function'],
    'syntax-keyword': dovoDark.hex['syntax-keyword'],
  },
  light: {
    background: dovoLight.hex.background,
    foreground: dovoLight.hex.foreground,
    sidebar: dovoLight.hex.sidebar,
    card: dovoLight.hex.card,
    popover: dovoLight.hex.popover,
    secondary: dovoLight.hex.secondary,
    'muted-foreground': dovoLight.hex['muted-foreground'],
    border: dovoLight.hex.border,
    primary: dovoLight.hex.primary,
    'primary-foreground': dovoLight.hex['primary-foreground'],
    selection: dovoLight.hex.selection,
    action: dovoLight.hex.action,
    'action-foreground': dovoLight.hex['action-foreground'],
    signal: dovoLight.hex.signal,
    pink: dovoLight.hex.pink,
    'syntax-function': dovoLight.hex['syntax-function'],
    'syntax-keyword': dovoLight.hex['syntax-keyword'],
  },
} as const

const statusDefaultDark = compileStatusMatrix(
  'dark',
  'default',
  false,
  dovoDark.hex.card,
  dovoDark.neutralHue,
)
const statusDefaultLight = compileStatusMatrix(
  'light',
  'default',
  false,
  dovoLight.hex.card,
  dovoLight.neutralHue,
)
const statusBlueOrangeDark = compileStatusMatrix(
  'dark',
  'blue-orange',
  false,
  dovoDark.hex.card,
  dovoDark.neutralHue,
)
const statusBlueOrangeLight = compileStatusMatrix(
  'light',
  'blue-orange',
  false,
  dovoLight.hex.card,
  dovoLight.neutralHue,
)
const statusHcDefaultDark = compileStatusMatrix(
  'dark',
  'default',
  true,
  compiledThemes.dovo.highContrastDark.hex.card,
  dovoDark.neutralHue,
)
const statusHcDefaultLight = compileStatusMatrix(
  'light',
  'default',
  true,
  compiledThemes.dovo.highContrastLight.hex.card,
  dovoLight.neutralHue,
)
const statusHcBlueOrangeDark = compileStatusMatrix(
  'dark',
  'blue-orange',
  true,
  compiledThemes.dovo.highContrastDark.hex.card,
  dovoDark.neutralHue,
)
const statusHcBlueOrangeLight = compileStatusMatrix(
  'light',
  'blue-orange',
  true,
  compiledThemes.dovo.highContrastLight.hex.card,
  dovoLight.neutralHue,
)

/** Normal status palette (OKLCH-compiled). States always retain icons and text. */
export const semanticColors = {
  dark: {
    success: statusDefaultDark.success.hex,
    error: statusDefaultDark.danger.hex,
    warning: statusDefaultDark.warning.hex,
    done: statusDefaultDark.done.hex,
    onError: statusDefaultDark.danger.onSolidHex,
  },
  light: {
    success: statusDefaultLight.success.hex,
    error: statusDefaultLight.danger.hex,
    warning: statusDefaultLight.warning.hex,
    done: statusDefaultLight.done.hex,
    onError: statusDefaultLight.danger.onSolidHex,
  },
} as const

/** Colorblind-safe blue-orange status palette (OKLCH-compiled). */
export const colorVisionColors = {
  dark: {
    success: statusBlueOrangeDark.success.hex,
    error: statusBlueOrangeDark.danger.hex,
    warning: statusBlueOrangeDark.warning.hex,
    done: statusBlueOrangeDark.done.hex,
    onError: statusBlueOrangeDark.danger.onSolidHex,
  },
  light: {
    success: statusBlueOrangeLight.success.hex,
    error: statusBlueOrangeLight.danger.hex,
    warning: statusBlueOrangeLight.warning.hex,
    done: statusBlueOrangeLight.done.hex,
    onError: statusBlueOrangeLight.danger.onSolidHex,
  },
} as const

/** High-contrast status palette enabled only under High Contrast polarity. */
export const highContrastStatusColors = {
  default: {
    dark: {
      success: statusHcDefaultDark.success.hex,
      error: statusHcDefaultDark.danger.hex,
      warning: statusHcDefaultDark.warning.hex,
      done: statusHcDefaultDark.done.hex,
      onError: statusHcDefaultDark.danger.onSolidHex,
    },
    light: {
      success: statusHcDefaultLight.success.hex,
      error: statusHcDefaultLight.danger.hex,
      warning: statusHcDefaultLight.warning.hex,
      done: statusHcDefaultLight.done.hex,
      onError: statusHcDefaultLight.danger.onSolidHex,
    },
  },
  'blue-orange': {
    dark: {
      success: statusHcBlueOrangeDark.success.hex,
      error: statusHcBlueOrangeDark.danger.hex,
      warning: statusHcBlueOrangeDark.warning.hex,
      done: statusHcBlueOrangeDark.done.hex,
      onError: statusHcBlueOrangeDark.danger.onSolidHex,
    },
    light: {
      success: statusHcBlueOrangeLight.success.hex,
      error: statusHcBlueOrangeLight.danger.hex,
      warning: statusHcBlueOrangeLight.warning.hex,
      done: statusHcBlueOrangeLight.done.hex,
      onError: statusHcBlueOrangeLight.danger.onSolidHex,
    },
  },
} as const

export const categoryColors = {
  dark: {
    normal: dovoDark.hex.primary,
    tests: statusDefaultDark.done.hex,
    mocks: statusBlueOrangeDark.danger.hex,
    docs: statusDefaultDark.success.hex,
    generated: statusDefaultDark.warning.hex,
  },
  light: {
    normal: dovoLight.hex.primary,
    tests: statusDefaultLight.done.hex,
    mocks: statusBlueOrangeLight.danger.hex,
    docs: statusDefaultLight.success.hex,
    generated: statusDefaultLight.warning.hex,
  },
} as const

export const designTokens = {
  font: {
    sans: FONT_STACKS.sans,
    mono: FONT_STACKS.mono,
    serif: FONT_STACKS.serif,
    rounded: FONT_STACKS.rounded,
  },
  typography: {
    page: {
      size: TYPOGRAPHY_ROLES['title-page'].sizePx,
      line: TYPOGRAPHY_ROLES['title-page'].linePx,
      weight: TYPOGRAPHY_ROLES['title-page'].weight,
    },
    section: {
      size: TYPOGRAPHY_ROLES['title-section'].sizePx,
      line: TYPOGRAPHY_ROLES['title-section'].linePx,
      weight: TYPOGRAPHY_ROLES['title-section'].weight,
    },
    row: {
      size: TYPOGRAPHY_ROLES['label-control'].sizePx,
      line: 18,
      weight: TYPOGRAPHY_ROLES['label-control'].weight,
    },
    meta: {
      size: TYPOGRAPHY_ROLES['caption-meta'].sizePx,
      line: TYPOGRAPHY_ROLES['caption-meta'].linePx,
      weight: TYPOGRAPHY_ROLES['caption-meta'].weight,
    },
    machine: {
      size: TYPOGRAPHY_ROLES['code-inline'].sizePx,
      line: TYPOGRAPHY_ROLES['code-inline'].linePx,
      weight: 400,
    },
  },
  radius: {
    control: BASE_RADII_PX.control,
    card: BASE_RADII_PX.card,
    composer: BASE_RADII_PX.composer,
    overlay: BASE_RADII_PX.overlay,
  },
  spacing: {
    xs: SPACING_STEPS[1],
    sm: SPACING_STEPS[2],
    md: SPACING_STEPS[3],
    lg: SPACING_STEPS[4],
    xl: SPACING_STEPS[6],
    section: SPACING_STEPS[8],
  },
  touchTarget: TOUCH_TARGET_MIN_PX,
  focusWidth: FOCUS_RING_WIDTH_PX,
} as const

export function cssVariables(mode: keyof typeof dovoColors) {
  return (
    Object.entries(dovoColors[mode])
      .map(([name, value]) => '--dovo-' + name + ':' + value + ';')
      .join('') +
    Object.entries(semanticColors[mode])
      .map(([name, value]) => '--dovo-status-' + name + ':' + value + ';')
      .join('') +
    Object.entries(categoryColors[mode])
      .map(([name, value]) => '--dovo-cat-' + name + ':' + value + ';')
      .join('') +
    '--dovo-font-sans:' +
    designTokens.font.sans +
    ';--dovo-font-mono:' +
    designTokens.font.mono +
    ';' +
    Object.entries(designTokens.typography)
      .map(
        ([name, value]) =>
          `--dovo-type-${name}-size:${value.size / 16}rem;--dovo-type-${name}-line:${value.line / 16}rem;--dovo-type-${name}-weight:${value.weight};`,
      )
      .join('') +
    Object.entries(designTokens.radius)
      .map(([name, value]) => '--dovo-radius-' + name + ':' + value + 'px;')
      .join('')
  )
}

/** Layered Tier 2 base tokens CSS (used by standalone hosted services and site). */
export const tokenStyles = compileTokensCss()

/** Complete 4-Axis layered kernel CSS (`@layer reset..utilities` + tokens + themes + skins). */
export const kernelStyles = compileFullKernelCss()
