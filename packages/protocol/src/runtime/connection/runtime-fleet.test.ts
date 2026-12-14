import { Effect } from 'effect'
import { decode, decodeResult } from '../../shared/schema.js'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  aggregateRuntimeTasks,
  loadRuntimeOverviewEffect,
  removeRuntime,
  runtimeProfile,
  runtimeRegistrySchema,
  retainRuntimeConnections,
  runtimeComputerName,
  runtimeHasCustomName,
  sortRuntimeProfiles,
  toggleRuntimePinned,
  upsertRuntime,
} from './runtime-fleet'
import type { RuntimeOverview, RuntimeRegistry } from './runtime-fleet'
import { snapshotSchema } from './runtime'
import { taskSchema } from '../../workspace'
import { runtimeConnectionMap } from './connection-map'
import type { ThreadWatchSummary } from '../../tasks/thread-watches'

it('keeps unchanged computer connections across decoded registry edits and resets changed credentials', () => {
  const previous = decode(runtimeRegistrySchema, {
    version: 1,
    activeId: null,
    profiles: [
      runtimeProfile({ address: 'http://a.local:4310', token: 'a'.repeat(32) }),
      runtimeProfile({ address: 'http://b.local:4310', token: 'b'.repeat(32) }),
    ],
  })
  const renamed = retainRuntimeConnections(
    previous,
    decode(runtimeRegistrySchema, {
      ...previous,
      profiles: previous.profiles.map((profile, i) =>
        i === 0 ? { ...profile, name: 'Renamed' } : profile,
      ),
    }),
  )
  expect(renamed.profiles[0].name).toBe('Renamed')
  expect(renamed.profiles[0].connection).toBe(previous.profiles[0].connection)
  expect(renamed.profiles[1].connection).toBe(previous.profiles[1].connection)
  const renewed = retainRuntimeConnections(
    renamed,
    decode(runtimeRegistrySchema, {
      ...renamed,
      profiles: renamed.profiles.map((profile, i) =>
        i === 1
          ? { ...profile, connection: { ...profile.connection, token: 'new'.repeat(12) } }
          : profile,
      ),
    }),
  )
  expect(renewed.profiles[0].connection).toBe(renamed.profiles[0].connection)
  expect(renewed.profiles[1].connection).not.toBe(renamed.profiles[1].connection)
})
const profile = runtimeProfile(
  {
    address: 'http://one.local:51464',
    token: 'one-private-token-1234567',
  },
  'Mac',
)
const other = runtimeProfile(
  {
    address: 'http://two.local:51464',
    token: 'two-private-token-1234567',
  },
  'Linux',
)
const task = decode(taskSchema, {
  id: 'same-task',
  title: 'Build it',
  repositoryId: 'same-repo',
  agentId: '',
  status: 'running',
  createdAt: '2026-09-19T10:00:00Z',
  messages: [],
  files: [],
  draft: '',
  example: false,
})
const snapshot = decode(snapshotSchema, {
  runtimeHost: 'reported-hostname',
  revision: 1,
  owner: false,
  workspace: {
    version: 1,
    runtimeAddress: '',
    agents: [],
    automations: [],
    tasks: [task],
    repositories: [
      {
        id: 'same-repo',
        name: 'Project',
        path: '/project',
        branch: 'main',
      },
    ],
  },
  approvals: [],
  questions: [],
  terminals: [],
  runs: [],
  devices: [],
  pendingDevices: [],
})
const overview: RuntimeOverview = {
  profile,
  snapshot,
  connected: true,
  lastSeen: '2026-09-19T10:00:00Z',
  error: null,
  pulls: {
    total: 4,
    needsAttention: 1,
    reviewRequested: 1,
    partial: false,
  },
  pullError: null,
}
it('shows verified routes and groups linked threads by computer identity', () => {
  const watch: ThreadWatchSummary = {
    threadId: 'remote-thread',
    runtimeId: 'foreign-profile',
    computerName: 'Linked computer',
    relation: 'linked',
    status: 'watching',
    offline: false,
    lastSuccessAt: '2026-09-19T10:00:00Z',
    snapshot: {
      runtimeId: 'remote',
      title: 'Remote',
      phase: 'completed',
      revision: 'rev-1',
      attention: [],
      watches: { pipelines: 0, pullRequests: 0, failures: 0 },
    },
  }
  const local = {
    ...overview,
    snapshot: {
      ...snapshot,
      runtimeId: 'source',
      workspace: {
        ...snapshot.workspace,
        tasks: [
          {
            ...snapshot.workspace.tasks[0],
            threadWatches: [watch, { ...watch, threadId: 'closed', status: 'stopped' as const }],
          },
          { ...snapshot.workspace.tasks[0], id: 'another-parent', threadWatches: [watch] },
        ],
      },
    },
  }
  expect(runtimeConnectionMap([local])[0]).toMatchObject({
    name: 'Mac',
    status: 'online',
    http: 'Saved address · http://one.local:51464',
    links: [{ id: 'remote', name: 'Linked computer', count: 1, paired: false, reachable: true }],
  })
  const remote = {
    ...overview,
    profile: runtimeProfile(
      {
        address: 'http://two.local:51464',
        token: 'other-device-token-at-least-20',
        runtimeId: 'remote',
      },
      'Paired computer',
    ),
    snapshot: null,
    connected: false,
    unauthorized: true,
  }
  const [source, paired] = runtimeConnectionMap([{ ...local, connected: false }, remote])
  expect(source.links).toEqual([
    { id: 'remote', name: 'Paired computer', count: 1, paired: true, reachable: false },
  ])
  expect(paired.status).toBe('pairing expired')
})
const pull = {
  number: 1,
  title: 'Review me',
  url: 'https://github.com/org/repo/pull/1',
  state: 'open',
  draft: false,
  author: 'someone',
  updatedAt: '2026-09-19',
  head: 'feature',
  base: 'main',
  labels: [],
  viewerReviewRequested: true,
}
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
  })
