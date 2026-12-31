import { wcagContrast } from '@dovo/design'
import type { TerminalChrome, TerminalTheme } from '@dovo/terminal/native'
import type { MobilePreferences } from '../runtime/preferences/app-preferences'
import type { MobileTheme } from '../ui/theme'

export function mobileTerminalFontSize({
  uiTextSize,
  terminalCustomFontSize,
  terminalFontSize,
}: Pick<MobilePreferences, 'uiTextSize' | 'terminalCustomFontSize' | 'terminalFontSize'>) {
  const size = terminalCustomFontSize === false ? uiTextSize - 3 : terminalFontSize
  return Number.isInteger(size) && size >= 12 && size <= 32 ? size : 12
}

const ansi = {
  light: [
    '#22272e',
    '#a71d32',
    '#14652d',
    '#754d00',
    '#064bb6',
    '#7138ab',
    '#006168',
    '#4b5360',
    '#606975',
    '#bb2438',
    '#087535',
    '#895b00',
    '#095dc2',
    '#823fc0',
    '#006e77',
    '#555e6a',
  ],
  dark: [
    '#929baa',
    '#ff7777',
    '#64cb84',
    '#e3b354',
    '#72adff',
    '#ca95ff',
    '#54cbd5',
    '#d2d7df',
    '#a6afbd',
    '#ff9a94',
    '#95e6a8',
    '#ffda80',
    '#a3caff',
    '#dfb8ff',
    '#83e7ee',
    '#fafbff',
  ],
}

export function mobileTerminalTheme(
  mode: MobileTheme['mode'],
  colors: TerminalChrome & { background: string },
) {
  const {
    background,
    surface,
    elevated,
    border,
    text,
    muted,
    accent,
    selection,
    action,
    onAccent,
  } = colors
  const theme = {
    background,
    foreground: text,
    cursorColor: wcagContrast(accent, background) >= 3 ? accent : text,
    selectionBackground: selection,
    selectionForeground: wcagContrast(text, selection) >= 4.5 ? text : background,
    palette: ansi[mode].map((color) => (wcagContrast(color, background) >= 4.5 ? color : text)),
  } satisfies TerminalTheme
  const chrome = {
    surface,
    elevated,
    border,
    text,
    muted,
    accent,
    selection,
    action,
    onAccent,
  } satisfies TerminalChrome
  return { theme, chrome }
}
export type MobileTerminalTheme = ReturnType<typeof mobileTerminalTheme>
