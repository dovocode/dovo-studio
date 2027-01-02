import { afterEach, describe, expect, it } from 'vite-plus/test'
import { randomUUID } from 'node:crypto'
import { decode, taskSchema } from '@dovo/protocol'
import { startRuntime } from '../index.js'
import {
  AGENT_ENDPOINT_POLICIES,
  AGENT_RUN_ALLOWED_PATHS,
  describeEffectiveAgentCapabilities,
  evaluateAgentEndpointPolicy,
} from './agent-operation-policies.js'
import type { RunPolicy } from './run-credentials.js'
import { isAgentToolsRoute } from '../http/endpoints/agent-tools-routes.js'

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function setupRuntime(overrides: Partial<RunPolicy> = {}) {
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'owner-test-token',
    port: 0,
  })
  const s = runtime.services
  cleanups.push(async () => {
    s.runCredentials.dispose()
    await runtime.close()
  })
  const taskId = randomUUID()
  const otherTaskId = randomUUID()
  const runId = randomUUID()
  s.store.update((workspace) => ({
    ...workspace,
    tasks: [taskId, otherTaskId].map((id) =>
      decode(taskSchema, {
        id,
        title: 'Policy test thread',
        repositoryId: '',
        agentId: '',
        status: 'running',
        activeRunId: id === taskId ? runId : randomUUID(),
        createdAt: new Date().toISOString(),
        messages: [],
        files: [],
        draft: '',
        example: false,
      }),
    ),
  }))
  const policy: RunPolicy = {
    permissions: { provider: 'codex', permission: 'ask' },
    taskId,
    runId,
    readOnly: false,
    artifacts: true,
    pipelineWatching: true,
    pullRequestWatching: true,
    deviceHub: true,
    memoryScopes: ['system'],
    ...overrides,
  }
  const controller = new AbortController()
  const token = s.runCredentials.issue(policy, controller.signal)
  const post = (path: string, body: unknown, auth = token) =>
    fetch(`http://127.0.0.1:${runtime.port}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  return { s, runtime, taskId, otherTaskId, runId, policy, token, post }
}

describe('agent-operation-policies', () => {
  it('keeps every previously drifting /api/agent/* route in AGENT_RUN_ALLOWED_PATHS', () => {
    const previouslyMissing = [
      '/api/agent/thread-wait-barrier',
      '/api/agent/thread-grouping',
      '/api/agent/settle-thread',
      '/api/agent/overview-sections',
      '/api/agent/widgets',
      '/api/agent/pr-stack-merge',
      '/api/agent/code-intel',
      '/api/agent/verify-run',
      '/api/agent/git-context',
      '/api/agent/terminal-query',
      '/api/agent/context-control',
      '/api/agent/forge-work',
      '/api/agent/code-review',
      '/api/agent/doc-extract',
      '/api/agent/dev-servers',
      '/api/agent/worktree-ops',
      '/api/agent/usage-telemetry',
      '/api/agent/semantic-search',
      '/api/agent/guardrails-bench',
      '/api/agent/workspace-intel',
      '/api/agent/studio-leapfrog',
      '/api/agent/bot-intelligence',
    ]
    for (const path of previouslyMissing) {
      expect(AGENT_RUN_ALLOWED_PATHS.has(path), `missing ${path} in allowlist`).toBe(true)
      expect(isAgentToolsRoute('POST', path), `missing ${path} in agentToolsRoute`).toBe(true)
    }
    // No duplicate endpoints in registry
    const unique = new Set(AGENT_ENDPOINT_POLICIES.map((p) => p.endpoint))
    expect(unique.size).toBe(AGENT_ENDPOINT_POLICIES.length)
  })

  it('enforces read-only, command-access, and bot-only policies with structured reason codes', () => {
    const readOnlyGrant: RunPolicy = {
      permissions: { provider: 'codex', permission: 'ask' },
      taskId: 't1',
      runId: 'r1',
      readOnly: true,
      artifacts: true,
      pipelineWatching: false,
      pullRequestWatching: false,
      deviceHub: false,
      memoryScopes: ['system'],
    }
    expect(
      evaluateAgentEndpointPolicy('/api/agent/git-context', readOnlyGrant, { action: 'summary' }),
    ).toEqual({ allowed: true })
    const deniedStage = evaluateAgentEndpointPolicy('/api/agent/git-context', readOnlyGrant, {
      action: 'stage_hunk',
    })
    expect(deniedStage).toMatchObject({ allowed: false, reason: 'READ_ONLY' })

    const sandboxedGrant: RunPolicy = {
      ...readOnlyGrant,
      readOnly: false,
      sandboxMode: 'workspace-write',
    }
    const deniedVerify = evaluateAgentEndpointPolicy('/api/agent/verify-run', sandboxedGrant, {
      kind: 'typecheck',
    })
    expect(deniedVerify).toMatchObject({ allowed: false, reason: 'COMMAND_ACCESS_REQUIRED' })

    expect(
      evaluateAgentEndpointPolicy(
        '/api/agent/verify-run',
        {
          ...sandboxedGrant,
          sandboxMode: undefined,
          permissions: { provider: 'codex', permission: 'workspace-write' },
        },
        { kind: 'typecheck' },
      ),
    ).toMatchObject({ allowed: false, reason: 'COMMAND_ACCESS_REQUIRED' })
    const deniedBot = evaluateAgentEndpointPolicy('/api/agent/bot-item', sandboxedGrant, {
      action: 'list',
    })
    expect(deniedBot).toMatchObject({ allowed: false, reason: 'BOT_ONLY' })

    const capabilities = describeEffectiveAgentCapabilities(readOnlyGrant)
    const gitCap = capabilities.find((entry) => entry.tool === 'git_context')
    expect(gitCap?.access).toBe('read_only_subset')
    expect(gitCap?.allowedActions).toContain('summary')
  })

  it('authorizes real dovo_run_ HTTP calls to previously 403-blocked tools and enforces scoping', async () => {
    const { s, taskId, otherTaskId, runId, post } = await setupRuntime()

    // 1. Previously 403 tools now pass auth with a real dovo_run_ credential
    for (const [path, command] of [
      ['/api/agent/thread-wait-barrier', { action: 'list' }],
      ['/api/agent/thread-grouping', { action: 'list_tree' }],
      ['/api/agent/overview-sections', { action: 'list' }],
      ['/api/agent/context-control', { action: 'inspect' }],
      ['/api/agent/usage-telemetry', { action: 'thread_spend' }],
      ['/api/agent/bot-intelligence', { action: 'signal_gate' }],
      ['/api/agent/widgets', { action: 'list' }],
    ] as const) {
      const res = await post(path, { taskId, parentRunId: runId, command })
      expect(res.status, `${path} returned ${res.status}`).toBe(200)
    }

    // 2. Foreign taskId or missing parentRunId still denied (403)
    const foreign = await post('/api/agent/context-control', {
      taskId: otherTaskId,
      parentRunId: runId,
      command: { action: 'inspect' },
    })
    expect(foreign.status).toBe(403)

    // 3. Widgets isolate deletion to widgets owned by this task
    const otherWidget = s.agentWidgets.upsert(
      { id: randomUUID(), title: 'Foreign', taskId: otherTaskId, elements: [] },
      s.runtimeId,
    )
    const deleteForeign = await post('/api/agent/widgets', {
      taskId,
      parentRunId: runId,
      command: { action: 'delete', id: otherWidget.id },
    })
    expect(deleteForeign.status).toBe(403)

    const createOwn = await post('/api/agent/widgets', {
      taskId,
      parentRunId: runId,
      command: { action: 'upsert', title: 'Own widget', elements: [] },
    })
    expect(createOwn.status).toBe(200)

    // 4. pr_stack_merge rejects unauthorized cwd outside thread checkout
    const badStack = await post('/api/agent/pr-stack-merge', {
      taskId,
      parentRunId: runId,
      command: {
        cwd: '/tmp/not-this-checkout',
        members: [
          {
            number: 1,
            headBranch: 'a',
            baseBranch: 'main',
            state: 'open',
            checksPassing: true,
            mergeable: true,
          },
        ],
        targetNumber: 1,
        defaultBranch: 'main',
      },
    })
    expect(badStack.status).toBe(403)
    expect(await badStack.text()).toContain('OUTSIDE_SCOPE')
  })

  it('blocks verify_run command execution server-side under workspace-write sandbox', async () => {
    const { taskId, runId, post } = await setupRuntime({ sandboxMode: 'workspace-write' })
    const res = await post('/api/agent/verify-run', {
      taskId,
      parentRunId: runId,
      command: { kind: 'typecheck' },
    })
    expect(res.status).toBe(403)
    expect(await res.text()).toContain('COMMAND_ACCESS_REQUIRED')
  })
})