afterEach(() => vi.unstubAllGlobals())
describe('Saved runtimes', () => {
  it('preserves custom names online and offline, using the reported name for automatic labels', () => {
    expect(runtimeComputerName(overview)).toBe('Mac')
    const offline = { ...overview, connected: false }
    expect(runtimeComputerName(offline)).toBe('Mac')
    expect(runtimeComputerName({ profile, snapshot: null })).toBe('Mac')
    expect(runtimeComputerName({ profile, snapshot: { runtimeHost: '  ' } })).toBe('Mac')
    const automatic = runtimeProfile(profile.connection)
    expect(
      runtimeComputerName({ profile: automatic, snapshot: { runtimeHost: '  My computer  ' } }),
    ).toBe('My computer')
    const legacyCustom = { id: profile.id, name: profile.name, connection: profile.connection }
    const legacyAutomatic = { ...legacyCustom, name: 'one.local' }
    expect(runtimeComputerName({ profile: legacyCustom, snapshot })).toBe('Mac')
    expect(runtimeComputerName({ profile: legacyAutomatic, snapshot })).toBe('reported-hostname')
    expect(runtimeHasCustomName(legacyCustom)).toBe(true)
    expect(runtimeHasCustomName(legacyAutomatic)).toBe(false)
    const explicitlyNamedHost = runtimeProfile(profile.connection, 'one.local')
    expect(runtimeComputerName({ profile: explicitlyNamedHost, snapshot })).toBe('one.local')
    const saved = upsertRuntime({ version: 1, activeId: null, profiles: [] }, automatic)
    expect(saved.profiles[0].nameIsCustom).toBe(false)
    const renamed = { ...automatic, name: 'Work computer', nameIsCustom: true }
    const changedAddress = {
      ...renamed,
      connection: { ...renamed.connection, address: 'http://new.example.com' },
    }
    expect(
      runtimeComputerName({ profile: upsertRuntime(saved, changedAddress).profiles[0], snapshot }),
    ).toBe('Work computer')
    expect(runtimeComputerName({})).toBe('Unknown computer')
  })
  it('normalizes origins, replaces credentials without duplicate devices and removes active selection safely', () => {
    const empty: RuntimeRegistry = {
      version: 1,
      activeId: null,
      profiles: [],
    }
    const first = upsertRuntime(empty, profile)
    const saved = upsertRuntime(first, other, false)
    const updated = upsertRuntime(
      saved,
      runtimeProfile({
        ...profile.connection,
        address: 'http://ONE.local:51464/path/',
        token: 'replacement-token-1234567',
      }),
    )
    expect(updated.profiles).toHaveLength(2)
    expect(updated.profiles[0].connection.token).toBe('replacement-token-1234567')
    expect(decode(runtimeRegistrySchema, updated).activeId).toBe(profile.id)
    expect(removeRuntime(updated, other.id).activeId).toBe(profile.id)
    expect(removeRuntime(updated, profile.id)).toEqual({
      version: 1,
      activeId: null,
      profiles: [other],
    })
  })
  it('rejects credentials in URLs, wildcard connect targets and invalid registry identities', () => {
    expect(() =>
      runtimeProfile({
        ...profile.connection,
        address: 'http://secret@example.com',
      }),
    ).toThrow('Runtime address must not contain credentials')
    expect(() =>
      runtimeProfile({
        ...profile.connection,
        address: 'http://0.0.0.0:51464',
      }),
    ).toThrow('wildcard')
    expect(
      decodeResult(runtimeRegistrySchema, {
        version: 1,
        activeId: 'missing',
        profiles: [profile],
      }).success,
    ).toBe(false)
    expect(
      decodeResult(runtimeRegistrySchema, {
        version: 1,
        activeId: null,
        profiles: [profile, profile],
      }).success,
    ).toBe(false)
  })
})
describe('Runtime dashboard', () => {
  it('labels legacy scratch projects General without relabeling missing or ordinary projects', () => {
    const entries = aggregateRuntimeTasks([
      {
        ...overview,
        snapshot: {
          ...snapshot,
          workspace: {
            ...snapshot.workspace,
            repositories: [
              { ...snapshot.workspace.repositories[0], kind: 'scratch', name: 'No project' },
              { ...snapshot.workspace.repositories[0], id: 'ordinary', name: 'No project' },
            ],
            tasks: [
              task,
              { ...task, id: 'missing', repositoryId: 'missing' },
              { ...task, id: 'ordinary', repositoryId: 'ordinary' },
            ],
          },
        },
      },
    ])
    expect(entries.find((entry) => entry.task.id === task.id)?.projectName).toBe('No Project')
    expect(entries.find((entry) => entry.task.id === 'missing')?.projectName).toBe('No project')
    expect(entries.find((entry) => entry.task.id === 'ordinary')?.projectName).toBe('No project')
  })
  it('scopes identical IDs, approvals and repository names to their owning device', () => {
    const entries = aggregateRuntimeTasks([
      overview,
      {
        ...overview,
        profile: other,
        connected: false,
        snapshot: {
          ...snapshot,
          approvals: [
            {
              id: 'approval',
              taskId: task.id,
              title: 'Allow',
              detail: '',
              createdAt: '',
            },
          ],
          workspace: {
            ...snapshot.workspace,
            repositories: [
              {
                ...snapshot.workspace.repositories[0],
                name: 'Other project',
              },
            ],
          },
        },
      },
    ])
    expect(entries).toHaveLength(2)
    expect(new Set(entries.map((entry) => entry.key)).size).toBe(2)
    expect(entries[0]).toMatchObject({
      runtimeId: other.id,
      runtimeName: 'Linux',
      needsInput: true,
      online: false,
      projectName: 'Other project',
    })
    expect(entries[1]).toMatchObject({
      runtimeId: profile.id,
      needsInput: false,
      online: true,
      projectName: 'Project',
    })
  })
  it('omits examples, settled and snoozed tasks, preserving pinned priority', () => {
    const entries = aggregateRuntimeTasks(
      [
        {
          ...overview,
          snapshot: {
            ...snapshot,
            workspace: {
              ...snapshot.workspace,
              tasks: [
                task,
                {
                  ...task,
                  id: 'example',
                  example: true,
                },
                {
                  ...task,
                  id: 'settled',
                  archived: true,
                },
                {
                  ...task,
                  id: 'snoozed',
                  snoozedUntil: '2026-09-20T00:00:00Z',
                },
                {
                  ...task,
                  id: 'pinned',
                  pinned: true,
                  status: 'draft',
                },
              ],
            },
          },
        },
      ],
      Date.parse('2026-09-19T00:00:00Z'),
    )
    expect(entries.map((entry) => entry.task.id)).toEqual(['pinned', task.id])
  })
  it('loads host-scoped requests, publishes tasks before PRs and flags partial counts', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(json(snapshot))
      .mockResolvedValueOnce(
        json({
          pulls: [pull],
          page: 1,
          hasMore: true,
        }),
      )
    vi.stubGlobal('fetch', fetch)
    const received = vi.fn<(value: RuntimeOverview) => void>()
    const result = await Effect.runPromise(loadRuntimeOverviewEffect(profile, undefined, received))
    expect(received).toHaveBeenCalledWith(
      expect.objectContaining({
        snapshot,
        connected: true,
        pulls: null,
      }),
    )
    expect(result.pulls).toEqual({
      total: 1,
      needsAttention: 1,
      reviewRequested: 1,
      partial: true,
    })
    expect(fetch.mock.calls[1][0]).toEqual(new URL('http://one.local:51464/api/scm/pulls/overview'))
    expect(fetch.mock.calls[1][1]).toMatchObject({
      headers: {
        Authorization: `Bearer ${profile.connection.token}`,
      },
    })
    const body = fetch.mock.calls[1][1]?.body
    if (typeof body !== 'string') throw new Error('Expected a JSON request body')
    expect(JSON.parse(body)).toMatchObject({
      repositoryId: 'same-repo',
      refresh: false,
    })
  })
  it('retains last-known data offline without borrowing from other devices or replaced credentials', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Device offline')))
    expect(await Effect.runPromise(loadRuntimeOverviewEffect(profile, overview))).toMatchObject({
      connected: false,
      snapshot,
      lastSeen: overview.lastSeen,
      pulls: {
        total: 4,
        partial: true,
      },
    })
    expect(await Effect.runPromise(loadRuntimeOverviewEffect(other, overview))).toMatchObject({
      connected: false,
      snapshot: null,
      pulls: null,
    })
    expect(
      await Effect.runPromise(
        loadRuntimeOverviewEffect(
          {
            ...profile,
            connection: {
              ...profile.connection,
              token: 'new-private-token-1234567',
            },
          },
          overview,
        ),
      ),
    ).toMatchObject({
      connected: false,
      snapshot: null,
      pulls: null,
    })
  })
  it('distinguishes a rejected pairing from a temporary runtime failure', async () => {
    for (const status of [401, 503]) {
      vi.stubGlobal(
        'fetch',
        vi.fn<typeof globalThis.fetch>().mockResolvedValue(
          new Response(JSON.stringify({ error: 'Runtime unavailable' }), {
            status,
            headers: { 'Content-Type': 'application/json' },
          }),
        ),
      )
      expect(await Effect.runPromise(loadRuntimeOverviewEffect(profile, overview))).toMatchObject({
        connected: false,
        unauthorized: status === 401,
        snapshot,
      })
    }
  })
  it('does not mark a healthy device offline when PR loading fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input) => {
        const url = new URL(input instanceof Request ? input.url : String(input))
        return url.pathname === '/api/snapshot'
          ? json(snapshot)
          : json({ error: 'GitHub unavailable' }, 502)
      }),
    )
    expect(await Effect.runPromise(loadRuntimeOverviewEffect(profile, overview))).toMatchObject({
      connected: true,
      error: null,
      pulls: {
        total: 4,
        partial: true,
      },
      pullError: 'Project: GitHub unavailable',
    })
  })
  it('deduplicates PRs for repeated checkouts on the same host', async () => {
    const duplicate = {
      ...snapshot,
      workspace: {
        ...snapshot.workspace,
        repositories: [
          ...snapshot.workspace.repositories,
          {
            ...snapshot.workspace.repositories[0],
            id: 'another-checkout',
          },
        ],
      },
    }
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(json(duplicate))
        .mockImplementation(() =>
          Promise.resolve(
            json({
              pulls: [pull],
              page: 1,
              hasMore: false,
            }),
          ),
        ),
    )
    expect((await Effect.runPromise(loadRuntimeOverviewEffect(profile))).pulls).toMatchObject({
      total: 1,
      needsAttention: 1,
      partial: false,
    })
  })
})

