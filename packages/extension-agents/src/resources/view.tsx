import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { PluginActivations } from './plugin-activations'
import { Disclosure } from '@dovo/studio-ui'
import { CreateOrganizationDialog } from '@dovo/studio-ui/create-organization-dialog'
import { agentHookSchema, agentHookEventChoices } from '@dovo/protocol'
import {
  resolveScopedSettings,
  projectOrganizationId,
  projectOrganizationAssignment,
  organizationChangeResultSchema,
  sharedProjectKey,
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
import { useId, type ReactNode } from 'react'
import { Plus, Pencil, Search, Trash2, Undo2 } from 'lucide-react'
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
  SettingSource,
  Switch,
  Textarea,
  type SettingOrigin,
} from '@dovo/studio-ui'
import { McpEditor } from './mcp-editor'
import { McpPresetPicker } from '@dovo/studio-ui/resource-editors'
import { CatalogPicker } from './catalog-picker'
import { SkillEditor } from './skill-editor'
export default function ResourcesView() {
  return (
    <SettingsScopePage
      title="MCP, skills & hooks"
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
  const repository = workspace.repositories.find((repo) => repo.id === repositoryId)
  const organization = projectOrganizationId(repository)
  const choices = resourceScopeChoices(
    snapshot?.defaults,
    workspace,
    snapshot?.organizationSettingsSupported,
  )
  const scopes = choices.filter(
    (entry) =>
      (entry.scope === selectedScope && entry.repository?.id === repositoryId) ||
      (entry.scope === 'organization' &&
        (!repositoryId || entry.organizationId === organization)) ||
      (!entry.scope &&
        (selectedScope === 'environment' || selectedScope === 'environment-project')),
  )
  return (
    <div className="space-y-3">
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
      {creating && creating === activeRuntimeId && (
        <CreateOrganizationDialog
          repositoryId={
            repository && !organization && repository.kind !== 'scratch' ? repository.id : undefined
          }
          onClose={() => setCreating(null)}
        />
      )}
      {repository && repository.kind !== 'scratch' && snapshot?.organizationSettingsSupported && (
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
      )}
      {repository && snapshot && !snapshot.organizationSettingsSupported && (
        <p className="text-sm text-muted-foreground">
          Update this computer to configure Organization settings.
        </p>
      )}
      <Disclosure title="How resource overrides work">
        <p className="mt-2">
          Entries set at {settingsScopeLabels[selectedScope]} replace inherited entries with the
          same name. Reset an override to use the inherited one again. MCP credentials shared across
          computers must reference environment variables on each computer.
        </p>
      </Disclosure>
      {!scopes.length && (
        <p className="rounded-md border p-4 text-xs text-muted-foreground">
          Add a project or custom agent to manage its resources.
        </p>
      )}
      {scopes.map(
        ({ id, item, collection, label, scope, repository, namedAgentId, organizationId }) => {
          const resources = decode(resourceSettingsSchema, item.resources ?? {})
          const total =
            resources.mcpServers.length + resources.skills.length + (resources.hooks?.length ?? 0)
          const title =
            scope === 'organization'
              ? item.name
              : namedAgentId
                ? `${item.name} profile only`
                : collection === 'settings'
                  ? 'All agents'
                  : `${label} · ${item.name}`
          const where =
            scope === 'organization'
              ? snapshot?.defaults?.sharedOrganizations?.names.some(
                  (row) => row.id === organizationId,
                )
                ? 'Organization · Paired computers'
                : 'Organization · This computer'
              : collection === 'settings' && scope
                ? `${settingsScopeLabels[scope]}${repository ? ` · ${repository.name}` : ''}`
                : undefined
          return (
            <Disclosure
              key={id}
              open={(!!scope && !namedAgentId) || total > 0 || undefined}
              title={
                <>
                  {title}
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    {[
                      where,
                      count(resources.mcpServers.length, 'MCP server'),
                      count(resources.skills.length, 'skill'),
                      scope !== 'organization' && count(resources.hooks?.length ?? 0, 'hook'),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </>
              }
            >
              {organizationId && (
                <OrganizationNameEditor name={item.name} organizationId={organizationId} />
              )}
              <ResourceScopeView
                collection={collection}
                id={item.id}
                settingsScope={scope}
                namedAgentId={namedAgentId}
                repositoryId={repository?.id}
                organization={scope === 'organization' ? item.name : undefined}
                organizationId={organizationId}
              />
            </Disclosure>
          )
        },
      )}
    </div>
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
          {
            scope: settingsScope,
            repositoryId,
            organizationId,
            includeAgents: !!namedAgentId,
            projectKey: sharedProjectKey(repository),
            before: scopedValue ?? {},
            after: namedAgentId
              ? {
                  ...scopedValue,
                  agents: scopedValue?.agents?.map((agent) =>
                    agent.id === namedAgentId ? { ...agent, resources } : agent,
                  ),
                }
              : { ...scopedValue, resources },
          },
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
    <div className="space-y-4">
      {!scope ? (
        <p className="text-sm text-muted-foreground">
          Add a project or custom agent to manage its resources.
        </p>
      ) : (
        <>
          {(error || syncError) && (
            <p role="alert" className="text-xs text-destructive">
              {error || syncError}
            </p>
          )}
          {!connected && (
            <p role="status" className="text-xs text-muted-foreground">
              Connect to this computer to manage resources.
            </p>
          )}
          {busy && (
            <p role="status" className="text-xs text-muted-foreground">
              Saving…
            </p>
          )}
          <ResourceSection
            title={uiText('MCP servers')}
            description="Tool servers the agent can call: local commands or Streamable HTTP endpoints."
            actions={
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  onClick={() => setPresetsOpen(true)}
                >
                  Presets
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  onClick={() => setCatalog('mcp')}
                >
                  <Search className="size-3" />
                  Browse MCP Registry
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => setEditing({ kind: 'mcp' })}
                >
                  <Plus className="size-3" />
                  Add MCP server
                </Button>
              </>
            }
            empty={
              !settings.mcpServers.length && !inheritedServers.length
                ? 'No MCP servers yet.'
                : undefined
            }
          >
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
                onOverride={() => setEditing({ kind: 'mcp', value: server })}
              />
            ))}
          </ResourceSection>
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
                  Browse skills.sh
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => setEditing({ kind: 'skill' })}
                >
                  <Plus className="size-3" />
                  Add skill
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
                onOverride={() => act((value) => ({ ...value, skills: [...value.skills, skill] }))}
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
            <div className="space-y-2">
              <FormField label={uiText('Additional AGENTS.md instructions')}>
                <Textarea
                  aria-label={uiText('Additional AGENTS.md instructions')}
                  value={instructions ?? savedInstructions}
                  onChange={(event) => setInstructions(event.target.value)}
                  maxLength={32000}
                  rows={6}
                />
              </FormField>
              <Button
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
      title="Agent loop hooks"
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
          <Plus className="size-3" /> Add hook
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
          aria-label={previousName ? `Edit hook ${previousName}` : 'New hook'}
          className="space-y-4 border-t border-border/50 py-4"
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <h4 className="text-xs font-semibold">
            {previousName ? `Edit hook · ${previousName}` : 'New hook'}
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
            <FormField label="When">
              <Select
                value={draft.event}
                onValueChange={(value) => {
                  const event = hookEvents.find((entry) => entry.id === value)
                  if (event) setDraft({ ...draft, event: event.id })
                }}
              >
                <SelectTrigger aria-label="When" className="h-9 text-xs">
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
          <FormField label="Matcher (optional)">
            <Input
              value={draft.matcher ?? ''}
              onChange={(event) => setDraft({ ...draft, matcher: event.target.value || undefined })}
              placeholder="command|file or a tool name"
            />
            <p className="text-xs text-muted-foreground">
              Regular expression matching tool kind, tool name or subagent name. Empty matches all.
            </p>
          </FormField>
          <FormField label="Command">
            <Input
              required
              className="font-mono"
              value={draft.command}
              onChange={(event) => setDraft({ ...draft, command: event.target.value })}
              placeholder="pnpm lint"
            />
          </FormField>
          <FormField label="Timeout (seconds, 1–600)">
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
              Save hook
            </Button>
          </div>
        </form>
      )}
    </ResourceSection>
  )
}

