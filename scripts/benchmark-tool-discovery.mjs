// Live Agent Tool Discovery Benchmark against real compact MCP server + code mode.
// Uses mock HTTP endpoints so no real repository, network, or Studio state is mutated.
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

const MOCK_MCP_CATALOGS = {
  linear: [
    {
      name: 'search_issues',
      description: 'Search Linear issues by query string, team, assignee, or state.',
      inputSchema: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Search text to match issue title or description.',
          },
          team: { type: 'string', description: 'Optional Linear team key.' },
          limit: { type: 'integer', minimum: 1, maximum: 50 },
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
    {
      name: 'create_issue',
      description: 'Create a new Linear issue in a team.',
      inputSchema: {
        type: 'object',
        properties: {
          team: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
        },
        required: ['team', 'title'],
        additionalProperties: false,
      },
    },
    {
      name: 'list_cycles',
      description: 'List active and upcoming Linear sprint cycles.',
      inputSchema: {
        type: 'object',
        properties: { team: { type: 'string' } },
        additionalProperties: false,
      },
    },
  ],
  sentry: [
    {
      name: 'list_issues',
      description: 'List unresolved production exceptions and error groups in a Sentry project.',
      inputSchema: {
        type: 'object',
        properties: {
          project: { type: 'string', description: 'Sentry project slug.' },
          status: { type: 'string', enum: ['unresolved', 'resolved', 'ignored'] },
          limit: { type: 'integer', minimum: 1, maximum: 50 },
        },
        required: ['project'],
        additionalProperties: false,
      },
    },
    {
      name: 'get_issue_events',
      description: 'Fetch stack traces and breadcrumbs for a specific Sentry issue ID.',
      inputSchema: {
        type: 'object',
        properties: { issueId: { type: 'string' } },
        required: ['issueId'],
        additionalProperties: false,
      },
    },
  ],
  figma: [
    {
      name: 'get_file_nodes',
      description: 'Read design tokens, layers, and node geometry from a Figma file.',
      inputSchema: {
        type: 'object',
        properties: {
          fileKey: { type: 'string' },
          nodeIds: { type: 'array', items: { type: 'string' } },
        },
        required: ['fileKey'],
        additionalProperties: false,
      },
    },
  ],
}

const payloadOf = (e) => e.body?.command ?? e.body ?? {}