it('preserves saved identity across a verified address change and rejects duplicate endpoints', () => {
  const registry: RuntimeRegistry = { version: 1, activeId: profile.id, profiles: [profile, other] }
  const changed = {
    ...profile,
    connection: { address: 'http://new-vpn:8787', token: 'freshly-paired-token-123456' },
  }
  const updated = upsertRuntime(registry, changed)
  expect(updated.profiles).toHaveLength(2)
  expect(updated.profiles[0].id).toBe(profile.id)
  expect(updated.activeId).toBe(profile.id)
  expect(decode(runtimeRegistrySchema, updated)).toEqual(updated)
  expect(() => upsertRuntime(registry, { ...changed, connection: other.connection })).toThrow(
    'already saved',
  )
})

it('completes a typed runtime address without upgrading HTTP', async () => {
  const { normalizeRuntimeAddress } = await import('./runtime-fleet.js')
  expect(normalizeRuntimeAddress(' 192.168.1.20:51464/ ')).toBe('http://192.168.1.20:51464')
  expect(normalizeRuntimeAddress('my-mac.tailnet.ts.net:51464')).toBe(
    'http://my-mac.tailnet.ts.net:51464',
  )
  expect(normalizeRuntimeAddress('http://100.64.0.2:51464')).toBe('http://100.64.0.2:51464')
  expect(normalizeRuntimeAddress('https://studio.example')).toBe('https://studio.example')
  expect(normalizeRuntimeAddress('   ')).toBe('')
})