function ResourceSection({
  title,
  description,
  actions,
  empty,
  children,
}: {
  title: string
  description: string
  actions: ReactNode
  empty?: string
  children: ReactNode
}) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="min-w-0 border-b border-border/50 pb-1">
      <div className="flex flex-wrap items-start justify-between gap-3 py-3">
        <div className="min-w-0 flex-1 basis-60">
          <h3 id={id} className="text-sm font-medium">
            {title}
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      </div>
      {empty && <p className="py-3 text-xs text-muted-foreground">{empty}</p>}
      {children}
    </section>
  )
}

function ResourceRow({
  kind,
  name,
  meta,
  detail,
  mono = false,
  enabled,
  source,
  overrides,
  disabled,
  onToggle,
  onEdit,
  onRemove,
}: {
  kind: string
  name: string
  meta?: string
  detail: string
  mono?: boolean
  enabled: boolean
  source?: SettingsScope
  overrides: boolean
  disabled: boolean
  onToggle: (checked: boolean) => void
  onEdit: () => void
  onRemove: () => void
}) {
  const uiText = useInterfaceText()

  return (
    <div className="flex items-center gap-3 border-t border-border/50 py-3">
      <Switch
        aria-label={`Enable ${kind} ${name}`}
        checked={enabled}
        disabled={disabled}
        onCheckedChange={onToggle}
      />
      <div className="min-w-0 flex-1">
        <p className="break-words text-sm">
          {name}
          {meta && <span className="text-xs text-muted-foreground"> · {meta}</span>}
        </p>
        <p
          className={`line-clamp-2 break-words text-xs text-muted-foreground ${mono ? 'font-mono' : ''}`}
        >
          {detail}
        </p>
        {source && (
          <div className="mt-1.5">
            <SettingSource label={name} origin={{ source, overridden: true }} />
          </div>
        )}
      </div>
      <Button
        size="icon"
        variant="ghost"
        aria-label={`Edit ${kind} ${name}`}
        title={uiText('Edit')}
        disabled={disabled}
        onClick={onEdit}
      >
        <Pencil className="size-3.5" />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        aria-label={overrides ? `Reset ${kind} ${name} to inherited` : `Remove ${kind} ${name}`}
        title={overrides ? 'Reset to the inherited definition' : `Remove ${kind}`}
        disabled={disabled}
        onClick={onRemove}
      >
        {overrides ? <Undo2 className="size-3.5" /> : <Trash2 className="size-3.5" />}
      </Button>
    </div>
  )
}

function InheritedRow({
  kind,
  name,
  meta,
  detail,
  mono = false,
  enabled,
  source,
  disabled,
  onOverride,
}: {
  kind: string
  name: string
  meta?: string
  detail: string
  mono?: boolean
  enabled: boolean
  source: SettingOrigin['source']
  disabled: boolean
  onOverride: () => void
}) {
  return (
    <div className="flex items-center gap-3 border-t border-border/50 py-3">
      <div className="min-w-0 flex-1">
        <p className="break-words text-sm text-muted-foreground">
          {name}
          {meta && <span className="text-xs"> · {meta}</span>}
          {!enabled && <span className="text-xs"> · Off</span>}
        </p>
        <p
          className={`line-clamp-2 break-words text-xs text-muted-foreground ${mono ? 'font-mono' : ''}`}
        >
          {detail}
        </p>
        <div className="mt-1.5">
          <SettingSource label={name} origin={{ source, overridden: false }} />
        </div>
      </div>
      <Button
        size="sm"
        variant="outline"
        aria-label={`Override ${kind} ${name}`}
        title="Copy to this level so you can change it here"
        disabled={disabled}
        onClick={onOverride}
      >
        Override
      </Button>
    </div>
  )
}
