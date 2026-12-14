import { quickAiTextLimit } from '@dovo/protocol'
import { describe, expect, it, vi } from 'vite-plus/test'
import {
  LAUNCHER_SEARCH_DEEP_LINK,
  LAUNCHER_SEARCH_QUERY_LIMIT,
  QUICK_ACTION_IDS,
  QUICK_AI_DEEP_LINK,
  buildLauncherSearchDeepLink,
  buildQuickAiDeepLink,
  createCompanionOpenChannel,
  parseCompanionDeepLink,
  resolveQuickActionTarget,
  type CompanionOpenRequest,
} from './companion-links'

describe('companion deep links', () => {
  it('parses Quick AI links for review without honoring auto-send parameters', () => {
    expect(parseCompanionDeepLink(QUICK_AI_DEEP_LINK)).toEqual({ mode: 'ai' })
    expect(parseCompanionDeepLink('dovo://quick-ai/')).toEqual({ mode: 'ai' })
    expect(parseCompanionDeepLink('/quick-ai')).toEqual({ mode: 'ai' })

    const parsed = parseCompanionDeepLink(
      'dovo://quick-ai?question=Summarize+diff&context=fn+a%28%29+%7B%7D&runtimeId=mac-1&autoSend=true&submit=1',
    )
    expect(parsed).toEqual({
      mode: 'ai',
      question: 'Summarize diff',
      context: 'fn a() {}',
      runtimeId: 'mac-1',
    })
    expect(parsed && typeof parsed === 'object' && 'autoSend' in parsed).toBe(false)
    expect(parsed && typeof parsed === 'object' && 'submit' in parsed).toBe(false)

    expect(parseCompanionDeepLink('/quick-ai?text=Explain+error')).toEqual({
      mode: 'ai',
      question: 'Explain error',
    })
    expect(parseCompanionDeepLink('dovo://quick-ai?q=Check+status')).toEqual({
      mode: 'ai',
      question: 'Check status',
    })
  })

  it('parses launcher Search links and clamps oversized inputs', () => {
    expect(parseCompanionDeepLink(LAUNCHER_SEARCH_DEEP_LINK)).toEqual({ mode: 'search' })
    expect(parseCompanionDeepLink('dovo://search/')).toEqual({ mode: 'search' })
    expect(parseCompanionDeepLink('/search?query=auth+fix')).toEqual({
      mode: 'search',
      query: 'auth fix',
    })
    expect(parseCompanionDeepLink('dovo://search?q=terminal')).toEqual({
      mode: 'search',
      query: 'terminal',
    })

    const longQuestion = 'a'.repeat(quickAiTextLimit + 500)
    const aiParsed = parseCompanionDeepLink(buildQuickAiDeepLink({ question: longQuestion }))
    expect(aiParsed).toEqual({ mode: 'ai', question: 'a'.repeat(quickAiTextLimit) })

    const longQuery = 'b'.repeat(LAUNCHER_SEARCH_QUERY_LIMIT + 100)
    const searchParsed = parseCompanionDeepLink(buildLauncherSearchDeepLink({ query: longQuery }))
    expect(searchParsed).toEqual({ mode: 'search', query: 'b'.repeat(LAUNCHER_SEARCH_QUERY_LIMIT) })
  })

  it('rejects unrelated links and nested paths', () => {
    for (const invalid of [
      '',
      'dovo://launch',
      'dovo://launcher',
      'dovo://quick-ai/extra',
      '/quick-ai/extra',
      'dovo://search/extra',
      '/search/extra',
      'dovo://search-other',
      'https://example.com/quick-ai',
      'https://example.com/search',
    ]) {
      expect(parseCompanionDeepLink(invalid)).toBeNull()
    }
  })

  it('builds round-trippable deep links', () => {
    expect(buildQuickAiDeepLink()).toBe('dovo://quick-ai')
    expect(buildLauncherSearchDeepLink()).toBe('dovo://search')

    const aiUrl = buildQuickAiDeepLink({
      question: 'Draft C++ release notes',
      context: 'PR #42, use i++',
      runtimeId: 'studio-mac',
    })
    expect(parseCompanionDeepLink(aiUrl)).toEqual({
      mode: 'ai',
      question: 'Draft C++ release notes',
      context: 'PR #42, use i++',
      runtimeId: 'studio-mac',
    })

    const searchUrl = buildLauncherSearchDeepLink({ query: 'deploy' })
    expect(parseCompanionDeepLink(searchUrl)).toEqual({
      mode: 'search',
      query: 'deploy',
    })
  })
})

describe('quick action resolution and open channel', () => {
  it('maps Quick AI, Search, and Start a task quick action IDs', () => {
    expect(resolveQuickActionTarget(QUICK_ACTION_IDS.quickAi)).toEqual({
      kind: 'launcher',
      target: { mode: 'ai' },
    })
    expect(resolveQuickActionTarget(QUICK_ACTION_IDS.search)).toEqual({
      kind: 'launcher',
      target: { mode: 'search' },
    })
    expect(resolveQuickActionTarget(QUICK_ACTION_IDS.launch)).toEqual({
      kind: 'route',
      href: '/launch',
    })
    expect(resolveQuickActionTarget('dovo.unknown')).toBeNull()
    expect(resolveQuickActionTarget(undefined)).toBeNull()
  })

  it('queues cold-start requests until QuickOpenSheet subscribes and deduplicates dual triggers', () => {
    let clock = 1000
    const channel = createCompanionOpenChannel({ dedupeWindowMs: 500, now: () => clock })

    // Cold start before sheet mounts: queued, duplicate within window ignored.
    const first = channel.open({ mode: 'ai', question: 'Review PR' })
    expect(first).toMatchObject({ mode: 'ai', seed: { question: 'Review PR' } })
    clock += 100
    expect(channel.open({ mode: 'ai', question: 'Review PR' })).toBeNull()

    // Sheet mounts and receives the queued cold-start request immediately.
    const received = vi.fn<(request: CompanionOpenRequest) => void>()
    const unsubscribe = channel.subscribe(received)
    expect(received).toHaveBeenCalledTimes(1)
    expect(received).toHaveBeenCalledWith(first)

    // Switching mode within the dedupe window still delivers immediately.
    clock += 50
    channel.open({ mode: 'search', query: 'logs' })
    expect(received).toHaveBeenCalledTimes(2)
    expect(received).toHaveBeenLastCalledWith(
      expect.objectContaining({ mode: 'search', query: 'logs' }),
    )

    // Closing the sheet clears dedupe so reopening the same shortcut works immediately.
    channel.clearDedupe()
    clock += 10
    channel.open({ mode: 'search', query: 'logs' })
    expect(received).toHaveBeenCalledTimes(3)

    unsubscribe()
  })
})
