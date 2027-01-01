import { expect, it, vi } from 'vite-plus/test'
import {
  SCRATCH_PROJECT_ID,
  createLauncherTask,
  decode,
  defaultTaskHarness,
  noStudioTools,
  snapshotSchema,
} from '@dovo/protocol'
import { setupBotRuntime } from '../../testing/bots.js'
import { waitForRuntime } from '../../testing/integration.js'
import { forwardedThreadScope, studioTool } from '../../studio/tools.js'
import { portableThread } from './thread-handoff.js'
import * as diagnostics from '../execution/codex-network-diagnostics.js'

it('runs and exports an ID-only launcher task and includes its provider in the active roster', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const repo = await s.scratch.ensure()
  const snapshot = decode(snapshotSchema, {
    revision: 0,
    owner: true,
    approvals: [],
    terminals: [],
    runs: [],
    devices: [],
    pendingDevices: [],
    workspace: s.store.get(),
  })
  const task = createLauncherTask(
    snapshot,
    repo,
    { key: 'claude', name: 'Claude', agentId: 'dovo:claude', provider: 'claude' },
    'Review',
    'launcher',
  )
  expect(task.harness).toBeUndefined()
  s.store.update((w) => ({ ...w, tasks: [task] }))
  expect(s.store.task(task.id).harness?.provider).toBe('claude')
  await s.tasks.send(task.id, 'prompt', 'Review')
  await waitForRuntime(() => expect(s.store.task(task.id).status).toBe('review'))
  expect(f.inputs[0]?.agent.provider).toBe('claude')
  expect(portableThread(s, task.id).provider).toBe('claude')
  expect(await (await f.request('/api/usage/roster', {})).json()).toMatchObject({
    entries: expect.arrayContaining([
      expect.objectContaining({ provider: 'claude', activeThreadCount: 1 }),
    ]),
  })
})

it('keeps existing legacy agent IDs runnable when scoped presets replace the available choices', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  await s.scratch.ensure()
  const agent = { ...defaultTaskHarness('claude'), id: 'legacy', name: 'Saved', model: 'first' }
  const task = { ...f.draft(), agentId: agent.id, harness: undefined }
  s.store.update((w) => ({ ...w, agents: [agent], tasks: [task] }))
  s.defaults.save(
    { ...s.defaults.get(), scopedSettings: { environment: { agents: [] }, shared: [] } },
    false,
  )
  s.store.update((w) => ({ ...w, agents: [{ ...agent, model: 'second' }] }))
  expect(s.store.agentsFor(task.repositoryId).some((entry) => entry.id === agent.id)).toBe(false)
  expect(s.store.task(task.id).harness).toBeUndefined()
  expect(portableThread(s, task.id).provider).toBe('claude')
  await s.tasks.send(task.id, 'prompt', 'Review')
  await waitForRuntime(() => expect(s.store.task(task.id).status).toBe('review'))
  expect(f.inputs[0]?.agent).toMatchObject({ provider: 'claude', model: 'second' })
})

it('prewarms an explicitly unsandboxed task only', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const repo = await s.scratch.ensure()
  const warm = vi.spyOn(s.agents, 'prewarm').mockImplementation(() => {})
  const input = { title: 'Warm', repositoryId: repo.id, agentId: 'dovo:codex', objective: '' }
  s.tasks.create({ ...input, containerSandbox: { mode: 'mise' } })
  expect(warm).not.toHaveBeenCalled()
  s.tasks.create({ ...input, containerSandbox: { mode: 'off' } })
  expect(warm).toHaveBeenCalledOnce()
})

it('passes the effective built-in Codex configuration to diagnostics', async () => {
  const f = await setupBotRuntime()
  const doctor = vi
    .spyOn(diagnostics, 'codexNetworkDiagnostics')
    .mockResolvedValue({ ok: true, durationMs: 0, output: 'OK' })
  const result = await f.request('/api/agents/codex/network-diagnostics', { agentId: 'dovo:codex' })
  expect(result.status).toBe(200)
  expect(doctor).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ provider: 'codex' }),
  )
})

it('discovers managed scratch without registering it and ensures it on forwarded creation', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  s.preferences.save({ enableStudioThreads: true })
  const defaults = s.defaults.get()
  s.defaults.save({ ...defaults, execution: 'worktree' }, false)
  const discover = () =>
    studioTool(
      s,
      'external',
      'discover',
      { repositoryId: SCRATCH_PROJECT_ID, include: ['projects'] },
      () => {},
    )
  expect(await discover()).toMatchObject({
    projects: expect.arrayContaining([
      expect.objectContaining({
        id: SCRATCH_PROJECT_ID,
        defaults: expect.objectContaining({
          execution: 'main',
          harness: expect.objectContaining({ provider: 'codex' }),
        }),
      }),
    ]),
  })
  expect(s.store.get().repositories.some((repo) => repo.id === SCRATCH_PROJECT_ID)).toBe(false)
  const result = await studioTool(
    s,
    forwardedThreadScope('peer', 'thread'),
    'threads',
    { action: 'create', repositoryId: SCRATCH_PROJECT_ID, title: 'Draft', start: false },
    () => {},
    undefined,
    { runtimeId: 'peer', threadId: 'thread', title: 'Parent', bot: false },
  )
  expect(result).toMatchObject({ status: 'draft' })
  expect(s.store.get().repositories.some((repo) => repo.id === SCRATCH_PROJECT_ID)).toBe(true)
})

it('switches to an explicit Studio harness without dropping launch settings', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  s.preferences.save({ enableStudioThreads: true })
  await s.scratch.ensure()
  const task = f.draft()
  s.store.update((w) => ({ ...w, tasks: [task] }))
  const harness = {
    ...defaultTaskHarness('claude'),
    model: 'custom',
    executablePath: '/opt/custom',
    instructions: 'Review only',
  }
  await studioTool(
    s,
    'caller',
    'threads',
    { action: 'switch_harness', id: task.id, harness },
    () => {},
  )
  expect(s.store.task(task.id).harness).toMatchObject(harness)
  await studioTool(s, 'caller', 'threads', { action: 'revert_harness', id: task.id }, () => {})
  expect(s.store.task(task.id).harness).toMatchObject(task.harness!)
})

it('keeps the Studio permission ceiling when switching to a built-in preset', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  s.preferences.save({ enableStudioThreads: true })
  await s.scratch.ensure()
  const task = {
    ...f.draft(),
    harness: { ...defaultTaskHarness('codex'), permission: 'ask' as const },
  }
  s.store.update((w) => ({ ...w, tasks: [task] }))
  const policy = {
    permissions: task.harness,
    readOnly: false,
    studioTools: { ...noStudioTools(), threads: true },
  }
  const switchTo = (selection: object) =>
    studioTool(
      s,
      'caller',
      'threads',
      { action: 'switch_harness', id: task.id, ...selection },
      () => {},
      policy,
    )
  await expect(switchTo({ harness: defaultTaskHarness('claude') })).rejects.toMatchObject({
    status: 403,
  })
  await switchTo({ agentId: 'dovo:claude' })
  expect(s.store.taskAgent(s.store.task(task.id))).toMatchObject({
    provider: 'claude',
    permission: 'ask',
  })
  await studioTool(
    s,
    'caller',
    'threads',
    { action: 'revert_harness', id: task.id },
    () => {},
    policy,
  )
  expect(s.store.task(task.id).agentOverrides).toBeUndefined()
  expect(s.store.task(task.id).harness).toMatchObject(task.harness)
})
