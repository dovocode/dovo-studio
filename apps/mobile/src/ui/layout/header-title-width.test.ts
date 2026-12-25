import { expect, it } from 'vite-plus/test'
import { headerSearchWidth, headerTitleWidth } from './header-title-width'

it('leaves equal 12pt gaps beside Back and right toolbar groups', () => {
  expect(headerTitleWidth(440, 0)).toBe(288)
  expect(headerTitleWidth(440, 1)).toBe(240)
  expect(headerTitleWidth(440, 1, true)).toBe(232)
  expect(headerTitleWidth(393, 0)).toBe(241)
  expect(headerTitleWidth(393, 1)).toBe(193)
  expect(headerTitleWidth(393, 1, true)).toBe(185)
})

it('sizes in-bar search fields to clear Back and right toolbar groups', () => {
  expect(headerSearchWidth(440, { hasOverflow: true })).toBe(344)
  expect(headerSearchWidth(440, { hasBack: true })).toBe(344)
  expect(headerSearchWidth(440, { directActions: 2, hasOverflow: true })).toBe(240)
  expect(headerSearchWidth(1024, { hasOverflow: true })).toBe(600)
  expect(headerSearchWidth(120, { hasBack: true, directActions: 2, hasOverflow: true })).toBe(0)
})

it('stops growing on wide panes and never goes negative', () => {
  expect(headerTitleWidth(1024, 2, true)).toBe(420)
  expect(headerTitleWidth(120, 2, true)).toBe(0)
})