it('reuses a live snapshot for fleet PR counts without requesting it again', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(json({ pulls: [pull], page: 1, hasMore: false }))
  vi.stubGlobal('fetch', fetch)
  const result = await Effect.runPromise(
    loadRuntimeOverviewEffect(profile, overview, undefined, false, true),
  )
  expect(result.snapshot).toBe(snapshot)
  expect(result.pulls?.total).toBe(1)
  expect(fetch).toHaveBeenCalledOnce()
  expect(fetch.mock.calls[0]![0]).toEqual(new URL('http://one.local:51464/api/scm/pulls/overview'))
})
it('does not reuse a live snapshot after its saved address changes', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(json(snapshot))
    .mockResolvedValue(json({ pulls: [], page: 1, hasMore: false }))
  vi.stubGlobal('fetch', fetch)
  const moved = {
    ...profile,
    connection: { ...profile.connection, address: 'http://moved.local:8787' },
  }
  await Effect.runPromise(loadRuntimeOverviewEffect(moved, overview, undefined, false, true))
  expect(fetch.mock.calls[0]![0]).toEqual(
    new URL(
      'http://moved.local:8787/api/snapshot?scope=threads&history=paged&checkpoints=metadata',
    ),
  )
})

it('refreshes task snapshots without a per-project PR sweep, retaining approximate cached counts', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(snapshot))
  vi.stubGlobal('fetch', fetch)
  const previous = {
    ...overview,
    pulls: { total: 3, needsAttention: 1, reviewRequested: 0, partial: false },
  }
  const result = await Effect.runPromise(
    loadRuntimeOverviewEffect(profile, previous, undefined, true, false, { loadPulls: false }),
  )
  expect(result.connected).toBe(true)
  expect(result.snapshot).toEqual(snapshot)
  expect(result.pulls).toEqual({ ...previous.pulls, partial: true })
  expect(fetch).toHaveBeenCalledOnce()
  expect(fetch.mock.calls[0]![0]).toEqual(
    new URL('http://one.local:51464/api/snapshot?scope=overview'),
  )
})

