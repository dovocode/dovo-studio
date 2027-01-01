import {
  preserveMachineOwnedAgentFields,
  settingLayers,
  settingValueDescription,
  stripMachineOwnedAgentFields,
  type Repository,
  type RuntimeDefaults,
  type RuntimeSnapshot,
  type ScopedSettingsValue,
  type SettingField,
  type SettingSourceSetting,
  type SettingsScope,
  type TaskHarness,
} from '@dovo/protocol'
import type { BulkSettingTargetInput } from './bulk-setting-preview'

export type SettingComputer = {
  id: string
  name: string
  connected: boolean
  snapshot:
    | (Pick<RuntimeSnapshot, 'settingsScopesSupported' | 'managedPolicy'> & {
        defaults?: RuntimeDefaults
        workspace: Pick<RuntimeSnapshot['workspace'], 'repositories' | 'agents'>
      })
    | null
}

export type SettingCopyTarget = BulkSettingTargetInput & { repositoryId?: string }

type ComputerScope = Extract<SettingsScope, 'environment' | 'environment-project'>
type ScopedRead = { value: ScopedSettingsValue; projectKey?: string }
export type ScopedSettingsRequest = (path: string, input: unknown) => Promise<ScopedRead>

/** Only a value that belongs to one computer can be copied. Shared levels already reach them all. */
export const isComputerSetting = (
  setting: SettingSourceSetting,
): setting is SettingSourceSetting & { scope: ComputerScope } =>
  setting.value !== undefined &&
  (setting.scope === 'environment' || setting.scope === 'environment-project')

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function managedSettingReason(
  policy: RuntimeSnapshot['managedPolicy'],
  { group, key }: SettingField,
) {
  const managed =
    policy &&
    (policy.lockedSettings.some(
      (path) => path === key || path === group || path === `${group}.${key}`,
    ) ||
      (key === 'permission' && !!policy.maxPermission) ||
      (key === 'harness' &&
        (!!policy.allowedProviders || Object.keys(policy.lockedProviderFields).length > 0)))
  return managed ? `Managed by ${policy.organization}` : undefined
}

const agentIdFields: readonly string[] = ['backupAgentId', 'autoVerifyAgentId', 'stepDownAgentId']

/** What each other computer has at this level now, and what it would get. */
export function settingCopyTargets(
  computers: readonly SettingComputer[],
  setting: SettingSourceSetting,
): SettingCopyTarget[] {
  return computers.flatMap(({ id, name, connected, snapshot }) => {
    // Without a live workspace, a project or agent is unknown rather than missing.
    const online = connected && !!snapshot
    const repository = matchingRepository(snapshot?.workspace.repositories, setting.repository)
    if (setting.repository && !repository && (online || !setting.repository.gitIdentity)) return []
    const rows = settingLayers(snapshot?.defaults, repository, setting.field)
    const stored = rows.find((row) => row.scope === setting.scope)?.value
    const portable = portableValue(setting, stored)
    const missingAgent =
      online &&
      agentIdFields.includes(setting.field.key) &&
      !!setting.value &&
      !snapshot?.workspace.agents.some((agent) => agent.id === setting.value)
    return [
      {
        computerId: id,
        computerName: name,
        repositoryId: repository?.id,
        connected: online,
        supported: snapshot?.settingsScopesSupported === true,
        managedByPolicy:
          missingAgent || !!managedSettingReason(snapshot?.managedPolicy, setting.field),
        managedReason: missingAgent
          ? 'This agent profile is not on that computer.'
          : managedSettingReason(snapshot?.managedPolicy, setting.field),
        currentEffectiveValue: stored,
        currentEffectiveLabel: settingValueDescription(
          setting.field,
          rows.find((row) => row.effective)?.value,
        ),
        proposedValue: same(stored, portable) ? stored : portable,
        proposedLabel: settingValueDescription(setting.field, portable),
      },
    ]
  })
}

/** Reads the level again before it writes, so an edit made since the preview is never replaced.
 * An `undefined` value removes the override. */
export async function replaceScopedSetting(
  request: ScopedSettingsRequest,
  target: { scope: SettingsScope; repositoryId?: string; field: SettingField },
  expected: unknown,
  next: unknown,
) {
  const { group, key } = target.field
  const scoped = { scope: target.scope, repositoryId: target.repositoryId }
  const current = await request('/api/agents/settings/read', scoped)
  const { [key]: stored, ...rest }: Record<string, unknown> = { ...current.value[group] }
  if (!same(stored, expected))
    throw new Error('This setting changed on that computer. Preview it again.')
  await request('/api/agents/settings/save', {
    ...scoped,
    projectKey: current.projectKey,
    before: current.value,
    after: { ...current.value, [group]: next === undefined ? rest : { ...rest, [key]: next } },
  })
}

function matchingRepository(
  repositories: readonly Repository[] | undefined,
  edited: Repository | undefined,
) {
  if (!edited?.gitIdentity) return undefined
  return repositories?.find(
    (repository) => !repository.kind && repository.gitIdentity === edited.gitIdentity,
  )
}

/** A harness carries paths, accounts and secrets of its own computer. Those never travel. */
function portableValue({ field, value }: SettingSourceSetting, stored: unknown) {
  if (field.key !== 'harness') return value
  const shared = stripMachineOwnedAgentFields(value as TaskHarness)
  return stored ? preserveMachineOwnedAgentFields(stored as TaskHarness, shared) : shared
}
