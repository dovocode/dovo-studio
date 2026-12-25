import { expect, it } from 'vite-plus/test'
import { headerTitleWidth } from './header-title-width'

it('makes room for each direct action and for a separate More group', () => {
  expect(headerTitleWidth(393, 0)).toBe(249)
  expect(headerTitleWidth(393, 1)).toBe(201)
  expect(headerTitleWidth(393, 1, true)).toBe(189)
})

it('stops growing on wide panes and never goes negative', () => {
  expect(headerTitleWidth(1024, 2, true)).toBe(420)
  expect(headerTitleWidth(120, 2, true)).toBe(0)
})
