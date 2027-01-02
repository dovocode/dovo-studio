import { DurableState, type StateStorage } from '@dovo/durable-connections'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { decode } from '../../shared/schema.js'
import {
  defaultTaskHarness,
  scopedSettingsValueSchema,
  type SharedSettingsEntry,
} from '../../workspace.js'
import { runtimeProfile, type RuntimeOverview } from './runtime-fleet.js'
import { snapshotSchema } from './runtime.js'
import { mergeSharedSettings } from './scoped-settings.js'
import { sharedSettingsVersions } from './shared-state-values.js'
import { SharedStateSynchronization, type SharedStateSyncOptions } from './shared-state-sync.js'
import {
  emptySharedOrganizations,
  sharedOrganizationsSchema,
  mergeSharedOrganizations,
} from './shared-organizations.js'
import {
  emptySharedPinnedTabs,
  sharedPinnedTabsSchema,
  mergeSharedPinnedTabs,
} from './shared-pinned-tabs.js'
import {
  emptySharedBrowserProfiles,
  sharedBrowserProfilesSchema,
  mergeSharedBrowserProfiles,
} from './shared-browser-profiles.js'
import {
  emptySharedOverviewSections,
  sharedOverviewSectionsSchema,
  mergeSharedOverviewSections,
} from './shared-overview-sections.js'
import {
  addThreadOverviewSection,
  defaultThreadOverviewSections,
} from '../../tasks/thread-overview-sections.js'
import { Schema } from 'effect'

const controllers: SharedStateSynchronization[] = []
afterEach(async () => {
  await Promise.all(controllers.splice(0).map((controller) => controller.stop()))
  vi.useRealTimers()
  vi.restoreAllMocks()
})
function memory() {
  let raw: unknown
  return {
    load: () => structuredClone(raw),
    save: vi.fn<(value: unknown) => void>((value) => {
      raw = structuredClone(value)
    }),
  } satisfies StateStorage
}
const entry = (key: string, updatedAt: number, command: string): SharedSettingsEntry => ({
  key,
  updatedAt,
  changeId: `edit:${updatedAt}`,
  value: { taskDefaults: { setupCommand: command } },
})
function target(
  id: string,
  shared: SharedSettingsEntry[] = [],
  durable = true,
): Pick<RuntimeOverview, 'profile' | 'snapshot' | 'connected'> {
  return {
    profile: runtimeProfile({
      address: `http://${id}.local:51464`,
      token: 'paired-device-token-1234567',
      runtimeId: id,
    }),
    connected: true,
    snapshot: decode(snapshotSchema, {
      runtimeId: id,
      revision: 1,
      owner: false,
      settingsScopesSupported: true,
      ...(durable ? { stateReplicationVersion: 1 } : {}),
      defaults: { scopedSettings: { environment: {}, shared } },
      workspace: {
        version: 1,
        runtimeAddress: '',
        agents: [],
        automations: [],
        tasks: [],
        repositories: [],
      },
      approvals: [],
      questions: [],
      terminals: [],
      runs: [],
      devices: [],
      pendingDevices: [],
    }),
  }
}
async function peer(id = 'runtime') {
  return DurableState.open({
    channel: 'shared-settings:v1',
    replicaId: id,
    storage: memory(),
    decode: (value) => decode(scopedSettingsValueSchema, value),
  })
}
function harness(
  initial: SharedSettingsEntry[],
  request: SharedStateSyncOptions['request'],
  storage: StateStorage = memory(),
  createReplicaId = () => 'app:one',
) {
  let shared = initial
  const error = vi.fn<(message: string) => void>()
  const refreshed = vi.fn<NonNullable<SharedStateSyncOptions['refreshed']>>(async () => {})
  const synchronization = new SharedStateSynchronization({
    storage,
    createReplicaId,
    readShared: () => shared,
    publish: (next) => {
      shared = mergeSharedSettings(shared, next)
    },
    request,
    error,
    refreshed,
    intervalMs: null,
  })
  controllers.push(synchronization)
  return {
    synchronization,
    shared: () => shared,
    edit: (value: SharedSettingsEntry) => {
      shared = mergeSharedSettings(shared, [value])
    },
    error,
    refreshed,
  }
}
async function flush() {
  for (let count = 0; count < 5; count++) {
    await vi.advanceTimersByTimeAsync(0)
  }
}

