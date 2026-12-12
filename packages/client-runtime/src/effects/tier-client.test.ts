import { describe, expect, it, vi } from 'vite-plus/test'
import { startWedgedStreamProbe } from './wedged-stream-probe.js'
import { markdownToSpeechText, nextDictationState } from './read-aloud.js'
import { BotLastChatMemory, partitionBotSideChats } from './bot-view-memory.js'

describe('client-runtime Tiers 2-3 helpers', () => {
  it('detects wedged run streams after silence while leaving slow healthy runs alone', async () => {
    vi.useFakeTimers()
    try {
      let calls = 0
      const onWedged = vi.fn<(outcome: unknown) => void>()
      const probe = startWedgedStreamProbe({
        silenceMs: 2_000,
        probe: async () => {
          calls++
          if (calls === 1) return { state: 'healthy' }
          return { state: 'settled', status: 'failed', reason: 'Provider exited unexpectedly' }
        },
        onWedged,
      })

      // Activity resets the timer so no probe fires while bytes flow
      await vi.advanceTimersByTimeAsync(1_500)
      probe.activity()
      await vi.advanceTimersByTimeAsync(1_500)
      expect(calls).toBe(0)

      // Silence triggers first probe -> server says healthy -> stays open
      await vi.advanceTimersByTimeAsync(600)
      expect(calls).toBe(1)
      expect(onWedged).not.toHaveBeenCalled()

      // Continued silence triggers second probe -> server says settled -> reports real reason
      await vi.advanceTimersByTimeAsync(2_100)
      expect(calls).toBe(2)
      expect(onWedged).toHaveBeenCalledWith({
        state: 'settled',
        status: 'failed',
        reason: 'Provider exited unexpectedly',
      })
      probe.stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports unreachable when the wedged-stream probe itself times out', async () => {
    vi.useFakeTimers()
    try {
      const onWedged = vi.fn<(outcome: unknown) => void>()
      const probe = startWedgedStreamProbe({
        silenceMs: 1_000,
        probeTimeoutMs: 500,
        probe: (signal) =>
          new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true })
          }),
        onWedged,
      })

      await vi.advanceTimersByTimeAsync(1_600)
      expect(onWedged).toHaveBeenCalledTimes(1)
      expect(onWedged).toHaveBeenCalledWith({
        state: 'unreachable',
        reason: 'Run stream probe timed out.',
      })
      probe.stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('converts Markdown replies to clean speech text and handles push-to-talk transitions', () => {
    const plain = markdownToSpeechText(
      '## Summary\nCheck [the PR](https://example.com) and run `pnpm test`.\n```ts\nconst x = 1\n```',
    )
    expect(plain).toBe('Summary Check the PR and run pnpm test. Code block omitted.')

    expect(nextDictationState({ recording: false, mode: 'push-to-talk' }, 'press')).toBe(true)
    expect(nextDictationState({ recording: true, mode: 'push-to-talk' }, 'release')).toBe(false)
    expect(nextDictationState({ recording: false, mode: 'toggle' }, 'press')).toBe(true)
    expect(nextDictationState({ recording: true, mode: 'toggle' }, 'release')).toBe(true)
    expect(nextDictationState({ recording: true, mode: 'toggle' }, 'press')).toBe(false)
  })

  it('remembers last active Bot chat and folds older settled side-chats', () => {
    const mem = new BotLastChatMemory()
    mem.remember('bot-1', 'side-42')
    expect(mem.get('bot-1', new Set(['side-42', 'home']))).toBe('side-42')
    expect(mem.get('bot-1', new Set(['home']))).toBeUndefined()

    const chats = [
      { id: 'active-1', settled: false, updatedAt: '2026-12-10T10:00:00Z' },
      { id: 's1', settled: true, updatedAt: '2026-12-10T09:00:00Z' },
      { id: 's2', settled: true, updatedAt: '2026-12-10T08:00:00Z' },
      { id: 's3', settled: true, updatedAt: '2026-12-10T07:00:00Z' },
    ]
    const folded = partitionBotSideChats(chats, { settledVisibleLimit: 1 })
    expect(folded.visible.map((c) => c.id)).toEqual(['active-1', 's1'])
    expect(folded.hiddenCount).toBe(2)

    const expanded = partitionBotSideChats(chats, { settledVisibleLimit: 1, expanded: true })
    expect(expanded.visible).toHaveLength(4)
    expect(expanded.hiddenCount).toBe(0)
  })
})
