import { expect, it } from 'vite-plus/test'
import { headerSearchWidth, headerTitleWidth } from './header-title-width'

// UIKit puts Back at the bar margin and centers the title until it reaches a button gap.
const gaps = (width: number, margin: number, rightButtons: number) => {
  const title = headerTitleWidth(width, rightButtons)
  const left = margin + 44
  const right = width - margin - 44 - (rightButtons - 1) * 56
  const start = Math.min((width - title) / 2, right - 12 - title)
  return [start - left, right - (start + title)]
}

it.each([
  [440, 20, 1],
  [440, 20, 2],
  [402, 16, 1],
  [402, 16, 2],
  [393, 16, 3],
])('leaves 12pt beside Back and the right buttons: %ipt wide', (width, margin, rightButtons) => {
  expect(gaps(width, margin, rightButtons)).toEqual([12, 12])
})

it('keeps a title centered when only Back is shown', () => {
  expect(headerTitleWidth(440, 0)).toBe(288)
})

it('ends search 12pt before the first button', () => {
  expect(headerSearchWidth(440, 1)).toBe(344)
  expect(headerSearchWidth(440, 3)).toBe(232)
  expect(headerSearchWidth(402, 1)).toBe(314)
})

it('stops growing on wide panes and never goes negative', () => {
  expect(headerTitleWidth(1024, 3)).toBe(420)
  expect(headerSearchWidth(1024, 1)).toBe(600)
  expect(headerTitleWidth(120, 3)).toBe(0)
  expect(headerSearchWidth(120, 3)).toBe(0)
})
