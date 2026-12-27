import { describe, expect, it } from 'vite-plus/test'
import { paletteFrecencyBoost, readPaletteFrecency, recordPaletteFrecency } from './command-palette'
import {
  QUICK_AI_RECENT_HEADING,
  readPersistedQuickAiChats,
  savePersistedQuickAiChats,
  type AiChat,
} from './quick-ai-session'
import type { RuntimeProfile } from '@dovo/protocol'

describe('Wave 3 desktop studio-shell improvements (#20, #96)', () => {
  it('#20 computes decaying palette frecency scores cleanly', () => {
    const now = Date.parse('2026-12-20T12:00:00Z')
    const fresh = paletteFrecencyBoost({ count: 4, lastUsedAt: now - 60_000 }, now)
    const stale = paletteFrecencyBoost({ count: 4, lastUsedAt: now - 10 * 24 * 3_600_000 }, now)
    expect(fresh).toBeGreaterThan(stale)
    expect(paletteFrecencyBoost(undefined, now)).toBe(0)
    expect(typeof readPaletteFrecency).toBe('function')
    expect(typeof recordPaletteFrecency).toBe('function')
  })

  it('#96 persists and restores Quick AI chat history locally without saving tokens', () => {
    const store = new Map<string, string>()
    const original = globalThis.localStorage
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    })
    try {
      const profile: RuntimeProfile = {
        id: 'mac-1',
        name: 'Mac Studio',
        connection: { address: 'http://127.0.0.1:4321', token: 'secret-token-never-save' },
      }
      const chat: AiChat = {
        id: 'chat-1',
        profile,
        turns: [{ question: 'Explain diff', answer: 'Changed 2 files', modelName: 'GPT' }],
        question: 'Follow up',
        context: 'diff snippet',
        model: 'gpt-5',
      }
      savePersistedQuickAiChats([chat])
      const raw = store.get('dovo:quick-ai-history:v1') ?? ''
      expect(raw).not.toContain('secret-token-never-save')
      const restored = readPersistedQuickAiChats([profile])
      expect(restored).toHaveLength(1)
      expect(restored[0]?.turns[0]?.answer).toBe('Changed 2 files')
      expect(restored[0]?.profile.id).toBe('mac-1')
      expect(QUICK_AI_RECENT_HEADING).toContain('saved on this device')
      expect(QUICK_AI_RECENT_HEADING).not.toContain('this app session')
    } finally {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: original })
    }
  })
})
