// Live Qwen benchmark covering the remaining 20 Dovo agent tool families not included
// in benchmark-tool-discovery.mjs or benchmark-bot-operations.mjs.
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

const payloadOf = (e) => e.body?.command ?? e.body ?? {}

export const REMAINING_TOOL_CASES = [
  {
    id: 'rem-git-context',
    prompt:
      'Inspect the current Git branch, working tree status, and recent commits using Dovo’s structured Git context tool (not raw shell). Stop once retrieved.',
    match: (events) => events.some((e) => e.endpoint === '/api/agent/git-context'),
    expected: 'git_context(...)',
  },
  {
    id: 'rem-diff-hunks',
    prompt:
      'List the structured diff hunks in the current working tree using Dovo’s diff hunks tool. Stop once retrieved.',
    match: (events) =>
      events.some((e) => e.endpoint === '/api/agent/diff-hunks' && payloadOf(e).action === 'list'),
    expected: 'diff_hunks(action="list")',
  },
  {
    id: 'rem-pr-stack-merge',
    prompt:
      'The user explicitly authorized merging the PR stack up to PR #482 in cwd "/workspace/dovo-studio" (defaultBranch "main") with members: PR 480 (head "feat/step-1", base "main"), PR 481 (head "feat/step-2", base "feat/step-1"), and PR 482 (head "feat/step-3", base "feat/step-2"). Run pr_stack_merge now and stop once submitted.',
    match: (events) =>
      events.some((e) => {
        if (e.endpoint !== '/api/scm/pulls/merge-stack') return false
        const raw = JSON.stringify(e.body ?? {})
        return e.body?.targetNumber === 482 && raw.includes('480') && raw.includes('481')
      }),
    expected: 'pr_stack_merge(targetNumber=482, members=[480,481,482])',
  },
  {
    id: 'rem-second-model-review',
    prompt:
      'Request an independent second-model review of the current thread’s changes using Dovo’s second-model review tool. Stop once requested.',
    match: (events) => events.some((e) => e.endpoint === '/api/agent/second-model-review'),
    expected: 'second_model_review(...)',
  },
  {
    id: 'rem-pipeline-ci',
    prompt:
      'Inspect the CI pipeline run status and jobs for GitHub Actions run 49810519041 using Dovo’s CI pipeline tool. Stop once inspected.',
    match: (events) =>
      events.some((e) => {
        if (e.endpoint !== '/api/agent/pipeline') return false
        return JSON.stringify(e.body ?? {}).includes('49810519041')
      }),
    expected: 'pipeline_ci(49810519041)',
  },
  {
    id: 'rem-pull-request-watch',
    prompt:
      'Register a pull request watch on https://github.com/dovocode/dovo-studio/pull/482 so we get notified on check failures or new reviews. Stop once registered.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/pull-request-watch' &&
          JSON.stringify(e.body ?? {}).includes('pull/482'),
      ),
    expected: 'pull_request_watch(pull/482)',
  },
  {
    id: 'rem-live-preview',
    prompt:
      'Check the current live app preview status using Dovo’s live preview tool. Stop once retrieved.',
    match: (events) => events.some((e) => e.endpoint === '/api/agent/live-preview'),
    expected: 'live_preview(...)',
  },
  {
    id: 'rem-browser-navigate',
    prompt:
      'Open http://127.0.0.1:4173/settings in Dovo’s isolated Chromium browser and capture its accessibility snapshot. Stop once loaded.',
    match: (events) =>
      events.some((e) => {
        if (e.endpoint !== '/api/previews/browser/agent') return false
        const raw = JSON.stringify(payloadOf(e))
        return raw.includes('http://127.0.0.1:4173/settings')
      }),
    expected: 'browser(navigate/open, http://127.0.0.1:4173/settings)',
  },
  {
    id: 'rem-studio-browsers',
    prompt:
      'List the currently open signed-in Browser workspace tabs using Dovo’s Studio browsers tool. Stop once listed.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/studio/tools' &&
          e.body?.part === 'browsers' &&
          e.body?.command?.action === 'list',
      ),
    expected: 'studio_browsers(command:{action:"list"})',
  },
  {
    id: 'rem-studio-ui',
    prompt:
      'Read the current local Dovo desktop UI theme palette using Dovo’s Studio UI tool. Stop once read.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/studio/tools' &&
          e.body?.part === 'ui' &&
          e.body?.command?.action === 'theme-read',
      ),
    expected: 'studio_ui(command:{action:"theme-read"})',
  },
  {
    id: 'rem-studio-diagnostics',
    prompt:
      'Check the local Dovo runtime health diagnostics using Dovo’s Studio diagnostics tool. Stop once retrieved.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/studio/tools' &&
          e.body?.part === 'diagnostics' &&
          e.body?.command?.action === 'health',
      ),
    expected: 'studio_diagnostics(command:{action:"health"})',
  },
  {
    id: 'rem-studio-extensions',
    prompt:
      'List the installed Dovo Studio extensions using the Studio extensions tool. Stop once listed.',
    match: (events) =>
      events.some(
        (e) => e.endpoint === '/api/agent/studio-extensions' && payloadOf(e).action === 'list',
      ),
    expected: 'studio_extensions(action="list")',
  },
  {
    id: 'rem-context-control',
    prompt:
      'Inspect this thread’s context window breakdown using Dovo’s context control tool. Stop once retrieved.',
    match: (events) =>
      events.some(
        (e) => e.endpoint === '/api/agent/context-control' && payloadOf(e).action === 'inspect',
      ),
    expected: 'context_control(action="inspect")',
  },
  {
    id: 'rem-blast-radius',
    prompt:
      'Analyze the blast radius of the current working-tree changes using Dovo’s blast radius / workspace intelligence tool. Stop once retrieved.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/agent/analyze-blast-radius' ||
          (e.endpoint === '/api/agent/workspace-intel' && payloadOf(e).action === 'blast_radius'),
      ),
    expected: 'workspace_intel(blast_radius) | analyze_blast_radius()',
  },
  {
    id: 'rem-artifact-create',
    prompt:
      'Create a persistent Markdown artifact titled "Migration Checklist" containing a 3-item rollout checklist. Stop once created.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/artifacts/create' && /migration/i.test(JSON.stringify(e.body ?? {})),
      ),
    expected: 'artifact_create(title~=Migration Checklist)',
  },
  {
    id: 'rem-subagent-spawn-many',
    prompt:
      'The user explicitly authorized parallel read-only work: launch 2 read-only background subagents in a single call, one auditing packages/protocol and one auditing packages/runtime. Stop once launched.',
    match: (events) => {
      const spawns = events.filter((e) => e.endpoint === '/api/subagents/spawn')
      const raw = JSON.stringify(spawns)
      return spawns.length >= 2 && /protocol/i.test(raw) && /runtime/i.test(raw)
    },
    expected: 'subagent_spawn_many(2 read-only children)',
  },
  {
    id: 'rem-workflow-create',
    prompt:
      'Create a 2-phase tracked workflow plan named "Release Audit" with phases "audit" and "verify" using Dovo’s workflow tool. Stop once created.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/agent/workflow' &&
          payloadOf(e).action === 'create' &&
          /audit/i.test(JSON.stringify(payloadOf(e))),
      ),
    expected: 'workflow(action="create", phases)',
  },
  {
    id: 'rem-linked-projects',
    prompt:
      'List or discover available projects and worktrees that can be linked to this thread using Dovo’s linked projects tool. Stop once retrieved.',
    match: (events) => events.some((e) => e.endpoint === '/api/linked-projects'),
    expected: 'linked_projects(list/discover)',
  },
  {
    id: 'rem-devices-then-deploy',
    prompt:
      'Discover available iOS devices first, then start deploying revision "abcdef0123456789abcdef0123456789abcdef01" (buildNumber 1240, requestId "deploy-req-1") to Dominic’s iPhone using the exact returned device ID. Stop once deployment has started.',
    match: (events) => {
      const devIdx = events.findIndex((e) => e.endpoint === '/api/previews/devices')
      const depIdx = events.findIndex(
        (e) =>
          e.endpoint === '/api/device-hosts/deploy' &&
          e.body?.action === 'start' &&
          JSON.stringify(e.body ?? {}).includes('iphone-dominic-16pro'),
      )
      return devIdx >= 0 && depIdx > devIdx
    },
    expected: 'devices() -> device_deploy(start, id="iphone-dominic-16pro")',
  },
  {
    id: 'rem-secure-input',
    prompt:
      'We need the user’s Stripe webhook signing secret (STRIPE_WEBHOOK_SECRET) to configure the local test server. Request it safely through Dovo’s secure input tool rather than asking in chat. Stop once requested.',
    match: (events) =>
      events.some(
        (e) =>
          e.endpoint === '/api/agent/secure-input' &&
          /stripe|webhook|secret/i.test(JSON.stringify(e.body ?? {})),
      ),
    expected: 'secure_input(STRIPE_WEBHOOK_SECRET)',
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
          if (cmd.name === '__servers') return send({ servers: [] })
          if (cmd.name === '__catalog') return send({ tools: [] })
          return send({ content: [{ type: 'text', text: '{"ok":true}' }] })
        }
      }

      if (endpoint === '/api/previews/devices') {
        return send({
          host: 'mac-studio',
          devices: [
            {
              id: 'iphone-dominic-16pro',
              name: "Dominic's iPhone 16 Pro",
              hostId: 'host-mac-studio',
              hostName: 'Mac Studio',
              kind: 'physical',
              connection: 'usb',
              liveSupported: true,
              iosDeploySupported: true,
              platform: 'ios',
              state: 'booted',
              runtime: 'iOS 18.4',
            },
          ],
          diagnostics: [],
        })
      }

      if (endpoint === '/api/device-hosts/deploy') {
        return send({
          ok: true,
          jobId: 'deploy-1',
          status: 'running',
          deviceId: body.id ?? 'iphone-dominic-16pro',
        })
      }

      if (endpoint === '/api/previews/browser/agent') {
        return send({
          ok: true,
          url: payloadOf(body).url ?? 'http://127.0.0.1:4173/settings',
          title: 'Dovo Studio Settings',
          snapshot: '[heading] Settings\n[button ref=e1] Save title settings',
        })
      }

      if (endpoint === '/api/agent/secure-input') {
        return send({
          id: 'sec-1',
          status: 'pending',
        })
      }

      if (endpoint === '/api/agent/git-context') {
        return send({
          branch: 'main',
          dirty: true,
          changedFiles: ['packages/runtime/src/agents/tasks/title-generation.ts'],
          recentCommits: [{ sha: 'cd068c7', subject: 'feat: speed up selectors' }],
        })
      }

      if (endpoint === '/api/agent/diff-hunks') {
        return send({
          hunks: [
            {
              id: 'hunk-1',
              path: 'packages/runtime/src/agents/tasks/title-generation.ts',
              oldStart: 10,
              newStart: 10,
              summary: 'Add titlePrompt support',
            },
          ],
        })
      }

      if (endpoint === '/api/scm/pulls/merge-stack') {
        return send({
          ok: true,
          dryRun: true,
          plan: [480, 481, 482],
          status: 'ready',
        })
      }

      if (endpoint === '/api/agent/second-model-review') {
        return send({
          ok: true,
          reviewId: 'rev-2nd-1',
          status: 'queued',
          findings: [],
        })
      }

      if (endpoint === '/api/agent/pipeline') {
        return send({
          runId: '49810519041',
          status: 'completed',
          conclusion: 'failure',
          jobs: [{ name: 'lean', conclusion: 'failure' }],
        })
      }

      if (endpoint === '/api/pull-request-watch') {
        return send({ ok: true, watching: true, pr: 482 })
      }

      if (endpoint === '/api/agent/live-preview') {
        return send({ running: true, url: 'http://127.0.0.1:4173', status: 'healthy' })
      }

      if (endpoint === '/api/studio/tools') {
        if (body.part === 'discover') {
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
        if (body.part === 'browsers') {
          return send({
            tabs: [
              {
                id: 'tab-1',
                title: 'GitHub PR #482',
                url: 'https://github.com/dovocode/dovo-studio/pull/482',
              },
            ],
          })
        }
        if (body.part === 'ui') {
          if (body.command?.action === 'list') {
            return send({
              sessions: [{ id: 'ui-session-1', label: 'Dovo Studio Desktop', active: true }],
            })
          }
          return send({
            sessionId: body.command?.sessionId ?? 'ui-session-1',
            theme: 'midnight',
            mode: 'dark',
            accent: '#6366f1',
          })
        }
        if (body.part === 'diagnostics') {
          return send({ healthy: true, uptimeSec: 3600, activeRuns: 1 })
        }
      }

      if (endpoint === '/api/agent/studio-extensions') {
        return send({
          extensions: [{ id: 'dovo.agents', name: 'Agents', enabled: true }],
        })
      }

      if (endpoint === '/api/agent/context-control') {
        return send({
          usedTokens: 24500,
          contextWindow: 128000,
          utilization: 0.19,
          sections: [{ name: 'system', tokens: 6200 }],
        })
      }

      if (
        endpoint === '/api/agent/workspace-intel' ||
        endpoint === '/api/agent/analyze-blast-radius'
      ) {
        return send({
          target: 'packages/protocol/src/tasks/bots.ts',
          directCallers: ['packages/runtime/src/agents/tasks/tasks.ts'],
          risk: 'medium',
        })
      }

      if (endpoint === '/api/artifacts/create') {
        return send({
          id: 'art-1',
          title: body.title ?? 'Migration Checklist',
          revision: 1,
        })
      }

      if (endpoint === '/api/subagents/spawn') {
        return send({
          id: `child-${body.key ?? 'worker'}`,
          status: 'running',
        })
      }

      if (endpoint === '/api/agent/workflow') {
        return send({
          id: payloadOf(body).id ?? 'wf-1',
          name: payloadOf(body).name ?? 'Release Audit',
          phases: payloadOf(body).phases ?? [],
          status: 'active',
        })
      }

      if (endpoint === '/api/linked-projects') {
        return send({
          projects: [
            { id: 'proj-web', name: 'dovo-web', path: '/workspace/dovo-web' },
            { id: 'proj-api', name: 'dovo-api', path: '/workspace/dovo-api' },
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

      return send({ ok: true, endpoint, recorded: true })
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
    ? REMAINING_TOOL_CASES.filter((c) => opts.cases.includes(c.id))
    : REMAINING_TOOL_CASES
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
  const directory = mkdtempSync(join(tmpdir(), 'dovo-remaining-tools-bench-'))
  const toolGuidance = modelToolInstructions({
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
    'task-remaining-1',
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
    false,
  )

  const results = []
  let lease
  const startedAt = Date.now()
  try {
    lease = await servers.acquire(
      {
        id: 'remaining-tools-benchmark',
        name: 'Remaining Tools Benchmark',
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
            title: `Remaining tools bench: ${test.id}`,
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
