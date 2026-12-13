import { describe, expect, it } from 'vite-plus/test'
import {
  AUTOMATION_STARTER_EXAMPLES,
  appendWaveformSample,
  buildSingleHunkPatch,
  canQuickApprovePull,
  computeCursorGlideWaypoints,
  detectReasoningBudgetExhaustion,
  extractMcpAppMetaFromToolResult,
  extractOsc133CommandBlocks,
  filterUiResourcesForModel,
  formatDraggedLinkMention,
  formatDraggedThreadMention,
  formatRightPanelReference,
  isThreadOnlyModifier,
  isViewerPresenceSuppressingPush,
  parseMcpServerJson,
  parseOsc133Markers,
  pushMruThread,
  restoreDiffCommentsForMessage,
  searchTerminalScrollback,
  shouldAcceptSuggestedPromptOnSpace,
  shouldHoldBotWakeup,
  stepMruIndex,
  trimDeadTimeSegments,
} from './daily-ergonomics.js'

describe('daily-ergonomics protocol helpers', () => {
  it('builds a valid single-hunk unified diff patch', () => {
    const patch = buildSingleHunkPatch({
      path: '/src/app.ts',
      oldStart: 10,
      oldLines: 2,
      newStart: 10,
      newLines: 3,
      lines: [' const a = 1', '-const b = 2', '+const b = 3', '+const c = 4'],
    })
    expect(patch).toContain('--- a/src/app.ts')
    expect(patch).toContain('+++ b/src/app.ts')
    expect(patch).toContain('@@ -10,2 +10,3 @@')
  })

  it('guards 2-click PR quick approve against self-approval, draft, and closed PRs', () => {
    expect(canQuickApprovePull({ state: 'OPEN', headSha: 'abc1234' })).toEqual({ allowed: true })
    expect(
      canQuickApprovePull({ state: 'OPEN', viewerIsAuthor: true, headSha: 'abc1234' }).allowed,
    ).toBe(false)
    expect(canQuickApprovePull({ state: 'OPEN', draft: true, headSha: 'abc1234' }).allowed).toBe(
      false,
    )
    expect(canQuickApprovePull({ state: 'MERGED', headSha: 'abc1234' }).allowed).toBe(false)
    expect(
      canQuickApprovePull({ state: 'OPEN', alreadyApproved: true, headSha: 'abc1234' }).allowed,
    ).toBe(false)
  })

  it('suppresses mobile push only while a non-mobile viewer holds an unexpired focus lease', () => {
    const leases = [
      { clientId: 'desk-1', taskId: 't1', surface: 'desktop' as const, expiresAtMs: 2000 },
      { clientId: 'phone-1', taskId: 't2', surface: 'mobile' as const, expiresAtMs: 5000 },
    ]
    expect(isViewerPresenceSuppressingPush(leases, 't1', 1500, true)).toBe(true)
    expect(isViewerPresenceSuppressingPush(leases, 't1', 2500, true)).toBe(false)
    expect(isViewerPresenceSuppressingPush(leases, 't1', 1500, false)).toBe(false)
    expect(isViewerPresenceSuppressingPush(leases, 't2', 1500, true)).toBe(false)
  })

  it('manages MRU order, stepping, and drag-to-mention formatting', () => {
    const list = pushMruThread(pushMruThread(['a', 'b', 'c'], 'b'), 'd')
    expect(list).toEqual(['d', 'b', 'a', 'c'])
    expect(stepMruIndex(0, 4, -1)).toBe(3)
    expect(stepMruIndex(3, 4, 1)).toBe(0)
    expect(formatDraggedThreadMention({ taskId: 't1', runtimeId: 'mac', title: 'Fix API' })).toBe(
      '[@Fix API](studio:mac:thread:t1)',
    )
    expect(formatDraggedLinkMention('https://example.com/docs/api', 'API Docs')).toBe(
      '[API Docs](https://example.com/docs/api)',
    )
    expect(formatDraggedLinkMention('javascript:alert(1)')).toBeNull()
  })

  it('detects reasoning-budget exhaustion accurately', () => {
    expect(
      detectReasoningBudgetExhaustion({
        reasoningTokens: 1000,
        outputTokens: 1200,
        maxOutputTokens: 16000,
        replyText: 'Done.',
      }),
    ).toBeNull()
    const warn = detectReasoningBudgetExhaustion({
      reasoningTokens: 14500,
      outputTokens: 15000,
      maxOutputTokens: 16000,
      replyText: '',
    })
    expect(warn?.truncated).toBe(true)
    expect(warn?.suggestedEffort).toBe('low')
  })

  it('parses OSC 133 markers, extracts command blocks, and searches scrollback', () => {
    const stream =
      '\x1b]133;A\x07$ \x1b]133;B\x07pnpm test\x1b]133;C\x07PASS 12 tests\nAll green\x1b]133;D;0\x07'
    expect(parseOsc133Markers(stream)).toHaveLength(4)
    const blocks = extractOsc133CommandBlocks(stream, 'term-1', '2026-12-11T19:00:00Z')
    expect(blocks).toHaveLength(1)
    expect(blocks[0]?.command).toBe('pnpm test')
    expect(blocks[0]?.exitCode).toBe(0)
    expect(blocks[0]?.outputPreview).toContain('PASS 12 tests')

    const hits = searchTerminalScrollback('line one\nError: timeout\nerror: retry', 'error')
    expect(hits).toHaveLength(2)
    expect(hits[0]?.line).toBe(1)
  })

  it('filters ui:// MCP App resources from model lists and preserves _meta', () => {
    const filtered = filterUiResourcesForModel([
      { uri: 'file:///a.ts' },
      { uri: 'ui://card/form' },
      { uri: 'https://docs.example.com' },
    ])
    expect(filtered.map((r) => r.uri)).toEqual(['file:///a.ts', 'https://docs.example.com'])
    expect(extractMcpAppMetaFromToolResult({ _meta: { ui: { resourceUri: 'ui://x' } } })).toEqual({
      ui: { resourceUri: 'ui://x' },
    })
  })

  it('computes 300ms ease-out cursor glide and trims long idle spans while keeping animations', () => {
    const waypoints = computeCursorGlideWaypoints({ x: 0, y: 0 }, { x: 100, y: 200 }, 300, 30)
    expect(waypoints[0]).toMatchObject({ tMs: 0, x: 0, y: 0 })
    expect(waypoints.at(-1)).toMatchObject({ tMs: 300, x: 100, y: 200, clickRingProgress: 0 })

    const trimmed = trimDeadTimeSegments([
      { timestampMs: 0, changedPixelsRatio: 0.5, hasDomMutation: true },
      { timestampMs: 500, changedPixelsRatio: 0, hasDomMutation: false },
      { timestampMs: 6000, changedPixelsRatio: 0, hasDomMutation: false },
      { timestampMs: 8000, changedPixelsRatio: 0.2, hasDomMutation: true, click: { x: 40, y: 60 } },
    ])
    expect(trimmed.originalDurationMs).toBe(8000)
    expect(trimmed.trimmedDurationMs).toBeLessThan(1500)
    expect(trimmed.savedMs).toBeGreaterThan(6000)
  })

  it('handles voice waveform samples, space-accept, MCP server.json, starters, and guards', () => {
    const bars = appendWaveformSample([0.1, 0.2], 0.85, 2)
    expect(bars).toEqual([0.2, 0.85])
    expect(
      shouldAcceptSuggestedPromptOnSpace({ draft: '', suggestion: 'Run tests', enabled: true }),
    ).toBe(true)
    expect(
      shouldAcceptSuggestedPromptOnSpace({ draft: 'hi', suggestion: 'Run tests', enabled: true }),
    ).toBe(false)

    const imported = parseMcpServerJson({
      servers: [
        {
          name: 'linear',
          remotes: [{ url: 'https://mcp.linear.app/mcp', headers: [{ name: 'Authorization' }] }],
        },
        {
          name: 'filesystem',
          packages: [
            { registryType: 'npm', identifier: '@modelcontextprotocol/server-filesystem' },
          ],
        },
      ],
    })
    expect(imported).toHaveLength(2)
    expect(imported[0]).toMatchObject({
      name: 'linear',
      transport: 'http',
      envKeys: ['Authorization'],
    })
    expect(imported[1]).toMatchObject({ name: 'filesystem', transport: 'stdio', command: 'npx' })

    expect(new Set(AUTOMATION_STARTER_EXAMPLES.map((item) => item.id)).size).toBe(
      AUTOMATION_STARTER_EXAMPLES.length,
    )
    expect(
      shouldHoldBotWakeup({ enabled: true, pendingQuestionsCount: 1, pendingApprovalsCount: 0 }),
    ).toBe(true)
    expect(isThreadOnlyModifier({ metaKey: true })).toBe(true)
    expect(
      formatRightPanelReference({ kind: 'diff', taskId: 't1', path: 'src/a.ts', line: 42 }),
    ).toBe('src/a.ts:42')
    expect(
      restoreDiffCommentsForMessage(
        [
          { id: 'c1', messageId: 'm1', path: 'a.ts', body: 'nit' },
          { id: 'c2', messageId: 'm2', path: 'b.ts', body: 'ok' },
        ],
        'm1',
      ),
    ).toHaveLength(1)
  })
})