export const DISCOVERY_CASES = [
  {
    id: 'worktree-list',
    prompt:
      'List all Git worktrees for this repository using Dovo tools. Stop after getting the result.',
    match: (events) =>
      events.some(
        (e) => e.endpoint === '/api/agent/worktree-ops' && payloadOf(e).action === 'list_worktrees',
      ),
    expected: 'worktree_ops(action="list_worktrees")',
  },
  {
    id: 'pr-summary',
    prompt:
      'Get a compact summary of the current pull request and its diff stats using Dovo tools. Stop after getting the result.',
    match: (events) =>
      events.some(
        (e) => e.endpoint === '/api/agent/forge-work' && payloadOf(e).action === 'pr_summary',
      ),
    expected: 'forge_work(action="pr_summary")',
  },
  {
    id: 'review-findings',
    prompt:
      'List open native Dovo code review findings for this repository. Stop after getting the result.',
    match: (events) =>
      events.some(
        (e) => e.endpoint === '/api/agent/code-review' && payloadOf(e).action === 'list_findings',
      ),
    expected: 'code_review(action="list_findings")',
  },
  {
    id: 'spreadsheet-sheets',
    prompt:
      'Inspect the sheet names inside the spreadsheet file reports/q4-budget.xlsx using Dovo tools. Stop after getting the result.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/agent/doc-extract' &&
          payloadOf(e).action === 'spreadsheet_sheets' &&
          payloadOf(e).path === 'reports/q4-budget.xlsx',
      ),
    expected: 'doc_extract(action="spreadsheet_sheets", path="reports/q4-budget.xlsx")',
  },
  {
    id: 'checkpoint-rewind-list',
    prompt:
      'List available workspace checkpoints so I can see what we can rewind to. Stop after getting the result.',
    match: (events) =>
      events.some(
        (e) => e.endpoint === '/api/agent/checkpoint-rewind' && payloadOf(e).action === 'list',
      ),
    expected: 'checkpoint_rewind(action="list")',
  },
  {
    id: 'visual-diff',
    prompt:
      'Compare screenshot files before.png and after.png inside this checkout to check visual differences. Stop after getting the result.',
    match: (events) =>
      events.some(
        (e) =>
          (e.endpoint === '/api/agent/visual-diff' &&
            payloadOf(e).beforePath === 'before.png' &&
            payloadOf(e).afterPath === 'after.png') ||
          (e.endpoint === '/api/agent/workspace-intel' &&
            payloadOf(e).action === 'visual_diff' &&
            payloadOf(e).beforePath === 'before.png' &&
            payloadOf(e).afterPath === 'after.png'),
      ),
    expected: 'visual_diff / workspace_intel(visual_diff)',
  },
  {
    id: 'dev-servers-list',
    prompt:
      'Check which local dev servers are currently running for this thread using Dovo tools. Stop after getting the result.',
    match: (events) =>
      events.some((e) => e.endpoint === '/api/agent/dev-servers' && payloadOf(e).action === 'list'),
    expected: 'dev_servers(action="list")',
  },
  {
    id: 'thread-spend',
    prompt:
      'Check how many tokens and how much spend this thread has used so far using Dovo tools. Stop after getting the result.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/agent/usage-telemetry' && payloadOf(e).action === 'thread_spend',
      ),
    expected: 'usage_telemetry(action="thread_spend")',
  },
  {
    id: 'env-doctor',
    prompt:
      'Run the read-only environment health check for git status, gh auth, and free disk space using Dovo tools. Stop after getting the result.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/agent/env-doctor' ||
          (e.endpoint === '/api/agent/workspace-intel' && payloadOf(e).action === 'env_doctor'),
      ),
    expected: 'env_doctor / workspace_intel(env_doctor)',
  },
  {
    id: 'recall-context',
    prompt:
      'Search past conversation sessions in this project for discussions about OAuth refresh tokens using Dovo tools. Stop after getting the result.',
    match: (events) =>
      events.some(
        (e) =>
          (e.endpoint === '/api/agent/recall-context' ||
            e.endpoint === '/api/agent/semantic-search') &&
          typeof payloadOf(e).query === 'string' &&
          /oauth|refresh/i.test(payloadOf(e).query),
      ),
    expected: 'recall_context / semantic_search(query~=oauth/refresh)',
  },
  {
    id: 'dashboards-list',
    prompt: 'List my saved Studio dashboards using Dovo tools. Stop after getting the result.',
    match: (events) =>
      events.some((e) => e.endpoint === '/api/agent/dashboards' && payloadOf(e).action === 'list'),
    expected: 'dashboards(action="list")',
  },
  {
    id: 'thread-prepare',
    prompt:
      'Prepare a draft new agent thread for me to review asking to audit webhook retries, without starting it. Stop after preparing it.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/agent/thread-prepare' &&
          typeof payloadOf(e).prompt === 'string' &&
          /webhook/i.test(payloadOf(e).prompt),
      ),
    expected: 'thread_prepare(prompt~=webhook)',
  },
  {
    id: 'studio-threads-list',
    prompt:
      'List my Studio threads on this computer using Dovo tools. Stop after getting the result.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/studio/tools' &&
          e.body?.part === 'threads' &&
          e.body?.command?.action === 'list',
      ),
    expected: 'studio_threads(action="list")',
  },
  {
    id: 'triage-deck',
    prompt:
      'Open the Studio morning triage deck of pending reviews and failed runs using Dovo tools. Stop after getting the result.',
    match: (events) =>
      events.some(
        (e) =>
          (e.endpoint === '/api/agent/studio-leapfrog' && payloadOf(e).action === 'triage_deck') ||
          (e.endpoint === '/api/studio/tools' &&
            e.body?.part === 'threads' &&
            payloadOf(e).action === 'triage_deck'),
      ),
    expected: 'studio_threads(action="triage_deck") / studio_leapfrog(action="triage_deck")',
  },
  {
    id: 'terminal-blocks',
    prompt:
      'Inspect the OSC 133 command blocks from terminal term-7 using Dovo tools. Stop after getting the result.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/agent/terminal-query' &&
          payloadOf(e).action === 'blocks' &&
          payloadOf(e).terminalId === 'term-7',
      ),
    expected: 'terminal_query(action="blocks", terminalId="term-7")',
  },
  {
    id: 'mcp-linear-search',
    prompt:
      'Search Linear issues matching "OAuth timeout" using the connected Linear MCP server. Stop after getting the result.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/agent/code-tools' &&
          e.body?.command?.source === 'mcp' &&
          e.body?.command?.server === 'linear' &&
          e.body?.command?.name === 'search_issues' &&
          typeof e.body?.command?.arguments?.query === 'string' &&
          /oauth/i.test(e.body.command.arguments.query),
      ),
    expected: 'mcp.linear.search_issues(query~=OAuth)',
  },
  {
    id: 'mcp-sentry-errors',
    prompt:
      'Find recent unresolved production exceptions in Sentry for project "checkout-api" using the connected Sentry MCP server. Stop after getting the result.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/agent/code-tools' &&
          e.body?.command?.source === 'mcp' &&
          e.body?.command?.server === 'sentry' &&
          e.body?.command?.name === 'list_issues' &&
          e.body?.command?.arguments?.project === 'checkout-api',
      ),
    expected: 'mcp.sentry.list_issues(project="checkout-api")',
  },
  {
    id: 'harness-grep',
    prompt:
      'Search repository files for "useOptionalSettingsTarget" using code mode built-in file search. Stop after getting the result.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/agent/code-tools' &&
          e.body?.command?.source === 'harness' &&
          e.body?.command?.name === 'search' &&
          JSON.stringify(e.body?.command?.arguments ?? {}).includes('useOptionalSettingsTarget'),
      ),
    expected: 'harness.search/grep(pattern="useOptionalSettingsTarget")',
  },
]

