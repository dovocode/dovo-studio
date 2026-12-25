import { Schema, Struct } from 'effect'
import { mutableStruct } from '../../shared/schema.js'
import { mergeResources } from '../../shared/resources.js'
import {
  scopedSettingsValueSchema,
  organizationIdSchema,
  organizationNameSchema,
  projectDisplayName,
  settingsScopeSchema,
  sharedSettingsSchema,
  type Agent,
  type Repository,
  type ScopedSettingsValue,
  type SharedSettingsEntry,
  type SettingsScope,
} from '../../workspace.js'
import type { RuntimeDefaults } from './runtime-setup.js'
import { builtInAgentPresets } from '../../tasks/agent-presets.js'
import { organizationGitIdentity } from './shared-organizations.js'
import {
  preserveMachineOwnedAgentFields,
  preserveMachineOwnedMcpServerFields,
} from './shared-settings-policy.js'

export const scopedSettingsReadSchema = mutableStruct({
  includeAgents: Schema.optional(Schema.Boolean),
  scope: settingsScopeSchema,
  repositoryId: Schema.optional(Schema.String),
  organizationId: Schema.optional(organizationIdSchema),
})
export const organizationChangeSchema = Schema.Union([
  mutableStruct({
    action: Schema.Literal('assign'),
    repositoryId: Schema.String,
    before: Schema.NullOr(organizationIdSchema),
    shared: Schema.optional(Schema.Literal(true)),
    target: Schema.NullOr(
      Schema.Union([
        mutableStruct({ id: organizationIdSchema }),
        mutableStruct({ name: organizationNameSchema }),
      ]),
    ),
  }),
  mutableStruct({
    action: Schema.Literal('rename'),
    organizationId: organizationIdSchema,
    before: organizationNameSchema,
    name: organizationNameSchema,
  }),
])
export const organizationChangeResultSchema = mutableStruct({ ok: Schema.Literal(true) })
export const scopedSettingsResultSchema = mutableStruct({
  value: scopedSettingsValueSchema,
  inherited: scopedSettingsValueSchema,
  projectKey: Schema.optional(Schema.String),
})
export const scopedSettingsSaveSchema = mutableStruct({
  ...scopedSettingsReadSchema.fields,
  projectKey: Schema.optional(Schema.String),
  before: scopedSettingsValueSchema,
  after: scopedSettingsValueSchema,
})
export const sharedSettingsSyncSchema = mutableStruct({ shared: sharedSettingsSchema })

