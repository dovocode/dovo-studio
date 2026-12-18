import { describe, expect, it } from 'vite-plus/test'
import { parseKeyboardDeepLink } from './keyboard-links'

describe('parseKeyboardDeepLink', () => {
  it('parses dictate, settings, and thread deep links cleanly', () => {
    expect(parseKeyboardDeepLink('dovo://keyboard-dictate')).toEqual({ kind: 'dictate' })
    expect(parseKeyboardDeepLink('dovo://settings/keyboard')).toEqual({ kind: 'settings' })
    expect(parseKeyboardDeepLink('dovo://keyboard-thread?runtimeId=mac-1&taskId=task-42')).toEqual({
      kind: 'thread',
      runtimeId: 'mac-1',
      taskId: 'task-42',
    })
  })

  it('rejects unrelated or incomplete URLs', () => {
    expect(parseKeyboardDeepLink('https://example.com')).toBeNull()
    expect(parseKeyboardDeepLink('dovo://quick-ai')).toBeNull()
    expect(parseKeyboardDeepLink('dovo://keyboard-thread?runtimeId=mac-1')).toBeNull()
    expect(parseKeyboardDeepLink('')).toBeNull()
  })
})