it('migrates existing settings, receives full remote versions, and bridges paired runtimes', async () => {
  vi.useFakeTimers()
  const a = await peer('a'),
    b = await peer('b')
  const storage = memory()
  const request = vi.fn<SharedStateSyncOptions['request']>((profile, path, input) => {
    expect(path).toBe('/api/state/exchange')
    expect(input).toMatchObject({ targetRuntimeId: profile.connection.runtimeId })
    return (profile.connection.runtimeId === 'a' ? a : b).exchange(input)
  })
  const local = entry('global', 1, 'local'),
    remote = entry('global', 2, 'remote')
  await a.importVersions(sharedSettingsVersions([remote]))
  const h = harness([local], request, storage)
  h.synchronization.update([target('a', [remote]), target('b')], true)
  await flush()
  expect(a.get('global')?.taskDefaults?.setupCommand).toBe('remote')
  expect(b.get('global')).toEqual(a.get('global'))
  expect(a.history('global')).toHaveLength(2)
  expect(h.shared()).toEqual([remote])
  expect(h.error).toHaveBeenLastCalledWith('')
  expect(JSON.stringify(await storage.load())).not.toContain('paired-device-token')
  await b.set('project:host/team/repo', { taskDefaults: { setupCommand: 'remote project' } })
  h.synchronization.retry()
  await flush()
  expect(a.get('project:host/team/repo')).toEqual(b.get('project:host/team/repo'))
  const calls = request.mock.calls.length
  await vi.advanceTimersByTimeAsync(90000)
  expect(request).toHaveBeenCalledTimes(calls)
})

it('carries organizations to a second supporting computer after the first goes offline', async () => {
  vi.useFakeTimers()
  const source = target('source')
  const destination = target('destination')
  const older = target('older')
  const peers = new Map(
    await Promise.all(
      ['source', 'destination', 'older'].map(async (id) => [id, await peer(id)] as const),
    ),
  )
  const shared = {
    ...emptySharedOrganizations(),
    names: [{ id: 'platform', name: 'Platform', updatedAt: 1, changeId: 'create' }],
  }
  source.snapshot!.sharedOrganizationsSupported = true
  source.snapshot!.defaults!.sharedOrganizations = shared
  destination.snapshot!.sharedOrganizationsSupported = true
  const exchangeSchema = Schema.Struct({ organizations: sharedOrganizationsSchema })
  const request = vi.fn<SharedStateSyncOptions['request']>(async (profile, path, input) => {
    const id = profile.connection.runtimeId!
    if (path === '/api/state/exchange') return peers.get(id)!.exchange(input)
    expect(path).toBe('/api/state/organizations')
    expect(id).toBe('destination')
    const result = decode(exchangeSchema, input)
    destination.snapshot!.defaults!.sharedOrganizations = result.organizations
    return result
  })
  let stored = emptySharedOrganizations()
  const sync = new SharedStateSynchronization({
    storage: memory(),
    createReplicaId: () => 'app:organization-test',
    readShared: () => [],
    publish: () => {},
    readOrganizations: () => stored,
    publishOrganizations: (next) => {
      stored = mergeSharedOrganizations(stored, next)
    },
    request,
    error: () => {},
    intervalMs: null,
  })
  controllers.push(sync)
  sync.update([source], true)
  await flush()
  expect(stored).toEqual(shared)
  sync.update([{ ...source, connected: false }, destination, older], true)
  await flush()
  expect(destination.snapshot!.defaults!.sharedOrganizations).toEqual(shared)
  expect(request.mock.calls.filter((call) => call[1] === '/api/state/organizations')).toHaveLength(
    1,
  )
})

