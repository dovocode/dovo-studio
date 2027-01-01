import { describe, expect, it } from 'vite-plus/test'
import { isTerminalFindShortcut } from './terminal-find-bar'

describe('isTerminalFindShortcut', () => {
  it('matches Cmd+F on macOS without triggering on Ctrl+Shift+F', () => {
    expect(
      isTerminalFindShortcut(
        { key: 'f', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false },
        true,
      ),
    ).toBe(true)
    expect(
      isTerminalFindShortcut(
        { key: 'F', metaKey: false, ctrlKey: true, altKey: false, shiftKey: true },
        true,
      ),
    ).toBe(false)
  })

  it('matches Ctrl+Shift+F on Windows/Linux without stealing Ctrl+F from shells', () => {
    expect(
      isTerminalFindShortcut(
        { key: 'F', metaKey: false, ctrlKey: true, altKey: false, shiftKey: true },
        false,
      ),
    ).toBe(true)
    expect(
      isTerminalFindShortcut(
        { key: 'f', metaKey: false, ctrlKey: true, altKey: false, shiftKey: false },
        false,
      ),
    ).toBe(false)
  })

  it('falls back to event.code === KeyF for non-Latin keyboard layouts', () => {
    expect(
      isTerminalFindShortcut(
        { key: 'а', code: 'KeyF', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false },
        true,
      ),
    ).toBe(true)
    expect(
      isTerminalFindShortcut(
        { key: 'А', code: 'KeyF', metaKey: false, ctrlKey: true, altKey: false, shiftKey: true },
        false,
      ),
    ).toBe(true)
  })
})
