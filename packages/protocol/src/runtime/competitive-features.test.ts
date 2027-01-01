import { describe, expect, it } from 'vite-plus/test'
import {
  applyEditedApprovalArgs,
  buildHighlightRecordingPlan,
  canDispatchWithStagedAttachments,
  canHotSwapSwarmModel,
  classifyTerminalPasteRisk,
  normalizeSingleLinePaste,
  classifyWebMcpRisk,
  computeAdaptiveCiPollIntervalMs,
  computeMcpPoolKey,
  evaluateAsyncHookExit,
  evaluatePluginSourcePolicy,
  evaluateSmartApprovalTimeout,
  extractPluginMentions,
  extractSwarmMentions,
  filterAgentsForChatPicker,
  formatAuditTrailCsv,
  formatSubdirInstructionBlock,
  isSafeGitRefName,
  isStandaloneVoiceSendCommand,
  mergeStreamUsageWithFinalCacheRead,
  NavigationHistoryStack,
  parsePrSearchQuery,
  parseQueuedCompactCommand,
  planDynamicWorkflowResume,
  planSelectiveCompaction,
  redactAcpMcpHeaders,
  searchHtmlArtifactText,
  SubdirInstructionTracker,
  summarizeAutomationRun,
  TokenRateSmoother,
  transitionBotAskState,
  validateLocalHostHeader,
} from '../index.js'