it('synchronizes shared pinned tabs across runtimes that advertise support and skips older runtimes', async () => {
  vi.useFakeTimers()
  const source = target('source')
  const destination = target('destination')
  const older = target('older')
  const peers = new Map(
    await Promise.all(
      ['source', 'destination', 'older'].map(async (id) => [id, await peer(id)] as const),
    ),
  )
  const shared = {
    entries: [
      {
        url: 'https://github.com/dovocode/dovo-studio',
        pinned: true,
        profileName: 'Work',
        updatedAt: 10,
        changeId: 'pin-1',
      },
    ],
  }
  source.snapshot!.sharedPinnedTabsSupported = true
  source.snapshot!.defaults!.sharedPinnedTabs = shared
  destination.snapshot!.sharedPinnedTabsSupported = true
  const exchangeSchema = Schema.Struct({ pinnedTabs: sharedPinnedTabsSchema })
  const request = vi.fn<SharedStateSyncOptions['request']>(async (profile, path, input) => {
    const id = profile.connection.runtimeId!
    if (path === '/api/state/exchange') return peers.get(id)!.exchange(input)
    expect(path).toBe('/api/state/pinned-tabs')
    expect(id).toBe('destination')
    const result = decode(exchangeSchema, input)
    destination.snapshot!.defaults!.sharedPinnedTabs = result.pinnedTabs
    return result
  })
  let stored = emptySharedPinnedTabs()
  const sync = new SharedStateSynchronization({
    storage: memory(),
    createReplicaId: () => 'app:pinned-tabs-test',
    readShared: () => [],
    publish: () => {},
    readPinnedTabs: () => stored,
    publishPinnedTabs: (next) => {
      stored = mergeSharedPinnedTabs(stored, next)
    },
    request,
    error: () => {},
    intervalMs: null,
  })
  controllers.push(sync)
  sync.update([source], true)
  await flush()
  expect(stored).toEqual(shared)
  sync.update([{ ...source, connected: false }, destination, older], true)
  await flush()
  expect(destination.snapshot!.defaults!.sharedPinnedTabs).toEqual(shared)
  expect(request.mock.calls.filter((call) => call[1] === '/api/state/pinned-tabs')).toHaveLength(1)
})

it('synchronizes shared browser profile definitions across runtimes that advertise support and skips older runtimes', async () => {
  vi.useFakeTimers()
  const source = target('source')
  const destination = target('destination')
  const older = target('older')
  const peers = new Map(
    await Promise.all(
      ['source', 'destination', 'older'].map(async (id) => [id, await peer(id)] as const),
    ),
  )
  const shared = {
    entries: [
      {
        id: 'milence',
        profile: { id: 'milence', name: 'Milence', emoji: '💼' },
        updatedAt: 10,
        changeId: 'profile-1',
      },
    ],
  }
  source.snapshot!.sharedBrowserProfilesSupported = true
  source.snapshot!.defaults!.sharedBrowserProfiles = shared
  destination.snapshot!.sharedBrowserProfilesSupported = true
  const exchangeSchema = Schema.Struct({ browserProfiles: sharedBrowserProfilesSchema })
  const request = vi.fn<SharedStateSyncOptions['request']>(async (profile, path, input) => {
    const id = profile.connection.runtimeId!
    if (path === '/api/state/exchange') return peers.get(id)!.exchange(input)
    expect(path).toBe('/api/state/browser-profiles')
    expect(id).toBe('destination')
    const result = decode(exchangeSchema, input)
    destination.snapshot!.defaults!.sharedBrowserProfiles = result.browserProfiles
    return result
  })
  let stored = emptySharedBrowserProfiles()
  const sync = new SharedStateSynchronization({
    storage: memory(),
    createReplicaId: () => 'app:browser-profiles-test',
    readShared: () => [],
    publish: () => {},
    readBrowserProfiles: () => stored,
    publishBrowserProfiles: (next) => {
      stored = mergeSharedBrowserProfiles(stored, next)
    },
    request,
    error: () => {},
    intervalMs: null,
  })
  controllers.push(sync)
  sync.update([source], true)
  await flush()
  expect(stored).toEqual(shared)
  sync.update([{ ...source, connected: false }, destination, older], true)
  await flush()
  expect(destination.snapshot!.defaults!.sharedBrowserProfiles).toEqual(shared)
  expect(
    request.mock.calls.filter((call) => call[1] === '/api/state/browser-profiles'),
  ).toHaveLength(1)
})

