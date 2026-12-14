import { describe, expect, test } from 'vite-plus/test'
import { sameShallowFields } from './shallow-equal.js'

describe('sameShallowFields', () => {
  test('compares primitive values and functions with Object.is', () => {
    expect(sameShallowFields(true, false)).toBe(false)
    expect(sameShallowFields(true, true)).toBe(true)
    expect(sameShallowFields('a', 'b')).toBe(false)
    expect(sameShallowFields(1, 2)).toBe(false)
    expect(sameShallowFields(Number.NaN, Number.NaN)).toBe(true)
    expect(sameShallowFields<unknown>(null, undefined)).toBe(false)
    expect(sameShallowFields<unknown>(null, {})).toBe(false)
    const first = () => 1
    const second = () => 1
    expect(sameShallowFields(first, first)).toBe(true)
    expect(sameShallowFields(first, second)).toBe(false)
  })

  test('compares plain records field by field including key presence', () => {
    const shared = { a: 1, b: 'x' }
    expect(sameShallowFields(shared, shared)).toBe(true)
    expect(sameShallowFields({ a: 1, b: 'x' }, { a: 1, b: 'x' })).toBe(true)
    expect(sameShallowFields({ a: 1, b: 'x' }, { a: 1, b: 'y' })).toBe(false)
    expect(sameShallowFields({ a: undefined }, { b: undefined } as never)).toBe(false)
    expect(sameShallowFields({ a: 1 }, { a: 1, b: undefined } as never)).toBe(false)
  })

  test('does not equate distinct non-plain objects with empty enumerable keys', () => {
    expect(sameShallowFields(new Date(1), new Date(2))).toBe(false)
    expect(sameShallowFields(new Set([1]), new Set([2]))).toBe(false)
    expect(sameShallowFields([1], [1])).toBe(false)
    const list = [1]
    expect(sameShallowFields(list, list)).toBe(true)
  })
})
