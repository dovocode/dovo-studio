import { describe, expect, it } from 'vite-plus/test'
import {
  auditRecordedToolCalls,
  buildPluginConnectRequest,
  buildSafeGitRemoteArgs,
  canInstallMarketplaceItem,
  classifyEndpointPath,
  computeCursorGlideFrames,
  computeDeadAirCuts,
  deriveAutomationRunWaitState,
  diffTabSnapshot,
  estimateDailyApiSpend,
  evaluateGateScriptOutcome,
  evaluatePreviewProxyAccess,
  formatAccountSwitchNotice,
  formatCodeModeValidationError,
  formatToolElapsedMs,
  normalizeLarkMessageText,
  planCrossPathDirectCandidates,
  planWorkflowResume,
  PREVIEW_SANDBOX_CSP,
  projectCollapsibleAskCards,
  promptCancelReasonLabel,
  PtyReplayRingBuffer,
  redactDiagnosticText,
  resolveElicitationRequester,
  sanitizeToolOutput,
  searchDeferredTools,
  shouldAcceptSuggestedPromptOnKey,
  shouldBypassProxy,
  shouldCountDiffLines,
  shouldSkipWebFetchApproval,
  shouldStartSpeculativePrewarm,
  substituteHeaderCredentialPlaceholders,
  transitionVoicePill,
  validateGitRemoteUrl,
  validatePtySessionMeta,
} from '../index.js'

