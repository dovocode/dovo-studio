import { expect, it } from 'vite-plus/test'
import {
  computeProjectUsageMap,
  gitRemoteIdentity,
  projectMachineGroups,
  taskProjectGroups,
  preferredProjectEntry,
  projectDefaultServer,
  projectOrganization,
  sortProjectGroupsByUsage,
} from './project-machines'
import { updateSharedSettingsEntry } from './scoped-settings'
import { runtimeDefaultsSchema } from './runtime-setup'
import { taskMachineDraft } from '../../tasks/task-machine-draft'
import { decode } from '../../shared/schema'
import { taskSchema, defaultTaskHarness } from '../../workspace'
it('prefers an explicit shared name even when it equals that computer’s local label', () => {
  const repository = {
    id: 'one',
    name: 'Customer Portal',
    localName: 'Customer Portal',
    sharedName: 'Customer Portal',
    path: '/one',
    branch: 'main',
    gitIdentity: 'github.com/team/app',
  }
  const groups = projectMachineGroups([
    { repository, runtimeId: 'mac' },
    {
      repository: {
        ...repository,
        id: 'two',
        name: 'app',
        localName: 'app',
        sharedName: undefined,
      },
      runtimeId: 'linux',
    },
  ])
  expect(groups[0].name).toBe('Customer Portal')
})
it('matches SSH and HTTPS without publishing credentials or merging different hosts', () => {
  expect(gitRemoteIdentity('git@github.com:Owner/Repo.git')).toBe('github.com/owner/repo')
  expect(gitRemoteIdentity('https://user:secret@github.com/Owner/Repo.git?token=secret')).toBe(
    'github.com/owner/repo',
  )
  expect(gitRemoteIdentity('ssh://git@github.com:22/Owner/Repo.git')).toBe('github.com/owner/repo')
  expect(gitRemoteIdentity('git@ssh.dev.azure.com:v3/org/project/repo')).toBe(
    gitRemoteIdentity('https://dev.azure.com/org/project/_git/repo'),
  )
  expect(gitRemoteIdentity('/local/repo')).toBeUndefined()
  expect(gitRemoteIdentity('file:///local/repo')).toBeUndefined()
  expect(gitRemoteIdentity('C:/repos/App')).toBeUndefined()
  expect(gitRemoteIdentity('C:\\repos\\App')).toBeUndefined()
  expect(gitRemoteIdentity('d:repos/App')).toBeUndefined()
  expect(gitRemoteIdentity('https://one.example/Owner/Repo')).not.toBe(
    gitRemoteIdentity('https://two.example/Owner/Repo'),
  )
})
it('groups verified identities and keeps name-only or local checkouts separate', () => {
  const repository = { id: 'repo', name: 'Repo', branch: 'main', path: '/repo' }
  const groups = projectMachineGroups([
    { runtimeId: 'one', repository: { ...repository, gitIdentity: 'github.com/o/r' } },
    { runtimeId: 'two', repository: { ...repository, gitIdentity: 'github.com/o/r' } },
    { runtimeId: 'one', repository: { ...repository, id: 'local' } },
    { runtimeId: 'two', repository: { ...repository, id: 'local' } },
  ])
  expect(groups).toHaveLength(3)
  expect(groups.find((group) => group.key === 'github.com/o/r')?.entries).toHaveLength(2)
})
it('moves only unsent text into destination defaults without execution state', () => {
  const task = decode(taskSchema, {
    id: 'draft',
    title: 'New task',
    repositoryId: 'source',
    agentId: '',
    status: 'draft',
    createdAt: '2026-09-24T00:00:00Z',
    messages: [],
    files: [],
    draft: 'Please build this',
    example: false,
  })
  const repository = {
    id: 'target',
    name: 'Repo',
    path: '/repo',
    branch: 'main',
    taskDefaults: { execution: 'worktree' as const, setupCommand: 'pnpm install' },
  }
  expect(taskMachineDraft(task, repository)).toMatchObject({
    id: 'draft',
    repositoryId: 'target',
    status: 'draft',
    messages: [],
    draft: 'Please build this',
    execution: 'worktree',
  })
  const scratch = { ...repository, id: 'scratch', kind: 'scratch' as const }
  expect(
    taskMachineDraft({ ...task, autoProject: true, autoProjectExecution: 'worktree' }, scratch),
  ).toMatchObject({ autoProject: true, autoProjectExecution: 'worktree', repositoryId: 'scratch' })
  expect(
    taskMachineDraft({ ...task, autoProject: true, autoProjectExecution: 'main' }, repository),
  ).toMatchObject({ autoProject: undefined, autoProjectExecution: undefined })
  const smartTarget = {
    ...repository,
    taskDefaults: { ...repository.taskDefaults, modelSelection: 'smart' as const },
  }
  expect(
    taskMachineDraft({ ...task, harnessCustomized: true, modelSelection: undefined }, smartTarget),
  ).toMatchObject({ modelSelection: undefined, harnessCustomized: true })
  expect(
    taskMachineDraft(
      { ...task, autoProject: true, harnessCustomized: true, modelSelection: undefined },
      scratch,
    ),
  ).toMatchObject({ autoProject: true, modelSelection: undefined, harnessCustomized: true })
  expect(() =>
    taskMachineDraft({ ...task, messages: [{ id: 'sent', role: 'user', text: 'go' }] }, repository),
  ).toThrow('first prompt')
})
it('normalizes provider alternate clone addresses and escaped paths', () => {
  expect(gitRemoteIdentity('ssh://git@ssh.github.com:443/Owner/Repo.git')).toBe(
    'github.com/owner/repo',
  )
  expect(gitRemoteIdentity('ssh://git@altssh.gitlab.com:443/Group/Repo.git')).toBe(
    'gitlab.com/group/repo',
  )
  expect(gitRemoteIdentity('ssh://git@altssh.bitbucket.org:443/Owner/Repo.git')).toBe(
    'bitbucket.org/owner/repo',
  )
  expect(
    gitRemoteIdentity('https://org.visualstudio.com/DefaultCollection/My%20Project/_git/Repo'),
  ).toBe(gitRemoteIdentity('git@ssh.dev.azure.com:v3/org/My Project/Repo'))
  expect(gitRemoteIdentity('https://host.example/team/%72epo.git/')).toBe('host.example/team/repo')
  expect(gitRemoteIdentity('https://host.example/team/repo%2Fother')).not.toBe(
    gitRemoteIdentity('https://host.example/team/repo/other'),
  )
  expect(gitRemoteIdentity('https://host.example/team/%ZZ')).toBeUndefined()
  expect(gitRemoteIdentity('ssh://git@host.example:2222/team/repo')).toBe(
    'host.example:2222/team/repo',
  )
  expect(gitRemoteIdentity('ssh://git@Host.Example:443/team/repo')).toBe(
    'host.example:443/team/repo',
  )
  expect(gitRemoteIdentity('ssh://git@Host.Example:443/team/repo')).toBe(
    gitRemoteIdentity('ssh://git@host.example:443/team/repo'),
  )
  expect(gitRemoteIdentity('ssh://git@SSH.GITHUB.COM:443/Owner/Repo.git')).toBe(
    'github.com/owner/repo',
  )
})