export function environmentSettings(runtime: RuntimeDefaults | undefined): ScopedSettingsValue {
  if (runtime?.scopedSettings) return runtime.scopedSettings.environment
  if (!runtime) return {}
  return {
    taskDefaults: {
      harness: runtime.harness,
      modelSelection: runtime.modelSelection,
      permission: runtime.permission,
      approvalPolicy: runtime.approvalPolicy,
      sandboxMode: runtime.sandboxMode,
      execution: runtime.execution,
      setupCommand: runtime.setupCommand,
      worktreeFromOrigin: runtime.worktreeFromOrigin,
    },
  }
}
/** Editing initializes scopes without treating an implicit first-run default as an override. */
export function initializeScopedSettings(runtime: RuntimeDefaults | undefined) {
  return (
    runtime?.scopedSettings ?? {
      environment: runtime?.configured ? environmentSettings(runtime) : {},
      shared: [],
    }
  )
}
export function scopeEditorDefaults(runtime: RuntimeDefaults | undefined) {
  return runtime ? { ...runtime, scopedSettings: initializeScopedSettings(runtime) } : undefined
}
export function scopeEditorValue(
  runtime: RuntimeDefaults | undefined,
  repository: Repository | undefined,
  scope: SettingsScope,
  organizationId?: string,
) {
  return settingsAtScope(scopeEditorDefaults(runtime), repository, scope, organizationId)
}
export function sharedProjectKey(repository: Repository | undefined) {
  return repository?.gitIdentity && !repository.kind && !repository.gitIdentityError
    ? `project:${repository.gitIdentity}`
    : undefined
}
export const organizationKey = (name?: string) => name?.trim().toLowerCase() || undefined
export function projectOrganizationId(repository?: Repository, runtime?: RuntimeDefaults) {
  if (repository?.kind === 'scratch') return undefined
  const identity = organizationGitIdentity(repository)
  const assignment = identity
    ? runtime?.sharedOrganizations?.projects.find((row) => row.id === identity)
    : undefined
  if (assignment?.organizationId) return assignment.organizationId
  return repository?.organizationId ?? organizationKey(repository?.organization)
}
export function studioOrganizations(
  runtime: RuntimeDefaults | undefined,
  repositories: readonly Repository[],
) {
  const organizations = new Map(Object.entries(runtime?.organizations ?? {}))
  // A legacy project can have an organization even if no resources were saved for it.
  for (const repository of repositories) {
    const id = projectOrganizationId(repository)
    if (id && !repository.organizationId && repository.organization && !organizations.has(id))
      organizations.set(id, { name: repository.organization })
  }
  const shared = runtime?.sharedOrganizations
  if (shared) {
    const resources = new Map(shared.resources.map((row) => [row.id, row.resources]))
    for (const row of shared.names)
      organizations.set(row.id, { name: row.name, resources: resources.get(row.id) ?? undefined })
  }
  return organizations
}
export function projectOrganizationAssignment(
  repository: Repository,
  name: string,
  organizations: readonly { id: string; name: string }[],
  shared = false,
): typeof organizationChangeSchema.Type {
  const matching = organizations.filter(
    (entry) => organizationKey(entry.name) === organizationKey(name),
  )
  const id = matching.length === 1 ? matching[0]?.id : undefined
  return {
    action: 'assign',
    repositoryId: repository.id,
    before: projectOrganizationId(repository) ?? null,
    ...(shared ? { shared: true as const } : {}),
    target: id ? { id } : name.trim() ? { name: name.trim() } : null,
  }
}
type Revision = Pick<SharedSettingsEntry, 'updatedAt' | 'changeId'>
const categories = Struct.keys(scopedSettingsValueSchema.fields)
const newerEntry = (entry: Revision | undefined, current: Revision | undefined) =>
  !!entry &&
  (!current ||
    entry.updatedAt > current.updatedAt ||
    (entry.updatedAt === current.updatedAt && entry.changeId > current.changeId))

/** Categories an older runtime drops on decode; comparing them would resend forever. */
export const projectOrganizationCategories = ['projectPinned', 'projectArchived'] as const
export function pendingSharedSettings(
  shared: readonly SharedSettingsEntry[],
  known: readonly SharedSettingsEntry[],
  unsupported: readonly (keyof ScopedSettingsValue)[] = [],
) {
  const byKey = new Map(known.map((entry) => [entry.key, entry]))
  const compared = categories.filter((key) => !unsupported.includes(key))
  return shared.filter((entry) => {
    const current = byKey.get(entry.key)
    return (
      !current ||
      compared.some((key) =>
        newerEntry(categoryRevision(entry, key), categoryRevision(current, key)),
      )
    )
  })
}
function categoryRevision(entry: SharedSettingsEntry, key: keyof ScopedSettingsValue) {
  return entry.revisions
    ? entry.revisions[key]
    : { updatedAt: entry.updatedAt, changeId: entry.changeId }
}

/** Stamp only edited categories. Unchanged and removed values keep their own causal history. */
export function updateSharedSettingsEntry(
  key: string,
  previous: SharedSettingsEntry | undefined,
  value: ScopedSettingsValue,
  revision: Revision,
): SharedSettingsEntry {
  return {
    key,
    ...revision,
    value,
    revisions: Object.fromEntries(
      categories.flatMap((category) => {
        const next =
          JSON.stringify(previous?.value[category]) !== JSON.stringify(value[category])
            ? revision
            : previous
              ? categoryRevision(previous, category)
              : undefined
        return next ? [[category, next] as const] : []
      }),
    ),
  }
}
export function mergeSharedSettings(...sources: readonly (readonly SharedSettingsEntry[])[]) {
  const values = new Map<string, SharedSettingsEntry>()
  for (const source of sources)
    for (const entry of source) {
      const current = values.get(entry.key)
      if (!current || (!entry.revisions && !current.revisions)) {
        if (newerEntry(entry, current)) values.set(entry.key, entry)
        continue
      }
      const newest = newerEntry(entry, current) ? entry : current
      const winners = categories.map(
        (key) =>
          [
            key,
            newerEntry(categoryRevision(entry, key), categoryRevision(current, key))
              ? entry
              : current,
          ] as const,
      )
      values.set(entry.key, {
        key: entry.key,
        updatedAt: newest.updatedAt,
        changeId: newest.changeId,
        value: Object.fromEntries(
          winners
            .filter(([key, winner]) => winner.value[key] !== undefined)
            .map(([key, winner]) => [key, winner.value[key]]),
        ),
        revisions: Object.fromEntries(
          winners.flatMap(([key, winner]) => {
            const revision = categoryRevision(winner, key)
            return revision ? [[key, revision] as const] : []
          }),
        ),
      })
    }
  return [...values.values()].sort((a, b) => a.key.localeCompare(b.key, 'en'))
}

