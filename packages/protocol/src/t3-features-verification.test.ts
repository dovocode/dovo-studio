import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import {
  applyAgentWidgetMutation,
  applySubthreadPromotionToTask,
  authorizeAgentWidgetInteraction,
  buildSubthreadPromotionInput,
  buildThreadTree,
  composerMention,
  computeLongTurnWindow,
  decideBackgroundCompactionStart,
  decideTurnBoundaryCompactionSwap,
  evaluateSubthreadPromotion,
  expandSkillPromptBody,
  mostUrgentThreadGroupStatus,
  nextMcpOAuthRefreshBackoffMs,
  parsePullRequestUrl,
  planMcpOAuthRefresh,
  planPrStackMerge,
  resolveTerminalBrowserOpen,
  shouldDeliverMobilePush,
  shouldUseGitRepoForThread,
  taskHasParentLink,
  taskParentReference,
  type AgentWidget,
  type BackgroundCompactionPhase,
  type MobilePushAlertKind,
  type MobilePushMode,
  type PrStackMember,
  type SubthreadPromotionDecision,
  type SubthreadPromotionInput,
  type Task,
} from './index.js'

function readJsonl<T>(filename: string): T[] {
  const fullPath = resolve(import.meta.dirname, '../../../verification', filename)
  return readFileSync(fullPath, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as T)
}