it('keeps explicit draft permissions when destination defaults are broader', () => {
  const task = decode(taskSchema, {
    id: 'draft',
    title: 'Restricted',
    repositoryId: 'source',
    agentId: '',
    status: 'draft',
    createdAt: '',
    messages: [],
    files: [],
    draft: 'Work',
    example: false,
    harness: { ...defaultTaskHarness('codex'), permission: 'read-only' },
    agentOverrides: { approvalPolicy: 'never', sandboxMode: 'read-only' },
  })
  const moved = taskMachineDraft(task, {
    id: 'target',
    name: 'Target',
    path: '/target',
    branch: 'main',
  })
  expect(moved.harness).toMatchObject({
    permission: 'read-only',
    approvalPolicy: 'never',
    sandboxMode: 'read-only',
  })
  expect(moved.agentOverrides).toBeUndefined()
})
it('preserves provider-bound next-message overrides by rejecting a computer move', () => {
  const task = decode(taskSchema, {
    id: 'draft',
    title: 'Draft',
    repositoryId: 'source',
    agentId: '',
    status: 'draft',
    createdAt: '',
    messages: [],
    files: [],
    draft: 'Keep my settings',
    example: false,
    draftTurnSettings: { provider: 'codex', model: 'specialized-model', reasoning: 'high' },
  })
  expect(() =>
    taskMachineDraft(task, { id: 'target', name: 'Target', path: '/target', branch: '' }),
  ).toThrow('Clear next-message overrides')
  expect(task.draftTurnSettings?.model).toBe('specialized-model')
})
it('uses stable group labels independent of runtime order', () => {
  const entries = ['Project checkout', 'Project'].map((name, index) => ({
    runtimeId: `${index}`,
    repository: { id: 'repo', name, path: '/repo', branch: 'main', gitIdentity: 'host/team/repo' },
  }))
  expect(projectMachineGroups(entries)[0].name).toBe(
    projectMachineGroups([...entries].reverse())[0].name,
  )
})

