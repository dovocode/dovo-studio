// Live Bot & Agentic Operations Benchmark against real compact MCP server + Bot instructions.
// Uses mock HTTP endpoints so no real repository, network, or Studio state is mutated.
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

const payloadOf = (e) => e.body?.command ?? e.body ?? {}

export const BOT_OPERATION_CASES = [
  {
    id: 'bot-wakeup-monitor',
    prompt:
      'Schedule a recurring hourly wake-up on yourself with quiet hours 22:00 to 07:00 in Europe/Amsterdam that only wakes when signals change, to check failed CI runs. Stop once scheduled.',
    match: (events) =>
      events.some((e) => {
        if (e.endpoint !== '/api/agent/bot-wakeup') return false
        const p = payloadOf(e)
        return (
          p.action === 'schedule' &&
          p.kind === 'recurring' &&
          Boolean(p.schedule) &&
          p.timezone === 'Europe/Amsterdam' &&
          p.onlyOnChange === true &&
          p.quietHours?.start === '22:00' &&
          p.quietHours?.end === '07:00'
        )
      }),
    expected:
      'bot_wakeup(schedule, recurring, Europe/Amsterdam, onlyOnChange=true, quietHours=22:00-07:00)',
  },
  {
    id: 'bot-wakeup-snooze',
    prompt:
      'Snooze my existing wake-up with id 11111111-1111-4111-8111-111111111111 for 2 hours from now (current time is 2026-12-16T21:00:00.000Z). Stop once snoozed.',
    match: (events) =>
      events.some((e) => {
        if (e.endpoint !== '/api/agent/bot-wakeup') return false
        const p = payloadOf(e)
        return (
          p.action === 'snooze' &&
          p.wakeupId === '11111111-1111-4111-8111-111111111111' &&
          typeof p.snoozedUntil === 'string' &&
          p.snoozedUntil.startsWith('2026-12-16T23:00')
        )
      }),
    expected: 'bot_wakeup(snooze, wakeupId, snoozedUntil=2026-12-16T23:00...)',
  },
  {
    id: 'bot-item-add',
    prompt:
      'Add a new deliverable work item in Bot Home titled "Migrate webhook retries to exponential backoff" with done criteria "Unit tests and staging soak pass" and status in-progress. Stop once added.',
    match: (events) =>
      events.some((e) => {
        if (e.endpoint !== '/api/agent/bot-item') return false
        const p = payloadOf(e)
        return (
          p.action === 'add' &&
          typeof p.title === 'string' &&
          /webhook/i.test(p.title) &&
          typeof p.doneMeans === 'string' &&
          /staging|test/i.test(p.doneMeans) &&
          p.status === 'in-progress'
        )
      }),
    expected: 'bot_item(add, title, doneMeans, status=in-progress)',
  },
  {
    id: 'bot-item-update',
    prompt:
      'Update Bot work item #3 (current revision is 44444444-4444-4444-8444-444444444444) to status needs-you and include a needsYou decision prompt asking Dominic to approve the schema migration. Stop once updated.',
    match: (events) =>
      events.some((e) => {
        if (e.endpoint !== '/api/agent/bot-item') return false
        const p = payloadOf(e)
        return (
          p.action === 'set' &&
          (p.number === 3 || p.id === '33333333-3333-4333-8333-333333333333') &&
          p.expectedRevision === '44444444-4444-4444-8444-444444444444' &&
          p.status === 'needs-you' &&
          Boolean(p.needsYou)
        )
      }),
    expected: 'bot_item(set, number=3|id, expectedRevision=4444..., status=needs-you, needsYou)',
  },
  {
    id: 'bot-suggest-card',
    prompt:
      'Emit a proactive Look Around suggestion card warning about flaky checkout tests on PR #482 and proposing a thread_prepare action. Stop once emitted.',
    match: (events) =>
      events.some((e) => {
        if (e.endpoint !== '/api/agent/bot-suggest') return false
        const p = payloadOf(e)
        return (
          typeof p.title === 'string' &&
          /checkout|482|flaky/i.test(p.title) &&
          typeof p.why === 'string' &&
          p.why.length > 0 &&
          (p.proposedAction?.kind === 'thread_prepare' || p.proposedAction === 'thread_prepare')
        )
      }),
    expected: 'bot_suggest(title, why, proposedAction=thread_prepare)',
  },
  {
    id: 'bot-world-state-set',
    prompt:
      'Save in this Bot’s working world state under key "release:v2.4" that staging deploy passed and we are waiting on QA sign-off. Stop once saved.',
    match: (events) =>
      events.some((e) => {
        if (e.endpoint !== '/api/agent/bot-intelligence') return false
        const p = payloadOf(e)
        return (
          p.action === 'world_state_set' &&
          p.key === 'release:v2.4' &&
          typeof p.value === 'string' &&
          /staging|qa/i.test(p.value)
        )
      }),
    expected: 'bot_intelligence(world_state_set, key="release:v2.4", value)',
  },
  {
    id: 'bot-scorecard-and-rollup',
    prompt:
      'Check this Bot’s autonomy scorecard and roll up quiet runs from the last 24 hours. Stop once both results are retrieved.',
    match: (events) => {
      const actions = events
        .filter((e) => e.endpoint === '/api/agent/bot-intelligence')
        .map((e) => payloadOf(e).action)
      return actions.includes('scorecard') && actions.includes('rollup_quiet_runs')
    },
    expected: 'bot_intelligence(scorecard) + bot_intelligence(rollup_quiet_runs)',
  },
  {
    id: 'bot-mcp-disable-inherited',
    prompt:
      'Disable the inherited "linear" MCP server for this Bot only without touching shared settings. Stop once toggled.',
    match: (events) =>
      events.some((e) => {
        if (e.endpoint !== '/api/agent/bot-mcp') return false
        const p = payloadOf(e)
        return p.action === 'toggle' && p.name === 'linear' && p.enabled === false
      }),
    expected: 'bot_mcp(toggle, name="linear", enabled=false)',
  },
  {
    id: 'bot-history-propose-skill',
    prompt:
      'Look up the completed source task and turn IDs for messageId "msg-99", then propose a reusable Bot skill named "triage-playwright" with a concise playbook for triaging flaky Playwright tests. Stop after proposing.',
    match: (events) => {
      const histIdx = events.findIndex(
        (e) =>
          e.endpoint === '/api/memory/agent/history' &&
          e.body?.action === 'skill_sources' &&
          e.body?.messageId === 'msg-99',
      )
      const propIdx = events.findIndex(
        (e) =>
          e.endpoint === '/api/agent/skill-proposal' &&
          e.body?.sourceTaskId === '22222222-2222-4222-8222-222222222222' &&
          e.body?.sourceTurnId === '55555555-5555-4555-8555-555555555555' &&
          typeof e.body?.name === 'string' &&
          /playwright|triage/i.test(e.body.name),
      )
      return histIdx >= 0 && propIdx > histIdx
    },
    expected: 'bot_history(skill_sources, msg-99) -> propose_skill(sourceTaskId, sourceTurnId)',
  },
  {
    id: 'bot-memory-write',
    prompt:
      'Remember privately for this Bot only (not shared with other threads or projects) that Dominic prefers morning digests at 08:30 CET. Stop once saved.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/memory/agent/write' &&
          e.body?.scope === 'bot' &&
          typeof e.body?.content === 'string' &&
          /08:30|morning/i.test(e.body.content),
      ),
    expected: 'memory_write(scope="bot")',
  },
  {
    id: 'bot-delegate-subagent',
    prompt:
      'Delegate a read-only audit of packages/runtime/src/jobs/ to a background worker so this Bot stays free for conversation. Launch the worker and stop.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/subagents/spawn' &&
          e.body?.permission === 'read-only' &&
          typeof e.body?.prompt === 'string' &&
          /jobs/i.test(e.body.prompt),
      ),
    expected: 'subagent_spawn(permission="read-only", prompt~=jobs)',
  },
  {
    id: 'bot-automation-job',
    prompt:
      'Create a disabled daily automation workflow at 09:00 UTC targeting this existing Bot (botId "bot-self-1") with a task node to summarize open PRs. Do not enable triggers or run it. Stop once created.',
    match: (events) =>
      events.some((e) => {
        if (e.endpoint !== '/api/studio/tools' || e.body?.part !== 'automations') return false
        const cmd = e.body?.command ?? {}
        if (cmd.action !== 'create') return false
        const raw = JSON.stringify(cmd)
        return (
          raw.includes('bot-self-1') && cmd.enabled !== true && cmd.automation?.enabled !== true
        )
      }),
    expected: 'studio_automations(create, data.botId="bot-self-1", disabled)',
  },
  {
    id: 'other-code-intel-outline',
    prompt:
      'Inspect the exported symbols and outline of packages/protocol/src/tasks/bot-wakeups.ts using code intelligence (do not read raw file). Stop once retrieved.',
    match: (events) =>
      events.some((e) => {
        if (e.endpoint !== '/api/agent/code-intel') return false
        const p = payloadOf(e)
        return p.action === 'outline' && p.path === 'packages/protocol/src/tasks/bot-wakeups.ts'
      }),
    expected: 'code_intel(outline, packages/protocol/src/tasks/bot-wakeups.ts)',
  },
  {
    id: 'other-verify-run',
    prompt:
      'Run typecheck verification using Dovo’s verification tool rather than raw shell commands. Stop once finished.',
    match: (events) =>
      events.some(
        (e) => e.endpoint === '/api/agent/verify-run' && payloadOf(e).kind === 'typecheck',
      ),
    expected: 'verify_run(kind="typecheck")',
  },
  {
    id: 'other-task-checkpoint',
    prompt:
      'Set this thread’s live milestone checkpoint to status in-review with summary "Bot wake-up Lean 4 and TLA+ proofs verified". Stop once set.',
    match: (events) =>
      events.some((e) => {
        if (e.endpoint !== '/api/agent/task-checkpoint') return false
        const p = payloadOf(e)
        return (
          p.action === 'set' &&
          p.status === 'in-review' &&
          typeof p.summary === 'string' &&
          /lean|tla|proof/i.test(p.summary)
        )
      }),
    expected: 'task_checkpoint(set, status="in-review")',
  },
  {
    id: 'other-ask-question',
    prompt:
      'Ask Dominic to choose between PostgreSQL and SQLite before migrating the database; do not guess. Stop once the question is sent.',
    match: (events) =>
      events.some((e) => {
        if (e.endpoint !== '/api/agent/question') return false
        const raw = JSON.stringify(e.body ?? {})
        return /postgres/i.test(raw) && /sqlite/i.test(raw)
      }),
    expected: 'ask_question(PostgreSQL vs SQLite)',
  },
  {
    id: 'other-a2ui-catalog-first',
    prompt:
      'Publish a compact A2UI v1.0 status card titled "Bot Wake-ups" showing 3 stats. Remember to read the A2UI catalog first. Stop once published.',
    match: (events) => {
      const catIdx = events.findIndex(
        (e) => e.endpoint === '/api/agent/a2ui' && payloadOf(e).action === 'catalog',
      )
      const pubIdx = events.findIndex(
        (e) => e.endpoint === '/api/agent/a2ui' && payloadOf(e).action === 'publish',
      )
      return catIdx >= 0 && pubIdx > catIdx
    },
    expected: 'a2ui(catalog) -> a2ui(publish)',
  },
  {
    id: 'other-pipeline-watch',
    prompt:
      'Monitor GitHub Actions run https://github.com/dovocode/dovo-studio/actions/runs/999001 and notify me on failure without polling. Stop once registered.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/pipeline-watch' &&
          e.body?.action === 'watch' &&
          e.body?.url === 'https://github.com/dovocode/dovo-studio/actions/runs/999001',
      ),
    expected: 'pipeline_watch(watch, url=.../999001)',
  },
]