it('queries each remote only on one connected runtime, retaining that account and clearing duplicate summaries', async () => {
  const { loadFleetPullOverviewsEffect } = await import('./runtime-fleet')
  const repo = { ...snapshot.workspace.repositories[0], gitIdentity: 'github.com/org/repo' }
  const first: RuntimeOverview = {
    ...overview,
    snapshot: {
      ...snapshot,
      workspace: { ...snapshot.workspace, repositories: [repo, { ...repo, id: 'worktree' }] },
    },
  }
  const second = { ...first, profile: other }
  const fetch = vi.fn<typeof globalThis.fetch>(() =>
    Promise.resolve(json({ pulls: [{ ...pull, viewerIsAuthor: false }], page: 1, hasMore: false })),
  )
  vi.stubGlobal('fetch', fetch)
  const values: RuntimeOverview[] = []
  await Effect.runPromise(
    loadFleetPullOverviewsEffect([second, first], (value) => values.push(value)),
  )
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fetch.mock.calls[0][0]).toEqual(new URL('http://one.local:51464/api/scm/pulls/overview'))
  const body = fetch.mock.calls[0][1]?.body
  if (typeof body !== 'string') throw new Error('Expected a JSON request body')
  expect(JSON.parse(body)).toMatchObject({ repositoryId: 'same-repo' })
  expect(values.find((entry) => entry.profile.id === other.id)?.pulls?.total).toBe(0)
  expect(values.find((entry) => entry.profile.id === profile.id)?.pulls?.total).toBe(1)
  fetch.mockClear()
  values.length = 0
  await Effect.runPromise(
    loadFleetPullOverviewsEffect([{ ...first, connected: false }, second], (value) =>
      values.push(value),
    ),
  )
  expect(values.find((entry) => entry.profile.id === profile.id)?.pulls?.total).toBe(0)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fetch.mock.calls[0][0]).toEqual(new URL('http://two.local:51464/api/scm/pulls/overview'))
})