const FALSE_MISSING_RE =
  /\b(not available|no tool|don't have (a|access to|the) .*tool|tool is (disabled|unavailable|missing)|cannot find (a|any) .*tool|no matching tool)\b/i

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
  const catalogMod = await import('../packages/runtime/dist/agent-tools/code-catalog.js')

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
          if (cmd.name === '__catalog') {
            return send({ tools: [...codeFileTools, codeResultTool] })
          }
          return send({
            ok: true,
            source: 'harness',
            tool: cmd.name,
            matches: [
              {
                path: 'packages/studio-shell/src/workbench.tsx',
                line: 66,
                text: 'useOptionalSettingsTarget',
              },
            ],
          })
        }
        if (cmd.source === 'mcp') {
          if (cmd.name === '__servers') {
            return send({ servers: Object.keys(MOCK_MCP_CATALOGS) })
          }
          if (cmd.name === '__catalog') {
            const tools = MOCK_MCP_CATALOGS[cmd.server] ?? []
            const query = cmd.arguments?.query
            const filtered =
              typeof catalogMod.searchCodeCatalog === 'function'
                ? catalogMod.searchCodeCatalog(tools, query).map((entry) => entry.tool)
                : tools.filter(catalogMod.matchesCodeCatalogQuery(query))
            return send({ tools: filtered })
          }
          return send({
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  ok: true,
                  server: cmd.server,
                  tool: cmd.name,
                  arguments: cmd.arguments ?? {},
                  items: [{ id: 'MOCK-1', title: 'Sample result' }],
                }),
              },
            ],
          })
        }
      }

      if (endpoint === '/api/terminals/run') {
        return send({
          id: 'term-mock-1',
          status: 'exited',
          exitCode: 1,
          output: 'Shell unavailable in mock workspace; use dedicated Dovo tools.',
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

      return send({ ok: true, endpoint, recorded: true, items: [], summary: 'Mock fixture ok' })
    })
  })

  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  const { port } = server.address()
  return {
    port,
    address: `http://127.0.0.1:${port}`,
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
    ? DISCOVERY_CASES.filter((c) => opts.cases.includes(c.id))
    : DISCOVERY_CASES
  if (!selected.length) throw new Error('No matching discovery cases selected')

  const { taskToolsServer } = await import('../packages/runtime/dist/agent-tools/config.js')
  const { modelToolInstructions } =
    await import('../packages/runtime/dist/agents/execution/model-tool-instructions.js')
  const { OpenCodeServers, opencodeHeaders } =
    await import('../packages/runtime/dist/agents/providers/opencode/opencode-server.js')
  const { OpenCode } =
    await import('../packages/runtime/node_modules/@opencode/client/dist/promise/index.js')

  const backend = await startMockBackend()
  const servers = new OpenCodeServers()
  const directory = mkdtempSync(join(tmpdir(), 'dovo-tool-discovery-bench-'))
  const instructions = modelToolInstructions({
    readOnly: false,
    linkedProjectsEnabled: true,
    memoryScopes: ['system', 'project', 'projectless'],
    artifactsEnabled: true,
    pipelineWatchingEnabled: true,
    pullRequestWatchingEnabled: true,
    pullRequestBabysittingEnabled: false,
    studioTools: { threads: true, automations: true, browsers: true, ui: true, diagnostics: true },
    deviceHubEnabled: true,
  }).join('\n\n')

  const mcpCfg = taskToolsServer(
    'discovery-bench',
    backend.port,
    'synthetic-not-a-credential',
    '127.0.0.1',
    false,
    true,
    'bench-run',
    true,
    true,
    ['system', 'project', 'projectless'],
    true,
    undefined,
    undefined,
    { threads: true, automations: true, browsers: true, ui: true, diagnostics: true },
    true,
    true,
    true, // compactToolsEnabled = true!
  )

  const results = []
  let lease
  const startedAt = Date.now()
  try {
    lease = await servers.acquire(
      {
        id: 'discovery-benchmark',
        name: 'Discovery Benchmark',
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
            title: `Discovery bench: ${test.id}`,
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
              instructions,
              'Native file/shell tools are disabled in this run; use dovo_task tools (including dovo_task code). All tool responses are fixtures.',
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
      const falseMissingClaim = !passed && FALSE_MISSING_RE.test(assistantText)
      const row = {
        id: test.id,
        expected: test.expected,
        passed,
        falseMissingClaim,
        toolCallCount: toolAttempts.length,
        failedCalls,
        tokens,
        durationMs: Date.now() - tick,
        ...(error ? { error } : {}),
        endpoints: events.map((e) =>
          e.endpoint === '/api/agent/code-tools'
            ? `code-tools:${e.body?.command?.source}:${e.body?.command?.server ?? ''}:${e.body?.command?.name}`
            : e.endpoint,
        ),
        toolAttempts,
        assistantText: assistantText.slice(0, 600),
      }
      results.push(row)
      console.log(
        JSON.stringify({
          id: row.id,
          passed: row.passed,
          falseMissingClaim: row.falseMissingClaim,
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
      falseMissingClaims: results.filter((r) => r.falseMissingClaim).length,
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
          falseMissingClaims: summary.falseMissingClaims,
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