describe('Round 3 + Round 4 S/A/B/C tier protocol domain logic (#1-#28)', () => {
  it('#1 evaluates zero-token gate scripts and per-tab snapshot diffs', () => {
    const skipped = evaluateGateScriptOutcome({
      exitCode: 0,
      stdout: '   \n',
      stderr: '',
      durationMs: 42,
    })
    expect(skipped.decision).toBe('skip')
    expect(skipped.savedTokensEstimate).toBeGreaterThan(0)

    const ran = evaluateGateScriptOutcome({
      exitCode: 0,
      stdout: '2 new PRs',
      stderr: '',
      durationMs: 18,
    })
    expect(ran.decision).toBe('run')
    expect(ran.stdout).toBe('2 new PRs')

    const errored = evaluateGateScriptOutcome({
      exitCode: 124,
      stdout: '',
      stderr: 'timed out',
      durationMs: 30000,
    })
    expect(errored.decision).toBe('error')

    const first = diffTabSnapshot({ tabId: 'tab-1', current: 'line1\nline2' })
    expect(first.mode).toBe('full')

    const same = diffTabSnapshot({
      tabId: 'tab-1',
      previous: 'line1\nline2',
      current: 'line1\nline2',
    })
    expect(same.mode).toBe('unchanged')

    const basePage = Array.from({ length: 20 }, (_, i) => `row-${i}: content`).join('\n')
    const updatedPage = basePage.replace('row-10: content', 'row-10: updated')
    const changed = diffTabSnapshot({
      tabId: 'tab-1',
      previous: basePage,
      current: updatedPage,
    })
    expect(changed.mode).toBe('diff')
    expect(changed.content).toContain('- row-10: content')
    expect(changed.content).toContain('+ row-10: updated')
  })

  it('#2 enforces preview proxy own-port block, safe git remote args, and tool output sanitization', () => {
    expect(
      evaluatePreviewProxyAccess({
        targetPort: 8787,
        runtimePort: 8787,
        authenticatedDevice: true,
      }),
    ).toMatchObject({ allowed: false, statusCode: 403 })
    expect(
      evaluatePreviewProxyAccess({
        targetPort: 3000,
        runtimePort: 8787,
        authenticatedDevice: false,
      }),
    ).toMatchObject({ allowed: false, statusCode: 403 })
    expect(
      evaluatePreviewProxyAccess({
        targetPort: 3000,
        runtimePort: 8787,
        authenticatedDevice: true,
      }),
    ).toMatchObject({ allowed: true, statusCode: 200, cspHeader: PREVIEW_SANDBOX_CSP })

    expect(validateGitRemoteUrl('--upload-pack=sh').ok).toBe(false)
    expect(validateGitRemoteUrl('https://github.com/dovocode/dovo-studio.git').ok).toBe(true)
    expect(
      buildSafeGitRemoteArgs('fetch', ['--prune'], 'https://github.com/dovocode/dovo-studio.git'),
    ).toContain('--')

    const binary = sanitizeToolOutput(new Uint8Array([0x00, 0x01, 0x02, 0x03]))
    expect(binary.binary).toBe(true)
    const oversized = sanitizeToolOutput('a'.repeat(500), 100)
    expect(oversized.truncated).toBe(true)
    expect(oversized.notice).toContain('truncated')
  })

  it('#3 searches deferred MCP tools without mutating static eager tools', () => {
    const entries = [
      {
        name: 'jira_search',
        server: 'jira',
        description: 'Search Jira tickets',
        loading: 'deferred' as const,
      },
      {
        name: 'mail_list',
        server: 'mail',
        description: 'List recent emails',
        loading: 'deferred' as const,
      },
      {
        name: 'read_file',
        server: 'core',
        description: 'Read local file',
        loading: 'eager' as const,
      },
    ]
    const result = searchDeferredTools(entries, 'jira')
    expect(result.loadedTools.map((m) => m.name)).toEqual(['jira_search'])
    expect(result.preservedStaticTools).toBe(true)
    expect(entries).toHaveLength(3)
  })

  it('#4 and #22 verify elicitation requester badges and explicit cancellation reasons', () => {
    expect(
      resolveElicitationRequester({
        boundMcpServerName: 'Jira MCP',
        requesterSuppliedName: 'Spoofed',
      }),
    ).toMatchObject({ verified: true, displayName: 'Jira MCP', sourceKind: 'mcp-server' })

    expect(resolveElicitationRequester({ requesterSuppliedName: 'Spoofed Bank' })).toMatchObject({
      verified: false,
      displayName: 'Unknown ACP server',
    })

    expect(promptCancelReasonLabel('stopped-by-user')).toBe('Stopped by user')
    expect(promptCancelReasonLabel('agent-exited')).toContain('exited')
  })

  it('#5 classifies and prioritizes LAN/VPN direct candidates while preserving HTTP', () => {
    expect(classifyEndpointPath('http://192.168.1.20:8787')).toBe('lan')
    expect(classifyEndpointPath('http://100.64.12.5:8787')).toBe('vpn')
    expect(classifyEndpointPath('https://relay.dovo.dev/r/abc')).toBe('relay')

    const planned = planCrossPathDirectCandidates({
      savedAddress: 'http://192.168.1.20:8787',
      advertisedAddresses: ['http://100.64.12.5:8787', 'http://192.168.1.20:8787'],
      currentlyOnRelay: true,
    })
    expect(planned.map((c) => c.address)).toEqual([
      'http://192.168.1.20:8787',
      'http://100.64.12.5:8787',
    ])
  })

  it('#6 derives automation wait states and plans workflow resume skipping completed nodes', () => {
    const waiting = deriveAutomationRunWaitState({
      status: 'running',
      pendingPermission: { since: 1000, title: 'Run deploy script' },
      lastActivityAt: 1000,
      now: 2000,
    })
    expect(waiting).toMatchObject({ on: 'permission', what: 'Run deploy script' })

    const plan = planWorkflowResume({
      runId: 'run-1',
      runStatus: 'failed',
      nodes: [
        { nodeId: 'n1', status: 'completed' },
        { nodeId: 'n2', status: 'failed' },
        { nodeId: 'n3', status: 'pending' },
      ],
    })
    expect(plan.canResume).toBe(true)
    expect(plan.skipNodeIds).toEqual(['n1'])
    expect(plan.resumeNodeIds).toEqual(['n2', 'n3'])
  })

  it('#7 transitions unified voice pill while preserving existing draft visibility', () => {
    const recording = transitionVoicePill(
      { mode: 'idle', level: 0, autoSendOnFinish: false, draftVisible: true },
      { type: 'mic-tap', hasDraftText: true },
    )
    expect(recording.mode).toBe('recording')
    expect(recording.draftVisible).toBe(true)
    const transcribing = transitionVoicePill(recording, { type: 'mic-tap', hasDraftText: true })
    expect(transcribing.mode).toBe('transcribing')
  })

  it('#8 formats self-correcting Code Mode validation errors', () => {
    const msg = formatCodeModeValidationError({
      toolName: 'search_issues',
      issues: ['projectKey is required'],
      expectedShape: '{ projectKey: string, limit?: number }',
      providedArgs: {},
    })
    expect(msg).toContain('Expected input:')
    expect(msg).toContain('projectKey')
  })

  it('#10, #11, #12 build plugin connect cards, enforce marketplace trust gate, and format spend/switch notices', () => {
    const connect = buildPluginConnectRequest({
      id: 'linear',
      name: 'Linear',
      description: 'Linear issues',
      kind: 'mcp',
      status: 'needs_connection',
      connector: 'linear-oauth',
    })
    expect(connect?.ctaLabel).toBe('Connect Linear')

    const untrusted = canInstallMarketplaceItem(
      {
        id: 'p1',
        sourceId: 's1',
        name: 'Exec',
        description: '',
        kind: 'extension',
        runsCode: true,
      },
      {
        id: 's1',
        name: 'Community',
        repoUrl: 'https://github.com/a/b',
        trusted: false,
        builtin: false,
      },
    )
    expect(untrusted.allowed).toBe(false)

    expect(formatAccountSwitchNotice({ phase: 'switching', agentLabel: 'Claude' }).text).toContain(
      'switching accounts',
    )
    const spend = estimateDailyApiSpend({
      dateIso: '2026-12-11',
      entries: [
        {
          inputTokens: 1_000_000,
          outputTokens: 200_000,
          usdPerMillionInput: 3,
          usdPerMillionOutput: 15,
        },
      ],
    })
    expect(spend.estimatedUsd).toBe(6)
    expect(spend.chipLabel).toBe('~$6.00 today')
  })

  it('#13, #14, #15 enforce 512 KiB PTY replay ring buffer, elapsed formatting, and Bearer/Basic header substitution', () => {
    const ring = new PtyReplayRingBuffer(1024)
    const encoder = new TextEncoder()
    ring.append(encoder.encode('A'.repeat(800)))
    ring.append(encoder.encode('B'.repeat(600)))
    const snap = ring.readAll()
    expect(snap.truncated).toBe(true)
    expect(snap.bytes).toBe(1024)
    expect(new TextDecoder().decode(snap.data)).toContain('B'.repeat(600))
    expect(() => validatePtySessionMeta('x'.repeat(20 * 1024))).toThrow()

    expect(formatToolElapsedMs(1000, 3400)).toBe('2.4s')

    const basicHeader = `Basic ${Buffer.from('user:__DOVO_SECRET:API_KEY__').toString('base64')}`
    const rewrittenBasic = substituteHeaderCredentialPlaceholders(basicHeader, {
      '__DOVO_SECRET:API_KEY__': 's3cr3t',
    })
    expect(rewrittenBasic.rewritten).toBe(true)
    expect(rewrittenBasic.nonLoggable).toBe(true)
    expect(
      Buffer.from(rewrittenBasic.authorization.replace(/^Basic /, ''), 'base64').toString('utf8'),
    ).toBe('user:s3cr3t')

    const rewrittenBearer = substituteHeaderCredentialPlaceholders(
      'Bearer __DOVO_SECRET:BEARER_TOK__',
      { '__DOVO_SECRET:BEARER_TOK__': 'tok123' },
    )
    expect(rewrittenBearer.rewritten).toBe(true)
    expect(rewrittenBearer.authorization).toBe('Bearer tok123')
  })

  it('#16, #17, #20, #21, #23, #24, #25, #27, #28 cover remaining B/C tier rules', () => {
    const projected = projectCollapsibleAskCards(
      [
        { id: 'a1', answered: true },
        { id: 'a2', answered: false },
      ],
      new Set(),
    )
    expect(projected.collapsedAnswered.map((c) => c.id)).toEqual(['a1'])
    expect(projected.open.map((c) => c.id)).toEqual(['a2'])

    const frames = computeCursorGlideFrames({
      from: { x: 0, y: 0 },
      to: { x: 100, y: 50 },
      startMs: 0,
      durationMs: 300,
      fps: 30,
    })
    expect(frames.length).toBeGreaterThanOrEqual(2)
    expect(frames[frames.length - 1]).toMatchObject({ x: 100, y: 50 })

    const cuts = computeDeadAirCuts({
      totalDurationMs: 10_000,
      eventTimestampsMs: [500, 1000, 7000, 7400],
      maxIdleGapMs: 2_000,
      padMs: 250,
    })
    expect(cuts.length).toBe(2)

    const audits = auditRecordedToolCalls([
      { id: 'c1', toolName: 'run_command', argsSummary: 'rm -rf /tmp/foo' },
      { id: 'c2', toolName: 'send_message', argsSummary: 'hi' },
      { id: 'c3', toolName: 'read_file', argsSummary: 'README.md' },
    ])
    expect(audits.map((a) => a.verdict)).toEqual(['block', 'review', 'allow'])

    expect(shouldCountDiffLines('report.pdf')).toBe(false)
    expect(shouldCountDiffLines('src/index.ts')).toBe(true)
    expect(shouldAcceptSuggestedPromptOnKey({ key: ' ', draftText: '', hasSuggestion: true })).toBe(
      true,
    )
    expect(
      shouldAcceptSuggestedPromptOnKey({ key: ' ', draftText: 'abc', hasSuggestion: true }),
    ).toBe(false)

    const redacted = redactDiagnosticText(
      'Authorization: Bearer supersecret1234567890 apiKey=sk_test_1234567890abcdef',
    )
    expect(redacted.redactedCount).toBeGreaterThanOrEqual(2)
    expect(redacted.text).not.toContain('supersecret1234567890')

    expect(
      shouldStartSpeculativePrewarm({
        alreadyConnected: false,
        turnAlreadyStarted: false,
        offline: false,
      }),
    ).toBe(true)
    expect(shouldBypassProxy('host.tailnet.ts.net', ['.tailnet.ts.net'])).toBe(true)
    expect(normalizeLarkMessageText('<at user_id="u1">Bot</at> @_user_1  check deploy ')).toBe(
      'check deploy',
    )
    expect(
      shouldSkipWebFetchApproval('https://docs.github.com/en/rest', {
        allowRulesSkipAsk: true,
        allowedHosts: ['*.github.com'],
      }),
    ).toBe(true)
  })
})