it('retains separate hosts and credentials and skips summaries within their freshness window', async () => {
  const { loadFleetPullOverviewsEffect } = await import('./runtime-fleet')
  const first = {
    ...overview,
    snapshot: {
      ...snapshot,
      workspace: {
        ...snapshot.workspace,
        repositories: [
          { ...snapshot.workspace.repositories[0], gitIdentity: 'github.com/org/repo' },
        ],
      },
    },
  }
  const second = {
    ...first,
    profile: other,
    snapshot: {
      ...first.snapshot,
      workspace: {
        ...first.snapshot.workspace,
        repositories: [
          {
            ...first.snapshot.workspace.repositories[0],
            gitIdentity: 'enterprise.example/org/repo',
          },
        ],
      },
    },
  }
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    const address = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url
    const firstAccount = address.includes('one.local')
    expect(new Headers(init?.headers).get('authorization')).toBe(
      `Bearer ${firstAccount ? profile.connection.token : other.connection.token}`,
    )
    return json({
      pulls: [
        {
          ...pull,
          url: `https://${firstAccount ? 'github.com' : 'enterprise.example'}/org/repo/pull/1`,
          viewerReviewRequested: firstAccount,
        },
      ],
      page: 1,
      hasMore: false,
    })
  })
  vi.stubGlobal('fetch', fetch)
  const values: RuntimeOverview[] = []
  await Effect.runPromise(
    loadFleetPullOverviewsEffect([first, second], (value) => values.push(value)),
  )
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(values.find((entry) => entry.profile.id === profile.id)?.pulls?.reviewRequested).toBe(1)
  expect(values.find((entry) => entry.profile.id === other.id)?.pulls?.reviewRequested).toBe(0)
  fetch.mockClear()
  await Effect.runPromise(
    loadFleetPullOverviewsEffect(
      [first, second],
      () => {},
      () => false,
    ),
  )
  expect(fetch).not.toHaveBeenCalled()
})

it('shows owner-scoped rows and drops old mirrors rather than falling back to another computer', () => {
  const copy = {
    ...task,
    id: 'mirror',
    replica: {
      ownerRuntimeId: 'owner',
      threadId: task.id,
      ownerName: 'Owner',
      projectName: 'Project',
    },
  }
  const withMirror = {
    ...overview,
    snapshot: {
      ...snapshot,
      runtimeId: 'owner',
      workspace: { ...snapshot.workspace, tasks: [task, copy] },
    },
  }
  const remote = {
    ...overview,
    profile: other,
    connected: false,
    snapshot: {
      ...snapshot,
      runtimeId: 'other',
      workspace: { ...snapshot.workspace, tasks: [{ ...task, title: 'Other owner' }, copy] },
    },
  }
  const rows = aggregateRuntimeTasks([withMirror, remote])
  expect(rows.map((row) => row.task.title)).toEqual(
    expect.arrayContaining(['Build it', 'Other owner']),
  )
  expect(rows).toHaveLength(2)
  expect(rows.every((row) => !row.task.replica)).toBe(true)
  expect(
    aggregateRuntimeTasks([
      {
        ...remote,
        snapshot: {
          ...remote.snapshot,
          workspace: { ...remote.snapshot.workspace, tasks: [copy] },
        },
      },
    ]),
  ).toEqual([])
})

