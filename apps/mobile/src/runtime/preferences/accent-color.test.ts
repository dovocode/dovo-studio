import { hexContrastRatio } from '@dovo/studio-core/code-themes'
import { expect, it } from 'vite-plus/test'
import {
  accentPalette,
  botAccentKey,
  parseAccentColor,
  providerAccentKey,
  readableOn,
  withAccentColor,
} from './accent-color'

it('reads typed colors and the opacity form of the system picker', () => {
  expect(parseAccentColor(' #2F6FED ')).toBe('#2f6fed')
  expect(parseAccentColor('2f6fed')).toBe('#2f6fed')
  expect(parseAccentColor('#0af')).toBe('#00aaff')
  expect(parseAccentColor('#2F6FEDFF')).toBe('#2f6fed')
  for (const invalid of ['', '#', '#12', '#12345', 'blue', '#ggg']) {
    expect(parseAccentColor(invalid)).toBeUndefined()
  }
})

it('picks the readable foreground', () => {
  expect(readableOn('#ffffff')).toBe('#000000')
  expect(readableOn('#f2b705')).toBe('#000000')
  expect(readableOn('#000000')).toBe('#ffffff')
  expect(readableOn('#7048e8')).toBe('#ffffff')
})

it('keeps WCAG AA contrast for every color a person can pick', () => {
  const channels = ['00', '33', '66', '77', '99', 'cc', 'ff']
  const colors = channels.flatMap((r) =>
    channels.flatMap((g) => channels.map((b) => `#${r}${g}${b}`)),
  )
  const unreadable = [...colors, ...accentPalette.map(({ color }) => color)].filter(
    (color) => hexContrastRatio(readableOn(color), color) < 4.5,
  )
  expect(unreadable).toEqual([])
})

it('resets one color and keeps the others', () => {
  const chosen = withAccentColor(
    withAccentColor({}, providerAccentKey('claude'), '#d92d3a'),
    botAccentKey('release-bot'),
    '#2b8a3e',
  )
  expect(chosen).toEqual({ 'provider:claude': '#d92d3a', 'bot:release-bot': '#2b8a3e' })
  expect(withAccentColor(chosen, providerAccentKey('claude'), undefined)).toEqual({
    'bot:release-bot': '#2b8a3e',
  })
})