it('pins one project-free choice and groups the same project across servers', () => {
  const repository = {
    id: 'repo',
    name: 'Project',
    path: '/repo',
    branch: 'main',
    gitIdentity: 'host/team/project',
  }
  const groups = taskProjectGroups([
    { runtimeId: 'local', repository },
    { runtimeId: 'remote', repository: { ...repository, id: 'copy' } },
    {
      runtimeId: 'local',
      repository: {
        ...repository,
        id: 'scratch',
        kind: 'scratch' as const,
        gitIdentity: undefined,
      },
    },
    {
      runtimeId: 'remote',
      repository: {
        ...repository,
        id: 'scratch',
        kind: 'scratch' as const,
        gitIdentity: undefined,
      },
    },
  ])
  expect(groups.map((group) => group.name)).toEqual(['No Project', 'Project'])
  expect(groups[0].entries).toHaveLength(2)
  expect(groups[1].entries).toHaveLength(2)
})

it('prefers a project default server and falls back to online valid copies', () => {
  const repository = {
    id: 'repo',
    name: 'Project',
    path: '/repo',
    branch: 'main',
    gitIdentity: 'host/team/project',
  }
  const defaults = decode(runtimeDefaultsSchema, {
    scopedSettings: {
      environment: {},
      shared: [
        {
          key: 'project:host/team/project',
          updatedAt: 1,
          changeId: 'one',
          value: { taskDefaults: { defaultServerId: 'remote' } },
        },
      ],
    },
  })
  const entries = ['local', 'remote', 'third'].map((runtimeId) => ({
    repository,
    runtimeId,
    online: true,
    defaults,
  }))
  expect(preferredProjectEntry(entries, 'local')?.runtimeId).toBe('remote')
  const offline = entries.map((entry) => ({ ...entry, online: entry.runtimeId !== 'remote' }))
  expect(preferredProjectEntry(offline, 'local')?.runtimeId).toBe('local')
  expect(preferredProjectEntry(offline, 'missing')?.runtimeId).toBe('local')
  const invalid = entries.map((entry) => ({
    ...entry,
    repository:
      entry.runtimeId === 'remote'
        ? { ...repository, gitIdentityError: 'Invalid remote' }
        : repository,
  }))
  expect(preferredProjectEntry(invalid, 'local')?.runtimeId).toBe('local')
  expect(
    preferredProjectEntry(
      entries.map((entry) => ({ ...entry, online: false })),
      'local',
    ),
  ).toBeUndefined()
})

