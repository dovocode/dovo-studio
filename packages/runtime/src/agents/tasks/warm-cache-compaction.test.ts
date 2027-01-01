import { describe, expect, it } from 'vite-plus/test'
import { promptCacheTtlForProvider, shouldCompactWhileCacheWarm } from './warm-cache-compaction.js'

const baseTask = {
  id: 'task-1',
  sessionId: 'sess-1',
  status: 'review' as const,
  archived: false,
  queue: [],
  messageCount: 10,
}

describe('warm-cache-compaction (#83)', () => {
  it('supports Claude, Codex, OpenAI, and Gemini prompt-cache TTLs', () => {
    expect(promptCacheTtlForProvider('claude')).toBe(5 * 60 * 1000)
    expect(promptCacheTtlForProvider('codex')).toBe(5 * 60 * 1000)
    expect(promptCacheTtlForProvider('openai')).toBe(5 * 60 * 1000)
    expect(promptCacheTtlForProvider('gemini')).toBe(60 * 60 * 1000)
    expect(promptCacheTtlForProvider('ollama')).toBeUndefined()
  })

  it('compacts Codex threads when next scheduled run exceeds 5 minutes', () => {
    const nowMs = 1_000_000
    expect(
      shouldCompactWhileCacheWarm({
        enabled: true,
        provider: 'codex',
        task: baseTask,
        nowMs,
        nextDueMs: nowMs + 10 * 60 * 1000,
      }),
    ).toEqual({ shouldCompact: true, reason: 'next-run-misses-prompt-cache' })
  })

  it('skips Gemini compaction when next run is inside 60 minute cache window', () => {
    const nowMs = 1_000_000
    expect(
      shouldCompactWhileCacheWarm({
        enabled: true,
        provider: 'gemini',
        task: baseTask,
        nowMs,
        nextDueMs: nowMs + 30 * 60 * 1000,
      }),
    ).toEqual({ shouldCompact: false, reason: 'next-run-within-cache-ttl' })

    expect(
      shouldCompactWhileCacheWarm({
        enabled: true,
        provider: 'gemini',
        task: baseTask,
        nowMs,
        nextDueMs: nowMs + 90 * 60 * 1000,
      }),
    ).toEqual({ shouldCompact: true, reason: 'next-run-misses-prompt-cache' })
  })

  it('skips providers without prompt cache support', () => {
    const nowMs = 1_000_000
    expect(
      shouldCompactWhileCacheWarm({
        enabled: true,
        provider: 'unknown-local',
        task: baseTask,
        nowMs,
        nextDueMs: nowMs + 60 * 60 * 1000,
      }),
    ).toEqual({ shouldCompact: false, reason: 'provider-no-prompt-cache' })
  })
})
