import {
  compiledThemes,
  semanticColors,
  colorVisionColors,
  highContrastStatusColors,
} from '@dovo/design'
import type { StudioThemeColors, StudioThemeMode } from './themes'

/** Status colors are paired with icons/text, never used as the sole state indicator. */
export function statusColors(
  mode: StudioThemeMode,
  colorVision: 'default' | 'blue-orange' = 'default',
  highContrast = false,
): { success: string; error: string; warning: string; done: string; onError: string } {
  const colors = highContrast
    ? highContrastStatusColors[colorVision][mode]
    : colorVision === 'blue-orange'
      ? colorVisionColors[mode]
      : semanticColors[mode]
  return { ...colors }
}

/** Neutral high-contrast surfaces derived from `@dovo/design`, keeping code syntax colors independent. */
export function accessibleThemeColors(
  colors: StudioThemeColors,
  mode: StudioThemeMode,
  highContrast: boolean,
): StudioThemeColors {
  if (!highContrast) return colors
  const hc =
    mode === 'dark'
      ? compiledThemes.dovo.highContrastDark.hex
      : compiledThemes.dovo.highContrastLight.hex
  return {
    ...colors,
    background: hc.background,
    sidebar: hc.sidebar,
    card: hc.card,
    popover: hc.popover,
    secondary: hc.secondary,
    selection: hc.selection,
    foreground: hc.foreground,
    'muted-foreground': hc['muted-foreground'],
    border: hc.border,
    primary: hc.primary,
    action: hc.action,
    'action-foreground': hc['action-foreground'],
  }
}