it('synchronizes shared overview sections across supporting runtimes and skips older runtimes', async () => {
  vi.useFakeTimers()
  const source = target('source')
  const destination = target('destination')
  const older = target('older')
  const peers = new Map(
    await Promise.all(
      ['source', 'destination', 'older'].map(async (id) => [id, await peer(id)] as const),
    ),
  )
  const threadsConfig = addThreadOverviewSection(defaultThreadOverviewSections, {
    name: 'Release Work',
    kinds: ['thread'],
    status: 'all',
    filter: {
      mode: 'all',
      rules: [{ field: 'branch', operator: 'matches', value: 'release/*' }],
    },
  })
  const shared = {
    threads: {
      sections: threadsConfig,
      updatedAt: 42,
      changeId: 'agent-create-1',
    },
  }
  source.snapshot!.sharedOverviewSectionsSupported = true
  source.snapshot!.defaults!.sharedOverviewSections = shared
  destination.snapshot!.sharedOverviewSectionsSupported = true
  const exchangeSchema = Schema.Struct({ overviewSections: sharedOverviewSectionsSchema })
  const request = vi.fn<SharedStateSyncOptions['request']>(async (profile, path, input) => {
    const id = profile.connection.runtimeId!
    if (path === '/api/state/exchange') return peers.get(id)!.exchange(input)
    expect(path).toBe('/api/state/overview-sections')
    expect(id).toBe('destination')
    const result = decode(exchangeSchema, input)
    destination.snapshot!.defaults!.sharedOverviewSections = result.overviewSections
    return result
  })
  let stored = emptySharedOverviewSections()
  const sync = new SharedStateSynchronization({
    storage: memory(),
    createReplicaId: () => 'app:overview-sections-test',
    readShared: () => [],
    publish: () => {},
    readOverviewSections: () => stored,
    publishOverviewSections: (next) => {
      stored = mergeSharedOverviewSections(stored, next)
    },
    request,
    error: () => {},
    intervalMs: null,
  })
  controllers.push(sync)
  sync.update([source], true)
  await flush()
  expect(stored).toEqual(shared)
  sync.update([{ ...source, connected: false }, destination, older], true)
  await flush()
  expect(destination.snapshot!.defaults!.sharedOverviewSections).toEqual(shared)
  expect(
    request.mock.calls.filter((call) => call[1] === '/api/state/overview-sections'),
  ).toHaveLength(1)
})

it('retries an unchanged edit after an offline failure without another form save', async () => {
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(0)
  const runtime = await peer()
  let online = false
  const request = vi.fn<SharedStateSyncOptions['request']>(async (_profile, _path, input) => {
    if (!online) throw new Error('Offline')
    return runtime.exchange(input)
  })
  const h = harness([entry('global', 1, 'offline edit')], request)
  h.synchronization.update([target('runtime')], true)
  await flush()
  expect(h.error).toHaveBeenLastCalledWith(expect.stringContaining('Offline'))
  online = true
  await vi.advanceTimersByTimeAsync(1000)
  await flush()
  expect(runtime.get('global')?.taskDefaults?.setupCommand).toBe('offline edit')
  expect(h.error).toHaveBeenLastCalledWith('')
})

it('does not import a reduced snapshot before receiving the full immutable version', async () => {
  vi.useFakeTimers()
  const runtime = await peer()
  const full = {
    ...entry('global', 2, 'remote'),
    value: { taskDefaults: { setupCommand: 'remote' }, projectPinned: true },
  }
  await runtime.importVersions(sharedSettingsVersions([full]))
  const h = harness([], (_profile, _path, input) => runtime.exchange(input))
  h.synchronization.update([target('runtime', [entry('global', 2, 'remote')])], true)
  await flush()
  expect(h.shared()).toEqual([full])
  expect(h.error).toHaveBeenLastCalledWith('')
  expect(runtime.history('global')).toHaveLength(1)
})

it('isolates an incompatible legacy response while another runtime keeps syncing', async () => {
  vi.useFakeTimers()
  const healthy = await peer('healthy')
  await healthy.importVersions(sharedSettingsVersions([entry('global', 3, 'healthy')]))
  const h = harness([], (profile, _path, input) =>
    profile.connection.runtimeId === 'legacy'
      ? Promise.resolve({
          shared: [{ ...entry('global', 4, 'future'), value: { futureCategory: true } }],
        })
      : healthy.exchange(input),
  )
  h.synchronization.update([target('legacy', [], false), target('healthy')], true)
  await flush()
  expect(h.shared()).toEqual([entry('global', 3, 'healthy')])
  expect(h.error).toHaveBeenLastCalledWith(expect.stringContaining('compatible app'))
  expect(healthy.history('global')).toHaveLength(1)
})