describe('competitive protocol features (59-item suite)', () => {
  it('#2 staged attachment dispatch gating', () => {
    const now = '2026-12-11T17:00:00.000Z'
    const res = canDispatchWithStagedAttachments([
      {
        id: 's1',
        clientAttachmentId: 'c1',
        draftId: 'd1',
        name: 'shot.png',
        mimeType: 'image/png',
        sizeBytes: 1024,
        state: 'uploading',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 's2',
        clientAttachmentId: 'c2',
        draftId: 'd1',
        name: 'logs.txt',
        mimeType: 'text/plain',
        sizeBytes: 512,
        state: 'ready',
        createdAt: now,
        updatedAt: now,
      },
    ])
    expect(res.ready).toBe(false)
    expect(res.pendingIds).toEqual(['c1'])
  })

  it('#4 editable approval args honors allowlist only', () => {
    const { merged, changedKeys } = applyEditedApprovalArgs(
      { command: 'rm -rf /tmp/a', cwd: '/repo', dangerousFlag: false },
      ['command'],
      { command: 'rm -rf /tmp/b', dangerousFlag: true },
    )
    expect(merged.command).toBe('rm -rf /tmp/b')
    expect(merged.dangerousFlag).toBe(false)
    expect(changedKeys).toEqual(['command'])
  })

  it('#5/#6 queued /compact & selective rewind compaction planning', () => {
    expect(parseQueuedCompactCommand('/compact keep API changes')).toEqual({
      isCompact: true,
      focus: 'keep API changes',
    })
    expect(parseQueuedCompactCommand('hello /compact')).toEqual({ isCompact: false })
    expect(planSelectiveCompaction(['m1', 'm2', 'm3', 'm4'], 'm2', 'up_to_here')).toEqual({
      replacedIds: ['m1', 'm2'],
      keptIds: ['m3', 'm4'],
    })
    expect(planSelectiveCompaction(['m1', 'm2', 'm3', 'm4'], 'm3', 'from_here')).toEqual({
      keptIds: ['m1', 'm2'],
      replacedIds: ['m3', 'm4'],
    })
  })

  it('#9/#10/#15/#51 voice send, @plugin mentions, smart timeout, tok/s smoothing & cache read', () => {
    expect(isStandaloneVoiceSendCommand('Send now!')).toBe(true)
    expect(isStandaloneVoiceSendCommand('Please send this email to Bob')).toBe(false)
    expect(
      extractPluginMentions('Use @stripe and @plugin:linear please', ['Stripe', 'linear']),
    ).toEqual(['Stripe', 'linear'])
    expect(
      evaluateSmartApprovalTimeout({
        config: { enabled: true, timeoutSeconds: 300, maxConsecutiveTimeouts: 3 },
        elapsedSeconds: 10,
        consecutiveTimeouts: 3,
      }).action,
    ).toBe('auto_deny')

    const smoother = new TokenRateSmoother(2000)
    const r1 = smoother.record(100, 1000)
    const r2 = smoother.record(50, 1500)
    expect(r1).toBeGreaterThan(0)
    expect(r2).toBeGreaterThan(0)
    expect(
      mergeStreamUsageWithFinalCacheRead(
        { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 100 },
        { cacheReadTokens: 850, preserveCacheOnFinalStep: true },
      ),
    ).toMatchObject({ cacheReadTokens: 850, preserveCacheOnFinalStep: true })
  })

  it('#16/#17/#26/#28 navigation history, PR query parser, HTML search, CR paste guard', () => {
    const nav = new NavigationHistoryStack<string>()
    nav.push('t1')
    nav.push('t2')
    nav.push('t3')
    expect(nav.back()).toBe('t2')
    expect(nav.forward()).toBe('t3')
    expect(parsePrSearchQuery('https://github.com/dovo/studio/pull/412')).toEqual({
      repoSlug: 'dovo/studio',
      number: 412,
    })
    expect(parsePrSearchQuery('acme/app#88')).toEqual({ repoSlug: 'acme/app', number: 88 })
    expect(parsePrSearchQuery('#99')).toEqual({ number: 99 })
    expect(searchHtmlArtifactText('Hello Dovo Studio Artifact', 'studio')).toHaveLength(1)
    const mixed = 'echo hi\r\nnext\rthird\n\nlast'
    expect(classifyTerminalPasteRisk(mixed, true).lineCount).toBe(5)
    expect(normalizeSingleLinePaste(mixed)).toBe('echo hi next third  last')
    expect(normalizeSingleLinePaste('a  b')).toBe('a  b')
    expect(classifyTerminalPasteRisk('echo hi\rmalicious', false).needsConfirmation).toBe(true)
    expect(classifyTerminalPasteRisk('echo hi\rmalicious', true).needsConfirmation).toBe(false)
  })

  it('#29/#30 WebMCP untrusted origin risk & browser highlight recording plan', () => {
    expect(
      classifyWebMcpRisk({
        name: 'delete_project',
        description: 'Deletes a project',
        pageOrigin: 'http://localhost:3000',
        destructiveHint: true,
      }),
    ).toMatchObject({
      requiresApproval: true,
      risk: 'high',
      untrustedOrigin: 'http://localhost:3000',
    })
    const plan = buildHighlightRecordingPlan([
      { timestampMs: 0, x: 10, y: 10, action: 'move' },
      { timestampMs: 400, x: 110, y: 50, action: 'click' },
      { timestampMs: 5000, x: 200, y: 200, action: 'click' },
    ])
    expect(plan.clips).toHaveLength(2)
    expect(plan.glidePoints.length).toBeGreaterThan(3)
  })

  it('#33/#34/#38/#39/#42/#44 dynamic workflow resume, swarms, bot asks, run summary, CSV safety', () => {
    const now = '2026-12-11T17:00:00.000Z'
    expect(
      planDynamicWorkflowResume({
        id: 'wf1',
        taskId: 't1',
        title: 'Audit',
        script: 'phase("a")',
        approved: true,
        status: 'failed',
        phases: [],
        agents: [
          { id: 'a1', phaseId: 'p1', role: 'r1', prompt: 'p', state: 'completed' },
          { id: 'a2', phaseId: 'p1', role: 'r2', prompt: 'p', state: 'failed' },
        ],
        createdAt: now,
        updatedAt: now,
      }),
    ).toEqual({ skipAgentIds: ['a1'], rerunAgentIds: ['a2'] })

    expect(extractSwarmMentions('Hey @verifier and @all', ['parser', 'verifier'])).toEqual([
      'verifier',
      'parser',
    ])
    expect(
      canHotSwapSwarmModel({
        name: 'parser',
        role: 'worker',
        model: 'claude',
        workspace: 'share',
        state: 'waiting',
        brief: 'parse',
      }).allowed,
    ).toBe(true)

    const ask = transitionBotAskState(
      { id: 'k1', botId: 'b1', taskId: 't1', prompt: 'Approve?', state: 'waiting', createdAt: now },
      'answered',
      now,
      'Yes',
    )
    expect(transitionBotAskState(ask, 'delivered', now).state).toBe('delivered')
    expect(
      summarizeAutomationRun('r1', 'a1', [
        { kind: 'pr_action', target: '#12', summary: 'Commented', at: now },
        { kind: 'message_sent', target: 'Slack', summary: 'Notified', at: now },
      ]).headline,
    ).toBe('1 change, 1 message sent')
    expect(
      filterAgentsForChatPicker(
        [
          { id: 'global' },
          { id: 'proj-a', scopedRepositoryId: 'repo-a' },
          { id: 'proj-b', scopedRepositoryId: 'repo-b' },
        ],
        'repo-a',
      ).map((a) => a.id),
    ).toEqual(['global', 'proj-a'])
    expect(
      formatAuditTrailCsv([
        {
          timestamp: now,
          category: 'approval',
          taskId: 't1',
          actor: 'user',
          action: '=CMD()',
          outcome: 'allow',
          detail: 'safe, "quoted"',
        },
      ]),
    ).toContain("'=CMD()")
  })

  it('#45/#46/#47/#50/#52/#53/#55/#57 MCP pooling, lazy subdir hints, ACP secrets, hooks, plugin policy, security', () => {
    expect(
      computeMcpPoolKey({
        url: 'http://10.0.0.5:8080/mcp',
        authFingerprint: 'abc',
        pool: true,
        threadId: 't1',
      }),
    ).toBe(
      computeMcpPoolKey({
        url: 'http://10.0.0.5:8080/mcp',
        authFingerprint: 'abc',
        pool: true,
        threadId: 't2',
      }),
    )
    expect(
      computeMcpPoolKey({
        url: 'http://10.0.0.5:8080/mcp',
        authFingerprint: 'abc',
        pool: false,
        threadId: 't1',
      }),
    ).not.toBe(
      computeMcpPoolKey({
        url: 'http://10.0.0.5:8080/mcp',
        authFingerprint: 'abc',
        pool: false,
        threadId: 't2',
      }),
    )

    const tracker = new SubdirInstructionTracker(['/repo/AGENTS.md'])
    const first = tracker.claimNewInstructions([
      { path: '/repo/AGENTS.md', content: 'root' },
      { path: '/repo/packages/api/AGENTS.md', content: 'use strict' },
    ])
    expect(first).toHaveLength(1)
    expect(formatSubdirInstructionBlock(first)).toContain('<directory-instructions')
    expect(
      tracker.claimNewInstructions([
        { path: '/repo/packages/api/AGENTS.md', content: 'use strict' },
      ]),
    ).toHaveLength(0)

    expect(redactAcpMcpHeaders([{ name: 'X-Custom-Key', value: 'secret123' }])).toEqual([
      { name: 'X-Custom-Key', value: '[REDACTED]' },
    ])
    expect(
      evaluateAsyncHookExit({ exitCode: 2, stderr: 'lint failed', stdout: '' }).sendToAgent,
    ).toBe(true)
    expect(
      evaluatePluginSourcePolicy('alias@npm:bad-pkg', { allow: [], deny: ['bad-*'] }).allowed,
    ).toBe(false)
    expect(
      evaluatePluginSourcePolicy('github:acme/plugin', { allow: ['acme-*'], deny: ['*'] }).allowed,
    ).toBe(false)
    expect(
      evaluatePluginSourcePolicy('github:acme/plugin', {
        allow: ['github:acme/plugin'],
        deny: ['*'],
      }).allowed,
    ).toBe(true)

    expect(
      computeAdaptiveCiPollIntervalMs({ checksRunning: true, recentlyChangedOrSwitched: false }),
    ).toBe(120_000)
    expect(
      computeAdaptiveCiPollIntervalMs({ checksRunning: false, recentlyChangedOrSwitched: false }),
    ).toBe(600_000)
    expect(isSafeGitRefName('--upload-pack=evil')).toBe(false)
    expect(isSafeGitRefName('dovo/feature-1')).toBe(true)
    expect(validateLocalHostHeader('100.88.12.5:4820')).toBe(true)
    expect(validateLocalHostHeader('192.168.1.42:4820')).toBe(true)
    expect(validateLocalHostHeader('evil.example.com:4820')).toBe(false)
  })
})
