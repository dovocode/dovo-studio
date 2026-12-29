import { importCodeTheme } from '@dovo/studio-core'
import { expect, it } from 'vite-plus/test'
import { appThemeState, contrastAreas, faintTerminalColors, readableOn } from './code-theme-report'

const theme = (type: 'dark' | 'light', colors: Record<string, string>) =>
  importCodeTheme(JSON.stringify({ name: `Test ${type}`, type, colors, tokenColors: [] }), 'a.json')
const readable = (areas: ReturnType<typeof contrastAreas>) =>
  Object.fromEntries(areas.map((area) => [area.id, area.readable]))

const dark = theme('dark', {
  'editor.background': '#101010',
  'editor.foreground': '#f0f0f0',
  'sideBar.background': '#202020',
  'sideBar.foreground': '#3a3a3a',
  'terminal.background': '#000000',
  'terminal.foreground': '#ffffff',
  'terminal.ansiBlue': '#000033',
  'terminal.ansiGreen': '#00ff00',
})

it('passes a readable light theme in every area', () => {
  const light = theme('light', {
    'editor.background': '#ffffff',
    'editor.foreground': '#1f2328',
  })
  expect(readable(contrastAreas(light))).toEqual({ editor: true, sidebar: true, terminal: true })
  expect(faintTerminalColors(light)).toEqual([])
})

it('reports only the area that is hard to read, with its own colors', () => {
  const areas = contrastAreas(dark)
  expect(readable(areas)).toEqual({ editor: true, sidebar: false, terminal: true })
  expect(areas[1]).toMatchObject({ foreground: '#3a3a3a', background: '#202020' })
  expect(areas[1]!.contrast).toBeLessThan(4.5)
  expect(areas[2]!.contrast).toBe(21)
})

it('names the terminal colors that disappear in the terminal background', () => {
  expect(faintTerminalColors(dark)).toEqual(['blue'])
})

it('explains why the app does not use the theme', () => {
  const on = { applyCodeThemeToApp: true, imported: true, highContrast: false, customSkin: false }
  expect(appThemeState(on)).toBe('applied')
  expect(appThemeState({ ...on, applyCodeThemeToApp: false })).toBe('off')
  expect(appThemeState({ ...on, imported: false })).toBe('needs-import')
  expect(appThemeState({ ...on, highContrast: true })).toBe('high-contrast')
  expect(appThemeState({ ...on, customSkin: true })).toBe('custom-skin')
})

it('picks dark or light button text by contrast', () => {
  expect(readableOn('#ffd866')).toBe('#111827')
  expect(readableOn('#0b3d91')).toBe('#ffffff')
})