it('uses the legacy endpoint for older runtimes and confirms a lost response with a raw read', async () => {
  vi.useFakeTimers()
  const edit = entry('global', 1, 'compatible')
  const request = vi.fn<SharedStateSyncOptions['request']>(async (_profile, path) => {
    expect(path).toBe('/api/agents/settings/sync')
    throw new Error('Response lost')
  })
  const h = harness([edit], request)
  h.synchronization.update([target('legacy', [], false)], true)
  await flush()
  expect(request).toHaveBeenCalledTimes(1)
  expect(h.error).toHaveBeenLastCalledWith(expect.stringContaining('Response lost'))
  request.mockResolvedValue({ shared: [edit] })
  h.synchronization.update([target('legacy', [edit], false)], true)
  await flush()
  expect(h.error).toHaveBeenLastCalledWith('')
  expect(request).toHaveBeenCalledTimes(2)
  const next = entry('global', 2, 'new edit')
  h.edit(next)
  request.mockResolvedValue({ shared: [next] })
  h.synchronization.update([target('legacy', [edit], false)], true)
  await flush()
  expect(request).toHaveBeenLastCalledWith(
    expect.anything(),
    '/api/agents/settings/sync',
    { shared: [next] },
    expect.any(AbortSignal),
  )
})

it('fetches a changed legacy runtime revision without local edits', async () => {
  vi.useFakeTimers()
  let remote: SharedSettingsEntry[] = []
  const request = vi.fn<SharedStateSyncOptions['request']>(async (_profile, path, input) => {
    expect(path).toBe('/api/agents/settings/sync')
    expect(input).toEqual({ shared: [] })
    return { shared: remote }
  })
  const h = harness([], request)
  h.synchronization.update([target('legacy', [], false)], true)
  await flush()
  expect(request).toHaveBeenCalledTimes(1)
  remote = [entry('global', 2, 'changed on desktop')]
  h.synchronization.update([target('legacy', remote, false)], true)
  await flush()
  expect(request).toHaveBeenCalledTimes(2)
  expect(h.shared()[0]?.value.taskDefaults?.setupCommand).toBe('changed on desktop')
  // An unchanged revision does not cause another request.
  h.synchronization.update([target('legacy', remote, false)], true)
  h.synchronization.retry()
  await flush()
  expect(request).toHaveBeenCalledTimes(2)
})

it('fetches a legacy revision again when applying its response failed', async () => {
  vi.useFakeTimers()
  const remote = [entry('global', 2, 'remote')]
  const request = vi.fn<SharedStateSyncOptions['request']>(async () => ({ shared: remote }))
  const h = harness([], request)
  h.refreshed.mockRejectedValueOnce(new Error('Refresh failed'))
  h.synchronization.update([target('legacy', remote, false)], true)
  await flush()
  expect(h.error).toHaveBeenCalledWith(expect.stringContaining('Refresh failed'))
  // The failed apply is not marked received, so the next run fetches and applies it again.
  expect(request).toHaveBeenCalledTimes(2)
  expect(h.refreshed).toHaveBeenCalledTimes(2)
  expect(h.error).toHaveBeenLastCalledWith('')
  h.synchronization.retry()
  await flush()
  expect(request).toHaveBeenCalledTimes(2)
})

it('reports failures from every connected computer', async () => {
  vi.useFakeTimers()
  const h = harness([entry('global', 1, 'share')], async (profile) => {
    throw new Error(`Failed ${profile.id}`)
  })
  h.synchronization.update([target('one', [], false), target('two', [], false)], true)
  await flush()
  const message = h.error.mock.lastCall?.[0]
  expect(message).toContain('Failed http://one.local:51464')
  expect(message).toContain('Failed http://two.local:51464')
})

it('never sends unpersisted state and recovers a storage initialization failure on refresh', async () => {
  vi.useFakeTimers()
  const runtime = await peer()
  const storage = memory()
  const save = storage.save.getMockImplementation()!
  let writable = false
  storage.save.mockImplementation((value) => {
    if (!writable) throw new Error('Disk full')
    save(value)
  })
  const request = vi.fn<SharedStateSyncOptions['request']>((_profile, _path, input) =>
    runtime.exchange(input),
  )
  const h = harness([entry('global', 1, 'must persist')], request, storage)
  h.synchronization.update([target('runtime')], true)
  await flush()
  expect(request).not.toHaveBeenCalled()
  expect(h.error).toHaveBeenLastCalledWith('Disk full')
  writable = true
  h.synchronization.retry()
  await flush()
  expect(runtime.get('global')?.taskDefaults?.setupCommand).toBe('must persist')
  expect(h.error).toHaveBeenLastCalledWith('')
})

