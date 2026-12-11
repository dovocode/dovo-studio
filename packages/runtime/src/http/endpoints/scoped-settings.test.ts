import sharp from 'sharp'
import { Effect } from 'effect'
import { runtimeSnapshot } from '../support/runtime-snapshot'
import { expect, it, vi } from 'vite-plus/test'
import type { AgentAdapter } from '../../agents/execution/types.js'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { startRuntime } from '../../index'
import {
  projectIconChoices,
  decode,
  defaultTaskHarness,
  builtInAgentPresets,
  mcpServerSchema,
  resourceSettingsSchema,
  resourceScopeChoices,
  snapshotSchema,
  scopedSettingsResultSchema,
  type SettingsScope,
  type ScopedSettingsValue,
  updateSharedSettingsEntry,
  taskSchema,
  resolveScopedSettings,
  runtimeDefaultsSchema,
} from '@dovo/protocol'

async function fixture() {
  const token = randomBytes(32).toString('hex')
  const directory = await mkdtemp(join(tmpdir(), 'dovo-scopes-'))
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  await runtime.services.git.command(directory, ['init'])
  await runtime.services.git.command(directory, [
    'remote',
    'add',
    'origin',
    'git@github.com:Team/Project.git',
  ])
  runtime.services.store.update((workspace) => ({
    ...workspace,
    repositories: [{ id: 'project', name: 'Project', path: directory, branch: 'main' }],
  }))
  const call = (path: string, input: unknown, credential = token) =>
    fetch(`http://127.0.0.1:${runtime.port}/api/agents/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
  const read = async (scope: SettingsScope) => {
    const response = await call('settings/read', { scope, repositoryId: 'project' })
    expect(response.status).toBe(200)
    return decode(scopedSettingsResultSchema, await response.json())
  }
  const save = async (scope: SettingsScope, after: ScopedSettingsValue) => {
    const previous = await read(scope)
    return call('settings/save', {
      scope,
      repositoryId: 'project',
      projectKey: previous.projectKey,
      before: previous.value,
      after,
    })
  }
  return {
    runtime,
    token,
    icon: (input: unknown) =>
      fetch(`http://127.0.0.1:${runtime.port}/api/scm/repositories/icon`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      }),
    call,
    read,
    save,
    directory,
    close: async () => {
      await runtime.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

it('renames an organization without changing its projects or inherited resources', async () => {
  const f = await fixture()
  const folder = await mkdtemp(join(tmpdir(), 'dovo-org-folder-'))
  const { store, defaults, tasks, agents, db } = f.runtime.services
  const organization = 'Platform Engineering'
  const legacyId = 'platform engineering'
  try {
    store.update((workspace) => ({
      ...workspace,
      repositories: [
        ...workspace.repositories.map((repository) => ({ ...repository, organization })),
        { id: 'folder', kind: 'folder', name: 'Folder', path: folder, branch: '' },
      ],
    }))
    const assign = (target: { name: string } | { id: string } | null, before: string | null) =>
      f.call('settings/organization', { action: 'assign', repositoryId: 'folder', before, target })
    const resources = decode(resourceSettingsSchema, {
      additionalInstructions: 'Use the organization review process.',
      mcpServers: [
        { name: 'tracker', enabled: true, transport: 'http', url: 'https://mcp.example.com' },
      ],
      skills: [
        {
          name: 'review',
          enabled: true,
          description: 'Review changes',
          content: 'Check the diff.',
        },
      ],
    })
    db.prepare('INSERT INTO documents VALUES (?, ?)').run(
      'organization-settings',
      JSON.stringify({ [legacyId]: { name: organization, resources } }),
    )
    // Rewriting the separate defaults document must preserve data from the old format.
    defaults.save({ ...defaults.get(), organizations: undefined }, false)
    expect((await assign({ name: organization.toUpperCase() }, null)).status).toBe(200)
    expect(store.get().repositories.find(({ id }) => id === 'folder')?.organizationId).toBe(
      legacyId,
    )
    const input = { scope: 'organization', organizationId: legacyId }
    const read = async () =>
      decode(scopedSettingsResultSchema, await (await f.call('settings/read', input)).json())
    expect((await read()).value.resources).toEqual(resources)
    const rename = (name: string, before = organization) =>
      f.call('settings/organization', {
        action: 'rename',
        organizationId: legacyId,
        name,
        before,
      })
    const renamed = 'Developer Platform'
    expect((await rename(renamed)).status).toBe(200)
    expect((await rename(renamed)).status).toBe(200)
    expect((await rename('Stale edit')).status).toBe(409)
    const snapshot = decode(
      snapshotSchema,
      await (
        await fetch(`http://127.0.0.1:${f.runtime.port}/api/snapshot`, {
          headers: { Authorization: `Bearer ${f.token}` },
        })
      ).json(),
    )
    for (const id of ['project', 'folder'])
      expect(snapshot.workspace.repositories.find((entry) => entry.id === id)).toMatchObject({
        organization: renamed,
        organizationId: legacyId,
      })
    expect(resourceScopeChoices(snapshot.defaults, snapshot.workspace, true)).toContainEqual(
      expect.objectContaining({
        id: `settings:organization:${legacyId}`,
        item: expect.objectContaining({ name: renamed, resources }),
      }),
    )
    expect((await read()).value.resources).toEqual(resources)
    expect((await f.call('settings/save', { ...input, before: {}, after: {} })).status).toBe(409)
    const run = vi.fn<AgentAdapter['run']>(async (input) => {
      input.onText('Complete')
    })
    vi.spyOn(agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
    const task = tasks.create({
      title: 'Organization test',
      repositoryId: 'folder',
      agentId: '',
      execution: 'main',
      objective: 'Review the checkout.',
    })
    expect(store.taskResources(task)).toMatchObject(resources)
    expect(store.taskResources({ ...task, repositoryId: 'project' })).toMatchObject(resources)
    await (
      await tasks.start(task.id)
    ).done
    expect(run.mock.calls[0]?.[0].agent.instructions).toContain(resources.additionalInstructions)
    expect((await assign(null, legacyId)).status).toBe(200)
    expect(store.taskResources(task).additionalInstructions).toBeUndefined()
    expect((await assign({ name: organization }, null)).status).toBe(200)
    const newId = store.get().repositories.find(({ id }) => id === 'folder')?.organizationId
    expect(newId).toEqual(expect.any(String))
    expect(newId).not.toBe(legacyId)
    expect((await rename(organization, renamed)).status).toBe(409)
    expect(store.taskResources(task).additionalInstructions).toBeUndefined()
    expect(
      (await f.call('settings/save', { ...input, before: (await read()).value, after: {} })).status,
    ).toBe(200)
    expect((await read()).value).toEqual({})
  } finally {
    await f.close()
    await rm(folder, { recursive: true, force: true })
  }
})

it('shares organization resources and Git links while keeping folder links on their computer', async () => {
  const first = await fixture()
  const second = await fixture()
  const resources = decode(resourceSettingsSchema, {
    additionalInstructions: 'Review changes with the platform team.',
    mcpServers: [
      { name: 'tracker', enabled: true, transport: 'http', url: 'https://mcp.example.com' },
    ],
    skills: [
      { name: 'review', enabled: true, description: 'Review changes', content: 'Check the diff.' },
    ],
  })
  const assign = (
    f: typeof first,
    repositoryId: string,
    before: string | null,
    target: { name: string } | { id: string } | null,
  ) =>
    f.call('settings/organization', {
      action: 'assign',
      repositoryId,
      before,
      target,
      shared: true,
    })
  const exchange = async (
    f: typeof first,
    organizations: unknown = { names: [], resources: [], projects: [] },
  ) => {
    const response = await fetch(`http://127.0.0.1:${f.runtime.port}/api/state/organizations`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${f.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetRuntimeId: f.runtime.services.runtimeId, organizations }),
    })
    expect(response.status).toBe(200)
    const defaults = decode(runtimeDefaultsSchema, {
      sharedOrganizations: (await response.json()).organizations,
    })
    expect(defaults.sharedOrganizations).toBeDefined()
    return defaults.sharedOrganizations!
  }
  const snapshot = async (f: typeof first) =>
    decode(
      snapshotSchema,
      await (
        await fetch(`http://127.0.0.1:${f.runtime.port}/api/snapshot`, {
          headers: { Authorization: `Bearer ${f.token}` },
        })
      ).json(),
    )
  try {
    for (const f of [first, second]) {
      f.runtime.services.store.update((workspace) => ({
        ...workspace,
        repositories: [
          ...workspace.repositories,
          { id: 'folder', kind: 'folder', name: 'Notes', path: f.directory, branch: '' },
        ],
      }))
    }
    expect((await assign(first, 'project', null, { name: 'Platform' })).status).toBe(200)
    const organization = (await exchange(first)).names[0]!
    expect((await assign(first, 'folder', null, { id: organization.id })).status).toBe(200)
    const saveResources = (value: typeof resources) =>
      first.call('settings/save', {
        scope: 'organization',
        organizationId: organization.id,
        before: {},
        after: { resources: value },
      })
    expect(
      (
        await saveResources({
          ...resources,
          mcpServers: [{ ...resources.mcpServers[0]!, headerValues: { authorization: 'fixture' } }],
        })
      ).status,
    ).toBe(400)
    expect((await saveResources(resources)).status).toBe(200)
    await exchange(second, await exchange(first))
    const received = await vi.waitFor(async () => {
      const current = await snapshot(second)
      expect(
        current.workspace.repositories.find((entry) => entry.id === 'project')?.gitIdentity,
      ).toBe('github.com/team/project')
      return current
    })
    const repo = received.workspace.repositories.find((entry) => entry.id === 'project')!
    const folder = received.workspace.repositories.find((entry) => entry.id === 'folder')!
    expect(received.sharedOrganizationsSupported).toBe(true)
    expect(repo).toMatchObject({ organization: 'Platform', organizationId: organization.id })
    expect(resolveScopedSettings(received.defaults, repo).resources).toMatchObject(resources)
    expect(
      (
        await second.call('settings/organization', {
          action: 'assign',
          repositoryId: 'project',
          before: organization.id,
          target: null,
        })
      ).status,
    ).toBe(409)
    const projectInstructions = 'Review the repository configuration.'
    expect(
      (
        await second.save('project', {
          resources: decode(resourceSettingsSchema, {
            additionalInstructions: projectInstructions,
          }),
        })
      ).status,
    ).toBe(200)
    const withProject = await snapshot(second)
    expect(
      resolveScopedSettings(withProject.defaults, repo).resources?.additionalInstructions,
    ).toBe(`${resources.additionalInstructions}\n\n${projectInstructions}`)
    expect(folder.organizationId).toBeUndefined()
    expect(
      resolveScopedSettings(received.defaults, folder).resources?.additionalInstructions,
    ).toBeUndefined()
    expect((await assign(second, 'folder', null, { id: organization.id })).status).toBe(200)
    const linked = await snapshot(second)
    expect(
      resolveScopedSettings(
        linked.defaults,
        linked.workspace.repositories.find((entry) => entry.id === 'folder'),
      ).resources,
    ).toMatchObject(resources)
    expect((await assign(second, 'project', organization.id, null)).status).toBe(200)
    await exchange(first, await exchange(second))
    const unlinked = await snapshot(first)
    expect(
      unlinked.workspace.repositories.find((entry) => entry.id === 'project')?.organizationId,
    ).toBeUndefined()
    expect(
      unlinked.workspace.repositories.find((entry) => entry.id === 'folder')?.organizationId,
    ).toBe(organization.id)
  } finally {
    await Promise.all([first.close(), second.close()])
  }
})

it('syncs independently edited names and defaults across clones and retains local checkout labels', async () => {
  const a = await fixture(),
    b = await fixture()
  try {
    await a.read('project')
    await b.read('project')
    b.runtime.services.store.update((workspace) => ({
      ...workspace,
      repositories: workspace.repositories.map((repo) => ({ ...repo, name: 'app' })),
    }))
    expect((await a.save('project', { projectName: 'Customer Portal' })).status).toBe(200)
    expect(
      (await b.save('project', { taskDefaults: { setupCommand: 'pnpm install' } })).status,
    ).toBe(200)
    const aShared = a.runtime.services.defaults.get().scopedSettings!.shared
    const bShared = b.runtime.services.defaults.get().scopedSettings!.shared
    expect((await a.call('settings/sync', { shared: bShared })).status).toBe(200)
    expect((await b.call('settings/sync', { shared: aShared })).status).toBe(200)
    for (const [f, local] of [
      [a, 'Project'],
      [b, 'app'],
    ] as const) {
      expect((await f.read('project')).value).toMatchObject({
        projectName: 'Customer Portal',
        taskDefaults: { setupCommand: 'pnpm install' },
      })
      const snapshot = await Effect.runPromise(
        runtimeSnapshot(f.runtime.services, { id: 'owner', owner: true }),
      )
      expect(snapshot.workspace.repositories.find((repo) => repo.id === 'project')).toMatchObject({
        name: 'Customer Portal',
        localName: local,
      })
      expect(f.runtime.services.store.get().repositories[0].name).toBe(local)
    }
    expect(
      (await a.save('project', { ...(await a.read('project')).value, projectName: null })).status,
    ).toBe(200)
    expect(
      (
        await b.call('settings/sync', {
          shared: a.runtime.services.defaults.get().scopedSettings!.shared,
        })
      ).status,
    ).toBe(200)
    const reset = await Effect.runPromise(
      runtimeSnapshot(b.runtime.services, { id: 'owner', owner: true }),
    )
    expect(reset.workspace.repositories.find((repo) => repo.id === 'project')?.name).toBe('app')
  } finally {
    await a.close()
    await b.close()
  }
})

it('rejects stale icon saves after the project remote changes', async () => {
  const f = await fixture()
  try {
    await f.read('project')
    await f.runtime.services.git.command(f.directory, [
      'remote',
      'set-url',
      'origin',
      'https://github.com/team/different.git',
    ])
    const response = await f.icon({
      repositoryId: 'project',
      expectedGitIdentity: 'github.com/team/project',
    })
    expect(response.status).toBe(409)
    expect(f.runtime.services.defaults.get().scopedSettings?.shared).toBeUndefined()
  } finally {
    await f.close()
  }
})

it('exposes built-in profiles before setup, saves only overrides and keeps existing task launches intact', async () => {
  const f = await fixture()
  try {
    const read = async (scope: SettingsScope) => {
      const response = await f.call('settings/read', { scope, includeAgents: true })
      expect(response.status).toBe(200)
      return decode(scopedSettingsResultSchema, await response.json())
    }
    const baseline = builtInAgentPresets().find((agent) => agent.provider === 'claude')!
    const initial = await read('global')
    expect(initial.value.agents).toEqual([])
    expect(initial.inherited.agents).toEqual(builtInAgentPresets())
    expect(f.runtime.services.store.get().agents).toEqual([])
    const save = async (scope: SettingsScope, agents: typeof initial.value.agents) => {
      const previous = await read(scope)
      const response = await f.call('settings/save', {
        scope,
        includeAgents: true,
        before: previous.value,
        after: { ...previous.value, agents },
      })
      expect(response.status).toBe(200)
    }
    await save('global', [{ ...baseline, model: 'shared-model' }])
    const task = f.runtime.services.tasks.create({
      title: 'Built-in launch',
      repositoryId: 'project',
      agentId: baseline.id,
      objective: '',
    })
    expect(task.harness).toMatchObject({ provider: 'claude', model: 'shared-model' })
    await save('environment', [{ ...baseline, model: 'computer-model' }])
    expect(
      f.runtime.services.store.agentsFor('project').find((agent) => agent.id === baseline.id)
        ?.model,
    ).toBe('computer-model')
    await save('environment', [])
    expect(
      f.runtime.services.store.agentsFor('project').find((agent) => agent.id === baseline.id)
        ?.model,
    ).toBe('shared-model')
    await save('global', [])
    expect(
      f.runtime.services.store.agentsFor('project').find((agent) => agent.id === baseline.id),
    ).toEqual(baseline)
    expect(f.runtime.services.store.task(task.id).harness?.model).toBe('shared-model')
  } finally {
    await f.close()
  }
})

it('shares global and remote project settings across runtimes while preserving local overrides and reset revisions', async () => {
  const a = await fixture(),
    b = await fixture()
  try {
    expect((await a.call('settings/read', { scope: 'global' }, 'invalid')).status).toBe(401)
    expect(
      (
        await a.save('global', {
          taskDefaults: {
            setupCommand: 'global',
            harness: defaultTaskHarness('claude'),
            permission: 'ask',
          },
        })
      ).status,
    ).toBe(200)
    expect(
      (
        await a.save('environment', {
          taskDefaults: { setupCommand: 'environment', execution: 'worktree' },
        })
      ).status,
    ).toBe(200)
    expect(
      (
        await a.save('project', {
          taskDefaults: { setupCommand: 'project' },
          prompts: [{ id: 'review', name: 'review', text: 'Review changes' }],
        })
      ).status,
    ).toBe(200)
    expect(
      (await a.save('environment-project', { taskDefaults: { setupCommand: '' } })).status,
    ).toBe(200)
    expect(a.runtime.services.store.taskDefaults('project')).toMatchObject({
      setupCommand: '',
      execution: 'worktree',
      harness: { provider: 'claude', permission: 'ask' },
    })
    const shared = a.runtime.services.defaults.get().scopedSettings?.shared
    expect((await b.call('settings/sync', { shared })).status).toBe(200)
    await b.read('project')
    expect(b.runtime.services.store.taskDefaults('project')).toMatchObject({
      setupCommand: 'project',
      execution: 'main',
      harness: { provider: 'claude' },
    })
    expect((await b.read('environment')).value).toEqual({})
    expect((await b.read('project')).value.prompts?.[0].text).toBe('Review changes')
    expect((await a.save('global', {})).status).toBe(200)
    const reset = a.runtime.services.defaults.get().scopedSettings?.shared
    await b.call('settings/sync', { shared: reset })
    await b.call('settings/sync', { shared })
    expect((await b.read('global')).value).toEqual({})
  } finally {
    await a.close()
    await b.close()
  }
})

it('preserves configured legacy defaults, rejects stale edits and checks remote changes before project saves', async () => {
  const f = await fixture()
  try {
    f.runtime.services.defaults.save({
      harness: defaultTaskHarness('claude'),
      setupCommand: 'legacy',
      permission: 'ask',
    })
    const old = await f.read('global')
    expect((await f.save('global', { taskDefaults: { setupCommand: 'global' } })).status).toBe(200)
    expect(f.runtime.services.store.taskDefaults('project').setupCommand).toBe('legacy')
    expect(
      (await f.call('settings/save', { scope: 'global', before: old.value, after: {} })).status,
    ).toBe(409)
    const project = await f.read('project')
    await f.runtime.services.git.command(f.directory, [
      'remote',
      'set-url',
      'origin',
      'https://github.com/team/fork.git',
    ])
    expect(
      (
        await f.call('settings/save', {
          scope: 'project',
          repositoryId: 'project',
          projectKey: project.projectKey,
          before: project.value,
          after: { taskDefaults: { setupCommand: 'wrong-repo' } },
        })
      ).status,
    ).toBe(409)
    expect((await f.save('environment', {})).status).toBe(200)
    expect(f.runtime.services.store.taskDefaults('project').setupCommand).toBe('global')
    await f.runtime.services.git.command(f.directory, ['remote', 'remove', 'origin'])
    expect(
      (await f.call('settings/read', { scope: 'project', repositoryId: 'project' })).status,
    ).toBe(400)
    expect(
      (await f.save('environment-project', { taskDefaults: { setupCommand: 'local' } })).status,
    ).toBe(200)
  } finally {
    await f.close()
  }
})

it('keeps environment MCP literals private and excludes them and installed ACP IDs from shared scopes', async () => {
  const f = await fixture()
  try {
    const server = decode(mcpServerSchema, {
      name: 'tools',
      transport: 'stdio',
      enabled: true,
      command: 'tools',
      args: [],
      envValues: { TOKEN: 'private-mcp-token' },
    })
    const value = { resources: { mcpServers: [server], skills: [] } }
    expect((await f.save('global', value)).status).toBe(400)
    const response = await f.save('environment', value)
    expect(response.status).toBe(200)
    expect(await response.text()).not.toContain('private-mcp-token')
    const previous = await f.read('environment')
    expect(JSON.stringify(previous)).not.toContain('private-mcp-token')
    expect(
      (
        await f.call('settings/save', {
          scope: 'environment',
          before: previous.value,
          after: { ...previous.value, taskDefaults: { setupCommand: 'test' } },
        })
      ).status,
    ).toBe(200)
    expect(
      f.runtime.services.store.projectSettings('project').resources?.mcpServers[0].envValues?.TOKEN,
    ).toBe('private-mcp-token')
    for (const [path, input] of [
      ['setup/read', {}],
      ['models/preference', { key: 'codex:test', favorite: true }],
    ] as const) {
      const result = await f.call(path, input)
      expect(result.status).toBe(200)
      expect(await result.text()).not.toContain('private-mcp-token')
    }
    expect(
      (
        await f.save('global', {
          taskDefaults: {
            harness: { ...defaultTaskHarness('acp'), acpInstallationId: 'local-install' },
          },
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await f.save('global', {
          prompts: [
            { id: 'a', name: 'review', text: 'a' },
            { id: 'b', name: 'Review', text: 'b' },
          ],
        })
      ).status,
    ).toBe(400)
  } finally {
    await f.close()
  }
})

it('shares pinned catalog skills without local paths and rejects nonportable local bundles', async () => {
  const f = await fixture()
  try {
    const skill = {
      name: 'review',
      description: 'Review',
      enabled: true,
      content: 'Review carefully',
      sourcePath: '/local/skills/review/SKILL.md',
    }
    expect(
      (await f.save('global', { resources: { mcpServers: [], skills: [skill] } })).status,
    ).toBe(400)
    const catalog = {
      ...skill,
      sourceUrl: 'https://skills.sh/team/tools/review',
      sourceRevision: 'a'.repeat(40),
    }
    expect(
      (await f.save('global', { resources: { mcpServers: [], skills: [catalog] } })).status,
    ).toBe(200)
    const shared = (await f.read('global')).value.resources?.skills[0]
    expect(shared?.sourcePath).toBeUndefined()
    expect(shared?.sourceRevision).toBe(catalog.sourceRevision)
    expect(shared?.content).toBe(skill.content)
  } finally {
    await f.close()
  }
})

it('rejects simultaneous project saves based on the same prior document', async () => {
  const f = await fixture()
  try {
    const prior = await f.read('project')
    const results = await Promise.all(
      ['one', 'two'].map((setupCommand) =>
        f.call('settings/save', {
          scope: 'project',
          repositoryId: 'project',
          projectKey: prior.projectKey,
          before: prior.value,
          after: { taskDefaults: { setupCommand } },
        }),
      ),
    )
    expect(results.map((result) => result.status).sort((a, b) => a - b)).toEqual([200, 409])
  } finally {
    await f.close()
  }
})

it('inherits named configurations through four scopes, syncs by Git remote, and preserves tools during independent edits', async () => {
  const a = await fixture(),
    b = await fixture()
  try {
    const agent = {
      ...defaultTaskHarness('codex'),
      id: 'writer',
      name: 'Writer',
      permission: 'ask' as const,
    }
    const readAgents = async (scope: SettingsScope) => {
      const response = await a.call('settings/read', {
        scope,
        repositoryId: 'project',
        includeAgents: true,
      })
      expect(response.status).toBe(200)
      return decode(scopedSettingsResultSchema, await response.json())
    }
    const saveAgents = async (scope: SettingsScope, model: string) => {
      const previous = await readAgents(scope)
      const response = await a.call('settings/save', {
        scope,
        repositoryId: 'project',
        includeAgents: true,
        projectKey: previous.projectKey,
        before: previous.value,
        after: { ...previous.value, agents: [{ ...agent, model }] },
      })
      expect(response.status).toBe(200)
      return decode(scopedSettingsResultSchema, await response.json())
    }
    await saveAgents('global', 'global')
    await saveAgents('environment', 'environment')
    await saveAgents('project', 'project')
    await saveAgents('environment-project', 'local-project')
    expect(
      a.runtime.services.store.agentsFor('project').find((agent) => agent.id === 'writer'),
    ).toMatchObject({ id: 'writer', model: 'local-project' })
    expect(
      (await readAgents('environment-project')).inherited.agents?.find(
        (agent) => agent.id === 'writer',
      ),
    ).toMatchObject({ id: 'writer', model: 'project' })
    const previous = await readAgents('environment-project')
    expect(
      (
        await a.call('settings/save', {
          scope: 'environment-project',
          repositoryId: 'project',
          includeAgents: true,
          before: previous.value,
          after: { agents: [] },
        })
      ).status,
    ).toBe(200)
    expect(
      a.runtime.services.store.agentsFor('project').find((agent) => agent.id === 'writer'),
    ).toMatchObject({ id: 'writer', model: 'project' })
    const shared = a.runtime.services.defaults.get().scopedSettings?.shared
    expect((await b.call('settings/sync', { shared })).status).toBe(200)
    await b.read('project')
    expect(
      b.runtime.services.store.agentsFor('project').find((entry) => entry.id === 'writer')?.model,
    ).toBe('project')
    const beforeDefaults = await a.read('global')
    await saveAgents('global', 'global-new')
    expect(
      (
        await a.call('settings/save', {
          scope: 'global',
          before: beforeDefaults.value,
          after: { ...beforeDefaults.value, taskDefaults: { permission: 'read-only' } },
        })
      ).status,
    ).toBe(200)
    expect(
      a.runtime.services.defaults
        .get()
        .scopedSettings?.shared.find((entry) => entry.key === 'global')?.value.agents?.[0].model,
    ).toBe('global-new')
    const beforeAgents = await readAgents('global')
    await a.save('global', {
      taskDefaults: { permission: 'ask' },
      prompts: [{ id: 'p', name: 'p', text: 'Keep' }],
    })
    expect(
      (
        await a.call('settings/save', {
          scope: 'global',
          includeAgents: true,
          before: beforeAgents.value,
          after: { agents: [{ ...agent, model: 'last' }] },
        })
      ).status,
    ).toBe(200)
    expect((await a.read('global')).value).toMatchObject({
      taskDefaults: { permission: 'ask' },
      prompts: [{ text: 'Keep' }],
      agents: [{ model: 'last' }],
    })
    const stale = await readAgents('global')
    await saveAgents('global', 'newer')
    expect(
      (
        await a.call('settings/save', {
          scope: 'global',
          includeAgents: true,
          before: stale.value,
          after: { agents: [] },
        })
      ).status,
    ).toBe(409)
  } finally {
    await a.close()
    await b.close()
  }
})

it('copies scoped configurations into threads and rejects shared host-specific installations and nested credentials', async () => {
  const f = await fixture()
  try {
    const read = async () => {
      const response = await f.call('settings/read', { scope: 'global', includeAgents: true })
      return decode(scopedSettingsResultSchema, await response.json())
    }
    const agent = {
      ...defaultTaskHarness('claude'),
      id: 'reviewer',
      name: 'Reviewer',
      instructions: 'Original instructions',
    }
    const before = await read()
    expect(
      (
        await f.call('settings/save', {
          scope: 'global',
          includeAgents: true,
          before: before.value,
          after: { agents: [agent] },
        })
      ).status,
    ).toBe(200)
    const task = f.runtime.services.tasks.create({
      title: 'Copied',
      repositoryId: 'project',
      agentId: agent.id,
      objective: '',
    })
    expect(task.harness?.instructions).toBe('Original instructions')
    const stored = await read()
    expect(
      (
        await f.call('settings/save', {
          scope: 'global',
          includeAgents: true,
          before: stored.value,
          after: { agents: [] },
        })
      ).status,
    ).toBe(200)
    expect(f.runtime.services.store.task(task.id).harness?.instructions).toBe(
      'Original instructions',
    )
    const empty = await read()
    expect(
      (
        await f.call('settings/save', {
          scope: 'global',
          includeAgents: true,
          before: empty.value,
          after: {
            agents: [{ ...agent, provider: 'acp', acpInstallationId: 'host-installation' }],
          },
        })
      ).status,
    ).toBe(400)
    const server = decode(mcpServerSchema, {
      name: 'private',
      transport: 'stdio',
      command: 'server',
      envValues: { TOKEN: 'secret' },
      enabled: true,
    })
    expect(
      (
        await f.call('settings/save', {
          scope: 'global',
          includeAgents: true,
          before: empty.value,
          after: { agents: [{ ...agent, resources: { skills: [], mcpServers: [server] } }] },
        })
      ).status,
    ).toBe(400)
    expect((await read()).value.agents).toEqual([])
  } finally {
    await f.close()
  }
})

it('edits legacy server overrides without treating private preset metadata as a conflict', async () => {
  const f = await fixture()
  try {
    const preset = { ...defaultTaskHarness('codex'), id: 'legacy', name: 'Legacy' }
    f.runtime.services.store.update((workspace) => ({
      ...workspace,
      agents: [{ ...preset, model: 'local', globalPreset: preset, serverOverride: true }],
    }))
    const response = await f.call('settings/read', { scope: 'environment', includeAgents: true })
    const before = decode(scopedSettingsResultSchema, await response.json())
    expect(before.value.agents).toMatchObject([{ id: 'legacy', model: 'local' }])
    expect(
      (
        await f.call('settings/save', {
          scope: 'environment',
          includeAgents: true,
          before: before.value,
          after: { agents: [{ ...preset, model: 'edited' }] },
        })
      ).status,
    ).toBe(200)
    expect(f.runtime.services.store.agentsFor().find((agent) => agent.id === 'legacy')?.model).toBe(
      'edited',
    )
  } finally {
    await f.close()
  }
})

it('inherits lifecycle policy across all four scopes and resets individual overrides', async () => {
  const f = await fixture()
  try {
    expect(
      (
        await f.save('global', {
          taskBehavior: {
            quotaResume: true,
            quotaSnooze: true,
            inactiveDays: 3,
            autoArchiveSettled: true,
            archiveAfterSettledDays: 7,
          },
          taskDefaults: { submodules: 'recursive' },
        })
      ).status,
    ).toBe(200)
    expect(
      (await f.save('environment', { taskBehavior: { quotaResume: false, settleInactive: true } }))
        .status,
    ).toBe(200)
    expect(
      (await f.save('project', { taskBehavior: { inactiveDays: 7, archiveAfterSettledDays: 14 } }))
        .status,
    ).toBe(200)
    expect(
      (await f.save('environment-project', { taskBehavior: { quotaResume: true } })).status,
    ).toBe(200)
    expect(f.runtime.services.store.projectSettings('project')).toMatchObject({
      taskBehavior: {
        quotaResume: true,
        quotaSnooze: true,
        inactiveDays: 7,
        settleInactive: true,
        autoArchiveSettled: true,
        archiveAfterSettledDays: 14,
      },
      taskDefaults: { submodules: 'recursive' },
    })
    expect((await f.save('environment-project', { taskBehavior: {} })).status).toBe(200)
    expect(f.runtime.services.store.projectSettings('project').taskBehavior?.quotaResume).toBe(
      false,
    )
    expect(f.runtime.services.store.taskDefaults('project').submodules).toBe('recursive')
    expect((await f.save('global', { taskBehavior: { inactiveDays: 0 } })).status).toBe(400)
    expect((await f.save('global', { taskBehavior: { inactiveDays: 366 } })).status).toBe(400)
    expect((await f.save('global', { taskBehavior: { archiveAfterSettledDays: 0 } })).status).toBe(
      400,
    )
    expect(
      (await f.save('global', { taskBehavior: { archiveAfterSettledDays: 366 } })).status,
    ).toBe(400)
  } finally {
    await f.close()
  }
})

it('shares uploaded project icons and resets across different runtime repository IDs', async () => {
  const a = await fixture(),
    b = await fixture()
  try {
    await a.save('project', { taskDefaults: { setupCommand: 'pnpm install' } })
    await b.read('project')
    b.runtime.services.store.update((workspace) => ({
      ...workspace,
      repositories: workspace.repositories.map((repo) => ({ ...repo, id: 'other-project' })),
    }))
    const image = await sharp({
      create: { width: 2, height: 2, channels: 4, background: '#ff0000' },
    })
      .png()
      .toBuffer()
    expect((await a.icon({ repositoryId: 'project', data: image.toString('base64') })).status).toBe(
      200,
    )
    const uploaded = a.runtime.services.defaults.get().scopedSettings?.shared
    expect((await a.read('project')).value.taskDefaults?.setupCommand).toBe('pnpm install')
    expect((await b.call('settings/sync', { shared: uploaded })).status).toBe(200)
    const snapshot = await Effect.runPromise(
      runtimeSnapshot(b.runtime.services, { id: 'owner', owner: true }),
    )
    const icon = snapshot.workspace.repositories.find(
      (repo) => repo.id === 'other-project',
    )?.iconOverride
    expect(icon).toMatch(/^data:image\/png;base64,/)
    const preset = projectIconChoices.find(
      (choice) => choice.label === 'Rocket' && choice.kind === 'emoji',
    )
    expect(preset).toBeDefined()
    expect(
      (await a.icon({ repositoryId: 'project', data: preset?.data.split(',')[1] })).status,
    ).toBe(200)
    const selected = a.runtime.services.defaults.get().scopedSettings?.shared
    await b.call('settings/sync', { shared: selected })
    const picked = await Effect.runPromise(
      runtimeSnapshot(b.runtime.services, { id: 'owner', owner: true }),
    )
    expect(
      picked.workspace.repositories.find((repo) => repo.id === 'other-project')?.iconOverride,
    ).toBe(
      a.runtime.services.defaults
        .get()
        .scopedSettings?.shared.find((entry) => entry.key === 'project:github.com/team/project')
        ?.value.projectIcon,
    )
    // Keep an old local upload to verify that a shared reset suppresses it.
    b.runtime.services.store.update((workspace) => ({
      ...workspace,
      repositories: workspace.repositories.map((repo) => ({ ...repo, iconOverride: icon })),
    }))
    expect((await a.icon({ repositoryId: 'project' })).status).toBe(200)
    const reset = a.runtime.services.defaults.get().scopedSettings?.shared
    await b.call('settings/sync', { shared: reset })
    await b.call('settings/sync', { shared: uploaded })
    const cleared = await Effect.runPromise(
      runtimeSnapshot(b.runtime.services, { id: 'owner', owner: true }),
    )
    expect(
      cleared.workspace.repositories.find((repo) => repo.id === 'other-project')?.iconOverride,
    ).toBeUndefined()
    expect(
      b.runtime.services.defaults
        .get()
        .scopedSettings?.shared.find((entry) => entry.key === 'project:github.com/team/project')
        ?.value.projectIcon,
    ).toBeNull()
  } finally {
    await a.close()
    await b.close()
  }
})

it('persists, syncs and clears the default server without replacing other project settings', async () => {
  const f = await fixture()
  try {
    expect(
      (
        await f.save('project', {
          taskDefaults: { defaultServerId: 'http://linux:8787', setupCommand: 'pnpm install' },
        })
      ).status,
    ).toBe(200)
    expect((await f.read('project')).value.taskDefaults).toEqual({
      defaultServerId: 'http://linux:8787',
      setupCommand: 'pnpm install',
    })
    const shared = f.runtime.services.defaults.get().scopedSettings?.shared ?? []
    expect(
      shared.find((entry) => entry.key === 'project:github.com/team/project')?.value.taskDefaults
        ?.defaultServerId,
    ).toBe('http://linux:8787')
    expect(
      (
        await f.call('settings/sync', {
          shared: shared.map((entry) =>
            updateSharedSettingsEntry(
              entry.key,
              entry,
              { ...entry.value, taskDefaults: { setupCommand: 'pnpm install' } },
              { updatedAt: entry.updatedAt + 1, changeId: 'reset' },
            ),
          ),
        })
      ).status,
    ).toBe(200)
    expect((await f.read('project')).value.taskDefaults).toEqual({ setupCommand: 'pnpm install' })
  } finally {
    await f.close()
  }
})

it('merges independent settings categories while rejecting conflicting edits to the same category', async () => {
  const f = await fixture()
  try {
    for (const scope of ['global', 'environment', 'project', 'environment-project'] as const) {
      const previous = await f.read(scope)
      const save = (after: ScopedSettingsValue) =>
        f.call('settings/save', {
          scope,
          repositoryId: 'project',
          projectKey: previous.projectKey,
          before: previous.value,
          after: { ...previous.value, ...after },
        })
      const responses = await Promise.all([
        save({ taskDefaults: { setupCommand: 'setup' } }),
        save({ taskBehavior: { quotaResume: true } }),
        save({ prompts: [{ id: 'review', name: 'review', text: 'Review carefully' }] }),
      ])
      expect(responses.map((response) => response.status)).toEqual([200, 200, 200])
      expect((await f.read(scope)).value).toMatchObject({
        taskDefaults: { setupCommand: 'setup' },
        taskBehavior: { quotaResume: true },
        prompts: [{ text: 'Review carefully' }],
      })
      expect((await save({ taskDefaults: { setupCommand: 'stale' } })).status).toBe(409)
      // Removing a category is still an edit and must preserve other categories.
      const current = await f.read(scope)
      expect(
        (
          await f.call('settings/save', {
            scope,
            repositoryId: 'project',
            projectKey: current.projectKey,
            before: current.value,
            after: { ...current.value, taskDefaults: undefined },
          })
        ).status,
      ).toBe(200)
      expect((await f.read(scope)).value).toMatchObject({ taskBehavior: { quotaResume: true } })
      expect((await f.read(scope)).value.taskDefaults).toBeUndefined()
    }
  } finally {
    await f.close()
  }
})

it('preserves newer private tools during defaults edits and does not rewrite unchanged shared settings', async () => {
  const f = await fixture()
  try {
    const previous = await f.read('environment')
    const server = decode(mcpServerSchema, {
      name: 'private',
      transport: 'stdio',
      command: 'tools',
      enabled: true,
      envValues: { TOKEN: 'private-token' },
    })
    expect(
      (await f.save('environment', { resources: { mcpServers: [server], skills: [] } })).status,
    ).toBe(200)
    const response = await f.call('settings/save', {
      scope: 'environment',
      before: previous.value,
      after: { ...previous.value, taskDefaults: { setupCommand: 'new' } },
    })
    expect(response.status).toBe(200)
    expect(await response.text()).not.toContain('private-token')
    expect(
      f.runtime.services.defaults.get().scopedSettings?.environment.resources?.mcpServers[0]
        .envValues?.TOKEN,
    ).toBe('private-token')
    await f.save('global', { taskDefaults: { setupCommand: 'shared' } })
    const shared = f.runtime.services.defaults.get().scopedSettings?.shared
    expect((await f.save('global', { taskDefaults: { setupCommand: 'shared' } })).status).toBe(200)
    expect(f.runtime.services.defaults.get().scopedSettings?.shared).toEqual(shared)
  } finally {
    await f.close()
  }
})

it('clears profiles when an agent-only save omits agents while retaining independent defaults', async () => {
  const f = await fixture()
  try {
    const read = async () =>
      decode(
        scopedSettingsResultSchema,
        await (
          await f.call('settings/read', {
            scope: 'environment',
            includeAgents: true,
          })
        ).json(),
      )
    const before = await read()
    expect(
      (
        await f.call('settings/save', {
          scope: 'environment',
          includeAgents: true,
          before: before.value,
          after: { agents: [{ ...defaultTaskHarness('codex'), id: 'writer', name: 'Writer' }] },
        })
      ).status,
    ).toBe(200)
    const previous = await read()
    await f.save('environment', { taskDefaults: { setupCommand: 'keep' } })
    expect(
      (
        await f.call('settings/save', {
          scope: 'environment',
          includeAgents: true,
          before: previous.value,
          after: {},
        })
      ).status,
    ).toBe(200)
    expect((await read()).value).toMatchObject({
      agents: [],
      taskDefaults: { setupCommand: 'keep' },
    })
  } finally {
    await f.close()
  }
})

it('syncs project pin and archive as independent categories and unarchives a re-added folder', async () => {
  const a = await fixture(),
    b = await fixture()
  try {
    const organization = async (f: typeof a) =>
      (
        await Effect.runPromise(runtimeSnapshot(f.runtime.services, { id: 'owner', owner: true }))
      ).workspace.repositories.find((repo) => repo.id === 'project')
    const thread = {
      id: 'thread',
      title: 'Existing work',
      repositoryId: 'project',
      agentId: '',
      status: 'done',
      createdAt: '2026-10-16T00:00:00Z',
      messages: [],
      files: [],
      draft: '',
      example: false,
    }
    b.runtime.services.store.update((workspace) => ({
      ...workspace,
      tasks: [...workspace.tasks, decode(taskSchema, thread)],
    }))
    const threadsBefore = b.runtime.services.store.get().tasks
    expect(threadsBefore.map((task) => task.id)).toContain('thread')
    // Concurrent edits on two computers, each unaware of the other and never online together.
    expect(
      (await a.save('project', { ...(await a.read('project')).value, projectPinned: true })).status,
    ).toBe(200)
    expect(
      (await b.save('project', { ...(await b.read('project')).value, projectArchived: true }))
        .status,
    ).toBe(200)
    const aShared = a.runtime.services.defaults.get().scopedSettings!.shared
    const bShared = b.runtime.services.defaults.get().scopedSettings!.shared
    expect((await a.call('settings/sync', { shared: bShared })).status).toBe(200)
    expect((await b.call('settings/sync', { shared: aShared })).status).toBe(200)
    for (const f of [a, b])
      expect(await organization(f)).toMatchObject({ pinned: true, archived: true })
    expect(b.runtime.services.store.get().tasks).toEqual(threadsBefore)
    // Archiving leaves the stored project record and its local name untouched.
    expect(b.runtime.services.store.get().repositories[0]).toMatchObject({ name: 'Project' })
    expect(b.runtime.services.store.get().repositories[0].archived).toBeUndefined()

    const added = await fetch(`http://127.0.0.1:${b.runtime.port}/api/scm/repositories/add`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${b.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ source: 'local', name: 'Project', path: b.directory }),
    })
    expect(added.status).toBe(200)
    expect(b.runtime.services.store.get().repositories).toHaveLength(1)
    expect(await organization(b)).toMatchObject({ pinned: true, archived: false })
    // Restoring keeps the same project record, so existing threads stay attached unchanged.
    expect(b.runtime.services.store.get().tasks).toEqual(threadsBefore)
    // The unarchive is a newer revision, so it wins once the other computer syncs.
    expect(
      (
        await a.call('settings/sync', {
          shared: b.runtime.services.defaults.get().scopedSettings!.shared,
        })
      ).status,
    ).toBe(200)
    expect(await organization(a)).toMatchObject({ pinned: true, archived: false })
  } finally {
    await a.close()
    await b.close()
  }
})

it('keeps pin and archive on this computer for local-only projects and rejects broad scopes', async () => {
  const f = await fixture()
  try {
    await f.runtime.services.git.command(f.directory, ['remote', 'remove', 'origin'])
    const previous = await f.read('environment-project')
    expect(
      (
        await f.save('environment-project', {
          ...previous.value,
          projectPinned: true,
          projectArchived: true,
        })
      ).status,
    ).toBe(200)
    expect(f.runtime.services.store.get().repositories[0]).toMatchObject({
      pinned: true,
      archived: true,
    })
    expect(f.runtime.services.defaults.get().scopedSettings?.shared ?? []).toEqual([])
    const snapshot = await Effect.runPromise(
      runtimeSnapshot(f.runtime.services, { id: 'owner', owner: true }),
    )
    expect(snapshot.projectOrganizationSupported).toBe(true)
    expect(snapshot.workspace.repositories[0]).toMatchObject({ pinned: true, archived: true })
    expect((await f.save('global', { projectPinned: true })).status).toBe(400)
    expect((await f.save('environment', { projectArchived: true })).status).toBe(400)
  } finally {
    await f.close()
  }
})

it('keeps agent values and local installations out of shared saves and sync while preserving local overrides', async () => {
  const f = await fixture()
  try {
    const privateHarness = {
      ...defaultTaskHarness('codex'),
      env: { TOKEN: 'private-agent-fixture-marker' },
      executablePath: '/local/codex',
    }
    expect(
      (await f.save('environment', { taskDefaults: { harness: privateHarness } })).status,
    ).toBe(200)
    const before = f.runtime.services.defaults.get().scopedSettings
    for (const value of [
      { taskDefaults: { harness: privateHarness } },
      { agents: [{ ...privateHarness, id: 'private', name: 'Private' }] },
    ]) {
      const includeAgents = 'agents' in value
      const previous = decode(
        scopedSettingsResultSchema,
        await (await f.call('settings/read', { scope: 'global', includeAgents })).json(),
      )
      const save = await f.call('settings/save', {
        scope: 'global',
        includeAgents,
        before: previous.value,
        after: value,
      })
      expect(save.status).toBe(400)
      expect(await save.text()).not.toContain('private-agent-fixture-marker')
      const sync = await f.call('settings/sync', {
        shared: [{ key: 'global', updatedAt: 1, changeId: 'unsafe', value }],
      })
      expect(sync.status).toBe(400)
    }
    expect(f.runtime.services.defaults.get().scopedSettings).toEqual(before)
  } finally {
    await f.close()
  }
})

it('stores shared project agent overrides cleanly when environment defines local launch settings', async () => {
  const a = await fixture(),
    b = await fixture()
  try {
    const baseline = builtInAgentPresets().find((agent) => agent.provider === 'codex')!
    const readAgents = async (f: typeof a, scope: SettingsScope) => {
      const response = await f.call('settings/read', {
        scope,
        repositoryId: 'project',
        includeAgents: true,
      })
      expect(response.status).toBe(200)
      return decode(scopedSettingsResultSchema, await response.json())
    }
    const envBefore = await readAgents(a, 'environment')
    expect(
      (
        await a.call('settings/save', {
          scope: 'environment',
          includeAgents: true,
          before: envBefore.value,
          after: {
            ...envBefore.value,
            agents: [
              {
                ...baseline,
                executablePath: '/opt/local/codex',
                configDirectory: '/Users/dev/.codex',
                env: { LOCAL_ONLY: 'secret-value' },
              },
            ],
          },
        })
      ).status,
    ).toBe(200)
    const projectRead = await readAgents(a, 'project')
    const inheritedCodex = projectRead.inherited.agents?.find((agent) => agent.id === baseline.id)
    expect(inheritedCodex).toBeDefined()
    expect(inheritedCodex?.executablePath).toBeUndefined()
    expect(inheritedCodex?.configDirectory).toBeUndefined()
    expect(inheritedCodex?.env).toBeUndefined()
    const saveProject = await a.call('settings/save', {
      scope: 'project',
      repositoryId: 'project',
      includeAgents: true,
      projectKey: projectRead.projectKey,
      before: projectRead.value,
      after: {
        ...projectRead.value,
        agents: [
          {
            ...inheritedCodex!,
            model: 'gpt-6-shared',
            instructions: 'Shared repo instructions',
            env: {},
          },
        ],
      },
    })
    expect(saveProject.status).toBe(200)
    const storedShared = a.runtime.services.defaults
      .get()
      .scopedSettings?.shared.find((entry) => entry.key === projectRead.projectKey)
      ?.value.agents?.find((agent) => agent.id === baseline.id)
    expect(storedShared).toMatchObject({
      id: baseline.id,
      model: 'gpt-6-shared',
      instructions: 'Shared repo instructions',
    })
    expect(storedShared?.env).toBeUndefined()
    expect(storedShared?.executablePath).toBeUndefined()
    expect(
      a.runtime.services.store.agentsFor('project').find((agent) => agent.id === baseline.id),
    ).toMatchObject({
      model: 'gpt-6-shared',
      instructions: 'Shared repo instructions',
      executablePath: '/opt/local/codex',
      configDirectory: '/Users/dev/.codex',
      env: { LOCAL_ONLY: 'secret-value' },
    })
    const shared = a.runtime.services.defaults.get().scopedSettings?.shared
    expect((await b.call('settings/sync', { shared })).status).toBe(200)
    await readAgents(b, 'project')
    expect(
      b.runtime.services.store.agentsFor('project').find((agent) => agent.id === baseline.id),
    ).toMatchObject({
      model: 'gpt-6-shared',
      instructions: 'Shared repo instructions',
    })
  } finally {
    await a.close()
    await b.close()
  }
})

it('stores shared project default harness and resource overrides cleanly, bumps revision, and preserves computer secrets', async () => {
  const a = await fixture(),
    b = await fixture()
  try {
    expect(
      (
        await a.save('environment', {
          taskDefaults: {
            harness: {
              ...defaultTaskHarness('codex'),
              executablePath: '/opt/local/codex',
              env: { LOCAL_FLAG: '1' },
            },
          },
          resources: decode(resourceSettingsSchema, {
            mcpServers: [
              {
                name: 'tools',
                enabled: true,
                transport: 'stdio',
                command: 'tools-cli',
                envValues: { API_TOKEN: 'computer-only-mcp-secret' },
              },
            ],
            skills: [
              {
                name: 'local-review',
                description: 'Review changes',
                content: 'Inspect diffs carefully.',
                enabled: true,
                sourcePath: '/Users/dev/skills/local-review/SKILL.md',
              },
            ],
          }),
        })
      ).status,
    ).toBe(200)
    const projectRead = await a.read('project')
    expect(projectRead.inherited.taskDefaults?.harness?.executablePath).toBeUndefined()
    expect(projectRead.inherited.taskDefaults?.harness?.env).toBeUndefined()
    expect(projectRead.inherited.resources?.mcpServers[0]?.envValues).toBeUndefined()
    expect(projectRead.inherited.resources?.skills[0]?.sourcePath).toBeUndefined()
    const revisionBefore = a.runtime.services.store.version()
    const saveProject = await a.call('settings/save', {
      scope: 'project',
      repositoryId: 'project',
      projectKey: projectRead.projectKey,
      before: projectRead.value,
      after: {
        ...projectRead.value,
        taskDefaults: {
          harness: {
            ...projectRead.inherited.taskDefaults!.harness!,
            model: 'project-default-model',
            env: {},
          },
        },
        resources: {
          mcpServers: [
            {
              ...projectRead.inherited.resources!.mcpServers[0]!,
              enabled: false,
              envValues: {},
            },
          ],
          skills: [
            {
              ...projectRead.inherited.resources!.skills[0]!,
              content: 'Updated shared skill instructions.',
            },
          ],
        },
      },
    })
    expect(saveProject.status).toBe(200)
    expect(a.runtime.services.store.version()).toBeGreaterThan(revisionBefore)
    expect(a.runtime.services.store.taskDefaults('project').harness).toMatchObject({
      model: 'project-default-model',
      executablePath: '/opt/local/codex',
      env: { LOCAL_FLAG: '1' },
    })
    expect(
      a.runtime.services.store.projectSettings('project').resources?.mcpServers[0],
    ).toMatchObject({
      name: 'tools',
      enabled: false,
      envValues: { API_TOKEN: 'computer-only-mcp-secret' },
    })
    const shared = a.runtime.services.defaults.get().scopedSettings?.shared
    expect(JSON.stringify(shared)).not.toContain('computer-only-mcp-secret')
    expect((await b.call('settings/sync', { shared })).status).toBe(200)
    await b.read('project')
    expect(b.runtime.services.store.taskDefaults('project').harness.model).toBe(
      'project-default-model',
    )
    expect(b.runtime.services.store.projectSettings('project').resources?.skills[0]?.content).toBe(
      'Updated shared skill instructions.',
    )
  } finally {
    await a.close()
    await b.close()
  }
})