/** Caller supplies only provider-confirmed aliases; arbitrary remote retargets are never aliases. */
export function canonicalSharedSettings(
  shared: SharedSettingsEntry[],
  canonicalize: (identity: string) => string,
) {
  let changed = false
  const entries = shared.map((entry) => {
    const key = entry.key.startsWith('project:')
      ? `project:${canonicalize(entry.key.slice(8))}`
      : entry.key
    if (key === entry.key) return entry
    changed = true
    return { ...entry, key }
  })
  return changed ? mergeSharedSettings(entries) : shared
}
export type ProjectOrganizationChange = Pick<
  ScopedSettingsValue,
  'projectPinned' | 'projectArchived'
>
/**
 * Confirmed Git identities share pin/archive across paired computers; local-only projects keep
 * them on their own computer. Both use the category CAS of the scoped settings save route.
 */
export function projectOrganizationScope(repository: Repository) {
  return {
    scope: sharedProjectKey(repository) ? ('project' as const) : ('environment-project' as const),
    repositoryId: repository.id,
  }
}
export function projectOrganizationSave(
  repository: Repository,
  current: ScopedSettingsValue,
  change: ProjectOrganizationChange,
) {
  return {
    ...projectOrganizationScope(repository),
    projectKey: sharedProjectKey(repository),
    before: current,
    after: { ...current, ...change },
  }
}
/** Explains why pin/archive cannot be changed for this copy, if anything blocks it. */
export function projectOrganizationBlocked(
  repository: Repository,
  supported: boolean | undefined,
): string | undefined {
  if (repository.kind === 'scratch') return 'Conversations without a project cannot be organized.'
  if (!supported) return 'Update this computer to pin or archive projects.'
  if (repository.gitIdentityError)
    return 'Reconnect this checkout to confirm its Git remote before pinning or archiving.'
  return undefined
}
export function settingsAtScope(
  runtime: RuntimeDefaults | undefined,
  repository: Repository | undefined,
  scope: SettingsScope,
  organizationId = projectOrganizationId(repository, runtime),
): ScopedSettingsValue {
  if (scope === 'environment') return environmentSettings(runtime)
  if (scope === 'organization') {
    const shared = runtime?.sharedOrganizations
    if (shared?.names.some((row) => row.id === organizationId)) {
      const resources = shared.resources.find((row) => row.id === organizationId)?.resources
      return resources ? { resources } : {}
    }
    const organizations = runtime?.organizations
    const resources =
      organizationId && organizations && Object.hasOwn(organizations, organizationId)
        ? organizations[organizationId].resources
        : undefined
    return resources ? { resources } : {}
  }
  if (scope === 'environment-project')
    return {
      projectPinned: repository?.pinned,
      projectArchived: repository?.archived,
      taskDefaults: repository?.taskDefaults,
      taskBehavior: repository?.taskBehavior,
      resources: repository?.resources,
      prompts: repository?.prompts,
      agents: repository?.agents,
    }
  const key = scope === 'global' ? 'global' : sharedProjectKey(repository)
  return runtime?.scopedSettings?.shared.find((entry) => entry.key === key)?.value ?? {}
}
export const settingsScopes: readonly SettingsScope[] = [
  'global',
  'environment',
  'project',
  'environment-project',
]
const resourceSettingsScopes = [
  'global',
  'environment',
  'organization',
  'project',
  'environment-project',
] as const satisfies readonly SettingsScope[]
export const settingsScopeLabels: Record<SettingsScope, string> = {
  global: 'All computers & projects',
  environment: 'Computer',
  organization: 'Organization',
  project: 'Project',
  'environment-project': 'Project on computer',
}

