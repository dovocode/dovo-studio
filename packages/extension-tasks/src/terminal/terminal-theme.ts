import {
  hexContrastRatio,
  importedThemeToStudioTokens,
  type ImportedCodeTheme,
} from '@dovo/studio-core/code-themes'
import type { AppPreferences } from '@dovo/studio-core'
import { resolveStudioSkin } from '@dovo/studio-core/skins'
import type { BrowserTerminalOptions } from '@dovo/terminal'

type TerminalTheme = BrowserTerminalOptions['theme']
const accents = ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan'] as const
const capital = <T extends string>(name: T) =>
  `${name[0]!.toUpperCase()}${name.slice(1)}` as Capitalize<T>

/** The imported theme that colors the whole app, by the same rule as the Shell's appearance. */
export function importedAppTheme(
  preferences: Pick<
    AppPreferences,
    | 'applyCodeThemeToApp'
    | 'codeTheme'
    | 'customSkins'
    | 'highContrast'
    | 'importedCodeThemes'
    | 'skin'
  >,
): ImportedCodeTheme | undefined {
  const { applyCodeThemeToApp, codeTheme, customSkins, highContrast, importedCodeThemes, skin } =
    preferences
  if (!applyCodeThemeToApp || highContrast) return undefined
  if (resolveStudioSkin(skin, customSkins).kind === 'custom') return undefined
  return importedCodeThemes.find((theme) => theme.name === codeTheme)
}

/** Terminal colors of an imported theme. Colors that disappear in the background are replaced. */
export function importedTerminalTheme(theme: ImportedCodeTheme): TerminalTheme {
  const tokens = importedThemeToStudioTokens(theme)
  const background = tokens.terminalBackground
  const foreground = tokens.terminalForeground
  const readable = (color: string | undefined, fallback: string) =>
    color && hexContrastRatio(color, background) >= 3 ? color : fallback
  const colors = Object.fromEntries(
    accents.flatMap((name) => {
      const normal = readable(tokens.ansiPalette[name], foreground)
      const bright = readable(theme.colors[`terminal.ansiBright${capital(name)}`], normal)
      return [
        [name, normal],
        [`bright${capital(name)}`, bright],
      ]
    }),
  )
  return {
    background,
    foreground,
    cursor: tokens.accent,
    selectionBackground: tokens.selection,
    // Programs use black behind light text and white as text, on light and dark themes alike.
    black: background,
    brightBlack: readable(tokens.mutedForeground, foreground),
    white: foreground,
    brightWhite: foreground,
    ...colors,
  }
}