it('uses the latest shared default and respects a synced reset instead of a stale server', () => {
  const repository = {
    id: 'repo',
    name: 'Project',
    path: '/repo',
    branch: 'main',
    gitIdentity: 'host/team/project',
  }
  const defaults = (updatedAt: number, defaultServerId?: string) =>
    decode(runtimeDefaultsSchema, {
      scopedSettings: {
        environment: {},
        shared: [
          {
            key: 'project:host/team/project',
            updatedAt,
            changeId: String(updatedAt),
            value: { taskDefaults: { defaultServerId } },
          },
        ],
      },
    })
  const entries = [
    { repository, runtimeId: 'local', online: true, defaults: defaults(1, 'remote') },
    { repository, runtimeId: 'remote', online: true, defaults: defaults(2, 'local') },
  ]
  expect(projectDefaultServer(entries)).toBe('local')
  expect(preferredProjectEntry(entries, 'remote')?.runtimeId).toBe('local')
  entries[1].defaults = defaults(3)
  expect(projectDefaultServer(entries)).toBeUndefined()
  expect(preferredProjectEntry(entries, 'remote')?.runtimeId).toBe('remote')
})

it('does not group folders or unavailable checkouts using stale Git identities', () => {
  const repository = {
    id: 'repo',
    name: 'App',
    path: '/app',
    branch: 'main',
    gitIdentity: 'github.com/team/app',
  }
  const groups = projectMachineGroups([
    { runtimeId: 'one', repository },
    { runtimeId: 'two', repository: { ...repository, kind: 'folder' as const } },
    { runtimeId: 'three', repository: { ...repository, gitIdentityError: 'Checkout unavailable' } },
    { runtimeId: 'four', repository: { ...repository, gitIdentity: 'github.com/fork/app' } },
  ])
  expect(groups).toHaveLength(4)
  expect(groups.filter((group) => group.identity)).toHaveLength(2)
})

it('groups General across computers without treating it as a Git project', () => {
  const entries = [
    {
      runtimeId: 'one',
      repository: {
        id: 'scratch-one',
        kind: 'scratch' as const,
        name: 'No project',
        path: '/private/one',
        branch: 'stale',
        gitIdentity: 'host/old/repo',
      },
    },
    {
      runtimeId: 'two',
      repository: {
        id: 'scratch-two',
        kind: 'scratch' as const,
        name: 'Private folder',
        path: '/private/two',
        branch: '',
      },
    },
    {
      runtimeId: 'one',
      repository: { id: 'regular', name: 'General', path: '/regular', branch: 'main' },
    },
  ]
  const groups = projectMachineGroups(entries)
  expect(groups).toHaveLength(2)
  expect(groups.find((group) => group.key === 'scratch')).toMatchObject({
    name: 'No Project',
    identity: undefined,
    entries: entries.slice(0, 2),
  })
  expect(
    projectMachineGroups([...entries].reverse()).find((group) => group.key === 'scratch')?.name,
  ).toBe('No Project')
  expect(projectMachineGroups(entries, false)).toHaveLength(3)
  expect(projectMachineGroups(entries, false).map((group) => group.name)).toEqual([
    'General',
    'No Project',
    'No Project',
  ])
})

it('sorts pinned projects first and leaves archived projects out of new-thread choices', () => {
  const repository = (
    id: string,
    name: string,
    flags: { pinned?: boolean; archived?: boolean },
  ) => ({
    id,
    name,
    path: `/${id}`,
    branch: 'main',
    ...flags,
  })
  const entries = [
    { runtimeId: 'one', repository: repository('a', 'Alpha', {}) },
    { runtimeId: 'one', repository: repository('z', 'Zulu', { pinned: true }) },
    { runtimeId: 'one', repository: repository('old', 'Old', { archived: true }) },
    {
      runtimeId: 'one',
      repository: { ...repository('none', 'No project', {}), kind: 'scratch' as const },
    },
  ]
  expect(projectMachineGroups(entries).map((group) => group.name)).toEqual([
    'Zulu',
    'Alpha',
    'No Project',
    'Old',
  ])
  expect(taskProjectGroups(entries).map((group) => group.name)).toEqual([
    'No Project',
    'Zulu',
    'Alpha',
  ])
})