export function settingsScopeSummary(
  scope: SettingsScope,
  context: { project?: string; computer?: string },
) {
  const project = context.project ?? 'Selected project'
  const computer = context.computer ?? 'Selected computer'
  switch (scope) {
    case 'global':
      return {
        title: 'All projects on all computers',
        description:
          'Defaults for all projects on all computers. More-specific overrides keep their own values.',
        storage: 'Shared across paired computers',
      }
    case 'environment':
      return {
        title: `${computer} defaults`,
        description:
          'Defaults for projects on this computer. Project defaults override computer defaults.',
        storage: `Saved on ${computer}`,
      }
    case 'project':
      return {
        title: `${project} project defaults`,
        description:
          'Defaults for this project across computers. Project-on-computer overrides keep their own values.',
        storage: 'Shared across paired computers',
      }
    case 'organization':
      return {
        title: `${project} organization`,
        description: 'Tools and instructions for this organization on this computer.',
        storage: `Saved on ${computer}`,
      }
    case 'environment-project':
      return {
        title: `${project} on ${computer}`,
        description:
          'Changes apply only to this project on this computer. This is the most specific level.',
        storage: `Saved on ${computer}`,
      }
  }
}
export function resolveScopedSettings(
  runtime: RuntimeDefaults | undefined,
  repository?: Repository,
  before?: SettingsScope,
): ScopedSettingsValue {
  let result: ScopedSettingsValue = {}
  let harnessScope: SettingsScope | undefined
  const environmentMcpServers = new Map<string, import('../../shared/resources.js').McpServer>()
  for (const scope of resourceSettingsScopes) {
    if (scope === before) break
    const value = settingsAtScope(runtime, repository, scope)
    if (scope === 'environment') {
      for (const server of value.resources?.mcpServers ?? [])
        environmentMcpServers.set(server.name, server)
    }
    const nextTaskDefaults = Object.fromEntries(
      Object.entries(value.taskDefaults ?? {}).filter(([, entry]) => entry !== undefined),
    ) as NonNullable<ScopedSettingsValue['taskDefaults']>
    if (
      scope === 'project' &&
      harnessScope === 'environment' &&
      result.taskDefaults?.harness &&
      nextTaskDefaults.harness
    ) {
      nextTaskDefaults.harness = preserveMachineOwnedAgentFields(
        result.taskDefaults.harness,
        nextTaskDefaults.harness,
      )
    }
    if (nextTaskDefaults.harness) harnessScope = scope
    const scopedResources =
      scope === 'project' && value.resources && environmentMcpServers.size
        ? {
            ...value.resources,
            mcpServers: value.resources.mcpServers.map((server) => {
              const local = environmentMcpServers.get(server.name)
              return local ? preserveMachineOwnedMcpServerFields(local, server) : server
            }),
          }
        : value.resources
    result = {
      ...(value.agents || result.agents
        ? {
            agents: [
              ...new Map(
                [...(result.agents ?? []), ...(value.agents ?? [])].map((agent) => [
                  agent.id,
                  agent,
                ]),
              ).values(),
            ],
          }
        : {}),
      taskBehavior: {
        ...result.taskBehavior,
        ...Object.fromEntries(
          Object.entries(value.taskBehavior ?? {}).filter(([, value]) => value !== undefined),
        ),
      },
      taskDefaults: {
        ...result.taskDefaults,
        ...nextTaskDefaults,
      },
      resources: {
        ...mergeResources(result.resources, scopedResources),
        additionalInstructions:
          [result.resources?.additionalInstructions, scopedResources?.additionalInstructions]
            .filter(Boolean)
            .join('\n\n') || undefined,
        hooks: [
          ...new Map(
            [...(result.resources?.hooks ?? []), ...(value.resources?.hooks ?? [])].map((hook) => [
              hook.name,
              hook,
            ]),
          ).values(),
        ],
      },
      prompts: [
        ...new Map(
          [...(result.prompts ?? []), ...(value.prompts ?? [])].map((prompt) => [
            prompt.name.toLowerCase(),
            prompt,
          ]),
        ).values(),
      ],
    }
  }
  return result
}

export function projectPrompts(repository: Repository | undefined, defaults?: RuntimeDefaults) {
  return resolveScopedSettings(defaults, repository).prompts
}

