import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { PluginActivations } from './plugin-activations'
import { Disclosure } from '@dovo/studio-ui'
import { SearchField } from '@dovo/studio-ui/search-field'
import { CreateOrganizationDialog } from '@dovo/studio-ui/create-organization-dialog'
import { agentHookSchema, agentHookEventChoices } from '@dovo/protocol'
import {
  resolveScopedSettings,
  projectOrganizationId,
  projectOrganizationAssignment,
  organizationChangeResultSchema,
  stripMachineOwnedMcpServerFields,
  stripMachineOwnedSkillFields,
  resourceScopeChoices,
  scopeEditorValue,
  scopeEditorDefaults,
  scopedSettingsResultSchema,
  settingsScopeLabels,
  resourceOrigin,
  type SettingsScope,
  type Repository,
} from '@dovo/protocol'
import { useApplicationState } from '@dovo/studio-core/state'
import { mutableStruct } from '@dovo/protocol'
import { decode } from '@dovo/protocol'
import { resourceError } from './error'
import { Schema } from 'effect'
import { useCallback, useId, useState } from 'react'
import { Activity, Bot, Building2, Copy, Layers, Plus, Search } from 'lucide-react'
import type { McpServerProbeResult } from '@dovo/protocol'
import { scopeResourceMatchCount, tallyMcpProbeResults } from '../agents-refinements'
import {
  resourceSettingsSchema,
  useWorkspace,
  type McpServer,
  type ManagedSkill,
  type AgentHook,
  type ResourceSettings,
} from '@dovo/studio-core'
import {
  SettingsScopePage,
  Button,
  FormField,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  type SettingOrigin,
} from '@dovo/studio-ui'
import { McpEditor } from './mcp-editor'
import { McpPresetPicker } from '@dovo/studio-ui/resource-editors'
import { CatalogPicker } from './catalog-picker'
import { SkillEditor } from './skill-editor'
import { ProjectMcpServers } from './project-mcp-servers'
import { McpServerProbePanel } from './mcp-probe'
import { InheritedRow, ResourceRow, ResourceSection } from './resource-rows'
import { scopedResourcesSave } from './scoped-resources'
export default function ResourcesView() {
  const uiText = useInterfaceText()

  return (
    <SettingsScopePage
      wide
      title={uiText('MCP, skills & hooks')}
      description="Tools, reusable instructions and checks available to your agents. Changes apply from the next turn."
    >
      {({ scope, repository }) => (
        <ComputerResources selectedScope={scope} repositoryId={repository?.id} />
      )}
    </SettingsScopePage>
  )
}
function ComputerResources({
  selectedScope,
  repositoryId,
}: {
  selectedScope: SettingsScope
  repositoryId?: string
}) {
  const { workspace, snapshot, connected, activeRuntimeId } = useWorkspace()
  const uiText = useInterfaceText()
  const [creating, setCreating] = useApplicationState<string | null>(null)
  const [selectedId, setSelectedId] = useApplicationState('')
  const [query, setQuery] = useApplicationState('')
  const repository = workspace.repositories.find((repo) => repo.id === repositoryId)
  const organization = projectOrganizationId(repository)
  const choices = resourceScopeChoices(
    snapshot?.defaults,
    workspace,
    snapshot?.organizationSettingsSupported,
  )
  const scopes = choices
    .filter(
      (entry) =>
        (entry.scope === selectedScope && entry.repository?.id === repositoryId) ||
        (entry.scope === 'organization' &&
          (!repositoryId || entry.organizationId === organization)) ||
        (!entry.scope &&
          (selectedScope === 'environment' || selectedScope === 'environment-project')),
    )
    .map((entry) => {
      const resources = decode(resourceSettingsSchema, entry.item.resources ?? {})
      const total =
        resources.mcpServers.length +
        resources.skills.length +
        (entry.scope === 'organization' ? 0 : (resources.hooks?.length ?? 0)) +
        (resources.additionalInstructions ? 1 : 0)
      const title =
        entry.scope === 'organization'
          ? entry.item.name
          : entry.namedAgentId
            ? `${entry.item.name} profile only`
            : entry.collection === 'settings'
              ? 'All agents'
              : `${entry.label} · ${entry.item.name}`
      const where =
        entry.scope === 'organization'
          ? snapshot?.defaults?.sharedOrganizations?.names.some(
              (row) => row.id === entry.organizationId,
            )
            ? 'Organization · Paired computers'
            : 'Organization · This computer'
          : entry.collection === 'settings' && entry.scope
            ? `${settingsScopeLabels[entry.scope]}${entry.repository ? ` · ${entry.repository.name}` : ''}`
            : 'This computer'
      const summary = [
        count(resources.mcpServers.length, 'MCP'),
        count(resources.skills.length, 'skill'),
        entry.scope !== 'organization' && count(resources.hooks?.length ?? 0, 'hook'),
      ]
        .filter(Boolean)
        .join(' · ')
      return { ...entry, resources, total, title, where, summary }
    })
  const selected = scopes.find((entry) => entry.id === selectedId) ?? scopes[0]
  const trimmedQuery = query.trim().toLowerCase()
  const filtered = scopes.filter((entry) => {
    if (!trimmedQuery) return true
    if (`${entry.title} ${entry.where}`.toLowerCase().includes(trimmedQuery)) return true
    return scopeResourceMatchCount(entry.resources, trimmedQuery) > 0
  })
  const scopeIcon = (entry: (typeof scopes)[number]) =>
    entry.scope === 'organization' ? Building2 : entry.namedAgentId || !entry.scope ? Bot : Layers
  return (
    <section className="studio-agents-profiles space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">Tools &amp; instructions</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Choose a scope or organization to manage its MCP servers, skills, plugins, and hooks.
          </p>
        </div>
        {activeRuntimeId && snapshot?.organizationSettingsSupported && (
          <Button
            size="sm"
            variant="outline"
            data-setting-label="New organization"
            disabled={!connected}
            onClick={() => setCreating(activeRuntimeId)}
          >
            <Plus className="size-3.5" />
            {uiText('New organization')}
          </Button>
        )}
      </div>
      {creating && creating === activeRuntimeId && (
        <CreateOrganizationDialog
          repositoryId={
            repository && !organization && repository.kind !== 'scratch' ? repository.id : undefined
          }
          onClose={() => setCreating(null)}
        />
      )}
      {repository && repository.kind !== 'scratch' && snapshot?.organizationSettingsSupported && (
        <div className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 px-5 py-3.5">
          <OrganizationNameEditor
            key={repository.id}
            name={repository.organization ?? ''}
            assignment={{
              repository,
              sharedGit:
                !!snapshot.sharedOrganizationsSupported &&
                !!repository.gitIdentity &&
                !repository.kind,
              organizations: choices.flatMap((entry) =>
                entry.organizationId ? [{ id: entry.organizationId, name: entry.item.name }] : [],
              ),
            }}
          />
        </div>
      )}
      {repository && snapshot && !snapshot.organizationSettingsSupported && (
        <p className="text-xs text-muted-foreground">
          {uiText('Update this computer to configure Organization settings.')}
        </p>
      )}
      {scopes.length > 1 && (
        <div className="studio-agents-picker">
          <Select value={selected?.id ?? ''} onValueChange={setSelectedId}>
            <SelectTrigger aria-label="Resource scope">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {scopes.map((entry) => (
                <SelectItem key={entry.id} value={entry.id}>
                  {entry.title} · {entry.summary}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {!scopes.length ? (
        <div className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 p-6 text-xs text-muted-foreground">
          Add a project or custom agent to manage its resources.
        </div>
      ) : (
        <div className="studio-agents-layout">
          <nav aria-label="Resource targets" className="studio-agents-navigation min-w-0">
            {scopes.length > 1 && (
              <div className="shrink-0 border-b border-border-hairline px-2.5 py-2">
                <SearchField
                  aria-label="Search resource targets, MCP servers, skills, and hooks"
                  className="h-7.5 rounded-[var(--radius-control)] text-xs"
                  placeholder="Search scopes, MCPs, skills, hooks…"
                  value={query}
                  onValueChange={setQuery}
                />
              </div>
            )}
            <div className="studio-agents-navigation-list space-y-0.5 p-1.5">
              {filtered.map((entry) => {
                const Icon = scopeIcon(entry)
                const isSelected = selected?.id === entry.id
                const resourceMatches = trimmedQuery
                  ? scopeResourceMatchCount(entry.resources, trimmedQuery)
                  : 0
                return (
                  <button
                    key={entry.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setSelectedId(entry.id)}
                    className={`flex min-h-10 w-full items-center gap-2 rounded-[var(--radius-control)] px-2.5 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
                      isSelected ? 'studio-nav-selected' : 'hover:bg-control-hover'
                    }`}
                  >
                    <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-control font-medium text-foreground">
                          {entry.title}
                        </span>
                        {resourceMatches > 0 ? (
                          <span className="ml-auto shrink-0 rounded-full bg-primary/15 px-1.5 py-0.5 text-micro font-medium tabular-nums text-primary">
                            {resourceMatches}
                          </span>
                        ) : entry.total > 0 ? (
                          <span
                            aria-hidden="true"
                            title={`${entry.total} configured here`}
                            className="ml-auto size-1.5 shrink-0 rounded-full bg-primary"
                          />
                        ) : null}
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                        {entry.summary}
                      </span>
                    </span>
                  </button>
                )
              })}
              {!filtered.length && (
                <p role="status" className="p-4 text-xs text-muted-foreground">
                  No targets match “{query}”.
                </p>
              )}
            </div>
          </nav>
          <div className="studio-agents-detail min-w-0">
            {selected && (
              <>
                <div className="studio-agent-profile-header flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    {(() => {
                      const Icon = scopeIcon(selected)
                      return (
                        <Icon
                          aria-hidden="true"
                          className="size-4 shrink-0 text-muted-foreground"
                        />
                      )
                    })()}
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-sm font-semibold" title={selected.title}>
                        {selected.title}
                      </h3>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {[selected.where, selected.summary].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                  </div>
                </div>
                <div className="studio-agents-detail-body divide-y divide-border-hairline">
                  {selected.organizationId && (
                    <div className="px-5 py-3.5">
                      <OrganizationNameEditor
                        key={selected.organizationId}
                        name={selected.item.name}
                        organizationId={selected.organizationId}
                      />
                    </div>
                  )}
                  <div className="px-5 py-2.5">
                    <Disclosure title="How resource overrides work">
                      <p className="pb-1 pt-2 text-xs leading-relaxed text-muted-foreground">
                        Entries set at {settingsScopeLabels[selectedScope]} replace inherited
                        entries with the same name. Reset an override to use the inherited one
                        again. MCP credentials shared across computers must reference environment
                        variables on each computer.
                      </p>
                    </Disclosure>
                  </div>
                  <ResourceScopeView
                    key={selected.id}
                    collection={selected.collection}
                    id={selected.item.id}
                    settingsScope={selected.scope}
                    namedAgentId={selected.namedAgentId}
                    repositoryId={selected.repository?.id}
                    organization={
                      selected.scope === 'organization' ? selected.item.name : undefined
                    }
                    organizationId={selected.organizationId}
                  />
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
function OrganizationNameEditor(
  props: { name: string } & (
    | {
        assignment: {
          repository: Repository
          sharedGit: boolean
          organizations: { id: string; name: string }[]
        }
      }
    | { organizationId: string }
  ),
) {
  const { connected, request, refreshRuntime, runtimes, activeRuntimeId, snapshot } = useWorkspace()
  const uiText = useInterfaceText()
  const listId = useId()
  const [draft, setDraft] = useApplicationState<string | null>(null)
  const [busy, setBusy] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const assignment = 'assignment' in props ? props.assignment : undefined
  const value = draft ?? props.name
  async function save() {
    setBusy(true)
    setError('')
    try {
      await request(
        '/api/agents/settings/organization',
        'assignment' in props
          ? projectOrganizationAssignment(
              props.assignment.repository,
              value,
              props.assignment.organizations,
              snapshot?.sharedOrganizationsSupported,
            )
          : {
              action: 'rename',
              organizationId: props.organizationId,
              before: props.name,
              name: value,
            },
        organizationChangeResultSchema,
      )
      const owner = runtimes.find((entry) => entry.profile.id === activeRuntimeId)
      if (owner) await refreshRuntime(owner.profile)
      setDraft(null)
    } catch (cause) {
      setError(resourceError(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2">
      <FormField label={uiText(assignment ? 'Project organization' : 'Organization name')}>
        <Input
          value={value}
          list={assignment ? listId : undefined}
          onChange={(event) => setDraft(event.target.value)}
          maxLength={80}
          placeholder={assignment ? uiText('No organization') : undefined}
        />
      </FormField>
      {assignment && (
        <>
          <datalist id={listId}>
            {assignment.organizations.map(({ id, name }) => (
              <option key={id} value={name} />
            ))}
          </datalist>
          <p className="text-xs text-muted-foreground">
            {assignment.sharedGit
              ? uiText('Shared organizations link matching Git clones across paired computers.')
              : uiText('Saved on this computer.')}
          </p>
        </>
      )}
      <Button
        disabled={
          !connected || busy || value.trim() === props.name || (!assignment && !value.trim())
        }
        onClick={() => void save()}
      >
        {uiText(assignment ? 'Save organization' : 'Rename organization')}
      </Button>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? '' : 's'}`
function ResourceScopeView({
  collection,
  id,
  settingsScope,
  repositoryId,
  namedAgentId,
  organization,
  organizationId,
}: {
  namedAgentId?: string
  settingsScope?: SettingsScope
  repositoryId?: string
  organization?: string
  organizationId?: string
  collection: 'agents' | 'repositories' | 'settings'
  id: string
}) {
  const uiText = useInterfaceText()

  const {
    workspace,
    snapshot,
    request,
    connected,
    syncError,
    refreshRuntime,
    connection,
    runtimes,
  } = useWorkspace()
  const [editing, setEditing] = useApplicationState<
    | {
        kind: 'mcp'
        value?: McpServer
        notes?: string[]
        imported?: boolean
      }
    | {
        kind: 'skill'
        value?: ManagedSkill
        imported?: boolean
      }
    | null
  >(null)
  const [catalog, setCatalog] = useApplicationState<'mcp' | 'skill' | null>(null)
  const [presetsOpen, setPresetsOpen] = useApplicationState(false)
  const [busy, setBusy] = useApplicationState(false)
  const [instructions, setInstructions] = useApplicationState<string | null>(null)
  const [error, setError] = useApplicationState('')
  const [copyNotice, setCopyNotice] = useState('')
  const [batchProbeTick, setBatchProbeTick] = useState(0)
  const [probeStatuses, setProbeStatuses] = useState<
    Record<string, McpServerProbeResult['status'] | 'error'>
  >({})
  const recordProbeStatus = useCallback(
    (name: string, status: McpServerProbeResult['status'] | 'error') => {
      setProbeStatuses((prev) => ({ ...prev, [name]: status }))
    },
    [],
  )
  const copyTargets = resourceScopeChoices(
    snapshot?.defaults,
    workspace,
    snapshot?.organizationSettingsSupported,
  ).filter(
    (entry) =>
      entry.collection === 'settings' &&
      entry.scope &&
      !(
        entry.scope === settingsScope &&
        entry.repository?.id === repositoryId &&
        entry.namedAgentId === namedAgentId &&
        entry.organizationId === organizationId
      ),
  )
  const copyToTarget = async (
    targetId: string,
    payload: { kind: 'mcp'; server: McpServer } | { kind: 'skill'; skill: ManagedSkill },
  ) => {
    const target = copyTargets.find((entry) => entry.id === targetId)
    if (!target || !target.scope) return
    const targetShared =
      target.scope === 'global' ||
      target.scope === 'project' ||
      (target.scope === 'organization' &&
        !!snapshot?.defaults?.sharedOrganizations?.names.some(
          (row) => row.id === target.organizationId,
        ))
    const existing = decode(resourceSettingsSchema, target.item.resources ?? {})
    const nextResources: ResourceSettings =
      payload.kind === 'mcp'
        ? {
            ...existing,
            mcpServers: [
              ...existing.mcpServers.filter((s) => s.name !== payload.server.name),
              targetShared ? stripMachineOwnedMcpServerFields(payload.server) : payload.server,
            ],
          }
        : {
            ...existing,
            skills: [
              ...existing.skills.filter((s) => s.name !== payload.skill.name),
              targetShared ? stripMachineOwnedSkillFields(payload.skill) : payload.skill,
            ],
          }
    setBusy(true)
    setError('')
    setCopyNotice('')
    try {
      await request(
        '/api/agents/settings/save',
        scopedResourcesSave({
          defaults: snapshot?.defaults,
          scope: target.scope,
          repository: target.repository,
          organizationId: target.organizationId,
          namedAgentId: target.namedAgentId,
          resources: nextResources,
        }),
        scopedSettingsResultSchema,
      )
      const owner = runtimes.find(
        (entry) =>
          entry.profile.connection.address === connection?.address &&
          entry.profile.connection.token === connection?.token,
      )
      if (owner) await refreshRuntime(owner.profile).catch(() => undefined)
      const targetName =
        target.scope === 'organization'
          ? target.item.name
          : `${settingsScopeLabels[target.scope]}${target.repository ? ` · ${target.repository.name}` : ''}`
      const resourceName = payload.kind === 'mcp' ? payload.server.name : payload.skill.name
      setCopyNotice(`Copied "${resourceName}" to ${targetName}.`)
    } catch (cause) {
      setError(resourceError(cause))
    } finally {
      setBusy(false)
    }
  }
  const repository = workspace.repositories.find((item) => item.id === repositoryId)
  const scopedValue = settingsScope
    ? scopeEditorValue(snapshot?.defaults, repository, settingsScope, organizationId)
    : undefined
  const item =
    collection === 'settings'
      ? {
          id,
          name:
            organization ?? repository?.name ?? settingsScopeLabels[settingsScope ?? 'environment'],
          resources: namedAgentId
            ? scopedValue?.agents?.find((agent) => agent.id === namedAgentId)?.resources
            : scopedValue?.resources,
        }
      : workspace[collection].find((item) => item.id === id)
  const scope = item
    ? {
        item,
        collection,
        label: settingsScope
          ? [
              settingsScopeLabels[settingsScope],
              organization,
              repository?.name,
              namedAgentId &&
                `${scopedValue?.agents?.find((agent) => agent.id === namedAgentId)?.name ?? 'Agent'} profile`,
            ]
              .filter(Boolean)
              .join(' · ')
          : `${collection === 'agents' ? 'Agent' : 'Project'} · ${item.name}`,
      }
    : undefined
  const settings = decode(resourceSettingsSchema, scope?.item.resources ?? {})
  const inherited = settingsScope
    ? resolveScopedSettings(scopeEditorDefaults(snapshot?.defaults), repository, settingsScope)
        .resources
    : undefined
  const change = async (update: (value: ResourceSettings) => ResourceSettings) => {
    if (!scope) throw new Error('Choose a scope')
    setBusy(true)
    setError('')
    try {
      const resources = decode(resourceSettingsSchema, update(settings))
      if (settingsScope) {
        await request(
          '/api/agents/settings/save',
          scopedResourcesSave({
            defaults: snapshot?.defaults,
            scope: settingsScope,
            repository,
            organizationId,
            namedAgentId,
            resources,
          }),
          scopedSettingsResultSchema,
        )
      } else {
        await request(
          '/api/workspace',
          {
            collection: scope.collection,
            id: scope.item.id,
            changes: {
              resources: {
                before: scope.item.resources ?? null,
                after: resources,
              },
            },
          },
          mutableStruct({
            revision: Schema.Number.pipe(Schema.check(Schema.isFinite())),
          }),
          'PATCH',
        )
      }
      const owner = runtimes.find(
        (entry) =>
          entry.profile.connection.address === connection?.address &&
          entry.profile.connection.token === connection?.token,
      )
      if (owner)
        await refreshRuntime(owner.profile).catch((error: unknown) =>
          setError(`Saved, but could not refresh these settings. ${resourceError(error)}`),
        )
    } catch (error) {
      setError(resourceError(error))
      throw error
    } finally {
      setBusy(false)
    }
  }
  const act = (update: (value: ResourceSettings) => ResourceSettings) => {
    void change(update).catch(() => {
      /* The error is displayed above the resource lists. */
    })
  }
  const isSharedScope =
    settingsScope === 'global' ||
    settingsScope === 'project' ||
    (settingsScope === 'organization' &&
      !!snapshot?.defaults?.sharedOrganizations?.names.some((row) => row.id === organizationId))
  const inheritedServers = (inherited?.mcpServers ?? []).filter(
    (server) => !settings.mcpServers.some((item) => item.name === server.name),
  )
  const inheritedSkills = (inherited?.skills ?? []).filter(
    (skill) => !settings.skills.some((item) => item.name === skill.name),
  )
  const disabled = !connected || busy
  const savedInstructions = settings.additionalInstructions ?? ''
  const origin = (kind: 'mcpServers' | 'skills' | 'hooks', name: string): SettingOrigin['source'] =>
    resourceOrigin(snapshot?.defaults, repository, settingsScope ?? 'environment', kind, name)
  return (
    <div className="divide-y divide-border-hairline">
      {!scope ? (
        <p className="p-5 text-sm text-muted-foreground">
          Add a project or custom agent to manage its resources.
        </p>
      ) : (
        <>
          {(error || syncError || !connected || busy || copyNotice) && (
            <div className="space-y-1 px-5 py-3">
              {(error || syncError) && (
                <p role="alert" className="text-xs text-destructive">
                  {error || syncError}
                </p>
              )}
              {copyNotice && (
                <p role="status" className="text-xs text-muted-foreground">
                  {copyNotice}
                </p>
              )}
              {!connected && (
                <p role="status" className="text-xs text-muted-foreground">
                  Connect to this computer to manage resources.
                </p>
              )}
              {busy && (
                <p role="status" className="text-xs text-muted-foreground">
                  {uiText('Saving…')}
                </p>
              )}
            </div>
          )}
          <ResourceSection
            title={uiText('MCP servers')}
            description="Tool servers the agent can call: local commands or Streamable HTTP endpoints."
            actions={
              <>
                {snapshot?.mcpHealthProbeSupported &&
                  settings.mcpServers.length + inheritedServers.length > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={disabled}
                      onClick={() => {
                        setProbeStatuses({})
                        setBatchProbeTick((tick) => tick + 1)
                      }}
                    >
                      <Activity className="size-3" />
                      {uiText('Probe all')}
                    </Button>
                  )}
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  onClick={() => setPresetsOpen(true)}
                >
                  {uiText('Presets')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  onClick={() => setCatalog('mcp')}
                >
                  <Search className="size-3" />
                  {uiText('Browse MCP Registry')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => setEditing({ kind: 'mcp' })}
                >
                  <Plus className="size-3" />
                  {uiText('Add MCP server')}
                </Button>
              </>
            }
            empty={
              !settings.mcpServers.length && !inheritedServers.length
                ? 'No MCP servers yet.'
                : undefined
            }
          >
            {(() => {
              const tally = tallyMcpProbeResults(probeStatuses)
              if (tally.total === 0) return null
              return (
                <p
                  role="status"
                  className="border-t border-border-hairline px-5 py-2 text-xs text-muted-foreground tabular-nums"
                >
                  Probe summary: {tally.healthy} healthy · {tally.authRequired} auth required ·{' '}
                  {tally.errors} errors
                </p>
              )
            })()}
            {settings.mcpServers.map((server) => {
              const overrides = !!inherited?.mcpServers.some((entry) => entry.name === server.name)
              return (
                <ResourceRow
                  key={`own:${server.name}`}
                  kind="MCP"
                  name={server.name}
                  detail={server.transport === 'stdio' ? server.command : server.url}
                  enabled={server.enabled}
                  source={settingsScope}
                  overrides={overrides}
                  disabled={disabled}
                  extraContent={
                    <div className="space-y-1.5">
                      <McpServerProbePanel
                        server={server}
                        disabled={disabled}
                        batchProbeTick={batchProbeTick}
                        onProbeStatus={recordProbeStatus}
                      />
                      {copyTargets.length > 0 && (
                        <div className="flex items-center gap-1.5">
                          <Copy aria-hidden="true" className="size-3 text-muted-foreground" />
                          <Select
                            value=""
                            disabled={disabled}
                            onValueChange={(targetId) =>
                              void copyToTarget(targetId, { kind: 'mcp', server })
                            }
                          >
                            <SelectTrigger
                              aria-label={`Copy MCP server ${server.name} to another scope`}
                              className="h-6.5 w-auto max-w-52 px-2 text-micro"
                            >
                              <SelectValue placeholder="Copy to scope…" />
                            </SelectTrigger>
                            <SelectContent>
                              {copyTargets.map((target) => (
                                <SelectItem key={target.id} value={target.id}>
                                  {target.scope === 'organization'
                                    ? `Org · ${target.item.name}`
                                    : `${settingsScopeLabels[target.scope!]}` +
                                      (target.repository ? ` · ${target.repository.name}` : '') +
                                      (target.namedAgentId ? ` · ${target.item.name}` : '')}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      )}
                    </div>
                  }
                  onToggle={(checked) =>
                    act((value) => ({
                      ...value,
                      mcpServers: value.mcpServers.map((item) =>
                        item.name === server.name ? { ...item, enabled: checked } : item,
                      ),
                    }))
                  }
                  onEdit={() => setEditing({ kind: 'mcp', value: server })}
                  onRemove={() =>
                    act((value) => ({
                      ...value,
                      mcpServers: value.mcpServers.filter((item) => item.name !== server.name),
                    }))
                  }
                />
              )
            })}
            {inheritedServers.map((server) => (
              <InheritedRow
                key={`inherited:${server.name}`}
                kind="MCP"
                name={server.name}
                detail={server.transport === 'stdio' ? server.command : server.url}
                enabled={server.enabled}
                source={origin('mcpServers', server.name)}
                disabled={disabled}
                extraContent={
                  <McpServerProbePanel
                    server={server}
                    disabled={disabled}
                    batchProbeTick={batchProbeTick}
                    onProbeStatus={recordProbeStatus}
                  />
                }
                onOverride={() =>
                  setEditing({
                    kind: 'mcp',
                    value: isSharedScope ? stripMachineOwnedMcpServerFields(server) : server,
                  })
                }
              />
            ))}
          </ResourceSection>
          {!namedAgentId && (settingsScope === 'global' || settingsScope === 'environment') && (
            <ProjectMcpServers pageScope={settingsScope} />
          )}
          <ResourceSection
            title={uiText('Skills')}
            description="Reusable instructions. Enabled skills are offered to the agent, which applies them when relevant."
            actions={
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  onClick={() => setCatalog('skill')}
                >
                  <Search className="size-3" />
                  {uiText('Browse skills.sh')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => setEditing({ kind: 'skill' })}
                >
                  <Plus className="size-3" />
                  {uiText('Add skill')}
                </Button>
              </>
            }
            empty={
              !settings.skills.length && !inheritedSkills.length ? 'No skills yet.' : undefined
            }
          >
            {settings.skills.map((skill) => {
              const overrides = !!inherited?.skills.some((entry) => entry.name === skill.name)
              return (
                <ResourceRow
                  key={`own:${skill.name}`}
                  kind="skill"
                  name={skill.name}
                  detail={skill.description}
                  enabled={skill.enabled}
                  source={settingsScope}
                  overrides={overrides}
                  disabled={disabled}
                  extraContent={
                    copyTargets.length > 0 ? (
                      <div className="mt-1.5 flex items-center gap-1.5">
                        <Copy aria-hidden="true" className="size-3 text-muted-foreground" />
                        <Select
                          value=""
                          disabled={disabled}
                          onValueChange={(targetId) =>
                            void copyToTarget(targetId, { kind: 'skill', skill })
                          }
                        >
                          <SelectTrigger
                            aria-label={`Copy skill ${skill.name} to another scope`}
                            className="h-6.5 w-auto max-w-52 px-2 text-micro"
                          >
                            <SelectValue placeholder="Copy to scope…" />
                          </SelectTrigger>
                          <SelectContent>
                            {copyTargets.map((target) => (
                              <SelectItem key={target.id} value={target.id}>
                                {target.scope === 'organization'
                                  ? `Org · ${target.item.name}`
                                  : `${settingsScopeLabels[target.scope!]}` +
                                    (target.repository ? ` · ${target.repository.name}` : '') +
                                    (target.namedAgentId ? ` · ${target.item.name}` : '')}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    ) : undefined
                  }
                  onToggle={(checked) =>
                    act((value) => ({
                      ...value,
                      skills: value.skills.map((item) =>
                        item.name === skill.name ? { ...item, enabled: checked } : item,
                      ),
                    }))
                  }
                  onEdit={() => setEditing({ kind: 'skill', value: skill })}
                  onRemove={() =>
                    act((value) => ({
                      ...value,
                      skills: value.skills.filter((item) => item.name !== skill.name),
                    }))
                  }
                />
              )
            })}
            {inheritedSkills.map((skill) => (
              <InheritedRow
                key={`inherited:${skill.name}`}
                kind="skill"
                name={skill.name}
                detail={skill.description}
                enabled={skill.enabled}
                source={origin('skills', skill.name)}
                disabled={disabled}
                onOverride={() =>
                  act((value) => ({
                    ...value,
                    skills: [
                      ...value.skills,
                      isSharedScope ? stripMachineOwnedSkillFields(skill) : skill,
                    ],
                  }))
                }
              />
            ))}
          </ResourceSection>
          <PluginActivations
            settings={settings}
            inherited={inherited}
            scopeLabel={scope.label}
            disabled={disabled}
            change={change}
          />
          {(settingsScope === 'organization' ||
            (snapshot?.sharedOrganizationsSupported &&
              (settingsScope === 'project' || settingsScope === 'environment-project'))) && (
            <section className="space-y-2.5 px-5 py-3.5">
              <FormField label={uiText('Additional AGENTS.md instructions')}>
                <Textarea
                  aria-label={uiText('Additional AGENTS.md instructions')}
                  value={instructions ?? savedInstructions}
                  onChange={(event) => setInstructions(event.target.value)}
                  maxLength={32000}
                  rows={6}
                />
              </FormField>
              <div className="flex justify-end">
                <Button
                  size="sm"
                  disabled={disabled || instructions === null || instructions === savedInstructions}
                  onClick={() => {
                    void change((value) => ({
                      ...value,
                      additionalInstructions: instructions?.trim() || undefined,
                    })).then(
                      () => setInstructions(null),
                      () => {},
                    )
                  }}
                >
                  {uiText('Save instructions')}
                </Button>
              </div>
            </section>
          )}
          {settingsScope !== 'organization' && (
            <HookSettings
              hooks={settings.hooks ?? []}
              inherited={inherited?.hooks ?? []}
              scope={settingsScope}
              origin={(name) => origin('hooks', name)}
              disabled={disabled}
              change={change}
            />
          )}
        </>
      )}
      {catalog && (
        <CatalogPicker
          kind={catalog}
          scope={scope?.label ?? ''}
          onClose={() => setCatalog(null)}
          onServer={(server, notes) => {
            setCatalog(null)
            setEditing({
              kind: 'mcp',
              value: server,
              notes,
              imported: true,
            })
          }}
          onSkill={(skill) => {
            setCatalog(null)
            setEditing({
              kind: 'skill',
              value: skill,
              imported: true,
            })
          }}
          onSkills={async (skills) => {
            await change((value) => ({
              ...value,
              skills: [
                ...value.skills.filter((item) => !skills.some((skill) => skill.name === item.name)),
                ...skills,
              ],
            }))
            setCatalog(null)
          }}
        />
      )}
      {presetsOpen && (
        <McpPresetPicker
          scope={scope?.label ?? ''}
          existingNames={settings.mcpServers.map((item) => item.name)}
          onClose={() => setPresetsOpen(false)}
          onSelect={(server, notes) => {
            setPresetsOpen(false)
            setEditing({ kind: 'mcp', value: server, notes, imported: true })
          }}
        />
      )}
      {editing?.kind === 'mcp' && (
        <McpEditor
          notes={editing.notes}
          initial={editing.value}
          scope={scope?.label ?? ''}
          shared={isSharedScope}
          onClose={() => setEditing(null)}
          onSave={async (server) => {
            await change((value) => ({
              ...value,
              mcpServers: [
                ...value.mcpServers.filter(
                  (item) => item.name !== (editing.imported ? undefined : editing.value?.name),
                ),
                server,
              ],
            }))
            setEditing(null)
          }}
        />
      )}
      {editing?.kind === 'skill' && (
        <SkillEditor
          initial={editing.value}
          scope={scope?.label ?? ''}
          shared={isSharedScope}
          onClose={() => setEditing(null)}
          onSave={async (skill) => {
            await change((value) => ({
              ...value,
              skills: [
                ...value.skills.filter(
                  (item) => item.name !== (editing.imported ? undefined : editing.value?.name),
                ),
                skill,
              ],
            }))
            setEditing(null)
          }}
        />
      )}
    </div>
  )
}

const hookEvents = agentHookEventChoices
const hookEventName = (event: AgentHook['event']) =>
  hookEvents.find((entry) => entry.id === event)?.name ?? event

export function HookSettings({
  hooks,
  inherited,
  scope,
  origin,
  disabled,
  change: persist,
}: {
  hooks: AgentHook[]
  inherited: readonly AgentHook[]
  scope?: SettingsScope
  origin: (name: string) => SettingOrigin['source']
  disabled: boolean
  change: (update: (value: ResourceSettings) => ResourceSettings) => Promise<void>
}) {
  const uiText = useInterfaceText()

  const [draft, setDraft] = useApplicationState<AgentHook | null>(null)
  const [previousName, setPreviousName] = useApplicationState<string | null>(null)
  const [validation, setValidation] = useApplicationState('')
  const inheritedHooks = inherited.filter(
    (hook) => !hooks.some((entry) => entry.name === hook.name),
  )
  const change = (update: (value: ResourceSettings) => ResourceSettings) => {
    void persist(update).catch((error: unknown) => setValidation(resourceError(error)))
  }
  const save = async () => {
    if (!draft) return
    try {
      decode(agentHookSchema, draft)
    } catch (error) {
      setValidation(resourceError(error))
      return
    }
    if (hooks.some((hook) => hook.name === draft.name && hook.name !== previousName)) {
      setValidation('Hook names must be unique within this scope.')
      return
    }
    try {
      await persist((value) => ({
        ...value,
        hooks: [...(value.hooks ?? []).filter((hook) => hook.name !== previousName), draft],
      }))
    } catch (error) {
      setValidation(resourceError(error))
      return
    }
    setDraft(null)
    setPreviousName(null)
    setValidation('')
  }
  return (
    <ResourceSection
      title={uiText('Agent loop hooks')}
      description="Commands run in the thread checkout with JSON event context on stdin. Tool lifecycle hooks observe execution across harnesses; permission-request hooks can deny approval. Failed after-turn checks trigger up to two repair turns."
      actions={
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || !!draft}
          onClick={() => {
            setPreviousName(null)
            setValidation('')
            setDraft({
              name: '',
              enabled: true,
              event: 'after-turn',
              command: '',
              timeoutSeconds: 120,
            })
          }}
        >
          <Plus className="size-3" /> {uiText('Add hook')}
        </Button>
      }
      empty={!hooks.length && !inheritedHooks.length && !draft ? 'No hooks yet.' : undefined}
    >
      {hooks.map((hook) => (
        <ResourceRow
          key={`own:${hook.name}`}
          kind="hook"
          name={hook.name}
          meta={hookEventName(hook.event)}
          detail={hook.command}
          mono
          enabled={hook.enabled}
          source={scope}
          overrides={inherited.some((entry) => entry.name === hook.name)}
          disabled={disabled}
          onToggle={(checked) =>
            change((value) => ({
              ...value,
              hooks: (value.hooks ?? []).map((item) =>
                item.name === hook.name ? { ...item, enabled: checked } : item,
              ),
            }))
          }
          onEdit={() => {
            setPreviousName(hook.name)
            setValidation('')
            setDraft(hook)
          }}
          onRemove={() =>
            change((value) => ({
              ...value,
              hooks: (value.hooks ?? []).filter((item) => item.name !== hook.name),
            }))
          }
        />
      ))}
      {inheritedHooks.map((hook) => (
        <InheritedRow
          key={`inherited:${hook.name}`}
          kind="hook"
          name={hook.name}
          meta={hookEventName(hook.event)}
          detail={hook.command}
          mono
          enabled={hook.enabled}
          source={origin(hook.name)}
          disabled={disabled}
          onOverride={() =>
            change((value) => ({ ...value, hooks: [...(value.hooks ?? []), hook] }))
          }
        />
      ))}
      {draft && (
        <form
          aria-label={previousName ? `Edit hook ${previousName}` : uiText('New hook')}
          className="space-y-4 border-t border-border-hairline px-5 py-4"
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <h4 className="text-xs font-semibold">
            {previousName ? `Edit hook · ${previousName}` : uiText('New hook')}
          </h4>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={uiText('Name')}>
              <Input
                autoFocus
                required
                value={draft.name}
                placeholder="lint"
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              />
            </FormField>
            <FormField label={uiText('When')}>
              <Select
                value={draft.event}
                onValueChange={(value) => {
                  const event = hookEvents.find((entry) => entry.id === value)
                  if (event) setDraft({ ...draft, event: event.id })
                }}
              >
                <SelectTrigger aria-label={uiText('When')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {hookEvents.map((entry) => (
                    <SelectItem key={entry.id} value={entry.id}>
                      {entry.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
          </div>
          <FormField label={uiText('Matcher (optional)')}>
            <Input
              value={draft.matcher ?? ''}
              onChange={(event) => setDraft({ ...draft, matcher: event.target.value || undefined })}
              placeholder="command|file or a tool name"
            />
            <p className="text-xs text-muted-foreground">
              Regular expression matching tool kind, tool name or subagent name. Empty matches all.
            </p>
          </FormField>
          <FormField label={uiText('Command')}>
            <Input
              required
              className="font-mono"
              value={draft.command}
              onChange={(event) => setDraft({ ...draft, command: event.target.value })}
              placeholder="pnpm lint"
            />
          </FormField>
          <FormField label={uiText('Timeout (seconds, 1–600)')}>
            <Input
              className="w-32"
              type="number"
              min={1}
              max={600}
              value={draft.timeoutSeconds}
              onChange={(event) =>
                setDraft({ ...draft, timeoutSeconds: Number(event.target.value) })
              }
            />
          </FormField>
          {validation && (
            <p role="alert" className="text-xs text-destructive">
              {validation}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setDraft(null)
                setPreviousName(null)
                setValidation('')
              }}
            >
              {uiText('Cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={disabled}>
              {uiText('Save hook')}
            </Button>
          </div>
        </form>
      )}
    </ResourceSection>
  )
}