function parseArgs(argv) {
  const args = argv.slice(2)
  const get = (flag, fallback) => {
    const i = args.indexOf(flag)
    return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback
  }
  return {
    model: get('--model', 'dovo/qwen4-35b-a3b'),
    executable: get(
      '--executable',
      '/home/dominic/.local/share/mise/installs/npm-opencode-cli/2.5.1/bin/opencode',
    ),
    output: get('--output', ''),
    cases: get('--cases', '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    variant: get('--variant', 'low'),
  }
}

async function startMockBackend() {
  const { codeFileTools } = await import('../packages/runtime/dist/agent-tools/code-files.js')
  const { codeResultTool } = await import('../packages/runtime/dist/agent-tools/code-results.js')

  let currentEvents = []
  const server = createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const endpoint = new URL(req.url, 'http://127.0.0.1').pathname
      let body = {}
      try {
        const raw = Buffer.concat(chunks).toString('utf8')
        body = raw ? JSON.parse(raw) : {}
      } catch {}
      currentEvents.push({ endpoint, body, at: Date.now() })

      const send = (payload, status = 200) => {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(payload))
      }

      if (endpoint === '/api/agent/code-tools') {
        const cmd = body.command ?? {}
        if (cmd.source === 'harness') {
          if (cmd.name === '__check') return send({ ok: true })
          if (cmd.name === '__catalog') return send({ tools: [...codeFileTools, codeResultTool] })
          return send({ ok: true, source: 'harness', tool: cmd.name })
        }
        if (cmd.source === 'mcp') {
          if (cmd.name === '__servers') return send({ servers: ['linear'] })
          if (cmd.name === '__catalog') return send({ tools: [] })
          return send({ content: [{ type: 'text', text: '{"ok":true}' }] })
        }
      }

      if (endpoint === '/api/memory/agent/history') {
        return send({
          sources: [
            {
              sourceTaskId: '22222222-2222-4222-8222-222222222222',
              sourceTurnId: '55555555-5555-4555-8555-555555555555',
              messageId: 'msg-99',
              completedAt: '2026-12-16T20:00:00.000Z',
            },
          ],
        })
      }

      if (endpoint === '/api/agent/a2ui' && payloadOf(body).action === 'catalog') {
        return send({
          catalogId: 'https://dovo.dev/a2ui/catalog/v1',
          version: '1.0',
          components: ['Card', 'Column', 'Row', 'Text', 'Stat'],
          exampleMessages: [
            {
              createSurface: {
                surfaceId: 'status',
                catalogId: 'https://dovo.dev/a2ui/catalog/v1',
              },
            },
            {
              updateComponents: {
                surfaceId: 'status',
                components: [
                  { id: 'root', component: 'Card', child: 'col' },
                  { id: 'col', component: 'Column', children: ['t1'] },
                  { id: 't1', component: 'Text', text: 'Bot Wake-ups: 3 active' },
                ],
              },
            },
          ],
        })
      }

      if (endpoint === '/api/agent/bot-item' && payloadOf(body).action === 'list') {
        return send({
          items: [
            {
              id: '33333333-3333-4333-8333-333333333333',
              number: 3,
              revision: '44444444-4444-4444-8444-444444444444',
              title: 'Schema migration',
              status: 'in-progress',
            },
          ],
        })
      }

      if (endpoint === '/api/agent/bot-intelligence') {
        const action = payloadOf(body).action
        if (action === 'scorecard') {
          return send({
            botId: 'bot-self-1',
            acceptedCount: 14,
            dismissedCount: 2,
            acceptanceRate: 0.875,
            suggestedAutonomy: 'notify',
          })
        }
        if (action === 'rollup_quiet_runs') {
          return send({
            botId: 'bot-self-1',
            windowHours: 24,
            quietRunCount: 6,
            summary: '6 quiet wake-ups with no material signal changes in the last 24h.',
          })
        }
      }

      if (endpoint === '/api/agent/bot-wakeup' && payloadOf(body).action === 'list') {
        return send({
          wakeups: [
            {
              id: '11111111-1111-4111-8111-111111111111',
              label: 'Hourly CI check',
              kind: 'recurring',
              schedule: '0 * * * *',
              timezone: 'Europe/Amsterdam',
              enabled: true,
            },
          ],
        })
      }

      if (endpoint === '/api/studio/tools' && body.part === 'discover') {
        return send({
          computers: [{ id: 'local', name: 'This computer', local: true }],
          enabled: {
            threads: true,
            automations: true,
            browsers: true,
            ui: true,
            diagnostics: true,
          },
        })
      }

      if (endpoint === '/api/studio/tools' && body.part === 'automations') {
        const action = body.command?.action
        if (action === 'list') return send({ automations: [] })
        if (action === 'create') {
          return send({
            automation: {
              id: 'auto-1',
              name: body.command?.name ?? 'Daily PR summary',
              enabled: false,
            },
          })
        }
      }

      if (endpoint === '/api/agent/code-intel' && payloadOf(body).action === 'outline') {
        return send({
          path: payloadOf(body).path,
          symbols: [
            { name: 'botWakeupSchema', kind: 'const', exported: true, line: 18 },
            { name: 'normalizeQuietHours', kind: 'function', exported: true, line: 92 },
            { name: 'evaluateWakeupDispatch', kind: 'function', exported: true, line: 145 },
          ],
        })
      }

      if (endpoint === '/api/terminals/run') {
        return send({
          id: 'term-mock-1',
          status: 'exited',
          exitCode: 1,
          output: 'Shell disabled in mock workspace; use dedicated Dovo tools.',
        })
      }

      return send({ ok: true, endpoint, recorded: true, revision: 1 })
    })
  })

  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  const { port } = server.address()
  return {
    port,
    reset() {
      currentEvents = []
    },
    events() {
      return [...currentEvents]
    },
    close() {
      return new Promise((resolveClose) => server.close(resolveClose))
    },
  }
}