export function resourceScopeChoices(
  runtime: RuntimeDefaults | undefined,
  workspace: {
    repositories: readonly Repository[]
    agents: readonly import('../../workspace.js').Agent[]
  },
  organizationsSupported = false,
) {
  const scoped = (
    scope: SettingsScope,
    repository?: Repository,
    organizationId?: string,
    name?: string,
  ) => ({
    id: `settings:${scope}:${organizationId ?? repository?.id ?? ''}`,
    item: {
      id: organizationId ?? repository?.id ?? scope,
      name: name ?? repository?.name ?? settingsScopeLabels[scope],
      resources: scopeEditorValue(runtime, repository, scope, organizationId).resources,
    },
    label: settingsScopeLabels[scope],
    collection: 'settings' as const,
    namedAgentId: undefined,
    scope,
    repository,
    organizationId,
  })
  const organizations = organizationsSupported
    ? studioOrganizations(runtime, workspace.repositories)
    : []
  return [
    scoped('global'),
    scoped('environment'),
    ...[...organizations].map(([id, { name }]) => scoped('organization', undefined, id, name)),
    ...workspace.repositories.flatMap((repository) => [
      ...(repository.gitIdentity ? [scoped('project', repository)] : []),
      scoped('environment-project', repository),
    ]),
    ...settingsScopes.flatMap((scope) => {
      const repositories =
        scope === 'project' || scope === 'environment-project'
          ? workspace.repositories
          : [undefined]
      return repositories.flatMap((repository) =>
        (settingsAtScope(runtime, repository, scope).agents ?? []).map((item) => ({
          id: `settings-agent:${scope}:${repository?.id ?? ''}:${item.id}`,
          item,
          label: `${settingsScopeLabels[scope]} agent`,
          collection: 'settings' as const,
          namedAgentId: item.id,
          scope,
          repository,
          organizationId: undefined,
        })),
      )
    }),
    ...(environmentSettings(runtime).agents === undefined ? workspace.agents : []).map((item) => ({
      id: `agent:${item.id}`,
      item,
      label: 'Agent',
      collection: 'agents' as const,
      namedAgentId: undefined,
      scope: undefined,
      repository: undefined,
      organizationId: undefined,
    })),
  ]
}

/** The two independent settings axes select one inheritance layer, never a bulk edit. */
export type SettingsTarget = { environmentId: string; projectId: string }
export type SettingsTargetSource = {
  profile: { id: string }
  connected: boolean
  snapshot: { workspace: { repositories: readonly Repository[] } } | null
}
export function settingsProjectId(repository: Repository, environmentId: string) {
  return repository.gitIdentity
    ? `git:${repository.gitIdentity}`
    : `local:${JSON.stringify([environmentId, repository.id])}`
}
export function resolveSettingsTarget<T extends SettingsTargetSource>(
  sources: readonly T[],
  target: SettingsTarget,
  activeId?: string | null,
  draftOwnerId?: string,
) {
  const scope: SettingsScope = target.projectId
    ? target.environmentId
      ? 'environment-project'
      : 'project'
    : target.environmentId
      ? 'environment'
      : 'global'
  const matching = sources.filter(
    (source) =>
      (!target.environmentId || source.profile.id === target.environmentId) &&
      (!target.projectId ||
        source.snapshot?.workspace.repositories.some(
          (repository) =>
            settingsProjectId(repository, source.profile.id) === target.projectId &&
            (scope !== 'project' || !!repository.gitIdentity),
        )),
  )
  const ownerId = target.environmentId || draftOwnerId
  const source = ownerId
    ? matching.find((entry) => entry.profile.id === ownerId)
    : (matching.find((source) => source.connected && source.profile.id === activeId) ??
      matching.find((source) => source.connected) ??
      matching[0])
  const repository = source?.snapshot?.workspace.repositories.find(
    (repository) => settingsProjectId(repository, source.profile.id) === target.projectId,
  )
  return { source, repository, scope }
}
export function settingsProjectChoices(
  sources: readonly SettingsTargetSource[],
  environmentId: string,
) {
  const projects = new Map<string, { id: string; name: string; archived: boolean }>()
  for (const source of sources) {
    if (environmentId && source.profile.id !== environmentId) continue
    for (const repository of source.snapshot?.workspace.repositories ?? []) {
      if (!environmentId && !repository.gitIdentity) continue
      const id = settingsProjectId(repository, source.profile.id)
      const current = projects.get(id)
      // Archived projects stay configurable here; a copy still in use keeps the project open.
      if (current) current.archived &&= !!repository.archived
      else
        projects.set(id, {
          id,
          name: projectDisplayName(repository),
          archived: !!repository.archived,
        })
    }
  }
  return [...projects.values()].sort((a, b) => a.name.localeCompare(b.name))
}

