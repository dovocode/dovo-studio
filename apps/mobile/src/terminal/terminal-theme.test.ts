import { compiledThemes, wcagContrast } from '@dovo/design'
import { expect, it } from 'vite-plus/test'
import { mobileTerminalFontSize, mobileTerminalTheme } from './terminal-theme'

it.each(['light', 'dark'] as const)(
  'uses %s terminal colors and a readable ANSI palette',
  (mode) => {
    const { hex } = compiledThemes.dovo[mode]
    const colors = {
      background: hex.background,
      text: hex.foreground,
      surface: hex.card,
      elevated: hex.popover,
      border: hex.border,
      muted: hex['muted-foreground'],
      accent: hex.primary,
      selection: hex.selection,
      action: hex.action,
      onAccent: hex['action-foreground'],
    }
    const { theme, chrome } = mobileTerminalTheme(mode, colors)
    expect(theme.background).toBe(colors.background)
    expect(theme.foreground).toBe(colors.text)
    expect(theme.selectionBackground).toBe(colors.selection)
    expect(
      wcagContrast(theme.selectionForeground, theme.selectionBackground),
    ).toBeGreaterThanOrEqual(4.5)
    expect(wcagContrast(theme.cursorColor, theme.background)).toBeGreaterThanOrEqual(3)
    expect(new Set(theme.palette).size).toBe(16)
    for (const color of theme.palette)
      expect(wcagContrast(color, theme.background)).toBeGreaterThanOrEqual(4.5)
    expect(colors).toMatchObject(chrome)
  },
)

it('keeps both mobile renderers at whole sizes of at least 12 without changing the saved preference', () => {
  const sizes = { terminalCustomFontSize: false, terminalFontSize: 18, uiTextSize: 14 }
  expect(mobileTerminalFontSize(sizes)).toBe(12)
  expect(mobileTerminalFontSize({ ...sizes, uiTextSize: 19 })).toBe(16)
  expect(mobileTerminalFontSize({ ...sizes, terminalCustomFontSize: true })).toBe(18)
  expect(
    mobileTerminalFontSize({ ...sizes, terminalCustomFontSize: true, terminalFontSize: 9 }),
  ).toBe(12)
})
