import { compareVersions, type StateVersion } from '@dovo/durable-connections'
import { decode, scopedSettingsValueSchema, type ScopedSettingsValue } from '@dovo/protocol'
import { expect, it } from 'vite-plus/test'
import { mergedSettingItems, settingsChangeId } from './shared-setting-items.js'

type Version = StateVersion<ScopedSettingsValue>
const agent = (id: string, instructions = '') => ({
  id,
  name: id,
  provider: 'codex',
  model: 'gpt-5.5',
  endpoint: '',
  permission: 'workspace-write',
  instructions,
})
const value = (input: unknown) => decode(scopedSettingsValueSchema, input)
function save(
  category: string,
  updatedAt: number,
  before: ScopedSettingsValue,
  after: ScopedSettingsValue,
  changeId = settingsChangeId(before, after),
): Version {
  return { key: `global\n${category}`, updatedAt, changeId, deleted: false, value: after }
}
/** Applies merges until none remain, as each runtime does after an exchange. */
function settle(versions: readonly Version[]) {
  let journal = [...versions]
  for (let count = 0; count < 5; count++) {
    const merged = mergedSettingItems(journal)
    if (!merged.length) return { winner: journal.sort(compareVersions).at(-1)!, count }
    journal = [...journal, ...merged]
  }
  throw new Error('Merges did not settle')
}

it('keeps an added, an edited and a removed preset from three computers', () => {
  const base = value({ agents: [agent('a'), agent('b'), agent('c')] })
  const start = save('agents', 1, {}, base)
  const added = save('agents', 10, base, value({ agents: [...base.agents!, agent('d')] }))
  const edited = save(
    'agents',
    11,
    base,
    value({ agents: [agent('a'), agent('b', 'Review only'), agent('c')] }),
  )
  const removed = save('agents', 12, base, value({ agents: [agent('b'), agent('c')] }))
  const versions = [start, added, edited, removed]
  const { winner } = settle(versions)
  expect(winner.value?.agents?.map(({ id, instructions }) => [id, instructions])).toEqual([
    ['b', 'Review only'],
    ['c', ''],
    ['d', ''],
  ])
  // Each computer receives the versions in its own order and creates the same version.
  expect(settle(versions.toReversed()).winner).toEqual(winner)
})

it('merges different task defaults but never combines access fields from two computers', () => {
  const base = value({ taskDefaults: { permission: 'read-only', setupCommand: 'old' } })
  const access = save(
    'taskDefaults',
    10,
    base,
    value({
      taskDefaults: { ...base.taskDefaults, permission: 'workspace-write', sandboxMode: null },
    }),
  )
  const setup = save(
    'taskDefaults',
    11,
    base,
    value({ taskDefaults: { ...base.taskDefaults, setupCommand: 'pnpm install' } }),
  )
  const later = save(
    'taskDefaults',
    12,
    base,
    value({ taskDefaults: { ...base.taskDefaults, permission: 'full-access' } }),
  )
  const start = save('taskDefaults', 1, {}, base)
  expect(settle([start, access, setup]).winner.value).toEqual({
    taskDefaults: {
      permission: 'workspace-write',
      sandboxMode: null,
      setupCommand: 'pnpm install',
    },
  })
  expect(settle([start, access, setup, later]).winner.value).toEqual({
    taskDefaults: { permission: 'full-access', setupCommand: 'pnpm install' },
  })
})

it('merges resources by name and keeps absent optional lists absent', () => {
  const server = (name: string) => ({
    name,
    transport: 'stdio',
    command: name,
    args: [],
    enabled: true,
  })
  const base = value({ resources: { mcpServers: [server('docs')], skills: [] } })
  const first = save(
    'resources',
    10,
    base,
    value({ resources: { mcpServers: [server('docs'), server('search')], skills: [] } }),
  )
  const second = save(
    'resources',
    11,
    base,
    value({ resources: { ...base.resources, additionalInstructions: 'Be brief' } }),
  )
  const { winner } = settle([save('resources', 1, {}, base), first, second])
  expect(winner.value?.resources?.mcpServers.map(({ name }) => name)).toEqual(['docs', 'search'])
  expect(winner.value?.resources?.additionalInstructions).toBe('Be brief')
  expect(winner.value?.resources).not.toHaveProperty('plugins')
})

it('keeps a concurrent reorder and a concurrent edit', () => {
  const base = value({ agents: [agent('a'), agent('b')] })
  const reordered = save('agents', 10, base, value({ agents: [agent('b'), agent('a')] }))
  const edited = save('agents', 11, base, value({ agents: [agent('a', 'New'), agent('b')] }))
  const { winner } = settle([save('agents', 1, {}, base), reordered, edited])
  expect(winner.value?.agents?.map(({ id, instructions }) => [id, instructions])).toEqual([
    ['b', ''],
    ['a', 'New'],
  ])
})

it('keeps whole-category behavior for versions from an older client or a restore', () => {
  const base = value({ agents: [agent('a')] })
  const added = save('agents', 10, base, value({ agents: [agent('a'), agent('b')] }))
  const old = save('agents', 11, base, value({ agents: [agent('c')] }), 'older-client-uuid')
  expect(mergedSettingItems([added, old])).toEqual([])
  // An item edit after the old version keeps it as the new base.
  const next = save('agents', 12, old.value!, value({ agents: [agent('c'), agent('d')] }))
  expect(settle([added, old, next]).winner.value?.agents?.map(({ id }) => id)).toEqual(['c', 'd'])
})

it('creates nothing for sequential edits, and keeps a reset to the inherited value', () => {
  const one = value({ agents: [agent('a')] })
  const two = value({ agents: [agent('a'), agent('b')] })
  const versions = [
    save('agents', 1, {}, one),
    save('agents', 2, one, two),
    save('agents', 3, two, {}),
  ]
  expect(mergedSettingItems(versions.slice(0, 2))).toEqual([])
  expect(mergedSettingItems(versions)).toEqual([])
})

it('fits the stored change ID limit and falls back for very large edits', () => {
  const agents = (count: number) =>
    value({ agents: Array.from({ length: count }, (_, index) => agent(`agent-${index}`)) })
  expect(settingsChangeId({}, agents(15))).toMatch(/^items:/)
  expect(settingsChangeId({}, agents(15)).length).toBeLessThanOrEqual(100)
  expect(settingsChangeId({}, agents(16))).not.toMatch(/^items:/)
})
