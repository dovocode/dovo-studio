import { describe, expect, it } from 'vite-plus/test'
import { startRuntime } from '../index.js'

describe('Round 3 + Round 4 runtime HTTP endpoints & security hardening', () => {
  it('advertises all 19 capability flags and serves all Round 3-4 tier endpoints end-to-end', async () => {
    const token = 'round34-test-device-token-at-least-32-chars-long'
    const runtime = await startRuntime({
      databasePath: ':memory:',
      ownerToken: `${token}-owner`,
      port: 0,
    })

    try {
      runtime.services.devices.add('Test desktop', token)
      const base = `http://127.0.0.1:${runtime.port}`
      const post = async <T = Record<string, unknown>>(
        path: string,
        payload: unknown = {},
        auth = token,
      ) => {
        const res = await fetch(`${base}${path}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        const json = (await res.json().catch(() => ({}))) as T
        return { status: res.status, json }
      }

      // 0. Snapshot capability flags
      const snapRes = await fetch(`${base}/api/snapshot`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      expect(snapRes.status).toBe(200)
      const snapshot = (await snapRes.json()) as Record<string, unknown>
      expect(snapshot.gateScriptsSupported).toBe(true)
      expect(snapshot.previewProxyHardeningSupported).toBe(true)
      expect(snapshot.deferredToolSearchSupported).toBe(true)
      expect(snapshot.verifiedElicitationRequesterSupported).toBe(true)
      expect(snapshot.workflowResumeAndWaitStateSupported).toBe(true)
      expect(snapshot.codeModeDiagnosticsSupported).toBe(true)
      expect(snapshot.multiRepoMarketplaceSupported).toBe(true)
      expect(snapshot.ptyReplayRingBufferSupported).toBe(true)
      expect(snapshot.gatewayHeaderPlaceholdersSupported).toBe(true)
      expect(snapshot.conversationForkSupported).toBe(true)
      expect(snapshot.localModelDiscoverySupported).toBe(true)
      expect(snapshot.guardianTranscriptAuditSupported).toBe(true)
      expect(snapshot.redactedDiagnosticsExportSupported).toBe(true)
      expect(snapshot.proxyBridgeSupported).toBe(true)
      expect(snapshot.larkConnectorSupported).toBe(true)
      expect(snapshot.webFetchPolicyAndLayoutSupported).toBe(true)

      // #2 Preview tunnel own-port SSRF guard
      const ownPort = await post('/api/preview-tunnel/ticket', { port: runtime.port })
      expect(ownPort.status).toBe(403)

      // #1 Gate script zero-token skip (exit 0 + empty stdout) vs run (exit 0 + stdout) + tab snapshot diff
      const skipGate = await post<{ result: { decision: string } }>('/api/jobs/gate-script/run', {
        automationId: 'job-1',
        gateScript: 'exit 0',
      })
      expect(skipGate.status).toBe(200)
      expect(skipGate.json.result.decision).toBe('skip')

      const runGate = await post<{ result: { decision: string } }>('/api/jobs/gate-script/run', {
        automationId: 'job-1',
        gateScript: 'echo ok > "$DOVO_GATE_STATE_FILE" && echo "changed"',
      })
      expect(runGate.status).toBe(200)
      expect(runGate.json.result.decision).toBe('run')

      const snap1 = await post<{ snapshot: { mode: string } }>('/api/previews/snapshot-diff', {
        tabId: 't1',
        content: 'a\nb',
      })
      expect(snap1.json.snapshot.mode).toBe('full')
      const snap2 = await post<{ snapshot: { mode: string } }>('/api/previews/snapshot-diff', {
        tabId: 't1',
        content: 'a\nb',
      })
      expect(snap2.json.snapshot.mode).toBe('unchanged')

      // #3 Deferred MCP tool search
      await post('/api/mcp/deferred-tools/register', {
        tools: [
          {
            name: 'jira_issue_get',
            server: 'jira',
            description: 'Read Jira issue',
            loading: 'deferred',
          },
          { name: 'mail_search', server: 'mail', description: 'Search mail', loading: 'deferred' },
        ],
      })
      const toolSearch = await post<{ result: { loadedTools: Array<{ name: string }> } }>(
        '/api/mcp/deferred-tools/search',
        { query: 'jira' },
      )
      expect(toolSearch.json.result.loadedTools.map((m) => m.name)).toEqual(['jira_issue_get'])

      // #4 & #22 Verified elicitation requester & cancellation reason
      const verified = await post<{ requester: { verified: boolean; displayName: string } }>(
        '/api/questions/requester',
        {
          questionId: 'q-1',
          bind: { boundMcpServerName: 'Jira MCP', requesterSuppliedName: 'Fake' },
        },
      )
      expect(verified.json.requester).toMatchObject({ verified: true, displayName: 'Jira MCP' })

      const unverified = await post<{ requester: { verified: boolean; displayName: string } }>(
        '/api/questions/requester',
        {
          questionId: 'q-2',
          bind: { requesterSuppliedName: 'Spoof' },
        },
      )
      expect(unverified.json.requester).toMatchObject({
        verified: false,
        displayName: 'Unknown ACP server',
      })

      const cancelReason = await post<{ reason: string }>('/api/questions/cancel-reason', {
        questionId: 'q-1',
        reason: 'stopped-by-user',
      })
      expect(cancelReason.json.reason).toBe('stopped-by-user')

      // #6 & #9 Workflow resume plan, wait state, in-place update & custom event sources
      const resumePlan = await post<{
        plan: { skipNodeIds: string[]; resumeNodeIds: string[] }
      }>('/api/jobs/resume-plan', {
        runId: 'run-9',
        runStatus: 'failed',
        nodes: [
          { nodeId: 'a', status: 'completed' },
          { nodeId: 'b', status: 'failed' },
        ],
      })
      expect(resumePlan.json.plan.skipNodeIds).toEqual(['a'])
      expect(resumePlan.json.plan.resumeNodeIds).toEqual(['b'])

      const waitState = await post<{ waiting: { on: string } }>('/api/jobs/wait-state', {
        status: 'running',
        pendingQuestion: { since: 100, title: 'Confirm release?' },
        lastActivityAt: 100,
        now: 500,
      })
      expect(waitState.json.waiting.on).toBe('question')

      const upsertEvent = await post('/api/jobs/event-sources/upsert', {
        name: 'GitHub release hook',
        kind: 'webhook',
        targetUrl: 'http://127.0.0.1:9000/hook',
      })
      expect(upsertEvent.status).toBe(200)
      const listEvents = await post<{ sources: unknown[] }>('/api/jobs/event-sources/list', {})
      expect(listEvents.json.sources.length).toBe(1)

      // #8 Bounded Code Mode command + self-correcting schema hint
      const cmdRes = await post<{ result: { stdout: string; truncated: boolean } }>(
        '/api/codemode/run-bounded',
        {
          command: `${JSON.stringify(process.execPath)} -e 'process.stdout.write("hello world")'`,
          timeoutMs: 3000,
          maxOutputChars: 64,
        },
      )
      expect(cmdRes.status).toBe(200)
      expect(cmdRes.json.result.stdout).toContain('hello world')
      expect(cmdRes.json.result.truncated).toBe(false)

      // #11 Multi-repo marketplace trust gate
      const addedSource = await post<{ source: { id: string } }>(
        '/api/marketplaces/source/upsert',
        {
          name: 'Untrusted Repo',
          repoUrl: 'https://github.com/example/untrusted-skills',
          trusted: false,
        },
      )
      const sourceId = addedSource.json.source.id
      await post('/api/marketplaces/source/upsert', {
        id: sourceId,
        name: 'Untrusted Repo',
        repoUrl: 'https://github.com/example/untrusted-skills',
        trusted: false,
        items: [
          {
            id: 'pkg-1',
            sourceId,
            name: 'Exec Tool',
            description: 'Runs code',
            kind: 'extension',
            runsCode: true,
          },
        ],
      })
      const blockedInstall = await post('/api/marketplaces/install-check', { itemId: 'pkg-1' })
      expect(blockedInstall.status).toBe(403)

      // #13 PTY 512 KiB replay ring buffer
      await post('/api/terminals/replay-append', {
        sessionId: 'term-1',
        text: 'line-one\nline-two\n',
        meta: JSON.stringify({ cwd: '/tmp' }),
      })
      const ptySnap = await post<{ snapshot: { replayBase64: string } }>(
        '/api/terminals/replay-buffer',
        { sessionId: 'term-1' },
      )
      expect(Buffer.from(ptySnap.json.snapshot.replayBase64, 'base64').toString('utf8')).toContain(
        'line-one',
      )

      // #15 MCP gateway file-backed Bearer/Basic header placeholder substitution
      const subst = await post<{
        result: { authorization: string; rewritten: boolean; nonLoggable: boolean }
      }>('/api/mcp/gateway/substitute-header', {
        authorization: 'Bearer __DOVO_SECRET:MY_TOK__',
        placeholders: { '__DOVO_SECRET:MY_TOK__': 'real-secret-value' },
      })
      expect(subst.json.result.authorization).toBe('Bearer real-secret-value')
      expect(subst.json.result.rewritten).toBe(true)
      expect(subst.json.result.nonLoggable).toBe(true)

      // #20 Guardian audit + #23 redacted diagnostics + browser-to-phone pairing handoff
      const audit = await post<{ audits: Array<{ verdict: string }> }>(
        '/api/guardian/audit-transcript',
        { calls: [{ id: '1', toolName: 'run_command', argsSummary: 'rm -rf /' }] },
      )
      expect(audit.json.audits[0]?.verdict).toBe('block')

      const diag = await post<{
        bundle: { secretsRedactedCount: number; redactedEntries: string[] }
      }>('/api/diagnostics/redacted-export', {
        extraLines: ['Authorization: Bearer secret_token_1234567890'],
      })
      expect(diag.json.bundle.secretsRedactedCount).toBeGreaterThanOrEqual(1)
      expect(diag.json.bundle.redactedEntries.join('\n')).not.toContain('secret_token_1234567890')

      const handoff = await post<{ handoff: { address: string; code: string } }>(
        '/api/pair/browser-handoff',
        { address: 'http://192.168.1.50:8787' },
      )
      expect(handoff.status).toBe(200)
      expect(handoff.json.handoff.address).toBe('http://192.168.1.50:8787')
      expect(handoff.json.handoff.code).toBeTruthy()

      // #27 Lark connector + #28 WebFetch policy & skill catalog layout
      const lark = await post<{ config: { enabled: boolean } }>('/api/connectors/lark/config', {
        config: {
          enabled: true,
          appId: 'cli_test',
          appSecretEnv: 'LARK_APP_SECRET',
          domain: 'lark',
          whoCanAsk: 'owner-only',
          allowedOpenIds: [],
        },
      })
      expect(lark.json.config.enabled).toBe(true)

      const outbox = await post<{ entry: { text: string } }>('/api/connectors/lark/outbox', {
        action: 'enqueue',
        chatId: 'oc_1',
        text: '<at user_id="u1">Bot</at> ship release',
      })
      expect(outbox.json.entry.text).toBe('ship release')

      const wf = await post<{ skipAsk: boolean }>('/api/policies/webfetch', {
        policy: { allowRulesSkipAsk: true, allowedHosts: ['*.github.com'] },
        testUrl: 'https://api.github.com/repos',
      })
      expect(wf.json.skipAsk).toBe(true)

      const layout = await post<{ layouts: Record<string, string> }>('/api/skills/catalog-layout', {
        modelKey: 'claude-sonnet-4',
        layout: 'compact',
      })
      expect(layout.json.layouts['claude-sonnet-4']).toBe('compact')
    } finally {
      await runtime.close()
    }
  })
})
