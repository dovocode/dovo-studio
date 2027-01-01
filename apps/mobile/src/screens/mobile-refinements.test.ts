import { describe, expect, it, vi } from 'vite-plus/test'
import {
  APPROVAL_URGENT_HAPTIC_MS,
  DEFAULT_MOBILE_ARTIFACTS_PREFS,
  DEFAULT_REMOTE_DESKTOP_PREFS,
  buildArtifactShareMessage,
  canQuickRunAutomation,
  clampApprovalStepperIndex,
  computeFileReviewProgress,
  countOfflineComputers,
  exportSnippetsToJson,
  extractClearableQueueTexts,
  filterKeyboardClipboard,
  filterKeyboardSnippets,
  formatLatencyMs,
  formatRemoteTransportBadge,
  inferSnippetCategory,
  latestAssistantReplyText,
  matchesMobileAutomationStatus,
  measureComputerLatency,
  mergeImportedSnippets,
  nextReviewTargetAfterViewed,
  parseImportedSnippetsJson,
  parseMobileArtifactsPrefs,
  parseRemoteDesktopPrefs,
  remoteDesktopPrefsKey,
  serializeMobileArtifactsPrefs,
  serializeRemoteDesktopPrefs,
  shouldTriggerUrgentApprovalHaptic,
  stashClearedQueuePrompts,
  toSpokenReplyText,
} from './mobile-refinements'
import type { KeyboardClipboardEntry, KeyboardSnippet } from '../keyboard/keyboard-store'