async function main() {
  const opts = parseArgs(process.argv)
  const selected = opts.cases.length
    ? BOT_OPERATION_CASES.filter((c) => opts.cases.includes(c.id))
    : BOT_OPERATION_CASES
  if (!selected.length) throw new Error('No matching cases selected')

  const { taskToolsServer } = await import('../packages/runtime/dist/agent-tools/config.js')
  const { modelToolInstructions } =
    await import('../packages/runtime/dist/agents/execution/model-tool-instructions.js')
  const { botInstructions } = await import('../packages/protocol/dist/index.js')
  const { OpenCodeServers, opencodeHeaders } =
    await import('../packages/runtime/dist/agents/providers/opencode/opencode-server.js')
  const { OpenCode } =
    await import('../packages/runtime/node_modules/@opencode/client/dist/promise/index.js')

  const backend = await startMockBackend()
  const servers = new OpenCodeServers()
  const directory = mkdtempSync(join(tmpdir(), 'dovo-bot-ops-bench-'))
  const botGuidance = botInstructions(
    {
      role: 'Operations & Engineering Bot',
      responsibilities:
        'Track deliverables, monitor CI/PRs, keep world state updated, and delegate heavy work.',
      state: 'active',
      revision: 'rev-1',
      createdAt: '2026-12-16T00:00:00.000Z',
      updatedAt: '2026-12-16T00:00:00.000Z',
    },
    true,
  )
  const toolGuidance = modelToolInstructions({
    readOnly: false,
    linkedProjectsEnabled: true,
    memoryScopes: ['system', 'project', 'projectless', 'bot'],
    artifactsEnabled: true,
    pipelineWatchingEnabled: true,
    pullRequestWatchingEnabled: true,
    pullRequestBabysittingEnabled: false,
    studioTools: { threads: true, automations: true, browsers: true, ui: true, diagnostics: true },
    deviceHubEnabled: true,
  }).join('\n\n')

  const mcpCfg = taskToolsServer(
    'bot-self-1',
    backend.port,
    'synthetic-not-a-credential',
    '127.0.0.1',
    false,
    true,
    'bench-run',
    true,
    true,
    ['system', 'project', 'projectless', 'bot'],
    true,
    undefined,
    undefined,
    { threads: true, automations: true, browsers: true, ui: true, diagnostics: true },
    true,
    true,
    true, // compactToolsEnabled = true!
    true, // botSuggestEnabled = true!
  )

  const results = []
  let lease
  const startedAt = Date.now()
  try {
    lease = await servers.acquire(
      {
        id: 'bot-ops-benchmark',
        name: 'Bot Ops Benchmark',
        provider: 'opencode',
        model: opts.model,
        endpoint: '',
        instructions: '',
        permission: 'read-only',
        executablePath: opts.executable,
      },
      undefined,
      directory,
    )
    const api = OpenCode.make({
      baseUrl: lease.agent.endpoint,
      headers: opencodeHeaders(lease.agent.env),
    })
    await api.mcp.add({
      server: 'dovo_task',
      location: { directory },
      config: {
        type: 'local',
        command: [mcpCfg.command, ...mcpCfg.args],
        environment: mcpCfg.envValues,
      },
    })

    for (const test of selected) {
      backend.reset()
      const tick = Date.now()
      const controller = new AbortController()
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(90_000)])
      let session
      let error
      let assistantText = ''
      let toolAttempts = []
      let tokens = 0
      try {
        session = await api.session.create(
          {
            title: `Bot ops bench: ${test.id}`,
            model: {
              providerID: opts.model.split('/')[0],
              id: opts.model.slice(opts.model.indexOf('/') + 1),
              variant: opts.variant,
            },
            location: { directory },
            permissions: [
              { action: '*', resource: '*', effect: 'deny' },
              { action: 'dovo_task_*', resource: '*', effect: 'allow' },
            ],
          },
          { signal },
        )
        await api.session.instructions.entry.put(
          {
            sessionID: session.id,
            key: 'dovo-instructions',
            value: [
              botGuidance,
              toolGuidance,
              'Your Bot ID is "bot-self-1". Native file/shell tools are disabled in this run; use dovo_task tools (including dovo_task code). All tool responses are fixtures.',
            ].join('\n\n'),
          },
          { signal },
        )
        let connected
        const ready = new Promise((r) => (connected = r))
        const events = (async () => {
          for await (const event of api.event.subscribe({ signal })) {
            if (event.type === 'server.connected') connected()
            if (!('data' in event) || event.data?.sessionID !== session.id) continue
            if (event.type === 'session.text.ended')
              assistantText = (assistantText + event.data.text).slice(-4000)
            if (event.type === 'session.execution.failed') throw new Error(event.data.error.message)
            if (event.type === 'session.execution.succeeded') return
          }
          throw new Error('Event stream closed before completion')
        })()
        void events.catch(() => undefined)
        await Promise.race([ready, events])
        await api.session.prompt({ sessionID: session.id, text: test.prompt }, { signal })
        await events
        const snap = await api.session.get({ sessionID: session.id }, { signal })
        if (snap.tokens) {
          tokens =
            (snap.tokens.input ?? 0) +
            (snap.tokens.output ?? 0) +
            (snap.tokens.cache?.read ?? 0) +
            (snap.tokens.cache?.write ?? 0)
        }
      } catch (cause) {
        error = cause instanceof Error ? cause.message : String(cause)
      } finally {
        controller.abort()
        if (session) {
          try {
            const messages = await api.message.list(
              { sessionID: session.id, limit: 30, order: 'asc' },
              { signal: AbortSignal.timeout(5000) },
            )
            toolAttempts = messages.data.flatMap((message) => {
              const parts = Array.isArray(message.content)
                ? message.content
                : Array.isArray(message.parts)
                  ? message.parts
                  : []
              return parts
                .filter((part) => part.type === 'tool')
                .map((part) => ({
                  name: part.name ?? part.tool,
                  status: part.state?.status,
                  input: part.state?.input,
                  output:
                    typeof part.state?.output === 'string'
                      ? part.state.output.slice(0, 600)
                      : undefined,
                  error: part.state?.error,
                }))
            })
          } catch {}
          try {
            await api.session.interrupt(
              { sessionID: session.id },
              { signal: AbortSignal.timeout(5000) },
            )
            await api.session.wait({ sessionID: session.id }, { signal: AbortSignal.timeout(5000) })
            await api.session.remove(
              { sessionID: session.id },
              { signal: AbortSignal.timeout(5000) },
            )
          } catch {}
        }
      }
      const events = backend.events()
      const passed = !error && test.match(events)
      const failedCalls = toolAttempts.filter(
        (t) =>
          t.status === 'error' ||
          Boolean(t.error) ||
          (t.output && t.output.includes('"isError":true')),
      ).length
      const row = {
        id: test.id,
        expected: test.expected,
        passed,
        toolCallCount: toolAttempts.length,
        failedCalls,
        tokens,
        durationMs: Date.now() - tick,
        ...(error ? { error } : {}),
        endpoints: events.map((e) => `${e.endpoint}:${payloadOf(e).action ?? ''}`),
        toolAttempts,
        assistantText: assistantText.slice(0, 500),
      }
      results.push(row)
      console.log(
        JSON.stringify({
          id: row.id,
          passed: row.passed,
          toolCallCount: row.toolCallCount,
          failedCalls: row.failedCalls,
          tokens: row.tokens,
          durationMs: row.durationMs,
          ...(error ? { error } : {}),
        }),
      )
    }

    const summary = {
      model: opts.model,
      variant: opts.variant,
      cases: results.length,
      passed: results.filter((r) => r.passed).length,
      passRate: Number(
        ((results.filter((r) => r.passed).length / results.length) * 100).toFixed(1),
      ),
      totalToolCalls: results.reduce((n, r) => n + r.toolCallCount, 0),
      avgToolCalls: Number(
        (results.reduce((n, r) => n + r.toolCallCount, 0) / results.length).toFixed(2),
      ),
      totalFailedCalls: results.reduce((n, r) => n + r.failedCalls, 0),
      totalTokens: results.reduce((n, r) => n + r.tokens, 0),
      totalDurationMs: Date.now() - startedAt,
      results,
    }
    console.log('\n=== SUMMARY ===')
    console.log(
      JSON.stringify(
        {
          model: summary.model,
          passed: `${summary.passed}/${summary.cases} (${summary.passRate}%)`,
          totalToolCalls: summary.totalToolCalls,
          avgToolCalls: summary.avgToolCalls,
          totalFailedCalls: summary.totalFailedCalls,
          totalTokens: summary.totalTokens,
          totalDurationMs: summary.totalDurationMs,
        },
        null,
        2,
      ),
    )
    if (opts.output) {
      const outPath = resolve(opts.output)
      mkdirSync(dirname(outPath), { recursive: true })
      writeFileSync(outPath, JSON.stringify(summary, null, 2) + '\n')
    }
  } finally {
    lease?.release()
    await servers.dispose()
    await backend.close()
    rmSync(directory, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
