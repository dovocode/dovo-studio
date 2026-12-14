import { Effect } from 'effect'
import { mutableStruct } from '@dovo/protocol'
import { decode } from '@dovo/protocol'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { Schema } from 'effect'
import { snapshotSchema, runtimeProfile } from '@dovo/studio-core'
import type { useWorkspace, RepositorySource } from '@dovo/studio-core'
import { jiraSourceKey, useIssueSources, workRemoteKey, matchesWorkSource } from './work-sources'
type Store = Pick<
  ReturnType<typeof useWorkspace>,
  | 'workspace'
  | 'activeRuntimeId'
  | 'connected'
  | 'runtimes'
  | 'readRuntime'
  | 'readRuntimeEffect'
  | 'runtimeReadCache'
>
let store: Store
let repositories: RepositorySource[] = []
vi.mock('@dovo/studio-core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dovo/studio-core')>()),
  useWorkspace: () => store,
  useWorkspaceSelector: (select: (value: Store) => unknown) => select(store),
  useRepositorySources: () => repositories,
}))
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useMemo: (factory: () => unknown) => factory(),
  useCallback: <T>(callback: T) => callback,
  useEffect: () => {},
  useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
  useRef: <T>(value: T) => ({ current: value }),
}))
const snapshot = decode(snapshotSchema, {
  revision: 1,
  owner: false,
  workspace: {
    version: 1,
    runtimeAddress: '',
    agents: [],
    automations: [],
    tasks: [],
    repositories: [],
    jiraSources: [
      {
        id: 'tracker',
        site: 'https://team.atlassian.net',
        project: 'TEAM',
        name: 'Team backlog',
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
const mac = runtimeProfile(
  {
    address: 'http://mac.local:51464',
    token: 'fixture-credential-123456789',
  },
  'Mac',
)
const linux = runtimeProfile(
  {
    address: 'http://linux.local:51464',
    token: 'fixture-credential-123456789',
  },
  'Linux',
)
const cache = {
  closed: false,
  readEffect: () => Effect.succeed(null),
  writeEffect: () => Effect.void,
  removeEffect: () => Effect.void,
  clearEffect: () => Effect.void,
  closeEffect: () => Effect.void,
  read: async () => null,
  write: async () => {},
  remove: async () => {},
  clear: async () => {},
  close: async () => {},
}
beforeEach(() => {
  repositories = []
  store = {
    activeRuntimeId: mac.id,
    workspace: snapshot.workspace,
    connected: true,
    runtimes: [mac, linux].map((profile) => ({
      profile,
      snapshot,
      connected: true,
      lastSeen: null,
      error: null,
      pulls: null,
      pullError: null,
    })),
    readRuntimeEffect: (profile, _path, input, schema) =>
      Effect.sync(() => decode(schema, { owner: profile.id, input })),
    readRuntime: async (profile, _path, input, schema) =>
      decode(schema, {
        owner: profile.id,
        input,
      }),
    runtimeReadCache: () => cache,
  }
})
it('keeps an unverified Jira account on its original reader when it disconnects', () => {
  const sources = useIssueSources(true)
  expect(sources).toHaveLength(1)
  expect(sources[0]).toMatchObject({
    name: 'Team backlog',
    input: {
      jiraSourceId: 'tracker',
    },
  })
  expect(sources[0].key).toBe(jiraSourceKey(mac.id, 'tracker'))
  store.connected = false
  expect(useIssueSources(true)[0].key).toBe(jiraSourceKey(mac.id, 'tracker'))
  // A different Jira project on another computer stays a separate source.
  store.runtimes[1] = {
    ...store.runtimes[1],
    snapshot: {
      ...snapshot,
      workspace: {
        ...snapshot.workspace,
        jiraSources: [
          { id: 'other', site: 'https://team.atlassian.net', project: 'OPS', name: 'Ops' },
        ],
      },
    },
  }
  store.connected = true
  expect(useIssueSources(true).map((source) => source.name)).toEqual(['Team backlog', 'Ops'])
  expect(useIssueSources(false)).toEqual([])
})
it('keeps requests bound to the Jira owner and invalidates scope on credential changes', async () => {
  store.connected = false
  const source = useIssueSources(true, false)[1]
  expect(
    await source.request(
      '/api/scm/work/issues/list',
      source.input,
      mutableStruct({
        owner: Schema.String,
        input: mutableStruct({
          jiraSourceId: Schema.String,
        }),
      }),
    ),
  ).toEqual({
    owner: linux.id,
    input: {
      jiraSourceId: 'tracker',
    },
  })
  store.runtimes[1] = {
    ...store.runtimes[1],
    profile: {
      ...linux,
      connection: {
        ...linux.connection,
        token: 'replacement-credential-123456789',
      },
    },
  }
  expect(useIssueSources(true, false)[1].scope).not.toBe(source.scope)
})
it('keeps every owner available for an open Jira detail when the list reader changes', () => {
  expect(useIssueSources(true, false).map((source) => source.runtimeId)).toEqual([mac.id, linux.id])
  store.connected = false
  expect(useIssueSources(true)[0].runtimeId).toBe(mac.id)
  expect(
    useIssueSources(true, false).find((source) => source.runtimeId === mac.id)?.connected,
  ).toBe(false)
})
it('adds optional per-issue project labels without changing the Jira identity', () => {
  const source = useIssueSources(true)[0]
  store.workspace = {
    ...store.workspace,
    repositories: [
      {
        id: 'app',
        name: 'Mobile app',
        path: '/app',
        branch: 'main',
      },
    ],
    jiraIssueLinks: [
      {
        sourceId: 'tracker',
        issueId: 'TEAM-1',
        repositoryId: 'app',
      },
    ],
  }
  const linked = useIssueSources(true)[0]
  expect(linked.scope).toBe(source.scope)
  expect(linked.projectLinks).toEqual({
    'TEAM-1': 'Mobile app',
  })
  expect(linked.input).toEqual({
    jiraSourceId: 'tracker',
  })
})

it('retains a source filter across reader handoff without merging distinct Jira projects', () => {
  const original = useIssueSources(true)[0]
  const filter = workRemoteKey(original)
  store.connected = false
  const replacement = useIssueSources(true, false)[1]
  expect(replacement.key).not.toBe(original.key)
  expect(matchesWorkSource(replacement, filter)).toBe(true)
  expect(
    matchesWorkSource({ ...replacement, jira: { ...replacement.jira!, project: 'OTHER' } }, filter),
  ).toBe(false)
})