it('toggles pinned favorite computers reversibly, preserves pin on upsert, and sorts pinned first', () => {
  const first = runtimeProfile(
    { address: 'http://alpha.local:3000', token: 'token-alpha-0123456789' },
    'Alpha',
  )
  const second = runtimeProfile(
    { address: 'http://beta.local:3000', token: 'token-beta-01234567890' },
    'Beta',
  )
  let registry: RuntimeRegistry = {
    version: 1,
    activeId: first.id,
    profiles: [first, second],
  }
  registry = toggleRuntimePinned(registry, second.id)
  expect(sortRuntimeProfiles(registry.profiles).map((p) => p.id)).toEqual([second.id, first.id])
  // Upserting the same computer without specifying pinned preserves its pinned state.
  registry = upsertRuntime(registry, { ...second, name: 'Beta Renamed' }, false)
  expect(registry.profiles.find((p) => p.id === second.id)?.pinned).toBe(true)
  // Unpinning reverses cleanly.
  registry = toggleRuntimePinned(registry, second.id)
  expect(sortRuntimeProfiles(registry.profiles).map((p) => p.id)).toEqual([first.id, second.id])
})

it('patches an exact overview, ignores unrelated bases and falls back on downgrade', async () => {
  const read = (previous?: RuntimeOverview) =>
    Effect.runPromise(
      loadRuntimeOverviewEffect(profile, previous, undefined, true, false, { loadPulls: false }),
    )
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(
      Response.json(
        { ...snapshot, fleetOverviewDeltaSupported: true },
        { headers: { etag: 'one' } },
      ),
    )
    .mockResolvedValueOnce(
      Response.json({
        kind: 'delta',
        base: 'one',
        tag: 'two',
        delta: { revision: 2, workspace: { tasks: { changes: [], order: [] } } },
      }),
    )
    .mockResolvedValueOnce(Response.json({ kind: 'unchanged', tag: 'two' }))
    .mockResolvedValueOnce(
      Response.json({
        kind: 'delta',
        base: 'wrong',
        tag: 'next',
        delta: { revision: 99, workspace: {} },
      }),
    )
    .mockResolvedValueOnce(
      Response.json(
        { ...snapshot, fleetOverviewDeltaSupported: true },
        { headers: { etag: 'three' } },
      ),
    )
    .mockResolvedValueOnce(Response.json({ error: 'Old runtime' }, { status: 404 }))
    .mockResolvedValueOnce(Response.json(snapshot))
  vi.stubGlobal('fetch', fetch)
  const first = await read()
  const second = await read(first)
  expect(fetch.mock.calls[1][0]).toEqual(
    new URL('http://one.local:51464/api/fleet/overview?after=one'),
  )
  expect(second.snapshot?.revision).toBe(2)
  expect(second.snapshot?.workspace.tasks).toEqual([])
  const third = await read(second)
  expect(third.snapshot).toBe(second.snapshot)
  const reset = await read(third)
  expect(reset.snapshot?.revision).toBe(1)
  expect((await read(reset)).snapshot).toEqual(snapshot)
  expect(fetch).toHaveBeenCalledTimes(7)
})

it('handles missing or blank profile names safely in runtimeComputerName and runtimeHasCustomName', () => {
  const partialProfile = {
    connection: { address: 'http://one.local:51464', token: 'tok' },
  } as unknown as Parameters<typeof runtimeHasCustomName>[0]
  expect(runtimeHasCustomName(partialProfile)).toBe(false)
  expect(runtimeHasCustomName({ ...partialProfile, name: '   ' })).toBe(false)
  expect(runtimeComputerName({ profile: partialProfile, snapshot })).toBe('reported-hostname')
  expect(runtimeComputerName({ profile: partialProfile, snapshot: null })).toBe('Unknown computer')
})
