import { importCodeTheme } from '@dovo/studio-core'
import { hexContrastRatio } from '@dovo/studio-core/code-themes'
import { expect, it } from 'vite-plus/test'
import { importedAppTheme, importedTerminalTheme } from './terminal-theme'

const theme = (type: 'dark' | 'light', colors: Record<string, string>) =>
  importCodeTheme(JSON.stringify({ name: `Test ${type}`, type, colors, tokenColors: [] }), 'a.json')
const dark = theme('dark', {
  'editor.background': '#101010',
  'editor.foreground': '#f0f0f0',
  'terminal.background': '#000000',
  'terminal.ansiRed': '#ff5555',
  'terminal.ansiBrightRed': '#ff9999',
  'terminal.ansiBlue': '#000033',
  'terminal.ansiBrightBlue': '#000044',
})
const light = theme('light', { 'editor.background': '#ffffff', 'editor.foreground': '#1f2328' })
const preferences = {
  applyCodeThemeToApp: true,
  codeTheme: dark.name,
  customSkins: [],
  highContrast: false,
  importedCodeThemes: [dark],
  skin: 'none' as const,
}

it('uses the colors of the theme when they are readable', () => {
  expect(importedTerminalTheme(dark)).toMatchObject({
    background: '#000000',
    red: '#ff5555',
    brightRed: '#ff9999',
  })
})

it('keeps every text color readable on a dark and on a light theme', () => {
  for (const imported of [dark, light]) {
    const {
      background,
      black,
      selectionBackground: _selection,
      ...text
    } = importedTerminalTheme(imported)
    expect(black).toBe(background)
    for (const [name, color] of Object.entries(text))
      expect(
        hexContrastRatio(String(color), String(background)),
        `${imported.type} ${name}`,
      ).toBeGreaterThanOrEqual(3)
  }
})

it('colors terminals only while the theme also colors the app', () => {
  expect(importedAppTheme(preferences)).toBe(dark)
  expect(importedAppTheme({ ...preferences, applyCodeThemeToApp: false })).toBeUndefined()
  expect(importedAppTheme({ ...preferences, highContrast: true })).toBeUndefined()
  expect(importedAppTheme({ ...preferences, codeTheme: 'app' })).toBeUndefined()
})
