import { describe, expect, it, vi } from 'vite-plus/test'

vi.mock('expo', () => ({
  requireNativeView: vi.fn(),
  requireOptionalNativeModule: vi.fn(() => null),
}))
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  View: 'View',
}))

import { resolveHardwareKeyCommand, type KeyboardCommand } from './keyboard-commands'

describe('resolveHardwareKeyCommand', () => {
  const all: readonly KeyboardCommand[] = ['search', 'newThread', 'back', 'jump']

  it('maps Ctrl/Meta + K, N, and 1..9 for Android tablets, DeX, and Chromebooks', () => {
    expect(resolveHardwareKeyCommand({ key: 'k', ctrlKey: true }, all)).toEqual({
      kind: 'command',
      command: 'search',
    })
    expect(resolveHardwareKeyCommand({ key: 'N', metaKey: true }, all)).toEqual({
      kind: 'command',
      command: 'newThread',
    })
    expect(resolveHardwareKeyCommand({ key: '4', ctrlKey: true }, all)).toEqual({
      kind: 'jump',
      number: 4,
    })
  })

  it('maps Escape and Alt+ArrowLeft to back and ignores disabled commands', () => {
    expect(resolveHardwareKeyCommand({ key: 'Escape' }, all)).toEqual({
      kind: 'command',
      command: 'back',
    })
    expect(resolveHardwareKeyCommand({ key: 'ArrowLeft', altKey: true }, all)).toEqual({
      kind: 'command',
      command: 'back',
    })
    expect(resolveHardwareKeyCommand({ key: 'k', ctrlKey: true }, ['back'])).toBeNull()
    expect(resolveHardwareKeyCommand({ key: 'k', ctrlKey: true, shiftKey: true }, all)).toBeNull()
  })
})