describe('Wave 10 mobile companion refinements (#91-#100)', () => {
  it('#91 extracts the latest assistant reply and strips markdown for speech playback', () => {
    const reply = latestAssistantReplyText([
      { role: 'user', text: 'Run tests' },
      { role: 'assistant', text: 'First answer' },
      { role: 'assistant', text: '   ' },
      {
        role: 'assistant',
        text: 'Check [docs](https://example.com) and ```ts\nconst x = 1\n``` **done**.',
      },
      { role: 'user', text: 'Thanks' },
    ])
    expect(reply).toContain('[docs]')
    expect(toSpokenReplyText(reply)).toBe('Check docs and Code block. done.')
    expect(latestAssistantReplyText([{ role: 'user', text: 'Hi' }])).toBe('')
  })

  it('#92 clamps approval stepper indices and fires urgent deadline haptic once under 30s', () => {
    expect(clampApprovalStepperIndex(-2, 3)).toBe(0)
    expect(clampApprovalStepperIndex(5, 3)).toBe(2)
    expect(clampApprovalStepperIndex(1, 0)).toBe(0)

    const warned = new Set<string>()
    expect(shouldTriggerUrgentApprovalHaptic('a1', APPROVAL_URGENT_HAPTIC_MS + 1, warned)).toBe(
      false,
    )
    expect(shouldTriggerUrgentApprovalHaptic('a1', 0, warned)).toBe(false)
    expect(shouldTriggerUrgentApprovalHaptic('a1', 25_000, warned)).toBe(true)
    warned.add('a1')
    expect(shouldTriggerUrgentApprovalHaptic('a1', 15_000, warned)).toBe(false)
  })

  it('#93 stashes cleared non-steering queue prompts to Draft Stash without throwing on partial failure', async () => {
    const items = [
      { id: '1', text: 'Active steering', steering: true },
      { id: '2', text: '  Fix migration  ' },
      { id: '3', text: '   ' },
      { id: '4', text: 'Add regression test' },
    ]
    expect(extractClearableQueueTexts(items)).toEqual([
      { id: '2', text: 'Fix migration' },
      { id: '4', text: 'Add regression test' },
    ])
    const saved: string[] = []
    const result = await stashClearedQueuePrompts(items, async (text) => {
      if (text.includes('regression')) throw new Error('storage full')
      saved.push(text)
    })
    expect(saved).toEqual(['Fix migration'])
    expect(result).toEqual({ savedCount: 1, failedCount: 1 })
  })

  it('#94 computes file review progress and next unviewed jump target', () => {
    const files = [
      { path: 'a.ts', viewed: true },
      { path: 'b.ts', viewed: false },
      { path: 'c.ts', viewed: false },
    ]
    expect(computeFileReviewProgress(files)).toEqual({
      viewedCount: 1,
      totalCount: 3,
      percent: 33,
    })
    expect(nextReviewTargetAfterViewed(files, 'b.ts')).toBe('c.ts')
    expect(nextReviewTargetAfterViewed(files, 'c.ts')).toBe('b.ts')
    expect(
      nextReviewTargetAfterViewed(
        [
          { path: 'a.ts', viewed: true },
          { path: 'b.ts', viewed: false },
        ],
        'b.ts',
      ),
    ).toBeNull()
  })

  it('#95 persists per-computer remote desktop input/transport preferences and formats transport badges', () => {
    expect(remoteDesktopPrefsKey('mac-1')).toBe('dovo:remote-desktop-prefs.v1:mac-1')
    const raw = serializeRemoteDesktopPrefs({ inputMode: 'trackpad', preferHttpFallback: true })
    expect(parseRemoteDesktopPrefs(raw)).toEqual({
      inputMode: 'trackpad',
      preferHttpFallback: true,
    })
    expect(parseRemoteDesktopPrefs('not-json')).toEqual(DEFAULT_REMOTE_DESKTOP_PREFS)
    expect(formatRemoteTransportBadge('webrtc', true)).toBe('WebRTC')
    expect(formatRemoteTransportBadge('http-fallback', true)).toBe('WS')
    expect(formatRemoteTransportBadge('http-fallback', false)).toBe('HTTP')
  })

  it('#96 counts offline computers and measures latency safely', async () => {
    expect(
      countOfflineComputers([{ connected: true }, { connected: false }, { connected: false }]),
    ).toBe(2)
    expect(formatLatencyMs(24.4)).toBe('24 ms')
    expect(formatLatencyMs(0)).toBe('1 ms')
    expect(formatLatencyMs(-5)).toBeNull()
    expect(formatLatencyMs(undefined)).toBeNull()

    let tick = 100
    const ms = await measureComputerLatency(
      async () => {
        tick += 19
      },
      () => tick,
    )
    expect(ms).toBe(19)
    expect(
      await measureComputerLatency(async () => {
        throw new Error('timeout')
      }),
    ).toBeNull()
  })

  it('#97 filters mobile automations by status and guards quick run', () => {
    expect(
      matchesMobileAutomationStatus('failed', {
        needsAttention: true,
        latestStatus: 'failed',
        isPaused: false,
      }),
    ).toBe(true)
    expect(
      matchesMobileAutomationStatus('running', {
        needsAttention: false,
        latestStatus: 'waiting',
        isPaused: false,
      }),
    ).toBe(true)
    expect(
      matchesMobileAutomationStatus('paused', {
        needsAttention: false,
        latestStatus: 'succeeded',
        isPaused: true,
      }),
    ).toBe(true)
    expect(
      canQuickRunAutomation({ reachability: 'online', isRunning: false, disabled: false }),
    ).toBe(true)
    expect(
      canQuickRunAutomation({ reachability: 'offline', isRunning: false, disabled: false }),
    ).toBe(false)
    expect(
      canQuickRunAutomation({ reachability: 'online', isRunning: true, disabled: false }),
    ).toBe(false)
  })

  it('#98 persists mobile artifact filter preferences and builds share messages', () => {
    const raw = serializeMobileArtifactsPrefs({
      format: 'mdx',
      state: 'active',
      sort: 'title',
      layout: 'list',
    })
    expect(parseMobileArtifactsPrefs(raw)).toEqual({
      format: 'mdx',
      state: 'active',
      sort: 'title',
      layout: 'list',
    })
    expect(parseMobileArtifactsPrefs('{bad')).toEqual(DEFAULT_MOBILE_ARTIFACTS_PREFS)
    expect(
      buildArtifactShareMessage(
        { title: 'Release notes', threadTitle: 'Ship v2', format: 'markdown', revision: 4 },
        'Studio Mac',
      ),
    ).toBe('Release notes\nmarkdown v4 · Ship v2 · Studio Mac')
  })

  it('#99 filters keyboard clipboard/snippets, classifies categories, and exports/imports JSON without losing existing snippets', () => {
    const clips: KeyboardClipboardEntry[] = [
      {
        id: 'c1',
        text: 'pnpm check:changed',
        source: 'synced',
        sourceLabel: 'Work Mac',
        pinned: true,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'c2',
        text: 'Draft email note',
        source: 'local',
        pinned: false,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ]
    expect(filterKeyboardClipboard(clips, 'work mac').map((c) => c.id)).toEqual(['c1'])

    const snippets: KeyboardSnippet[] = [
      {
        id: 's1',
        title: 'PR review checklist',
        text: 'Check diff edge cases',
        shortcut: '/review',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'saved-prompt:r1:p1',
        title: '#deploy',
        text: 'Deploy cleanly',
        shortcut: '#deploy',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ]
    expect(inferSnippetCategory(snippets[0]!)).toBe('review')
    expect(filterKeyboardSnippets(snippets, 'edge', 'review').map((s) => s.id)).toEqual(['s1'])

    const exported = exportSnippetsToJson(snippets)
    expect(exported).toContain('PR review checklist')
    expect(exported).not.toContain('#deploy')

    const parsed = parseImportedSnippetsJson(
      JSON.stringify({
        version: 1,
        snippets: [
          { title: 'PR review checklist', text: 'Check diff edge cases', category: 'review' },
          {
            title: 'Quick LGTM',
            text: 'Looks good to merge',
            shortcut: '/lgtm',
            category: 'reply',
          },
        ],
      }),
    )
    expect(parsed.error).toBeUndefined()
    let idSeq = 0
    const merged = mergeImportedSnippets(snippets, parsed.snippets, () => `imp-${++idSeq}`)
    expect(merged.addedCount).toBe(1)
    expect(merged.skippedCount).toBe(1)
    expect(
      merged.next.some((item) => item.title === 'Quick LGTM' && item.category === 'reply'),
    ).toBe(true)
    expect(parseImportedSnippetsJson('{invalid').error).toBeDefined()
    expect(vi.fn).toBeDefined()
  })
})