describe('Lean 4 formal verification parity', () => {
  it('matches BackgroundCompaction.lean on all generated vectors', () => {
    const cases = readJsonl<{
      input: {
        enabled: boolean
        provider: string
        phase: BackgroundCompactionPhase
        meetsThreshold: boolean
        hasSession: boolean
        activeAttempt: boolean
        sessionMatches: boolean
        attemptMatches: boolean
        hasForkSession: boolean
        manualCompact: boolean
        nextTurnExceeds: boolean
        remainingDelta: number
      }
      startDecision: string
      swapDecision: string
    }>('background-compaction-cases.jsonl')

    expect(cases.length).toBeGreaterThan(0)
    for (const c of cases) {
      expect(
        decideBackgroundCompactionStart({
          enabled: c.input.enabled,
          provider: c.input.provider,
          phase: c.input.phase,
          usageRatio: c.input.meetsThreshold ? 0.72 : 0.4,
          hasSessionId: c.input.hasSession,
          activeAttempt: c.input.activeAttempt,
        }),
      ).toBe(c.startDecision)

      expect(
        decideTurnBoundaryCompactionSwap({
          phase: c.input.phase,
          provider: c.input.provider,
          sessionMatches: c.input.sessionMatches,
          attemptMatches: c.input.attemptMatches,
          hasForkSession: c.input.hasForkSession,
          manualCompactRequested: c.input.manualCompact,
          nextTurnWouldExceedLimit: c.input.nextTurnExceeds,
          remainingDeltaMessages: c.input.remainingDelta,
        }),
      ).toBe(c.swapDecision)
    }
  })

  it('matches McpOAuthRefresh.lean on all generated vectors', () => {
    const cases = readJsonl<{
      input: {
        connected: boolean
        revoked: boolean
        hasRefreshToken: boolean
        inFlight: boolean
        hasExpiry: boolean
        remainingMs: number
        leadMs: number
        retryBackoffMs: number
      }
      action: string
    }>('mcp-oauth-refresh-cases.jsonl')

    expect(cases.length).toBeGreaterThan(0)
    for (const c of cases) {
      const result = planMcpOAuthRefresh({
        connected: c.input.connected,
        revoked: c.input.revoked,
        hasRefreshToken: c.input.hasRefreshToken,
        inFlight: c.input.inFlight,
        remainingMs: c.input.hasExpiry ? c.input.remainingMs : null,
        leadMs: c.input.leadMs,
        retryBackoffMs: c.input.retryBackoffMs,
      })
      expect(result.kind).toBe(c.action)
    }
    expect(nextMcpOAuthRefreshBackoffMs(0)).toBe(0)
    expect(nextMcpOAuthRefreshBackoffMs(1)).toBe(15_000)
    expect(nextMcpOAuthRefreshBackoffMs(10)).toBeLessThanOrEqual(15 * 60_000)
  })

  it('matches MobilePushFilter.lean on all generated vectors', () => {
    const cases = readJsonl<{
      input: {
        mode: MobilePushMode
        kind: MobilePushAlertKind
        capabilitySupported: boolean
        suppressedByActiveViewer: boolean
      }
      deliver: boolean
    }>('mobile-push-filter-cases.jsonl')

    expect(cases.length).toBeGreaterThan(0)
    for (const c of cases) {
      expect(shouldDeliverMobilePush(c.input)).toBe(c.deliver)
    }
  })

  it('matches TerminalBrowserOpen.lean on all generated vectors', () => {
    const cases = readJsonl<{
      input: {
        rawUrl: string
        hasBrowserWorkspace: boolean
        hasProject: boolean
        repoRoot: string
        homeDir: string
      }
      route: string
      useGitRepo: boolean
    }>('terminal-browser-open-cases.jsonl')

    expect(cases.length).toBeGreaterThan(0)
    for (const c of cases) {
      const routed = resolveTerminalBrowserOpen({
        rawUrl: c.input.rawUrl,
        hasBrowserWorkspace: c.input.hasBrowserWorkspace,
      })
      expect(routed.route).toBe(c.route)
      // Preserve HTTP addresses verbatim for LAN/VPN/localhost (never silently upgrade to HTTPS).
      if (c.input.rawUrl.startsWith('http://') && routed.url) {
        expect(routed.url.startsWith('http://')).toBe(true)
      }
      expect(
        shouldUseGitRepoForThread({
          hasProject: c.input.hasProject,
          repoRoot: c.input.repoRoot || null,
          homeDir: c.input.homeDir,
        }),
      ).toBe(c.useGitRepo)
    }
  })

  it('matches AgentWidgetsAndStacks.lean on all generated vectors', () => {
    const cases = readJsonl<{
      input: {
        authenticated: boolean
        kind: 'open-url' | 'send-prompt' | 'run-automation' | 'mutate-widget'
        urlSafe: boolean
        threadMatchesWidget: boolean
        targetExists: boolean
        hasCycle: boolean
        hasClosedAncestor: boolean
        allChecksPassing: boolean
        allMergeable: boolean
      }
      widgetAuth: string
      stackMergeAllowed: boolean
    }>('agent-widgets-and-stacks-cases.jsonl')

    expect(cases.length).toBeGreaterThan(0)
    for (const c of cases) {
      const widget: AgentWidget = {
        id: 'w-1',
        title: 'Status',
        taskId: 'thread-owner',
        updatedAt: '2026-12-16T12:00:00.000Z',
        elements: [
          {
            kind: 'button',
            id: 'btn-url',
            label: 'Open',
            action: {
              kind: 'open-url',
              url: c.input.urlSafe ? 'http://100.64.0.1:3000' : 'javascript:alert(1)',
            },
          },
          {
            kind: 'button',
            id: 'btn-prompt',
            label: 'Run',
            action: {
              kind: 'send-prompt',
              taskId: c.input.threadMatchesWidget ? 'thread-owner' : 'thread-other',
              prompt: 'Check status',
            },
          },
          {
            kind: 'button',
            id: 'btn-flow',
            label: 'Deploy',
            action: { kind: 'run-automation', flowId: 'flow-1' },
          },
          {
            kind: 'counter',
            id: 'cnt-1',
            label: 'Retries',
            value: 1,
            min: 0,
            max: 3,
          },
        ],
      }

      const interaction =
        c.input.kind === 'open-url'
          ? { kind: 'button' as const, widgetId: widget.id, elementId: 'btn-url' }
          : c.input.kind === 'send-prompt'
            ? { kind: 'button' as const, widgetId: widget.id, elementId: 'btn-prompt' }
            : c.input.kind === 'run-automation'
              ? { kind: 'button' as const, widgetId: widget.id, elementId: 'btn-flow' }
              : {
                  kind: 'step-counter' as const,
                  widgetId: widget.id,
                  elementId: c.input.targetExists ? 'cnt-1' : 'missing',
                  delta: 1 as const,
                }

      const auth = authorizeAgentWidgetInteraction({
        widget,
        interaction,
        authenticated: c.input.authenticated,
        threadExists: c.input.targetExists,
        automationExists: c.input.targetExists,
      })
      const mapped = auth.allowed
        ? 'allowed'
        : auth.reason === 'missing-thread' ||
            auth.reason === 'missing-automation' ||
            auth.reason === 'unknown-element'
          ? 'missing-target'
          : auth.reason
      expect(mapped).toBe(c.widgetAuth)

      const members: PrStackMember[] = c.input.hasCycle
        ? [
            {
              number: 1,
              headBranch: 'feat/a',
              baseBranch: 'feat/b',
              state: 'open',
              checksPassing: c.input.allChecksPassing,
              mergeable: c.input.allMergeable,
            },
            {
              number: 2,
              headBranch: 'feat/b',
              baseBranch: 'feat/a',
              state: 'open',
              checksPassing: c.input.allChecksPassing,
              mergeable: c.input.allMergeable,
            },
          ]
        : [
            {
              number: 1,
              headBranch: 'feat/a',
              baseBranch: 'main',
              state: c.input.hasClosedAncestor ? 'closed' : 'open',
              checksPassing: c.input.allChecksPassing,
              mergeable: c.input.allMergeable,
            },
            {
              number: 2,
              headBranch: 'feat/b',
              baseBranch: 'feat/a',
              state: 'open',
              checksPassing: c.input.allChecksPassing,
              mergeable: c.input.allMergeable,
            },
          ]

      const plan = planPrStackMerge({ members, targetNumber: 2, defaultBranch: 'main' })
      expect(plan.ok).toBe(c.stackMergeAllowed)
    }
  })

  it('matches LongTurnAndGroups.lean on all generated vectors', () => {
    const cases = readJsonl<{
      input: {
        itemCount: number
        expanded: boolean
        threshold: number
        head: number
        tail: number
        statuses: Array<'idle' | 'unread' | 'running' | 'failed' | 'needs-input'>
      }
      mode: string
      hiddenCount: number
      urgency: string
    }>('long-turn-and-groups-cases.jsonl')

    expect(cases.length).toBeGreaterThan(0)
    for (const c of cases) {
      const w = computeLongTurnWindow({
        itemCount: c.input.itemCount,
        expanded: c.input.expanded,
        threshold: c.input.threshold,
        headCount: c.input.head,
        tailCount: c.input.tail,
      })
      expect(w.mode).toBe(c.mode)
      expect(w.hiddenCount).toBe(c.hiddenCount)
      expect(mostUrgentThreadGroupStatus(c.input.statuses)).toBe(c.urgency)
    }
  })
})

