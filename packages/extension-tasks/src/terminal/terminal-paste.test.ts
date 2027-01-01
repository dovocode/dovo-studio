import { Schema } from 'effect'
import { expect, it } from 'vite-plus/test'
import { defaultAppPreferences, terminalFontSizeSchema } from '@dovo/studio-core'
import { TERMINAL_FONT_SIZE, zoomedFontSize } from './terminal-font-size'
import { pasteWarning } from './terminal-paste'

const bracketed = { hasBracketedPaste: () => true }
const unbracketed = { hasBracketedPaste: () => false }
const editor = { hasBracketedPaste: true, skipConfirmation: false }
const shell = { hasBracketedPaste: false, skipConfirmation: false }
const lines = (count: number) => Array.from({ length: count }, (_, index) => index).join('\n')

it('asks before several lines reach a program without bracketed paste', () => {
  expect(pasteWarning('one\rtwo', shell, [])).toEqual({ reason: 'runs-lines', lineCount: 2 })
  expect(pasteWarning('one\r\ntwo\nthree', shell, [])?.lineCount).toBe(3)
  expect(pasteWarning('one', shell, [])).toBeNull()
  expect(pasteWarning('one\ntwo', editor, [])).toBeNull()
})

it('asks when any terminal in a broadcast would run the lines', () => {
  expect(pasteWarning('one\ntwo', editor, [bracketed, unbracketed])).toEqual({
    reason: 'runs-lines',
    lineCount: 2,
  })
  expect(pasteWarning('one\ntwo', editor, [bracketed])).toBeNull()
  expect(pasteWarning('one', editor, [unbracketed])).toBeNull()
})

it.each([
  ['one terminal', []],
  ['a broadcast', [bracketed]],
])('asks from 26 lines when %s uses bracketed paste', (_, receivers) => {
  expect(pasteWarning(lines(25), editor, receivers)).toBeNull()
  expect(pasteWarning(lines(26), editor, receivers)).toEqual({ reason: 'large', lineCount: 26 })
})

it('applies "do not ask again" only to its own terminal', () => {
  const trusted = { ...shell, skipConfirmation: true }
  expect(pasteWarning('one\ntwo', trusted, [])).toBeNull()
  expect(pasteWarning(lines(26), trusted, [])).toBeNull()
  expect(pasteWarning('one\ntwo', trusted, [unbracketed])?.lineCount).toBe(2)
  expect(pasteWarning(lines(26), trusted, [bracketed])?.lineCount).toBe(26)
})

it('zooms within the range and default that settings accept', () => {
  const accepts = Schema.is(terminalFontSizeSchema)
  const { min, max } = TERMINAL_FONT_SIZE
  expect([min - 1, min, max, max + 1].map((size) => accepts(size))).toEqual([
    false,
    true,
    true,
    false,
  ])
  expect(zoomedFontSize(max, 1)).toBe(max)
  expect(zoomedFontSize(min, -1)).toBe(min)
  expect(zoomedFontSize(12, 1)).toBe(13)
  expect(TERMINAL_FONT_SIZE.default).toBe(defaultAppPreferences.terminalFontSize)
})