const taskDefaultFields = [
  { key: 'defaultServerId', label: 'Default server' },
  { key: 'harness', label: 'Agent, model & instructions' },
  { key: 'modelSelection', label: 'Model selection' },
  { key: 'permission', label: 'Permissions' },
  { key: 'approvalPolicy', label: 'Approval policy' },
  { key: 'sandboxMode', label: 'Sandbox' },
  { key: 'execution', label: 'Working directory' },
  { key: 'submodules', label: 'Submodules' },
  { key: 'worktreeFromOrigin', label: 'Start from origin' },
  { key: 'setupCommand', label: 'Worktree setup' },
  { key: 'containerSandbox', label: 'Container sandbox' },
] as const
export function taskDefaultOrigins(
  runtime: RuntimeDefaults | undefined,
  repository: Repository | undefined,
  scope: SettingsScope,
  draft: NonNullable<ScopedSettingsValue['taskDefaults']>,
) {
  return taskDefaultFields.map((field) => {
    let source: SettingsScope | 'built-in' = 'built-in'
    for (const level of settingsScopes) {
      if (level === scope) {
        if (draft[field.key] !== undefined) source = level
        break
      }
      if (
        settingsAtScope(scopeEditorDefaults(runtime), repository, level).taskDefaults?.[
          field.key
        ] !== undefined
      )
        source = level
    }
    return { ...field, source, overridden: draft[field.key] !== undefined }
  })
}

export function taskBehaviorOrigin(
  runtime: RuntimeDefaults | undefined,
  repository: Repository | undefined,
  scope: SettingsScope,
  draft: NonNullable<ScopedSettingsValue['taskBehavior']>,
  key: keyof NonNullable<ScopedSettingsValue['taskBehavior']>,
  computerFallback = false,
) {
  let source: SettingsScope | 'built-in' | 'computer-default' = computerFallback
    ? 'computer-default'
    : 'built-in'
  for (const level of settingsScopes) {
    if (level === scope) {
      if (draft[key] !== undefined) source = level
      break
    }
    if (
      settingsAtScope(scopeEditorDefaults(runtime), repository, level).taskBehavior?.[key] !==
      undefined
    )
      source = level
  }
  return { source, overridden: draft[key] !== undefined }
}

export function resourceOrigin(
  runtime: RuntimeDefaults | undefined,
  repository: Repository | undefined,
  before: SettingsScope,
  kind: 'mcpServers' | 'skills' | 'hooks',
  name: string,
) {
  let source: SettingsScope | 'built-in' = 'built-in'
  for (const level of resourceSettingsScopes) {
    if (level === before) break
    if (
      settingsAtScope(scopeEditorDefaults(runtime), repository, level).resources?.[kind]?.some(
        (entry) => entry.name === name,
      )
    )
      source = level
  }
  return source
}

/** Legacy environment configurations retain their identity; more specific scopes override by ID. */
export function scopedAgentEntries(
  runtime: RuntimeDefaults | undefined,
  repository: Repository | undefined,
  legacy: readonly Agent[],
  before?: SettingsScope,
) {
  const result = new Map<string, { agent: Agent; scope: SettingsScope | 'built-in' }>(
    builtInAgentPresets().map((agent) => [agent.id, { agent, scope: 'built-in' }]),
  )
  for (const scope of settingsScopes) {
    if (scope === before) break
    const fallback =
      scope === 'global' && settingsAtScope(runtime, repository, scope).agents === undefined
        ? legacy
            .filter((agent) => agent.globalPreset)
            .flatMap((agent) => (agent.globalPreset ? [agent.globalPreset] : []))
        : scope === 'environment' &&
            settingsAtScope(runtime, repository, scope).agents === undefined
          ? legacy.filter((agent) => !agent.globalPreset || agent.serverOverride)
          : []
    for (const agent of [
      ...fallback,
      ...(settingsAtScope(runtime, repository, scope).agents ?? []),
    ]) {
      const previous = result.get(agent.id)
      const resolved =
        scope === 'project' && previous?.scope === 'environment'
          ? preserveMachineOwnedAgentFields(previous.agent, agent)
          : agent
      result.set(agent.id, { agent: resolved, scope })
    }
  }
  return [...result.values()].sort(
    (a, b) => Number(a.scope === 'built-in') - Number(b.scope === 'built-in'),
  )
}
export function resolveScopedAgents(
  runtime: RuntimeDefaults | undefined,
  repository: Repository | undefined,
  legacy: readonly Agent[],
) {
  return scopedAgentEntries(runtime, repository, legacy).map((entry) => entry.agent)
}

