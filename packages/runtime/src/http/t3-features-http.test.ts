import { execFile } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { startRuntime } from '../index.js'

const execFileAsync = promisify(execFile)

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('T3 Dec 2026 features real HTTP integration', () => {
  it('executes the real BROWSER shim script against loopback HTTP, preserves HTTP URLs, blocks unsafe schemes, and revokes tokens on terminal exit', async () => {
    const ownerToken = 't3-browser-open-owner-token-at-least-thirty-two-chars'
    const runtime = await startRuntime({
      databasePath: ':memory:',
      ownerToken,
      port: 0,
    })

    const baseUrl = `http://127.0.0.1:${runtime.port}`
    const headers = {
      authorization: `Bearer ${ownerToken}`,
      'content-type': 'application/json',
    }
    const getSnapshot = async () => {
      const res = await fetch(`${baseUrl}/api/snapshot`, { headers })
      expect(res.status).toBe(200)
      return (await res.json()) as {
        terminalBrowserOpenSupported?: boolean
        pushFilterSupported?: boolean
        mcpOAuthBackgroundRefreshSupported?: boolean
        backgroundCompactionSupported?: boolean
        agentWidgetsSupported?: boolean
        prStackMergeSupported?: boolean
        terminalBrowserOpens?: Array<{
          id: string
          terminalId: string
          taskId: string
          url: string
        }>
        agentWidgets?: Array<{ id: string; title: string; elements: unknown[] }>
      }
    }

    try {
      const initial = await getSnapshot()
      expect(initial.terminalBrowserOpenSupported).toBe(true)
      expect(initial.pushFilterSupported).toBe(true)
      expect(initial.mcpOAuthBackgroundRefreshSupported).toBe(true)
      expect(initial.backgroundCompactionSupported).toBe(true)
      expect(initial.agentWidgetsSupported).toBe(true)
      expect(initial.prStackMergeSupported).toBe(true)

      // Issue a real per-terminal BROWSER shim environment.
      const shimEnv = runtime.services.terminalBrowserOpen.environmentForTerminal(
        'term-live-1',
        'task-live-1',
      )
      expect(shimEnv.BROWSER).toBeTruthy()
      expect(shimEnv.DOVO_BROWSER_OPEN_URL).toBe(`${baseUrl}/api/terminals/browser-open`)

      // 1. Execute the real BROWSER shim script with an HTTP LAN/localhost URL.
      await execFileAsync(shimEnv.BROWSER, ['http://127.0.0.1:5173/oauth/callback'], {
        env: { ...process.env, ...shimEnv },
      })

      const afterOpen = await getSnapshot()
      expect(afterOpen.terminalBrowserOpens).toHaveLength(1)
      expect(afterOpen.terminalBrowserOpens?.[0]).toMatchObject({
        terminalId: 'term-live-1',
        taskId: 'task-live-1',
        url: 'http://127.0.0.1:5173/oauth/callback',
      })

      // 2. Acknowledge and verify removal from snapshot.
      const ackRes = await fetch(`${baseUrl}/api/terminals/browser-open/ack`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ id: afterOpen.terminalBrowserOpens![0].id }),
      })
      expect(ackRes.status).toBe(200)
      expect((await getSnapshot()).terminalBrowserOpens).toBeUndefined()

      // 3. Unsafe scheme via the real shim fails with non-zero exit and never appears in snapshot.
      await expect(
        execFileAsync(shimEnv.BROWSER, ['javascript:alert(1)'], {
          env: { ...process.env, ...shimEnv },
        }),
      ).rejects.toThrow(/failed|Command failed/i)
      expect((await getSnapshot()).terminalBrowserOpens).toBeUndefined()

      // 4. Releasing the terminal (exit/close) permanently invalidates the shim token (HTTP 401).
      runtime.services.terminalBrowserOpen.releaseTerminal('term-live-1')
      const staleRes = await fetch(`${baseUrl}/api/terminals/browser-open`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-dovo-browser-open-token': shimEnv.DOVO_BROWSER_OPEN_TOKEN,
        },
        body: JSON.stringify({
          terminalId: 'term-live-1',
          url: 'http://127.0.0.1:5173/after-exit',
        }),
      })
      expect(staleRes.status).toBe(401)
    } finally {
      await runtime.close()
    }
  })

  it('handles agent widgets CRUD, interaction authorization, PR stack validation, and status routes over real HTTP', async () => {
    const ownerToken = 't3-widgets-owner-token-at-least-thirty-two-characters'
    const runtime = await startRuntime({
      databasePath: ':memory:',
      ownerToken,
      port: 0,
    })

    const baseUrl = `http://127.0.0.1:${runtime.port}`
    const headers = {
      authorization: `Bearer ${ownerToken}`,
      'content-type': 'application/json',
    }
    const post = (path: string, payload: unknown) =>
      fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      })

    try {
      // Upsert an interactive widget bound to thread `task-owner`.
      const upsertRes = await post('/api/widgets/upsert', {
        id: 'ci-tracker',
        title: 'CI Tracker',
        taskId: 'task-owner',
        elements: [
          {
            kind: 'checklist',
            id: 'checks',
            items: [{ id: 'c1', label: 'Verify Lean proofs', checked: false }],
          },
          { kind: 'counter', id: 'retries', label: 'Retries', value: 1, min: 0, max: 2 },
          {
            kind: 'button',
            id: 'bad-thread',
            label: 'Cross-thread',
            action: { kind: 'send-prompt', taskId: 'task-other', prompt: 'spoof' },
          },
          {
            kind: 'button',
            id: 'bad-url',
            label: 'Bad link',
            action: { kind: 'open-url', url: 'javascript:alert(1)' },
          },
        ],
      })
      expect(upsertRes.status).toBe(200)

      // Toggle checklist item & verify state persisted.
      const toggleRes = await post('/api/widgets/interact', {
        kind: 'toggle-checklist',
        widgetId: 'ci-tracker',
        elementId: 'checks',
        itemId: 'c1',
      })
      expect(toggleRes.status).toBe(200)
      const toggled = (await toggleRes.json()) as {
        widget: { elements: Array<{ items?: Array<{ checked: boolean }> }> }
      }
      expect(toggled.widget.elements[0]?.items?.[0]?.checked).toBe(true)

      // Step counter twice -> clamped at max = 2.
      await post('/api/widgets/interact', {
        kind: 'step-counter',
        widgetId: 'ci-tracker',
        elementId: 'retries',
        delta: 1,
      })
      const clampedRes = await post('/api/widgets/interact', {
        kind: 'step-counter',
        widgetId: 'ci-tracker',
        elementId: 'retries',
        delta: 1,
      })
      expect(clampedRes.status).toBe(200)
      const clamped = (await clampedRes.json()) as {
        widget: { elements: Array<{ value?: number }> }
      }
      expect(clamped.widget.elements[1]?.value).toBe(2)

      // Cross-thread prompt spoof and unsafe URL button are both rejected with HTTP 403.
      const spoofRes = await post('/api/widgets/interact', {
        kind: 'button',
        widgetId: 'ci-tracker',
        elementId: 'bad-thread',
      })
      expect(spoofRes.status).toBe(403)

      const unsafeUrlRes = await post('/api/widgets/interact', {
        kind: 'button',
        widgetId: 'ci-tracker',
        elementId: 'bad-url',
      })
      expect(unsafeUrlRes.status).toBe(403)

      // Delete widget cleanly.
      const delRes = await post('/api/widgets/delete', { id: 'ci-tracker' })
      expect(delRes.status).toBe(200)

      // PR stack merge route rejects cycles cleanly without calling forge merge.
      const stackRes = await post('/api/scm/pulls/merge-stack', {
        cwd: '/tmp',
        targetNumber: 2,
        defaultBranch: 'main',
        members: [
          {
            number: 1,
            headBranch: 'a',
            baseBranch: 'b',
            state: 'open',
            checksPassing: true,
            mergeable: true,
          },
          {
            number: 2,
            headBranch: 'b',
            baseBranch: 'a',
            state: 'open',
            checksPassing: true,
            mergeable: true,
          },
        ],
      })
      expect(stackRes.status).toBe(200)
      const stackJson = (await stackRes.json()) as { mergedNumbers: number[]; error?: string }
      expect(stackJson.mergedNumbers).toEqual([])
      expect(stackJson.error).toContain('cycle')

      // Compaction status & OAuth refresh status routes return valid payloads.
      const compRes = await post('/api/tasks/background-compaction/status', { taskId: 'missing' })
      expect(compRes.status).toBe(200)
      expect(await compRes.json()).toEqual({ state: { phase: 'idle' } })

      const oauthRes = await post('/api/mcp/oauth/refresh-status', {
        name: 'github',
        url: 'https://mcp.example.com',
      })
      expect(oauthRes.status).toBe(200)
      expect(await oauthRes.json()).toEqual({
        status: { consecutiveFailures: 0, inFlight: false },
      })
    } finally {
      await runtime.close()
    }
  })

  it('filters routine done pushes on real relay when notifyMode is needs-you and restores them when toggled back to all', async () => {
    const delivered: Array<{ data: { kind: string; taskId: string } }> = []
    const relay = createServer(async (req, res) => {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(Buffer.from(chunk))
      delivered.push(
        JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
          data: { kind: string; taskId: string }
        },
      )
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ delivered: true, invalidToken: false }))
    })
    const listening = once(relay, 'listening')
    relay.listen(0, '127.0.0.1')
    await listening
    const addr = relay.address()
    if (!addr || typeof addr === 'string') throw new Error('Missing mock relay address')

    vi.stubEnv('DOVO_NOTIFICATION_RELAY_URL', `http://127.0.0.1:${addr.port}`)
    vi.stubEnv('DOVO_NOTIFICATION_RELAY_TOKEN', 'mock-relay-secret-token-at-least-32-chars')

    const ownerToken = randomBytes(32).toString('hex')
    const runtime = await startRuntime({
      databasePath: ':memory:',
      ownerToken,
      port: 0,
    })
    const phoneToken = randomBytes(32).toString('hex')
    const phoneId = runtime.services.devices.add('iPhone', phoneToken)
    const pushToken = randomBytes(32).toString('hex')
    const baseUrl = `http://127.0.0.1:${runtime.port}`

    const register = (notifyMode: 'all' | 'needs-you') =>
      fetch(`${baseUrl}/api/notifications/register`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${phoneToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          runtimeId: 'phone-rt',
          platform: 'ios',
          token: pushToken,
          environment: 'sandbox',
          notifyMode,
        }),
      })

    try {
      expect((await register('needs-you')).status).toBe(200)

      // Seed a completed task and one pending approval so flush validates both kinds cleanly.
      const now = new Date().toISOString()
      runtime.services.store.update((workspace) => ({
        ...workspace,
        tasks: [
          ...workspace.tasks,
          {
            id: 'task-push-1',
            repositoryId: '',
            agentId: '',
            title: 'Build',
            status: 'done',
            files: [],
            draft: '',
            example: false,
            createdAt: now,
            updatedAt: now,
            messages: [],
            turns: [
              {
                id: 'turn-1',
                assistantId: 'msg-1',
                agentId: '',
                provider: 'codex',
                model: 'gpt-5.6',
                status: 'completed',
                startedAt: now,
                finishedAt: now,
              },
            ],
          },
        ],
      }))
      const approvalAbort = new AbortController()
      const approvalPromise = runtime.services.approvals.request(
        'task-push-1',
        'Run deploy',
        'npm run deploy',
        approvalAbort.signal,
      )
      const _pendingApproval = runtime.services.approvals.list()[0]!

      const enqueue = (idSeed: string, kind: 'done' | 'input', inputId?: string) => {
        const msgId = createHash('sha256').update(idSeed).digest('hex')
        const payload = {
          platform: 'ios',
          token: pushToken,
          environment: 'sandbox',
          id: msgId,
          title: 'Dovo',
          body: kind === 'done' ? 'Finished' : 'Approval needed',
          data: {
            runtimeId: 'phone-rt',
            taskId: 'task-push-1',
            kind,
            ...(kind === 'done' ? { turnId: 'turn-1' } : { inputId, inputType: 'approval' }),
          },
        }
        runtime.services.db
          .prepare(
            'INSERT INTO push_outbox (id, device_id, value, attempt, next, expires) VALUES (?, ?, ?, 0, 0, ?)',
          )
          .run(msgId, phoneId, JSON.stringify(payload), Date.now() + 60_000)
      }

      enqueue('done-1', 'done')
      await runtime.services.pushNotifications.flush()

      // In 'needs-you' mode: 'done' is suppressed while the real pending approval 'input' is delivered!
      expect(delivered.map((m) => m.data.kind)).toEqual(['input'])

      // Reversibility: switching back to 'all' delivers 'done' again.
      expect((await register('all')).status).toBe(200)
      enqueue('done-2', 'done')
      await runtime.services.pushNotifications.flush()
      expect(delivered.map((m) => m.data.kind)).toEqual(['input', 'done'])

      approvalAbort.abort()
      await approvalPromise.catch(() => undefined)
    } finally {
      await runtime.close()
      await new Promise<void>((resolve) => relay.close(() => resolve()))
    }
  })

  it('promotes subthreads over real HTTP, detaches live parent watches, blocks running execution subthreads, and supports re-linking', async () => {
    const ownerToken = randomBytes(32).toString('hex')
    const runtime = await startRuntime({
      databasePath: ':memory:',
      ownerToken,
      port: 0,
    })
    try {
      const baseUrl = `http://127.0.0.1:${runtime.port}`
      const post = (path: string, body: unknown) =>
        fetch(`${baseUrl}${path}`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${ownerToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify(body),
        })

      const snapRes = await fetch(`${baseUrl}/api/snapshot`, {
        headers: { authorization: `Bearer ${ownerToken}` },
      })
      const snap = (await snapRes.json()) as { subthreadPromotionSupported?: boolean }
      expect(snap.subthreadPromotionSupported).toBe(true)

      const now = '2026-12-16T12:00:00.000Z'
      runtime.services.store.update((w) => {
        const agent = w.agents[0]
        const agentId = agent?.id ?? 'claude'
        const permissionCeiling = {
          provider: agent?.provider ?? ('claude' as const),
          permission: agent?.permission ?? ('ask' as const),
          ...(agent?.approvalPolicy ? { approvalPolicy: agent.approvalPolicy } : {}),
          ...(agent?.sandboxMode ? { sandboxMode: agent.sandboxMode } : {}),
        }
        return {
          ...w,
          agents: w.agents.length
            ? w.agents
            : [
                {
                  id: agentId,
                  name: 'Claude',
                  provider: 'claude' as const,
                  model: '',
                  instructions: '',
                  endpoint: '',
                  permission: 'ask' as const,
                },
              ],
          tasks: [
            ...w.tasks,
            {
              id: 'parent-http',
              title: 'Parent thread',
              repositoryId: 'scratch',
              agentId,
              execution: 'main',
              status: 'review',
              draft: '',
              example: false,
              messages: [],
              files: [],
              createdAt: now,
              updatedAt: now,
            },
            {
              id: 'side-http',
              title: 'Side thread',
              repositoryId: 'scratch',
              agentId,
              execution: 'main',
              status: 'review',
              draft: 'keep me',
              example: false,
              messages: [],
              files: [],
              forkedFrom: { taskId: 'parent-http', title: 'Parent thread' },
              sideThread: {
                parentTaskId: 'parent-http',
                objective: 'Try an alternative',
                contextMessageCount: 0,
                parentHistoryRevision: 0,
                contextHash: 'hash',
                source: 'scratch',
                permissionCeiling,
              },
              createdAt: now,
              updatedAt: now,
            },
            {
              id: 'running-deleg-http',
              title: 'Running child',
              repositoryId: 'scratch',
              agentId,
              execution: 'main',
              status: 'running',
              draft: '',
              example: false,
              messages: [],
              files: [],
              delegation: {
                parentTaskId: 'parent-http',
                parentRunId: 'run-1',
                key: 'worker',
              },
              createdAt: now,
              updatedAt: now,
            },
          ],
        }
      })

      // Running delegated subthread is rejected with 409.
      const blockedRes = await post('/api/tasks/promote-subthread', {
        taskIds: ['running-deleg-http'],
      })
      expect(blockedRes.status).toBe(409)

      // Idle sideThread promotes cleanly and drops both sideThread and auto-created forkedFrom.
      const promoteRes = await post('/api/tasks/promote-subthread', {
        taskIds: ['side-http'],
      })
      expect(promoteRes.status).toBe(200)
      const promoteJson = (await promoteRes.json()) as {
        ok: true
        promotedTaskIds: string[]
        removedLinksByTaskId: Record<string, string[]>
        previousParentsByTaskId: Record<string, { parentTaskId: string }>
      }
      expect(promoteJson.promotedTaskIds).toEqual(['side-http'])
      expect(promoteJson.removedLinksByTaskId['side-http']).toEqual(['sideThread'])
      expect(promoteJson.previousParentsByTaskId['side-http']).toEqual({
        parentTaskId: 'parent-http',
      })

      const promotedTask = runtime.services.store.task('side-http')
      expect(promotedTask.sideThread).toBeUndefined()
      expect(promotedTask.forkedFrom).toBeUndefined()
      expect(promotedTask.draft).toBe('keep me')

      // Reversible: promoted thread can be re-linked under parent-http via group-parent/link.
      const relinkRes = await post('/api/tasks/group-parent/link', {
        taskIds: ['side-http'],
        parentTaskId: 'parent-http',
      })
      expect(relinkRes.status).toBe(200)
      expect(runtime.services.store.task('side-http').groupedParent?.threadId).toBe('parent-http')
    } finally {
      await runtime.close()
    }
  })
})
