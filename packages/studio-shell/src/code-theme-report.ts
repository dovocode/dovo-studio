import {
  hexContrastRatio,
  validateImportedCodeThemeContrast,
  type ImportedCodeTheme,
} from '@dovo/studio-core/code-themes'

/** WCAG 2.1 AA for text of ordinary size. */
export const readableContrast = 4.5

export type ContrastArea = {
  id: 'editor' | 'sidebar' | 'terminal'
  contrast: number
  readable: boolean
  foreground: string
  background: string
}

/** How readable an imported theme is in the places where Studio uses its colors. */
export function contrastAreas(theme: ImportedCodeTheme): ContrastArea[] {
  const report = validateImportedCodeThemeContrast(theme)
  const area = (
    id: ContrastArea['id'],
    contrast: number,
    foreground: string,
    background: string,
  ): ContrastArea => ({
    id,
    contrast,
    readable: contrast >= readableContrast,
    foreground,
    background,
  })
  const { colors, fg, bg } = theme
  return [
    area('editor', report.editorContrast, fg, bg),
    area(
      'sidebar',
      report.sidebarContrast,
      colors['sideBar.foreground'] ?? fg,
      colors['sideBar.background'] ?? bg,
    ),
    area(
      'terminal',
      report.terminalContrast,
      colors['terminal.foreground'] ?? fg,
      colors['terminal.background'] ?? bg,
    ),
  ]
}

/** The terminal colors of a theme that are hard to read on its terminal background. */
export function faintTerminalColors(theme: ImportedCodeTheme): string[] {
  const background = theme.colors['terminal.background'] ?? theme.bg
  return Object.keys(validateImportedCodeThemeContrast(theme).ansiPalette).filter((name) => {
    const color = theme.colors[`terminal.ansi${name[0]!.toUpperCase()}${name.slice(1)}`]
    return color !== undefined && hexContrastRatio(color, background) < 3
  })
}

/** The text color that is easiest to read on a filled button. */
export function readableOn(background: string) {
  const dark = '#111827'
  const light = '#ffffff'
  return hexContrastRatio(dark, background) >= hexContrastRatio(light, background) ? dark : light
}

export type AppThemeState = 'off' | 'applied' | 'needs-import' | 'high-contrast' | 'custom-skin'

/** Whether the app uses the colors of the selected code theme, or why it does not. */
export function appThemeState({
  applyCodeThemeToApp,
  imported,
  highContrast,
  customSkin,
}: {
  applyCodeThemeToApp: boolean
  imported: boolean
  highContrast: boolean
  customSkin: boolean
}): AppThemeState {
  if (!applyCodeThemeToApp) return 'off'
  if (!imported) return 'needs-import'
  if (highContrast) return 'high-contrast'
  return customSkin ? 'custom-skin' : 'applied'
}