/** Counts edited fields, treating a missing value and explicit undefined as inheritance. */
export function settingsChangeCount(before: object, after: object): number {
  const previous = new Map<string, unknown>(Object.entries(before))
  const next = new Map<string, unknown>(Object.entries(after))
  return [...new Set([...previous.keys(), ...next.keys()])].filter(
    (key) => JSON.stringify(previous.get(key)) !== JSON.stringify(next.get(key)),
  ).length
}

export type SettingsChange = { key: string; label: string; before: string; after: string }
const changeLabels: Record<string, string> = {
  inactiveDays: 'Days of inactivity before settling',
  archiveAfterSettledDays: 'Days in Settled before archiving',
  autoArchiveSettled: 'Auto-archive settled threads',
  continueAfterRestart: 'Continue after restarts',
  backupAgentId: 'Automatic backup provider',
  autoVerifyAgentId: 'Second-model verification gate',
  threadCostBudgetUsd: 'Per-thread cost guardrail (USD)',
  stepDownAgentId: 'Budget step-down provider',
  prAutoPilotMaxAttempts: 'PR Auto-Pilot max CI fix attempts',
  settleMerged: 'Auto-settle merged threads',
  settleClosed: 'Auto-settle closed threads',
  settleInactive: 'Auto-settle inactive threads',
  quotaResume: 'Auto-resume limited threads',
  quotaSnooze: 'Snooze limited threads',
  defaultServerId: 'Default computer',
  modelSelection: 'Model selection',
  agentId: 'Agent',
  setupCommand: 'Setup command',
  prompts: 'Saved prompts',
  approvalPolicy: 'Approval policy',
  sandboxMode: 'Sandbox mode',
  worktreeFromOrigin: 'Create worktrees from remote',
  containerSandbox: 'Container sandbox',
}
function changeValue(value: unknown): string {
  if (value === undefined) return 'Inherit'
  if (value === null) return 'Provider default'
  if (typeof value === 'boolean') return value ? 'On' : 'Off'
  if (value === '') return 'Empty'
  return typeof value === 'string' ? value : JSON.stringify(value)
}
/** A review of the actual edited fields, also used to compare a CAS baseline with remote edits. */
export function settingsChanges(before: object, after: object): SettingsChange[] {
  const previous = new Map<string, unknown>(Object.entries(before))
  const next = new Map<string, unknown>(Object.entries(after))
  return [...new Set([...previous.keys(), ...next.keys()])].flatMap((key) => {
    const a = previous.get(key),
      b = next.get(key)
    if (JSON.stringify(a) === JSON.stringify(b)) return []
    // Scoped settings contain independent groups; review their fields separately.
    if (['taskDefaults', 'taskBehavior', 'commands'].includes(key)) {
      const object = (value: unknown): object =>
        value !== null && typeof value === 'object' ? value : {}
      return settingsChanges(object(a), object(b)).map((entry) => ({
        ...entry,
        key: `${key}.${entry.key}`,
      }))
    }
    const words = key.replace(/([a-z])([A-Z])/g, '$1 $2')
    return [
      {
        key,
        label: changeLabels[key] ?? words.charAt(0).toUpperCase() + words.slice(1),
        before: changeValue(a),
        after: changeValue(b),
      },
    ]
  })
}

/** Empty inherits; invalid text remains in the editor until corrected or discarded. */
export function validSettingsDays(value: string) {
  return value === '' || (/^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 365)
}