it('rejects a response from a different runtime before it enters the app journal', async () => {
  vi.useFakeTimers()
  const wrong = await peer('wrong')
  await wrong.set('global', { taskDefaults: { setupCommand: 'wrong runtime' } })
  const h = harness([], (_profile, _path, input) => wrong.exchange(input))
  h.synchronization.update([target('runtime')], true)
  await flush()
  expect(h.shared()).toEqual([])
  expect(h.error).toHaveBeenLastCalledWith(expect.stringContaining('different runtime'))
})

it('discards late replies after backgrounding or removing a pairing and resumes on foreground', async () => {
  vi.useFakeTimers()
  const runtime = await peer()
  await runtime.set('global', { taskDefaults: { setupCommand: 'remote' } })
  let deliver: ((response: unknown) => void) | undefined
  let response: unknown
  const request = vi.fn<SharedStateSyncOptions['request']>(async (_profile, _path, input) => {
    response = await runtime.exchange(input)
    return new Promise((resolve) => {
      deliver = resolve
    })
  })
  const h = harness([], request)
  h.synchronization.update([target('runtime')], true)
  await flush()
  expect(deliver).toBeDefined()
  h.synchronization.update([], false)
  await flush()
  deliver?.(response)
  await flush()
  expect(h.shared()).toEqual([])
  expect(h.refreshed).not.toHaveBeenCalled()
  request.mockImplementation((_profile, _path, input) => runtime.exchange(input))
  h.synchronization.update([target('runtime')], true)
  await flush()
  expect(h.shared()[0].value.taskDefaults?.setupCommand).toBe('remote')
  await h.synchronization.stop()
  const calls = request.mock.calls.length
  h.synchronization.retry()
  h.synchronization.update([target('runtime')], true)
  await vi.advanceTimersByTimeAsync(120000)
  expect(request).toHaveBeenCalledTimes(calls)
})

it('does not open connections when storage finishes loading after backgrounding', async () => {
  vi.useFakeTimers()
  let loaded: ((value: unknown) => void) | undefined
  const request = vi.fn<SharedStateSyncOptions['request']>()
  const storage = {
    ...memory(),
    load: () =>
      new Promise<unknown>((resolve) => {
        loaded = resolve
      }),
  }
  const h = harness([entry('global', 1, 'local')], request, storage)
  h.synchronization.update([target('runtime')], true)
  await flush()
  expect(loaded).toBeDefined()
  h.synchronization.update([], false)
  loaded?.(undefined)
  await flush()
  expect(request).not.toHaveBeenCalled()
  expect(h.refreshed).not.toHaveBeenCalled()
})

it.each(['remove', 'replace'])(
  'discards replies from a %s pairing while the app stays active',
  async (change) => {
    vi.useFakeTimers()
    const runtime = await peer()
    await runtime.set('global', { taskDefaults: { setupCommand: 'old session' } })
    let deliver: ((value: unknown) => void) | undefined
    const reply = await runtime.exchange((await peer('app:one')).request())
    const request = vi.fn<SharedStateSyncOptions['request']>(
      () =>
        new Promise((resolve) => {
          deliver = resolve
        }),
    )
    const h = harness([], request)
    const old = target('runtime')
    h.synchronization.update([old], true)
    await flush()
    const deliverOld = deliver
    expect(deliverOld).toBeDefined()
    const replacement = {
      ...old,
      profile: {
        ...old.profile,
        connection: { ...old.profile.connection, token: 'replacement-device-token-1234567' },
      },
    }
    h.synchronization.update(change === 'remove' ? [] : [replacement], true)
    await flush()
    deliverOld?.(reply)
    await flush()
    expect(h.shared()).toEqual([])
    expect(h.refreshed).not.toHaveBeenCalled()
    expect(h.error).toHaveBeenLastCalledWith('')
  },
)

