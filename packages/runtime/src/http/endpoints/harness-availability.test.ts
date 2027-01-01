import { expect, it, vi } from 'vite-plus/test'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { startRuntime } from '../../index.js'
import {
  defaultTaskHarness,
  decode,
  harnessAvailabilitySchema,
  type Agent,
  type ProviderStatus,
} from '@dovo/protocol'

it.skipIf(process.platform === 'win32')(
  'finds a CLI installed after startup through Check provider',
  async () => {
    const token = randomBytes(32).toString('base64url')
    const directory = await mkdtemp(join(tmpdir(), 'dovo-provider-path-'))
    const original = process.env.PATH
    const command = `acp-${randomBytes(8).toString('hex')}`
    let installed = false
    const refreshProviderPath = vi.fn<() => Promise<void>>(async () => {
      if (installed) process.env.PATH = [directory, original].join(delimiter)
    })
    const runtime = await startRuntime({
      databasePath: ':memory:',
      ownerToken: token,
      port: 0,
      refreshProviderPath,
    })
    try {
      const agent = {
        ...defaultTaskHarness('acp'),
        id: 'custom-acp',
        name: 'Custom ACP',
        endpoint: command,
      }
      runtime.services.store.update((workspace) => ({ ...workspace, agents: [agent] }))
      const check = async () => {
        const response = await fetch(`http://127.0.0.1:${runtime.port}/api/agents/probe`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: agent.id }),
        })
        expect(response.status).toBe(200)
        return response.json()
      }
      expect(await check()).toMatchObject({ available: false })
      await writeFile(join(directory, command), '#!/bin/sh\nexit 0\n', { mode: 0o700 })
      installed = true
      expect(await check()).toMatchObject({ available: true })
      expect(refreshProviderPath).toHaveBeenCalledTimes(2)
    } finally {
      if (original === undefined) delete process.env.PATH
      else process.env.PATH = original
      await runtime.close()
      await rm(directory, { recursive: true, force: true })
    }
  },
)

it('probes configured providers independently, authenticates, caches and never exposes credentials', async () => {
  const token = randomBytes(32).toString('base64url')
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  const base = await runtime.services.agents.get('codex')
  const probe = vi.fn<(agent: Agent) => Promise<ProviderStatus>>(async (agent) => {
    const configured = runtime.services.agents.configure(agent)
    if (agent.provider === 'muse') throw new Error('private credential')
    return {
      provider: agent.provider,
      available: configured.endpoint === '/custom/codex' || agent.provider === 'claude',
      detail: 'private credential',
    }
  })
  const get = vi.spyOn(runtime.services.agents, 'get').mockResolvedValue({ ...base, probe })
  try {
    runtime.services.store.update((workspace) => ({
      ...workspace,
      agents: [
        {
          ...defaultTaskHarness('codex'),
          id: 'custom',
          name: 'Custom',
          endpoint: '/custom/codex',
          env: { SECRET: 'private credential' },
        },
      ],
    }))
    const call = (credential = token) =>
      fetch(`http://127.0.0.1:${runtime.port}/api/agents/availability`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
    expect((await call('invalid')).status).toBe(401)
    expect(probe).not.toHaveBeenCalled()
    const response = await call()
    expect(response.status).toBe(200)
    const entries = decode(harnessAvailabilitySchema, await response.json())
    expect(entries.filter((entry) => entry.available).map((entry) => entry.id)).toEqual([
      'harness:claude',
      'agent:custom',
      'agent:dovo:claude',
    ])
    expect(entries.some((item) => item.id === 'harness:muse')).toBe(false)
    expect(JSON.stringify(entries)).not.toContain('private credential')
    const calls = probe.mock.calls.length
    // Clean `available: false` results are cached for 15s; only the thrown `muse` probe retries.
    await call()
    expect(probe).toHaveBeenCalledTimes(calls + 1)
    // Changing a command invalidates only the affected provider key (plus the uncached `muse` error).
    runtime.services.commands.save({ ...runtime.services.commands.get(), codex: '/custom/codex' })
    const changed = decode(harnessAvailabilitySchema, await (await call()).json())
    expect(changed.find((entry) => entry.id === 'harness:codex')?.available).toBe(true)
    expect(probe).toHaveBeenCalledTimes(calls + 3)
  } finally {
    get.mockRestore()
    await runtime.close()
  }
})

it('preflights the existing task checkout and defers the ACP mount check for an uncreated checkout', async () => {
  const token = randomBytes(32).toString('base64url')
  const root = await mkdtemp(join(tmpdir(), 'dovo-preflight-'))
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  const s = runtime.services
  try {
    const command = join(root, 'local-acp')
    await writeFile(command, '#!/bin/sh\nexit 0\n', { mode: 0o700 })
    const adapter = await s.agents.get('codex')
    vi.spyOn(s.agents, 'get').mockResolvedValue({
      ...adapter,
      probe: async (agent) => ({ provider: agent.provider, available: true, detail: '' }),
    })
    s.store.update((w) => ({
      ...w,
      repositories: [{ id: 'repo', name: 'Project', path: join(root, 'project'), branch: 'main' }],
      agents: [{ ...defaultTaskHarness('acp'), id: 'custom', name: 'Custom', endpoint: command }],
    }))
    const task = s.tasks.create({
      title: 'Preflight',
      repositoryId: 'repo',
      agentId: 'custom',
      objective: '',
      execution: 'worktree',
      existingWorktreePath: root,
    })
    const directory = vi.spyOn(s.checkouts, 'fileDirectory').mockResolvedValue(root)
    const check = async () => {
      const response = await fetch(`http://127.0.0.1:${runtime.port}/api/agents/availability`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId: task.id }),
      })
      return decode(harnessAvailabilitySchema, await response.json()).find(
        (item) => item.id === 'agent:custom',
      )?.sandbox
    }
    expect(await check()).toMatchObject({ supported: true })
    directory.mockResolvedValue(join(root, 'other'))
    expect(await check()).toMatchObject({ supported: false })
    directory.mockRejectedValue(new Error('Checkout not ready'))
    expect(await check()).toMatchObject({ supported: true })
  } finally {
    await runtime.close()
    await rm(root, { recursive: true, force: true })
  }
})
