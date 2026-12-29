import {
  preserveMachineOwnedAgentFields,
  scopeEditorDefaults,
  settingLayers,
  settingsAtScope,
  settingValueDescription,
  stripMachineOwnedAgentFields,
  type Repository,
  type RuntimeSnapshot,
  type ScopedSettingsValue,
  type SettingField,
  type SettingsScope,
  type TaskHarness,
} from '@dovo/protocol'
import { changedSinceMessage, sameValue, type ComputerValue } from './apply-to-computers'

/** Only a value that belongs to one computer needs copying. Shared levels already reach them all. */
export type ComputerScope = Extract<SettingsScope, 'environment' | 'environment-project'>
export const isComputerScope = (scope: SettingsScope): scope is ComputerScope =>
  scope === 'environment' || scope === 'environment-project'

type SettingGroup = SettingField['group']
type KeysOf<G extends SettingGroup> = keyof NonNullable<ScopedSettingsValue[G]>

const labels: { [G in SettingGroup]: Record<KeysOf<G>, string> } = {
  taskDefaults: {
    modelSelection: 'Model selection',
    defaultServerId: 'Preferred computer',
    setupCommand: 'Worktree setup',
    permission: 'Access mode',
    approvalPolicy: 'Approval policy',
    sandboxMode: 'Sandbox',
    harness: 'Agent configuration',
    execution: 'Working directory',
    submodules: 'Submodules',
    worktreeFromOrigin: 'Start from origin',
    containerSandbox: 'Container sandbox',
  },
  taskBehavior: {
    quotaResume: 'Auto-resume limited threads',
    quotaSnooze: 'Snooze limited threads',
    settleMerged: 'Auto-settle merged threads',
    settleClosed: 'Auto-settle closed threads',
    settleInactive: 'Auto-settle inactive threads',
    inactiveDays: 'Days of inactivity before settling',
    autoArchiveSettled: 'Auto-archive settled threads',
    archiveAfterSettledDays: 'Days in Settled before archiving',
    continueAfterRestart: 'Continue threads after restarts',
    backupAgentId: 'Automatic backup provider',
    backupAgentIds: 'Ordered failover chain',
    autoVerifyAgentId: 'Second-model verification gate',
    threadCostBudgetUsd: 'Thread cost budget',
    stepDownAgentId: 'Step-down agent',
    prAutoPilotMaxAttempts: 'Automatic CI fix attempts',
  },
}

export type CopyableSetting = { field: SettingField; label: string; value: unknown }

/** The values this computer sets itself, in the order the settings pages show them. */
export function copyableSettings(
  defaults: RuntimeSnapshot['defaults'],
  repository: Repository | undefined,
  scope: ComputerScope,
  group: SettingGroup,
): CopyableSetting[] {
  const stored: Record<string, unknown> = {
    ...settingsAtScope(scopeEditorDefaults(defaults), repository, scope)[group],
  }
  return Object.entries(labels[group]).flatMap(([key, label]) =>
    stored[key] === undefined || key === 'defaultServerId'
      ? []
      : [{ field: { group, key } as SettingField, label, value: stored[key] }],
  )
}

export type SettingComputer = {
  id: string
  name: string
  connected: boolean
  snapshot:
    | (Pick<RuntimeSnapshot, 'settingsScopesSupported' | 'defaults'> & {
        workspace: Pick<RuntimeSnapshot['workspace'], 'repositories' | 'agents'>
      })
    | null
}

/** What each other computer has at the same level, and what it would get. */
export function scopedComputerValues(
  computers: readonly SettingComputer[],
  { field, value }: CopyableSetting,
  scope: ComputerScope,
  edited: Repository | undefined,
): ComputerValue[] {
  return computers.map(({ id, name, connected, snapshot }) => {
    const unavailable = (reason: string): ComputerValue => ({
      status: 'unavailable',
      id,
      name,
      reason,
    })
    if (!connected || !snapshot) return unavailable('Offline')
    if (!snapshot.settingsScopesSupported) return unavailable('Update Dovo on this computer first.')
    const repository = sameProject(snapshot.workspace.repositories, edited)
    if (edited && !repository) return unavailable('This project is not on that computer.')
    if (missingAgents(field, value, snapshot.workspace.agents))
      return unavailable('This agent profile is not on that computer.')
    const current = settingLayers(snapshot.defaults, repository, field).find(
      (row) => row.scope === scope,
    )?.value
    const next = portableValue(field, value, current)
    return { status: 'ready', id, name, current, next: sameValue(current, next) ? current : next }
  })
}

export const scopedValueLabel = (field: SettingField, value: unknown) =>
  value === undefined ? 'Inherit' : settingValueDescription(field, value)

export function sameProject(
  repositories: readonly Repository[],
  edited: Repository | undefined,
): Repository | undefined {
  return edited?.gitIdentity
    ? repositories.find(
        (repository) => !repository.kind && repository.gitIdentity === edited.gitIdentity,
      )
    : undefined
}

type ScopedRead = { value: ScopedSettingsValue; projectKey?: string }

/** Reads the level again before it writes. An `undefined` value removes the override. */
export async function replaceScopedSetting(
  request: (path: string, input: unknown) => Promise<ScopedRead>,
  target: { scope: ComputerScope; repositoryId?: string; field: SettingField },
  { current, next }: { current: unknown; next: unknown },
) {
  const { group, key } = target.field
  const scoped = { scope: target.scope, repositoryId: target.repositoryId }
  const read = await request('/api/agents/settings/read', scoped)
  const { [key]: stored, ...rest }: Record<string, unknown> = { ...read.value[group] }
  if (!sameValue(stored, current)) throw new Error(changedSinceMessage)
  await request('/api/agents/settings/save', {
    ...scoped,
    projectKey: read.projectKey,
    before: read.value,
    after: { ...read.value, [group]: next === undefined ? rest : { ...rest, [key]: next } },
  })
}

function missingAgents(
  { key }: SettingField,
  value: unknown,
  agents: readonly { id: string }[],
): boolean {
  const ids =
    key === 'backupAgentIds'
      ? (value as string[])
      : key === 'backupAgentId' || key === 'autoVerifyAgentId' || key === 'stepDownAgentId'
        ? [value as string]
        : []
  return ids.some((id) => !agents.some((agent) => agent.id === id))
}

/** An agent configuration carries paths, accounts and secrets of its own computer. Those stay. */
function portableValue({ key }: SettingField, value: unknown, current: unknown) {
  if (key !== 'harness') return value
  const shared = stripMachineOwnedAgentFields(value as TaskHarness)
  return current ? preserveMachineOwnedAgentFields(current as TaskHarness, shared) : shared
}