it('restores committed app state and identity when preferences are absent after restart', async () => {
  vi.useFakeTimers()
  const runtime = await peer()
  const storage = memory()
  const edit = entry('global', 1, 'persisted')
  const first = harness([edit], (_profile, _path, input) => runtime.exchange(input), storage)
  first.synchronization.update([target('runtime')], true)
  await flush()
  await first.synchronization.stop()
  const request = vi.fn<SharedStateSyncOptions['request']>((_profile, _path, input) =>
    runtime.exchange(input),
  )
  const restarted = harness([], request, storage)
  restarted.synchronization.update([target('runtime')], true)
  await flush()
  expect(restarted.shared()).toEqual([edit])
  expect(request.mock.calls[0][2]).toMatchObject({ batch: { source: 'app:one' } })
  expect(runtime.history('global')).toHaveLength(1)
})

it('ignores unrelated streamed snapshots and fetches changed settings through raw exchange', async () => {
  vi.useFakeTimers()
  const runtime = await peer()
  const storage = memory()
  const load = vi.spyOn(storage, 'load')
  const h = harness([], (_profile, _path, input) => runtime.exchange(input), storage)
  const connected = target('runtime')
  h.synchronization.update([connected], true)
  await flush()
  const reads = load.mock.calls.length
  for (let revision = 2; revision <= 31; revision++) {
    h.synchronization.update(
      [{ ...connected, snapshot: connected.snapshot ? { ...connected.snapshot, revision } : null }],
      true,
    )
    await flush()
  }
  expect(load).toHaveBeenCalledTimes(reads)
  await runtime.importVersions(sharedSettingsVersions([entry('global', 200, 'changed')]))
  h.synchronization.update([target('runtime', [entry('global', 200, 'changed')])], true)
  await flush()
  expect(h.shared()[0]?.value.taskDefaults?.setupCommand).toBe('changed')
})

it('recovers a rolled-back app actor without clearing settings or paired-runtime state', async () => {
  vi.useFakeTimers()
  const runtime = await peer()
  const storage = memory()
  const request = vi.fn<SharedStateSyncOptions['request']>((_profile, _path, input) =>
    runtime.exchange(input),
  )
  const first = harness([entry('global', 1, 'first')], request, storage)
  first.synchronization.update([target('runtime')], true)
  await flush()
  const backup = storage.load()
  first.edit(entry('global', 2, 'newer'))
  first.synchronization.retry()
  await flush()
  expect(runtime.history('global')).toHaveLength(2)
  await first.synchronization.stop()
  storage.save(backup)
  request.mockClear()
  const restored = harness([], request, storage, () => 'app:recovered')
  restored.synchronization.update([target('runtime')], true)
  await flush()
  expect(restored.shared()).toEqual([entry('global', 2, 'newer')])
  expect(restored.error).toHaveBeenLastCalledWith('')
  expect(storage.load()).toMatchObject({ replicaId: 'app:recovered' })
  expect(runtime.history('global')).toHaveLength(2)
  restored.edit(entry('global', 3, 'after recovery'))
  restored.synchronization.retry()
  await flush()
  expect(runtime.get('global')?.taskDefaults?.setupCommand).toBe('after recovery')
  expect(runtime.history('global')).toHaveLength(3)
})

it('preserves an incompatible stored journal and sends no historical private values', async () => {
  vi.useFakeTimers()
  const storage = memory()
  const legacy = await DurableState.open({
    channel: 'shared-settings:v1',
    replicaId: 'app:legacy',
    storage,
    decode: (value) => decode(scopedSettingsValueSchema, value),
  })
  await legacy.set('global', {
    taskDefaults: {
      harness: { ...defaultTaskHarness('codex'), env: { TOKEN: 'private-journal-fixture' } },
    },
  })
  await legacy.set('global', { taskDefaults: { setupCommand: 'portable current value' } })
  const saved = storage.load()
  const request = vi.fn<SharedStateSyncOptions['request']>(async () => ({}))
  const h = harness([], request, storage)
  h.synchronization.update([target('runtime')], true)
  await flush()
  expect(request).not.toHaveBeenCalled()
  expect(h.error).toHaveBeenLastCalledWith(expect.stringContaining('one computer'))
  expect(storage.load()).toEqual(saved)
})
