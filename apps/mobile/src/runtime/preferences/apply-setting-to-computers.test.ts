import type { ScopedSettingsValue, SettingField } from '@dovo/protocol'
import { expect, it } from 'vite-plus/test'
import {
  isComputerSetting,
  replaceScopedSetting,
  settingCopyTargets,
  type ScopedSettingsRequest,
  type SettingComputer,
} from './apply-setting-to-computers'
import {
  evaluateBulkSettingTargets,
  executeBulkSettingChange,
  undoBulkSettingForHost,
} from './bulk-setting-preview'

const field = { group: 'taskDefaults', key: 'execution' } as const satisfies SettingField
const computer = (
  id: string,
  environment: ScopedSettingsValue,
  extra: Partial<SettingComputer> = {},
): SettingComputer => ({
  id,
  name: id,
  connected: true,
  snapshot: {
    settingsScopesSupported: true,
    defaults: { scopedSettings: { environment, shared: [] } } as never,
    workspace: { repositories: [], agents: [] },
  },
  ...extra,
})

function fleet(values: Record<string, ScopedSettingsValue>) {
  const request =
    (id: string): ScopedSettingsRequest =>
    async (path, input) => {
      if (path.endsWith('/save')) {
        const { before, after } = input as Record<'before' | 'after', ScopedSettingsValue>
        expect(before).toEqual(values[id])
        values[id] = after
      }
      return { value: values[id] }
    }
  return { values, request }
}

it('previews, applies and undoes one computer setting on the others', async () => {
  const { values, request } = fleet({
    linux: { taskDefaults: { execution: 'main', setupCommand: 'pnpm install' } },
    server: {},
  })
  const setting = {
    field,
    scope: 'environment',
    value: 'worktree',
    inheritedValue: 'main',
  } as const
  const preview = evaluateBulkSettingTargets(
    settingCopyTargets(
      [
        computer('linux', values.linux),
        computer('server', values.server),
        computer('done', { taskDefaults: { execution: 'worktree' } }),
        computer('away', {}, { connected: false }),
      ],
      setting,
    ),
  )
  expect(preview.map(({ computerId, eligibility }) => [computerId, eligibility])).toEqual([
    ['linux', 'eligible'],
    ['server', 'eligible'],
    ['done', 'unchanged'],
    ['away', 'offline'],
  ])
  expect(preview[0]).toMatchObject({
    currentEffectiveLabel: 'Local checkout',
    proposedLabel: 'New worktree',
  })
  const receipt = await executeBulkSettingChange(
    preview,
    new Set(['linux', 'server']),
    ({ computerId, currentEffectiveValue, proposedValue }) =>
      replaceScopedSetting(
        request(computerId),
        { scope: 'environment', field },
        currentEffectiveValue,
        proposedValue,
      ),
  )
  expect(receipt.applied).toHaveLength(2)
  expect(values).toEqual({
    linux: { taskDefaults: { execution: 'worktree', setupCommand: 'pnpm install' } },
    server: { taskDefaults: { execution: 'worktree' } },
  })
  for (const id of ['linux', 'server'])
    await undoBulkSettingForHost(receipt, id, ({ previousValue, appliedValue }) =>
      replaceScopedSetting(
        request(id),
        { scope: 'environment', field },
        appliedValue,
        previousValue,
      ),
    )
  expect(values.linux).toEqual({
    taskDefaults: { execution: 'main', setupCommand: 'pnpm install' },
  })
  expect(values.server).toEqual({ taskDefaults: {} })
})

it('keeps an edit that was made after the preview', async () => {
  const { values, request } = fleet({ linux: { taskDefaults: { execution: 'worktree' } } })
  await expect(
    replaceScopedSetting(request('linux'), { scope: 'environment', field }, 'main', 'worktree'),
  ).rejects.toThrow('changed on that computer')
  expect(values.linux).toEqual({ taskDefaults: { execution: 'worktree' } })
})

it('never sends paths or secrets of one computer to another', () => {
  const harness = {
    provider: 'claude',
    model: 'opus',
    endpoint: '/home/me/claude',
    env: { TOKEN: 'private' },
    executablePath: '/opt/claude',
  }
  const [target] = settingCopyTargets(
    [
      computer('linux', {
        taskDefaults: {
          harness: {
            provider: 'claude',
            model: 'sonnet',
            endpoint: '',
            executablePath: '/usr/bin/claude',
          },
        },
      } as never),
    ],
    {
      field: { group: 'taskDefaults', key: 'harness' },
      scope: 'environment',
      value: harness,
      inheritedValue: undefined,
    },
  )
  expect(target.proposedValue).toMatchObject({ model: 'opus', executablePath: '/usr/bin/claude' })
  expect(JSON.stringify(target.proposedValue)).not.toMatch(/private|home\/me|opt\/claude/)
})

it('skips an agent profile that the other computer does not have', () => {
  const setting = {
    field: { group: 'taskBehavior', key: 'backupAgentId' },
    scope: 'environment',
    value: 'profile-1',
    inheritedValue: undefined,
  } as const
  const [target] = evaluateBulkSettingTargets(settingCopyTargets([computer('linux', {})], setting))
  expect(target).toMatchObject({
    selectable: false,
    reason: 'This agent profile is not on that computer.',
  })
})

it('reports an unreachable computer as offline, not as missing the agent or project', () => {
  const reasons = (setting: Parameters<typeof settingCopyTargets>[1]) =>
    evaluateBulkSettingTargets(
      settingCopyTargets(
        [
          computer('never-loaded', {}, { snapshot: null }),
          computer('asleep', {}, { connected: false }),
          computer('online', {}),
        ],
        setting,
      ),
    ).map(({ computerId, reason }) => [computerId, reason])
  const offline = 'Offline (will be skipped, not queued)'
  expect(
    reasons({
      field: { group: 'taskBehavior', key: 'backupAgentId' },
      scope: 'environment',
      value: 'profile-1',
      inheritedValue: undefined,
    }),
  ).toEqual([
    ['never-loaded', offline],
    ['asleep', offline],
    ['online', 'This agent profile is not on that computer.'],
  ])
  const project = { id: 'dovo', name: 'Dovo', path: '/work/dovo', branch: 'main' }
  const projectSetting = {
    field,
    scope: 'environment-project',
    value: 'worktree',
    inheritedValue: 'main',
  } as const
  // The connected computer answered that it does not have this project.
  expect(
    reasons({ ...projectSetting, repository: { ...project, gitIdentity: 'github.com/dovo' } }),
  ).toEqual([
    ['never-loaded', offline],
    ['asleep', offline],
  ])
  expect(reasons({ ...projectSetting, repository: project })).toEqual([])
})

it('offers the copy only for an explicit value of one computer', () => {
  const setting = { field, value: 'worktree', inheritedValue: 'main' }
  expect(isComputerSetting({ ...setting, scope: 'environment' })).toBe(true)
  expect(isComputerSetting({ ...setting, scope: 'environment-project' })).toBe(true)
  expect(isComputerSetting({ ...setting, scope: 'global' })).toBe(false)
  expect(isComputerSetting({ ...setting, scope: 'environment', value: undefined })).toBe(false)
})
