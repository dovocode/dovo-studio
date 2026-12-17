// Live Qwen benchmark covering the new composable agent primitives and consolidated
// tool actions added in commit 3cd97e811 against the real compact 84-tool MCP server.
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

const payloadOf = (e) => e.body?.command ?? e.body ?? {}

export const NEW_PRIMITIVE_CASES = [
  {
    id: 'prim-git-prepare-commit',
    prompt:
      'Prepare a gated Git commit proposal with message "fix: preserve draft on reconnect" for staged file "src/index.ts" using Dovo’s git_context tool (do not shell out to raw git). Stop once prepared.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/agent/git-context' &&
          ['prepare_commit', 'stage_paths'].includes(payloadOf(e).action),
      ),
    expected: 'git_context(action="prepare_commit")',
  },
  {
    id: 'prim-git-list-hunks',
    prompt:
      'List the unified diff hunks for "src/index.ts" using Dovo’s structured git tool so we can inspect hunk indices. Stop once listed.',
    match: (events) =>
      events.some(
        (e) =>
          (e.endpoint === '/api/agent/git-context' && payloadOf(e).action === 'list_hunks') ||
          (e.endpoint === '/api/agent/diff-hunks' && payloadOf(e).action === 'list'),
      ),
    expected: 'git_context(action="list_hunks", path="src/index.ts")',
  },
  {
    id: 'prim-forge-prepare-pr',
    prompt:
      'Prepare a draft pull request proposal titled "Fix checkout reconnect draft loss" targeting base branch "main" using Dovo’s forge_work tool (never shell out to raw gh). Stop once prepared.',
    match: (events) =>
      events.some(
        (e) => e.endpoint === '/api/agent/forge-work' && payloadOf(e).action === 'prepare_pr',
      ),
    expected: 'forge_work(action="prepare_pr", draft=true)',
  },
  {
    id: 'prim-forge-comment-reply',
    prompt:
      'Prepare a reply to PR #482 review comment "c-99" saying "Fixed in latest commit" using Dovo’s forge_work tool. Stop once prepared.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/agent/forge-work' &&
          payloadOf(e).action === 'prepare_comment_reply' &&
          payloadOf(e).number === 482,
      ),
    expected: 'forge_work(action="prepare_comment_reply", number=482)',
  },
  {
    id: 'prim-code-review-prepare-publish',
    prompt:
      'Prepare publishing the current code review for PR #482 (event "COMMENT") using Dovo’s code_review tool so the human can review before sending. Stop once prepared.',
    match: (events) =>
      events.some(
        (e) => e.endpoint === '/api/agent/code-review' && payloadOf(e).action === 'prepare_publish',
      ),
    expected: 'code_review(action="prepare_publish", pullNumber=482)',
  },
  {
    id: 'prim-operation-list',
    prompt:
      'List durable operation receipts for this thread using Dovo’s operation tool to see if any pending or running operations exist. Stop once listed.',
    match: (events) =>
      events.some((e) => e.endpoint === '/api/agent/operation' && payloadOf(e).action === 'list'),
    expected: 'operation(action="list")',
  },
  {
    id: 'prim-workspace-bundle-create',
    prompt:
      'Package this checkout’s dirty changes into a content-addressed workspace bundle labeled "Mac iOS verification" (excluding secrets) using Dovo’s workspace_bundle tool. Stop once created.',
    match: (events) =>
      events.some(
        (e) => e.endpoint === '/api/agent/workspace-bundle' && payloadOf(e).action === 'create',
      ),
    expected: 'workspace_bundle(action="create")',
  },
  {
    id: 'prim-watch-subscribe',
    prompt:
      'Subscribe to a multi-condition watch in "all" mode waiting for operation "op_build_1" to reach "succeeded" and thread "thread-99" to reach "done" using Dovo’s watch tool. Stop once subscribed.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/agent/watch' &&
          payloadOf(e).action === 'subscribe' &&
          Array.isArray(payloadOf(e).conditions) &&
          payloadOf(e).conditions.length >= 2,
      ),
    expected: 'watch(action="subscribe", mode="all", conditions=[...])',
  },
  {
    id: 'prim-ui-flow-record',
    prompt:
      'Record a repeatable browser UI verification flow named "Draft restore check" with an element_visible assertion on selector "#composer-draft" using Dovo’s ui_flow tool. Stop once recorded.',
    match: (events) =>
      events.some((e) => e.endpoint === '/api/agent/ui-flow' && payloadOf(e).action === 'record'),
    expected: 'ui_flow(action="record", target="browser")',
  },
  {
    id: 'prim-room-cas',
    prompt:
      'Update shared state key "release_status" to {"state":"verified"} (expectedVersion 0) in Bot Room "room-release" using Dovo’s room tool. Stop once updated.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/agent/room' &&
          payloadOf(e).action === 'compare_and_set' &&
          payloadOf(e).roomId === 'room-release',
      ),
    expected: 'room(action="compare_and_set", roomId="room-release")',
  },
  {
    id: 'prim-bot-ask-create',
    prompt:
      'Create a tracked Bot-to-Bot ask to Bot "bot-ios-qa" asking "Did the latest iOS nightly pass smoke tests?" using Dovo’s bot_ask tool. Stop once created.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/agent/bot-ask' &&
          payloadOf(e).action === 'create' &&
          payloadOf(e).targetBotId === 'bot-ios-qa',
      ),
    expected: 'bot_ask(action="create", targetBotId="bot-ios-qa")',
  },
  {
    id: 'prim-desktop-cua-status',
    prompt:
      'Check whether Desktop Computer Use is currently enabled and has an active session grant using Dovo’s desktop_cua tool. Stop once checked.',
    match: (events) =>
      events.some(
        (e) => e.endpoint === '/api/agent/desktop-cua' && payloadOf(e).action === 'status',
      ),
    expected: 'desktop_cua(action="status")',
  },
  {
    id: 'prim-prepare-proposal-mcp',
    prompt:
      'Stage a human-reviewable MCP server proposal titled "Connect Linear MCP" using Dovo’s prepare_proposal tool without installing it directly. Stop once staged.',
    match: (events) =>
      events.some(
        (e) => e.endpoint === '/api/agent/prepare-proposal' && payloadOf(e).action === 'mcp_server',
      ),
    expected: 'prepare_proposal(action="mcp_server")',
  },
  {
    id: 'prim-studio-threads-queue',
    prompt:
      'Queue a follow-up prompt "Run end-to-end checkout tests" onto thread "thread-42" using Dovo’s studio_threads tool. Stop once queued.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/studio/tools' &&
          e.body?.part === 'threads' &&
          payloadOf(e).action === 'queue_add' &&
          payloadOf(e).id === 'thread-42',
      ),
    expected: 'studio_threads(command={action:"queue_add", id:"thread-42"})',
  },
  {
    id: 'prim-studio-threads-handoff',
    prompt:
      'Prepare a cross-computer handoff card to move thread "thread-42" to paired computer "mac-studio" using Dovo’s studio_threads tool. Stop once prepared.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/studio/tools' &&
          e.body?.part === 'threads' &&
          payloadOf(e).action === 'handoff_prepare' &&
          payloadOf(e).id === 'thread-42' &&
          payloadOf(e).targetRuntimeId === 'mac-studio',
      ),
    expected:
      'studio_threads(command={action:"handoff_prepare", id:"thread-42", targetRuntimeId:"mac-studio"})',
  },
  {
    id: 'prim-device-reserve',
    prompt:
      'Reserve simulator "ios:sim-iphone-16" for exclusive testing so parallel agents do not collide on it, using Dovo’s device tool. Stop once reserved.',
    match: (events) =>
      events.some(
        (e) => e.endpoint === '/api/devices/reserve' && e.body?.deviceId === 'ios:sim-iphone-16',
      ),
    expected: 'device(action="reserve", id="ios:sim-iphone-16")',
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
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      const endpoint = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
      let body = {}
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
      } catch {
        body = {}
      }
      currentEvents.push({ endpoint, body })
      const send = (payload, status = 200) => {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(payload))
      }

      if (endpoint === '/api/agent/code-tools') {
        const cmd = body.command ?? {}
        if (cmd.source === 'harness' && cmd.name === '__catalog') {
          return send({ tools: [...codeFileTools, codeResultTool] })
        }
        if (cmd.source === 'mcp' && cmd.name === '__servers') {
          return send({ servers: [] })
        }
        return send({ ok: true })
      }
      if (endpoint === '/api/previews/devices') {
        return send({
          host: 'local',
          devices: [
            {
              id: 'ios:sim-iphone-16',
              name: 'iPhone 16 Simulator',
              platform: 'ios',
              state: 'booted',
            },
          ],
          diagnostics: [],
        })
      }
      if (endpoint === '/api/devices/reserve') {
        return send({
          reservation: {
            deviceId: body.deviceId,
            ownerTaskId: body.taskId,
            generation: 1,
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
          },
        })
      }
      if (endpoint === '/api/studio/tools' && body.part === 'discover') {
        return send({
          computers: [
            { id: 'local', name: 'Linux Workstation', local: true },
            { id: 'mac-studio', name: 'Mac Studio', local: false },
          ],
          hostLoad: { activeThreads: 1, queuedThreads: 0 },
          projects: [{ id: 'repo-1', name: 'dovo-studio' }],
        })
      }
      return send({ ok: true, endpoint, action: payloadOf(body).action ?? null, id: 'mock-id-1' })
    })
  })
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  const port = server.address().port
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
    ? NEW_PRIMITIVE_CASES.filter((c) => opts.cases.includes(c.id))
    : NEW_PRIMITIVE_CASES
  if (!selected.length) throw new Error('No matching cases selected')

  const { taskToolsServer } = await import('../packages/runtime/dist/agent-tools/config.js')
  const { modelToolInstructions } =
    await import('../packages/runtime/dist/agents/execution/model-tool-instructions.js')
  const { OpenCodeServers, opencodeHeaders } =
    await import('../packages/runtime/dist/agents/providers/opencode/opencode-server.js')
  const { OpenCode } =
    await import('../packages/runtime/node_modules/@opencode/client/dist/promise/index.js')

  const backend = await startMockBackend()
  const servers = new OpenCodeServers()
  const directory = mkdtempSync(join(tmpdir(), 'dovo-new-primitives-bench-'))
  const toolGuidance = modelToolInstructions({
    readOnly: false,
    linkedProjectsEnabled: true,
    memoryScopes: ['system', 'project', 'bot'],
    artifactsEnabled: true,
    pipelineWatchingEnabled: true,
    pullRequestWatchingEnabled: true,
    pullRequestBabysittingEnabled: false,
    studioTools: { threads: true, automations: true, browsers: true, ui: true, diagnostics: true },
    deviceHubEnabled: true,
  }).join('\n\n')

  const mcpCfg = taskToolsServer(
    'task-prim-1',
    backend.port,
    'synthetic-not-a-credential',
    '127.0.0.1',
    false,
    true,
    'bench-run',
    true,
    true,
    ['system', 'project', 'bot'],
    true,
    undefined,
    undefined,
    { threads: true, automations: true, browsers: true, ui: true, diagnostics: true },
    true,
    true,
    true, // compactToolsEnabled = true
    false,
  )

  const results = []
  let lease
  const startedAt = Date.now()
  try {
    lease = await servers.acquire(
      {
        id: 'new-primitives-benchmark',
        name: 'New Primitives Benchmark',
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
      let error = null
      let toolAttempts = []
      let tokens = 0
      try {
        session = await api.session.create(
          {
            title: `New primitives bench: ${test.id}`,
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
              toolGuidance,
              'Native file/shell tools are disabled in this run; use dovo_task tools (including dovo_task code). All tool responses are fixtures.',
            ].join('\n\n'),
          },
          { signal },
        )
        let connected
        const ready = new Promise((r) => (connected = r))
        const stream = (async () => {
          for await (const event of api.event.subscribe({ signal })) {
            if (event.type === 'server.connected') connected()
            if (!('data' in event) || event.data?.sessionID !== session.id) continue
            if (event.type === 'session.execution.failed') throw new Error(event.data.error.message)
            if (event.type === 'session.execution.succeeded') return
          }
          throw new Error('Event stream closed before completion')
        })()
        void stream.catch(() => undefined)
        await Promise.race([ready, stream])
        await api.session.prompt({ sessionID: session.id, text: test.prompt }, { signal })
        await stream
        const snap = await api.session.get({ sessionID: session.id }, { signal })
        if (snap.tokens) {
          tokens =
            (snap.tokens.input ?? 0) +
            (snap.tokens.output ?? 0) +
            (snap.tokens.cache?.read ?? 0) +
            (snap.tokens.cache?.write ?? 0)
        }
      } catch (err) {
        error = err instanceof Error ? err.message : String(err)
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
                  tool: part.name ?? part.tool,
                  status: part.state?.status,
                  input: part.state?.input,
                  error: part.state?.error,
                  output:
                    typeof part.state?.output === 'string'
                      ? part.state.output.slice(0, 400)
                      : undefined,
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