it('resolves organization from the newest shared revision, even from an offline cached copy', () => {
  const key = 'project:github.com/team/app'
  const base = {
    id: 'app',
    name: 'App',
    path: '/app',
    branch: 'main',
    gitIdentity: 'github.com/team/app',
  }
  const pinned = updateSharedSettingsEntry(
    key,
    undefined,
    { projectPinned: true },
    {
      updatedAt: 1,
      changeId: 'a',
    },
  )
  const unpinned = updateSharedSettingsEntry(
    key,
    pinned,
    { projectPinned: false },
    {
      updatedAt: 2,
      changeId: 'b',
    },
  )
  const defaults = (entry: typeof pinned) =>
    decode(runtimeDefaultsSchema, { scopedSettings: { environment: {}, shared: [entry] } })
  // The offline computer still reports its stale pinned projection.
  expect(
    projectOrganization([
      { runtimeId: 'offline', repository: { ...base, pinned: true }, defaults: defaults(pinned) },
      { runtimeId: 'online', repository: base, defaults: defaults(unpinned) },
    ]),
  ).toEqual({ pinned: false, archived: false })
  // Without shared revisions, a group stays visible until every copy is archived.
  expect(
    projectOrganization([
      { runtimeId: 'one', repository: { ...base, gitIdentity: undefined, archived: true } },
      { runtimeId: 'two', repository: { ...base, gitIdentity: undefined } },
    ]),
  ).toEqual({ pinned: false, archived: false })
})

it('sorts projects by combined popularity and recency across machines while keeping pinned first and offline last', () => {
  const now = Date.parse('2026-12-18T12:00:00Z')
  const daysAgo = (days: number) => new Date(now - days * 86_400_000).toISOString()
  const makeRepo = (
    id: string,
    name: string,
    opts: { gitIdentity?: string; pinned?: boolean } = {},
  ) => ({
    id,
    name,
    path: `/${id}`,
    branch: 'main',
    ...opts,
  })
  const groups = taskProjectGroups([
    { runtimeId: 'mac-a', online: true, repository: makeRepo('alpha', 'Alpha') },
    {
      runtimeId: 'mac-a',
      online: true,
      repository: makeRepo('popular-a', 'Popular', { gitIdentity: 'github.com/team/popular' }),
    },
    {
      runtimeId: 'mac-b',
      online: true,
      repository: makeRepo('popular-b', 'Popular', { gitIdentity: 'github.com/team/popular' }),
    },
    { runtimeId: 'mac-a', online: true, repository: makeRepo('recent', 'Zebra Recent') },
    {
      runtimeId: 'mac-a',
      online: true,
      repository: makeRepo('pinned', 'Pinned Unused', { pinned: true }),
    },
    { runtimeId: 'mac-off', online: false, repository: makeRepo('offline', 'Offline Busy') },
  ]).filter((group) => group.key !== 'scratch')

  const usage = computeProjectUsageMap(
    [
      {
        runtimeId: 'mac-a',
        tasks: [
          // Popular has 3 recent threads across two machines
          { repositoryId: 'popular-a', updatedAt: daysAgo(1), status: 'done' },
          { repositoryId: 'popular-a', updatedAt: daysAgo(2), status: 'done' },
          // Zebra Recent has 1 thread from minutes ago
          { repositoryId: 'recent', updatedAt: daysAgo(0.01), status: 'running' },
          // Alpha only has an example thread and an untouched empty draft (both ignored)
          { repositoryId: 'alpha', updatedAt: daysAgo(0), status: 'draft', draft: '' },
          { repositoryId: 'alpha', updatedAt: daysAgo(0), status: 'done', example: true },
        ],
      },
      {
        runtimeId: 'mac-b',
        tasks: [{ repositoryId: 'popular-b', updatedAt: daysAgo(0.5), status: 'done' }],
      },
      {
        runtimeId: 'mac-off',
        tasks: [
          { repositoryId: 'offline', updatedAt: daysAgo(0), status: 'done' },
          { repositoryId: 'offline', updatedAt: daysAgo(0), status: 'done' },
          { repositoryId: 'offline', updatedAt: daysAgo(0), status: 'done' },
        ],
      },
    ],
    now,
  )

  const sorted = sortProjectGroupsByUsage(
    groups,
    usage,
    (group) => group.entries.some((entry) => entry.online),
    now,
  )

  expect(sorted.map((group) => group.name)).toEqual([
    'Pinned Unused',
    'Popular',
    'Zebra Recent',
    'Alpha',
    'Offline Busy',
  ])
})