describe('Tier 1-3 protocol helpers', () => {
  it('computes head-tail window for long turns and expands cleanly', () => {
    const collapsed = computeLongTurnWindow({ itemCount: 50, expanded: false })
    expect(collapsed).toEqual({
      mode: 'head-tail',
      visibleHeadEnd: 2,
      hiddenStart: 2,
      hiddenEnd: 44,
      visibleTailStart: 44,
      hiddenCount: 42,
    })
    expect(computeLongTurnWindow({ itemCount: 50, expanded: true })).toEqual({
      mode: 'full',
      hiddenCount: 0,
    })
  })

  it('expands :skill markdown stripping YAML frontmatter while keeping body rules', () => {
    const raw = `---\nname: verify\ndescription: Run checks\n---\n\nRun pnpm test.\n\n---\nKeep this divider.`
    expect(expandSkillPromptBody(raw)).toBe('Run pnpm test.\n\n---\nKeep this divider.')
    expect(composerMention('please :ver', 11)).toEqual({ trigger: ':', start: 7, query: 'ver' })
    expect(composerMention('time 12:30', 10)).toBeUndefined()
  })

  it('parses pull request URLs across forges', () => {
    expect(
      parsePullRequestUrl('https://github.com/dovocode/dovo-studio/pull/42/files'),
    ).toMatchObject({
      owner: 'dovocode',
      repo: 'dovo-studio',
      number: 42,
      providerHint: 'github',
    })
    expect(
      parsePullRequestUrl('https://gitlab.com/org/sub/repo/-/merge_requests/17'),
    ).toMatchObject({
      owner: 'org/sub',
      repo: 'repo',
      number: 17,
      providerHint: 'gitlab',
    })
    expect(parsePullRequestUrl('not a url')).toBeNull()
  })

  it('ranks collapsed thread group urgency and applies bounded counter mutations', () => {
    expect(mostUrgentThreadGroupStatus(['idle', 'unread', 'running'])).toBe('running')
    expect(mostUrgentThreadGroupStatus(['running', 'needs-input', 'failed'])).toBe('needs-input')

    const widget: AgentWidget = {
      id: 'w',
      title: 'T',
      updatedAt: '2026-12-16T12:00:00.000Z',
      elements: [{ kind: 'counter', id: 'c', label: 'Count', value: 2, step: 2, min: 0, max: 3 }],
    }
    const next = applyAgentWidgetMutation(
      widget,
      { kind: 'step-counter', widgetId: 'w', elementId: 'c', delta: 1 },
      '2026-12-16T12:01:00.000Z',
    )
    expect(next.elements[0]).toMatchObject({ kind: 'counter', value: 3 })
  })

  it('matches SubthreadPromotion.lean on all generated vectors and detaches threads in buildThreadTree & taskParentReference', () => {
    const cases = readJsonl<{
      input: SubthreadPromotionInput
      expected: SubthreadPromotionDecision
    }>('subthread-promotion-cases.jsonl')

    expect(cases.length).toBeGreaterThan(0)
    for (const c of cases) {
      expect(evaluateSubthreadPromotion(c.input)).toEqual(c.expected)
    }

    // Verify end-to-end protocol tree & parent reference detachment for sideThread + delegation
    const now = '2026-12-16T12:00:00.000Z'
    const baseTask = (id: string, extra: Partial<Task> = {}): Task => ({
      id,
      title: id,
      repositoryId: 'repo-1',
      agentId: 'agent-1',
      execution: 'worktree',
      status: 'review',
      draft: 'keep my draft',
      example: false,
      messages: [],
      files: [],
      createdAt: now,
      updatedAt: now,
      ...extra,
    })

    const parent = baseTask('parent-1')
    const sideChild = baseTask('side-1', {
      forkedFrom: { taskId: 'parent-1', title: 'parent-1' },
      sideThread: {
        parentTaskId: 'parent-1',
        objective: 'Investigate bug',
        contextMessageCount: 1,
        parentHistoryRevision: 1,
        contextHash: 'abc',
        source: 'head',
        permissionCeiling: { provider: 'claude', permission: 'ask' },
      },
    })
    const delegatedChild = baseTask('deleg-1', {
      coordinationDepth: 1,
      delegation: {
        parentTaskId: 'parent-1',
        parentRunId: 'run-1',
        key: 'worker',
      },
      spawnParent: { runtimeId: 'rt-1', threadId: 'parent-1', title: 'parent-1' },
    })

    expect(taskHasParentLink(sideChild)).toBe(true)
    expect(taskHasParentLink(delegatedChild)).toBe(true)
    expect(taskParentReference(sideChild, 'rt-1', [parent, sideChild], 'rt-1')?.threadId).toBe(
      'parent-1',
    )
    expect(
      taskParentReference(delegatedChild, 'rt-1', [parent, delegatedChild], 'rt-1')?.threadId,
    ).toBe('parent-1')

    const sideDecision = evaluateSubthreadPromotion(buildSubthreadPromotionInput(sideChild))
    const delegDecision = evaluateSubthreadPromotion(buildSubthreadPromotionInput(delegatedChild))
    expect(sideDecision.allowed).toBe(true)
    expect(delegDecision.allowed).toBe(true)
    if (!sideDecision.allowed || !delegDecision.allowed) return

    const promotedSide = applySubthreadPromotionToTask(sideChild, sideDecision, now)
    const promotedDeleg = applySubthreadPromotionToTask(delegatedChild, delegDecision, now)

    expect(taskHasParentLink(promotedSide)).toBe(false)
    expect(taskHasParentLink(promotedDeleg)).toBe(false)
    expect(promotedSide.forkedFrom).toBeUndefined()
    expect(promotedSide.draft).toBe('keep my draft')
    expect(promotedDeleg.coordinationDepth).toBeUndefined()
    expect(
      taskParentReference(promotedSide, 'rt-1', [parent, promotedSide], 'rt-1'),
    ).toBeUndefined()
    expect(
      taskParentReference(promotedDeleg, 'rt-1', [parent, promotedDeleg], 'rt-1'),
    ).toBeUndefined()

    const source = {
      runtimeId: 'rt-1',
      name: 'Mac',
      online: true,
      snapshot: { runtimeId: 'rt-1', questions: [], approvals: [], secureInputs: [] },
    }
    const tree = buildThreadTree([
      { key: 'parent-1', task: parent, needsInput: false, projectName: 'Repo', source },
      { key: 'side-1', task: promotedSide, needsInput: false, projectName: 'Repo', source },
      { key: 'deleg-1', task: promotedDeleg, needsInput: false, projectName: 'Repo', source },
    ])
    expect(tree.roots.map((r) => r.task.id).sort()).toEqual(['deleg-1', 'parent-1', 'side-1'])
    expect(tree.nodes.get('parent-1')?.children).toEqual([])
  })
})
