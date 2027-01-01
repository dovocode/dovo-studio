import { expect, it } from 'vite-plus/test'
import {
  contrastRatio,
  isGraphicsCodepoint,
  MINIMUM_CONTRAST,
  readableForeground,
} from './contrast'

const DARK = 0x101113
const LIGHT = 0xffffff

function hue(color: number) {
  const [r, g, b] = [color >> 16, (color >> 8) & 255, color & 255]
  const max = Math.max(r, g, b)
  const range = max - Math.min(r, g, b)
  const sector =
    max === r ? ((g - b) / range + 6) % 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4
  return sector * 60
}

it('measures WCAG contrast', () => {
  expect(contrastRatio(0x000000, 0xffffff)).toBeCloseTo(21)
  expect(contrastRatio(0x777777, 0x777777)).toBe(1)
})

it.each([
  ['dark blue on a dark background', 0x000080, DARK],
  ['pale yellow on a light background', 0xffffcc, LIGHT],
  ['red on dark red', 0x8b1a1a, 0x7a1010],
])('lifts %s to the minimum and keeps its hue', (_name, foreground, background) => {
  expect(contrastRatio(foreground, background)).toBeLessThan(MINIMUM_CONTRAST)
  const readable = readableForeground(foreground, background)
  expect(contrastRatio(readable, background)).toBeGreaterThanOrEqual(MINIMUM_CONTRAST)
  expect(contrastRatio(readable, background)).toBeLessThan(MINIMUM_CONTRAST + 0.1)
  expect(Math.abs(hue(readable) - hue(foreground))).toBeLessThan(3)
})

it('keeps colors that are already legible, including dim ones', () => {
  expect(MINIMUM_CONTRAST).toBeGreaterThanOrEqual(4.5)
  for (const color of [0xededee, 0x818790, 0x808080, 0x61afef])
    expect(readableForeground(color, DARK)).toBe(color)
  for (const color of [0x5c6370, 0x4a4a4a])
    expect(contrastRatio(readableForeground(color, DARK), DARK)).toBeGreaterThanOrEqual(4.5)
})

it.each([0x000000, 0x7f7f7f, 0xffffff])(
  'makes text visible when it matches its background (%d)',
  (color) => {
    expect(contrastRatio(readableForeground(color, color), color)).toBeGreaterThanOrEqual(
      MINIMUM_CONTRAST,
    )
  },
)

it('changes gradually, so shades next to the threshold do not jump apart', () => {
  let previous = contrastRatio(readableForeground(0x000000, DARK), DARK)
  for (let gray = 1; gray < 256; gray++) {
    const color = (gray << 16) | (gray << 8) | gray
    const next = contrastRatio(readableForeground(color, DARK), DARK)
    expect(next).toBeGreaterThanOrEqual(previous - 0.03)
    expect(next - previous).toBeLessThan(0.25)
    previous = next
  }
})

it('recognizes graphics that blend in on purpose, and ordinary text next to them', () => {
  const isGraphic = (text: string) => isGraphicsCodepoint(text.codePointAt(0)!)
  const graphics = ['─', '█', '▟', '\ue0b0', '\ue0d7', '\u{1fb00}', '\u{1fbff}', '\u{1cc00}']
  const texts = ['a', '⓿', '■', '\ue0af', '\ue0d8', '漢', '🙂']
  expect(graphics.filter((text) => !isGraphic(text))).toEqual([])
  expect(texts.filter(isGraphic)).toEqual([])
})
