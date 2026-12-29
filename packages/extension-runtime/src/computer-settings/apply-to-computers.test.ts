import { describe, expect, it } from 'vite-plus/test'
import { decode, runtimePreferencesSchema, type Repository } from '@dovo/protocol'
import {
  applyChanges,
  changedSinceMessage,
  pendingChanges,
  undoOf,
  type ComputerValue,
} from './apply-to-computers'
import { preferenceValue, preferenceValueLabel, replacePreference } from './computer-preferences'
import { copyableSettings, replaceScopedSetting, scopedComputerValues } from './scoped-copy'

const ready = (id: string, current: unknown, next: unknown): ComputerValue => ({
  status: 'ready',
  id,
  name: id,
  current,
  next,
})
const preferences = (changes: object = {}) => decode(runtimePreferencesSchema, changes)

describe('applying to every computer', () => {
  it('previews only the computers whose value changes', () => {
    expect(
      pendingChanges([
        ready('a', false, true),
        ready('b', true, true),
        { status: 'unavailable', id: 'c', name: 'c', reason: 'Offline' },
      ]).map(({ id }) => id),
    ).toEqual(['a'])
  })

  it('keeps the change of one computer when another fails, and can be undone', async () => {
    const stored: Record<string, unknown> = { a: 7, b: 7 }
    const changes = pendingChanges([ready('a', 7, 30), ready('b', 7, 30)])
    const receipt = await applyChanges(changes, async ({ id, next }) => {
      if (id === 'b') throw new Error('This computer is offline.')
      stored[id] = next
    })
    expect(stored).toEqual({ a: 30, b: 7 })
    expect(receipt.failed).toEqual([{ id: 'b', name: 'b', error: 'This computer is offline.' }])
    expect(undoOf(receipt.applied[0]!)).toMatchObject({ id: 'a', current: 30, next: 7 })
  })
})

describe('replacePreference', () => {
  const runtime = (initial: object) => {
    let stored = preferences(initial)
    const saves: unknown[] = []
    return {
      saves,
      read: () => stored,
      request: async (path: string, input: unknown) => {
        if (path.endsWith('/save')) {
          saves.push(input)
          const { expectedPreferences: _expected, ...changes } = input as Record<string, unknown>
          stored = { ...stored, ...changes }
        }
        return stored
      },
    }
  }

  it('writes only the chosen field with its old value as the guard', async () => {
    const other = runtime({ autoArchiveDays: 7 })
    await replacePreference(other.request, 'autoArchiveDays', { current: 7, next: 30 }, true)
    expect(other.saves).toEqual([
      { autoArchiveDays: 30, expectedPreferences: { autoArchiveDays: 7 } },
    ])
  })

  it('refuses to replace a value that changed after the preview', async () => {
    const other = runtime({ autoArchiveDays: 14 })
    await expect(
      replacePreference(other.request, 'autoArchiveDays', { current: 7, next: 30 }, true),
    ).rejects.toThrow(changedSinceMessage)
    expect(other.saves).toEqual([])
  })

  it('reports an older computer that drops the value', async () => {
    const stored = preferences()
    await expect(
      replacePreference(
        async () => stored,
        'enableRemoteDesktop',
        { current: false, next: true },
        undefined,
      ),
    ).rejects.toThrow('did not keep the value')
  })

  it('turns the PR watcher on together with babysitting', async () => {
    const other = runtime({})
    await replacePreference(
      other.request,
      'enablePullRequestBabysitting',
      { current: false, next: true },
      undefined,
    )
    expect(preferenceValue(other.read(), 'enablePullRequestBabysitting')).toBe(true)
    expect(other.read().enablePullRequestWatching).toBe(true)
  })
})

it('names preference values as the settings pages do', () => {
  expect(preferenceValueLabel('autoArchiveDays', 0)).toBe('Never')
  expect(preferenceValueLabel('autoArchiveDays', 30)).toBe('After 30 days')
  expect(preferenceValueLabel('maxConcurrentWorkers', 0)).toBe('Automatic')
  expect(preferenceValueLabel('autoProjectModelSelection', 'auto')).toBe('Tune')
  expect(preferenceValueLabel('enableArtifacts', false)).toBe('Off')
})

describe('copying a scoped setting', () => {
  const project = (id: string, gitIdentity: string, changes: object = {}) =>
    ({ id, name: id, path: `/${id}`, branch: 'main', gitIdentity, ...changes }) as Repository
  const defaults = (taskBehavior: object) =>
    ({ scopedSettings: { environment: { taskBehavior }, shared: [] } }) as never
  const setting = {
    field: { group: 'taskBehavior', key: 'inactiveDays' } as const,
    label: 'Days of inactivity before settling',
    value: 10,
  }
  const snapshot = (changes: object = {}) => ({
    settingsScopesSupported: true as const,
    defaults: defaults({ inactiveDays: 3 }),
    workspace: { repositories: [], agents: [] },
    ...changes,
  })

  it('lists only the values this computer sets itself', () => {
    expect(
      copyableSettings(defaults({ inactiveDays: 10 }), undefined, 'environment', 'taskBehavior'),
    ).toEqual([setting])
  })

  it('shows the current value of each computer or why it cannot change', () => {
    expect(
      scopedComputerValues(
        [
          { id: 'b', name: 'B', connected: true, snapshot: snapshot() },
          { id: 'c', name: 'C', connected: false, snapshot: snapshot() },
          {
            id: 'd',
            name: 'D',
            connected: true,
            snapshot: snapshot({ settingsScopesSupported: undefined }),
          },
        ],
        setting,
        'environment',
        undefined,
      ),
    ).toEqual([
      { status: 'ready', id: 'b', name: 'B', current: 3, next: 10 },
      { status: 'unavailable', id: 'c', name: 'C', reason: 'Offline' },
      { status: 'unavailable', id: 'd', name: 'D', reason: 'Update Dovo on this computer first.' },
    ])
  })

  it('needs the same project and the same agent profile on the other computer', () => {
    const computers = [{ id: 'b', name: 'B', connected: true, snapshot: snapshot() }]
    expect(
      scopedComputerValues(computers, setting, 'environment-project', project('p', 'git:p')),
    ).toMatchObject([{ reason: 'This project is not on that computer.' }])
    expect(
      scopedComputerValues(
        computers,
        { field: { group: 'taskBehavior', key: 'backupAgentId' }, label: '', value: 'mine' },
        'environment',
        undefined,
      ),
    ).toMatchObject([{ reason: 'This agent profile is not on that computer.' }])
  })

  it('keeps the other settings of the same level when it writes', async () => {
    const saves: unknown[] = []
    await replaceScopedSetting(
      async (path, input) => {
        if (path.endsWith('/save')) saves.push(input)
        return { value: { taskBehavior: { inactiveDays: 3, settleMerged: true } } }
      },
      { scope: 'environment', field: setting.field },
      { current: 3, next: undefined },
    )
    expect(saves).toMatchObject([{ after: { taskBehavior: { settleMerged: true } } }])
    expect(saves).not.toHaveProperty('0.after.taskBehavior.inactiveDays')
  })
})
