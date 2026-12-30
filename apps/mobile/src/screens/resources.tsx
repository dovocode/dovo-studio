import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { McpServersOverview } from '../resources/fleet-connections-overview'
import { HookSettings } from '../resources/hook-settings'
import { PluginActivations } from '../resources/plugin-activations'
import { ScopedSettings } from '../runtime/preferences/settings-target'
import {
  resolveScopedSettings,
  projectOrganizationId,
  projectOrganizationAssignment,
  organizationChangeResultSchema,
  sharedProjectKey,
  stripMachineOwnedMcpServerFields,
  stripMachineOwnedSkillFields,
  resourceScopeChoices,
  scopeEditorValue,
  scopeEditorDefaults,
  scopedSettingsResultSchema,
  resourceOrigin,
  type SettingsScope,
  type Repository,
} from '@dovo/protocol'
import { nativeEffect, mobileWorkflow } from '../runtime/state/native-effect'
import { useApplicationState } from '../runtime/state/application-state'
import { mutableStruct } from '@dovo/protocol'
import { decode } from '@dovo/protocol'
import { ScreenHeader } from '../ui/layout/screen-header'
import { View } from 'react-native'
import { AppScrollView as ScrollView } from '../ui/layout/scroll'
import { Switch } from '../ui/controls/switch'
import { Text } from '../ui/content/text'
import { Schema, Effect } from 'effect'
import {
  mcpTestResultSchema,
  resourceSettingsSchema,
  type McpServer,
  type ManagedSkill,
  type ResourceSettings,
} from '@dovo/protocol'
import { triggerNotificationHaptic } from '../ui/haptics'
import { useRuntime } from '../runtime/connection/provider'
import { runClientEffect } from '@dovo/client-runtime'
import { SettingsSheet as Sheet } from './settings-theme'
import { SettingsGroup, SettingsRow } from './settings-group'
import { SettingsAction as Action, SettingsField } from './settings-controls'
import { useSettingsTheme as useTheme, SettingsPage } from './settings-theme'
import { useAction } from '../ui/controls/use-action'
import { ResourceEditor } from '../resources/editor'
import { CatalogPicker } from '../resources/catalog-picker'
import { McpPresetPicker } from '../resources/mcp-presets'
import { SettingSource } from '../runtime/preferences/setting-source'
import { CreateOrganization } from '../scm/connections/create-organization'
export default function ResourcesScreen() {
  const uiText = useInterfaceText()

  return (
    <SettingsPage>
      <ScreenHeader title={uiText('MCP, skills & hooks')} />
      <ScopedSettings scrollable>
        {({ scope, repository }) => (
          <>
            <McpServersOverview />
            <ComputerResources selectedScope={scope} repositoryId={repository?.id} />
          </>
        )}
      </ScopedSettings>
    </SettingsPage>
  )
}
function ComputerResources({
  selectedScope,
  repositoryId,
}: {
  selectedScope: SettingsScope
  repositoryId?: string
}) {
  const uiText = useInterfaceText()

  const { styles } = useTheme()

  const { snapshot, connected, activeId } = useRuntime()
  const [selected, setSelected] = useApplicationState('')
  const [creating, setCreating] = useApplicationState<string | null>(null)
  const scopes = resourceScopeChoices(
    snapshot?.defaults,
    snapshot?.workspace ?? { repositories: [], agents: [] },
    snapshot?.organizationSettingsSupported,
  )
  const repository = snapshot?.workspace.repositories.find((repo) => repo.id === repositoryId)
  const organization = projectOrganizationId(repository)
  const visibleScopes = scopes.filter(
    (entry) =>
      (entry.scope === selectedScope && entry.repository?.id === repositoryId) ||
      (entry.scope === 'organization' &&
        (!repositoryId || entry.organizationId === organization)) ||
      (!entry.scope &&
        (selectedScope === 'environment' || selectedScope === 'environment-project')),
  )
  const current = visibleScopes.find((scope) => scope.id === selected)
  return (
    <View
      style={{
        gap: 12,
      }}
    >
      {activeId && snapshot?.organizationSettingsSupported && (
        <Action
          secondary
          label={uiText('New organization')}
          disabled={!connected}
          onPress={() => setCreating(activeId)}
        />
      )}
      {creating === activeId && creating && snapshot?.organizationSettingsSupported && (
        <CreateOrganization
          repositoryId={
            repository && !organization && repository.kind !== 'scratch' ? repository.id : undefined
          }
          onClose={() => setCreating(null)}
        />
      )}
      <Text style={styles.muted}>
        <InterfaceText>
          {
            'Open a scope or agent to manage its tools. Changes save automatically and apply on the next turn.'
          }
        </InterfaceText>
      </Text>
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
            organizations: scopes.flatMap((scope) =>
              scope.organizationId ? [{ id: scope.organizationId, name: scope.item.name }] : [],
            ),
          }}
        />
      )}
      {repository && snapshot && !snapshot.organizationSettingsSupported && (
        <Text style={styles.muted}>
          {uiText('Update this computer to configure Organization settings.')}
        </Text>
      )}
      <SettingsGroup
        title={connected ? uiText('Tools at this scope') : uiText('Saved tools · Offline')}
      >
        {visibleScopes.map((scope, index) => {
          const resources = decode(resourceSettingsSchema, scope.item.resources ?? {})
          const names = [...resources.mcpServers, ...resources.skills].map((entry) => entry.name)
          return (
            <SettingsRow
              key={scope.id}
              title={scope.item.name}
              subtitle={
                scope.scope === 'organization'
                  ? snapshot?.defaults?.sharedOrganizations?.names.some(
                      (row) => row.id === scope.organizationId,
                    )
                    ? uiText('Organization · Paired computers')
                    : uiText('Organization · This computer')
                  : uiText('{value0} · {value1} MCP · {value2} skills · {value3} hooks{value4}', {
                      value0: scope.label,
                      value1: resources.mcpServers.length,
                      value2: resources.skills.length,
                      value3: resources.hooks?.length ?? 0,
                      value4: names.length ? ` · ${names.join(', ')}` : '',
                    })
              }
              icon={scope.repository ? 'folder' : 'chat'}
              last={index === visibleScopes.length - 1}
              onPress={() => setSelected(scope.id)}
            />
          )
        })}
      </SettingsGroup>
      {!visibleScopes.length && (
        <Text style={styles.muted}>
          <InterfaceText>
            {
              'No tools are available at this level. Choose another scope, or add a project or custom agent.'
            }
          </InterfaceText>
        </Text>
      )}
      {current && (
        <Sheet title={current.item.name} scrollable={false} onClose={() => setSelected('')}>
          <ResourceScopeScreen scopeId={selected} />
        </Sheet>
      )}
    </View>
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
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const { connected, callEffect, refresh, snapshot } = useRuntime()
  const { act, busy, error } = useAction()
  const [draft, setDraft] = useApplicationState<string | null>(null)
  const assignment = 'assignment' in props
  const value = draft ?? props.name
  return (
    <View style={styles.card}>
      <SettingsField
        label={uiText(assignment ? 'Project organization' : 'Organization name')}
        placeholder={assignment ? uiText('No organization') : undefined}
        value={value}
        onChangeText={setDraft}
        maxLength={80}
      />
      {assignment && (
        <Text style={styles.muted}>
          {props.assignment.sharedGit
            ? uiText('Shared organizations link matching Git clones across paired computers.')
            : uiText('Saved on this computer.')}
        </Text>
      )}
      <Action
        label={uiText(assignment ? 'Save organization' : 'Rename organization')}
        disabled={
          !connected || busy || value.trim() === props.name || (!assignment && !value.trim())
        }
        onPress={() =>
          act(async () => {
            await runClientEffect(
              callEffect(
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
              ),
            )
            await refresh()
            setDraft(null)
          })
        }
      />
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
    </View>
  )
}
function ResourceScopeScreen({ scopeId }: { scopeId: string }) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()

  const { snapshot, connected, callEffect } = useRuntime(),
    { act, busy, error } = useAction()
  const [catalog, setCatalog] = useApplicationState<'mcp' | 'skill' | null>(null)
  const [presetsOpen, setPresetsOpen] = useApplicationState(false)
  const [saved, setSaved] = useApplicationState(false)
  const [instructions, setInstructions] = useApplicationState<string | null>(null)
  const [editing, setEditing] = useApplicationState<
    | {
        kind: 'mcp'
        value?: McpServer
        replaceName?: string
        notes?: string[]
      }
    | {
        kind: 'skill'
        value?: ManagedSkill
        replaceName?: string
      }
    | null
  >(null)
  const scopes = resourceScopeChoices(
    snapshot?.defaults,
    snapshot?.workspace ?? { repositories: [], agents: [] },
    snapshot?.organizationSettingsSupported,
  )
  const scope = scopes.find((item) => item.id === scopeId)
  const isSharedScope =
    scope?.scope === 'global' ||
    scope?.scope === 'project' ||
    (scope?.scope === 'organization' &&
      !!snapshot?.defaults?.sharedOrganizations?.names.some(
        (row) => row.id === scope.organizationId,
      ))
  const resources = decode(resourceSettingsSchema, scope?.item.resources ?? {})
  const savedInstructions = resources.additionalInstructions ?? ''
  const inherited = scope?.scope
    ? resolveScopedSettings(scopeEditorDefaults(snapshot?.defaults), scope.repository, scope.scope)
        .resources
    : undefined
  const [testingName, setTestingName] = useApplicationState('')
  const [testHealth, setTestHealth] = useApplicationState<
    Record<string, { ok: boolean; label: string }>
  >({})
  const testServer = async (server: McpServer) => {
    if (!connected || testingName) return
    setTestingName(server.name)
    try {
      const result = await runClientEffect(
        callEffect('/api/agents/mcp/test', server, mcpTestResultSchema),
      )
      const label = uiText('{value0} tools', { value0: String(result.tools.length) })
      setTestHealth((current) => ({ ...current, [server.name]: { ok: true, label } }))
      triggerNotificationHaptic('success')
    } catch (cause) {
      setTestHealth((current) => ({
        ...current,
        [server.name]: {
          ok: false,
          label: cause instanceof Error ? cause.message : String(cause),
        },
      }))
      triggerNotificationHaptic('error')
    } finally {
      setTestingName('')
    }
  }
  const save = (update: (value: ResourceSettings) => ResourceSettings) => {
    setSaved(false)
    return runClientEffect(
      mobileWorkflow(function* () {
        if (!scope) return yield* Effect.fail(new Error('Choose a project or custom agent'))
        const next = decode(resourceSettingsSchema, update(resources))
        if (scope.scope) {
          const value = scopeEditorValue(
            snapshot?.defaults,
            scope.repository,
            scope.scope,
            scope.organizationId,
          )
          yield* callEffect(
            '/api/agents/settings/save',
            {
              scope: scope.scope,
              repositoryId: scope.repository?.id,
              organizationId: scope.organizationId,
              includeAgents: !!scope.namedAgentId,
              projectKey: sharedProjectKey(scope.repository),
              before: value,
              after: scope.namedAgentId
                ? {
                    ...value,
                    agents: value.agents?.map((agent) =>
                      agent.id === scope.namedAgentId ? { ...agent, resources: next } : agent,
                    ),
                  }
                : { ...value, resources: next },
            },
            scopedSettingsResultSchema,
          )
        } else {
          yield* callEffect(
            '/api/workspace',
            {
              collection: scope.collection,
              id: scope.item.id,
              changes: {
                resources: {
                  before: scope.item.resources ?? null,
                  after: next,
                },
              },
            },
            mutableStruct({
              revision: Schema.Number.pipe(Schema.check(Schema.isFinite())),
            }),
            'PATCH',
          )
        }
        setSaved(true)
      }),
    )
  }
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    >
      <ScreenHeader title={uiText('MCP, skills & hooks')} scrollUnder />
      <Text style={styles.muted}>
        <InterfaceText>
          {
            'Defaults for all machines and projects → machine → project → project on machine. Matching names override earlier scopes; agent entries apply last. Shared credentials must reference host environment variables. Changes apply on the next turn.'
          }
        </InterfaceText>
      </Text>
      {!scope ? (
        <Text style={styles.muted}>
          <InterfaceText>{'Add a project or custom agent first.'}</InterfaceText>
        </Text>
      ) : (
        <>
          {scope.organizationId && (
            <OrganizationNameEditor name={scope.item.name} organizationId={scope.organizationId} />
          )}
          {inherited && (
            <View style={{ gap: 8 }}>
              <Text style={styles.title}>
                <InterfaceText>{'Inherited tools'}</InterfaceText>
              </Text>
              {inherited.mcpServers
                .filter((server) => !resources.mcpServers.some((item) => item.name === server.name))
                .map((server) => (
                  <View key={`mcp:${server.name}`} style={{ gap: 4 }}>
                    <SettingSource
                      label={server.name}
                      source={resourceOrigin(
                        snapshot?.defaults,
                        scope.repository,
                        scope.scope ?? 'environment',
                        'mcpServers',
                        server.name,
                      )}
                      overridden={false}
                    />
                    <Action
                      secondary
                      label={uiText('Override MCP · {value0}{value1}', {
                        value0: server.name,
                        value1: server.enabled ? '' : ' · Disabled',
                      })}
                      disabled={!connected || busy}
                      onPress={() =>
                        setEditing({
                          kind: 'mcp',
                          value: isSharedScope ? stripMachineOwnedMcpServerFields(server) : server,
                          replaceName: server.name,
                        })
                      }
                    />
                  </View>
                ))}
              {inherited.skills
                .filter((skill) => !resources.skills.some((item) => item.name === skill.name))
                .map((skill) => (
                  <View key={`skill:${skill.name}`} style={{ gap: 4 }}>
                    <SettingSource
                      label={skill.name}
                      source={resourceOrigin(
                        snapshot?.defaults,
                        scope.repository,
                        scope.scope ?? 'environment',
                        'skills',
                        skill.name,
                      )}
                      overridden={false}
                    />
                    <Action
                      secondary
                      label={uiText('Override skill · {value0}{value1}', {
                        value0: skill.name,
                        value1: skill.enabled ? '' : ' · Disabled',
                      })}
                      disabled={!connected || busy}
                      onPress={() =>
                        act(() =>
                          save((value) => ({
                            ...value,
                            skills: [
                              ...value.skills,
                              isSharedScope ? stripMachineOwnedSkillFields(skill) : skill,
                            ],
                          })),
                        )
                      }
                    />
                  </View>
                ))}
            </View>
          )}
          <View style={styles.card}>
            <Text style={styles.title}>{uiText('MCP servers')}</Text>
            <View style={[styles.row, { columnGap: 16 }]}>
              <Action
                label={uiText('Presets')}
                secondary
                disabled={!connected || busy}
                onPress={() => setPresetsOpen(true)}
              />
              <Action
                label={uiText('Add MCP server')}
                disabled={!connected || busy}
                onPress={() =>
                  setEditing({
                    kind: 'mcp',
                  })
                }
              />
              <Action
                secondary
                label={uiText('Browse MCP Registry')}
                disabled={!connected || busy}
                onPress={() => setCatalog('mcp')}
              />
            </View>
            {!resources.mcpServers.length && (
              <Text style={styles.muted}>
                <InterfaceText>
                  {'No MCP servers set here. Add a server, or override an inherited tool above.'}
                </InterfaceText>
              </Text>
            )}
            {resources.mcpServers.map((server) => (
              <View
                key={server.name}
                style={{
                  gap: 8,
                }}
              >
                <View style={styles.row}>
                  <Text
                    style={[
                      styles.text,
                      {
                        flex: 1,
                      },
                    ]}
                  >
                    {server.name}
                  </Text>
                  <Switch
                    accessibilityLabel={uiText('Enable MCP {value0}', { value0: server.name })}
                    value={server.enabled}
                    disabled={!connected || busy}
                    onValueChange={(enabled) =>
                      act(() =>
                        save((value) => ({
                          ...value,
                          mcpServers: value.mcpServers.map((item) =>
                            item.name === server.name
                              ? {
                                  ...item,
                                  enabled,
                                }
                              : item,
                          ),
                        })),
                      )
                    }
                  />
                </View>
                <Text style={styles.muted}>
                  {server.transport === 'stdio' ? server.command : server.url}
                </Text>
                {scope.scope && (
                  <SettingSource label={server.name} source={scope.scope} overridden />
                )}
                {testHealth[server.name] && (
                  <Text
                    style={[
                      styles.muted,
                      { color: testHealth[server.name]!.ok ? colors.success : colors.error },
                    ]}
                  >
                    {testHealth[server.name]!.ok ? uiText('Healthy') : uiText('Error')}:{' '}
                    {testHealth[server.name]!.label}
                  </Text>
                )}
                <View style={[styles.row, { columnGap: 16 }]}>
                  <Action
                    label={
                      testingName === server.name
                        ? uiText('Testing…')
                        : uiText('Test MCP {value0}', { value0: server.name })
                    }
                    secondary
                    disabled={!connected || busy || Boolean(testingName)}
                    onPress={() => void testServer(server)}
                  />
                  <Action
                    label={uiText('Edit MCP {value0}', { value0: server.name })}
                    secondary
                    disabled={!connected || busy}
                    onPress={() =>
                      setEditing({
                        kind: 'mcp',
                        value: server,
                        replaceName: server.name,
                      })
                    }
                  />
                  <Action
                    label={uiText('{value0} MCP {value1}', {
                      value0: inherited?.mcpServers.some((entry) => entry.name === server.name)
                        ? 'Reset'
                        : 'Remove',
                      value1: server.name,
                    })}
                    secondary
                    disabled={!connected || busy}
                    onPress={() =>
                      act(() =>
                        save((value) => ({
                          ...value,
                          mcpServers: value.mcpServers.filter((item) => item.name !== server.name),
                        })),
                      )
                    }
                  />
                </View>
              </View>
            ))}
          </View>
          <PluginActivations
            resources={resources}
            inherited={inherited}
            scopeLabel={scope.label}
            disabled={!connected || busy}
            save={save}
          />
          {(scope.scope === 'organization' ||
            (snapshot?.sharedOrganizationsSupported &&
              (scope.scope === 'project' || scope.scope === 'environment-project'))) && (
            <View style={styles.card}>
              <SettingsField
                label={uiText('Additional AGENTS.md instructions')}
                value={instructions ?? savedInstructions}
                onChangeText={setInstructions}
                maxLength={32000}
                multiline
              />
              <Action
                label={uiText('Save instructions')}
                disabled={
                  !connected || busy || instructions === null || instructions === savedInstructions
                }
                onPress={() =>
                  act(async () => {
                    await save((value) => ({
                      ...value,
                      additionalInstructions: instructions?.trim() || undefined,
                    }))
                    setInstructions(null)
                  })
                }
              />
            </View>
          )}
          {scope.scope !== 'organization' && (
            <HookSettings
              hooks={resources.hooks ?? []}
              inherited={inherited?.hooks ?? []}
              disabled={!connected || busy}
              scope={scope.scope}
              origin={(name) =>
                resourceOrigin(
                  snapshot?.defaults,
                  scope.repository,
                  scope.scope ?? 'environment',
                  'hooks',
                  name,
                )
              }
              save={save}
            />
          )}
          <View style={styles.card}>
            <Text style={styles.title}>{uiText('Skills')}</Text>
            <View style={[styles.row, { columnGap: 16 }]}>
              <Action
                label={uiText('Add skill')}
                disabled={!connected || busy}
                onPress={() =>
                  setEditing({
                    kind: 'skill',
                  })
                }
              />
              <Action
                secondary
                label={uiText('Browse skills.sh')}
                disabled={!connected || busy}
                onPress={() => setCatalog('skill')}
              />
            </View>
            {!resources.skills.length && (
              <Text style={styles.muted}>
                <InterfaceText>
                  {'No skills set here. Add instructions, import SKILL.md or browse the catalog.'}
                </InterfaceText>
              </Text>
            )}
            {resources.skills.map((skill) => (
              <View
                key={skill.name}
                style={{
                  gap: 8,
                }}
              >
                <View style={styles.row}>
                  <Text
                    style={[
                      styles.text,
                      {
                        flex: 1,
                      },
                    ]}
                  >
                    {skill.name}
                  </Text>
                  <Switch
                    accessibilityLabel={uiText('Enable skill {value0}', { value0: skill.name })}
                    value={skill.enabled}
                    disabled={!connected || busy}
                    onValueChange={(enabled) =>
                      act(() =>
                        save((value) => ({
                          ...value,
                          skills: value.skills.map((item) =>
                            item.name === skill.name
                              ? {
                                  ...item,
                                  enabled,
                                }
                              : item,
                          ),
                        })),
                      )
                    }
                  />
                </View>
                <Text style={styles.muted}>{skill.description}</Text>
                {scope.scope && (
                  <SettingSource label={skill.name} source={scope.scope} overridden />
                )}
                <View style={[styles.row, { columnGap: 16 }]}>
                  <Action
                    label={uiText('Edit skill {value0}', { value0: skill.name })}
                    secondary
                    disabled={!connected || busy}
                    onPress={() =>
                      setEditing({
                        kind: 'skill',
                        value: skill,
                        replaceName: skill.name,
                      })
                    }
                  />
                  <Action
                    label={uiText('{value0} skill {value1}', {
                      value0: inherited?.skills.some((entry) => entry.name === skill.name)
                        ? 'Reset'
                        : 'Remove',
                      value1: skill.name,
                    })}
                    secondary
                    disabled={!connected || busy}
                    onPress={() =>
                      act(() =>
                        save((value) => ({
                          ...value,
                          skills: value.skills.filter((item) => item.name !== skill.name),
                        })),
                      )
                    }
                  />
                </View>
              </View>
            ))}
          </View>
        </>
      )}
      {saved && !busy && !error && (
        <Text accessibilityLiveRegion="polite" style={styles.muted}>
          <InterfaceText>{'Tools saved. Changes apply on the next turn.'}</InterfaceText>
        </Text>
      )}
      {busy && (
        <Text accessibilityLiveRegion="polite" style={styles.muted}>
          <InterfaceText>{'Saving tools…'}</InterfaceText>
        </Text>
      )}
      {!connected && (
        <Text accessibilityRole="alert" style={styles.muted}>
          <InterfaceText>
            {'This computer is offline. Showing saved tools; reconnect to make changes.'}
          </InterfaceText>
        </Text>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {editing && (
        <ResourceEditor
          key={`${editing.kind}:${editing.value?.name ?? ''}`}
          editing={editing}
          scope={scope ? `${scope.label} · ${scope.item.name}` : ''}
          shared={isSharedScope}
          onClose={() => setEditing(null)}
          onSave={(result) => {
            return runClientEffect(
              mobileWorkflow(function* () {
                yield* nativeEffect(() =>
                  save((value) =>
                    result.kind === 'mcp'
                      ? {
                          ...value,
                          mcpServers: [
                            ...value.mcpServers.filter((item) => item.name !== editing.replaceName),
                            result.value,
                          ],
                        }
                      : {
                          ...value,
                          skills: [
                            ...value.skills.filter((item) => item.name !== editing.replaceName),
                            result.value,
                          ],
                        },
                  ),
                )
                setEditing(null)
              }),
            )
          }}
        />
      )}
      {presetsOpen && (
        <McpPresetPicker
          scope={scope ? `${scope.label} · ${scope.item.name}` : ''}
          existingNames={resources.mcpServers.map((item) => item.name)}
          onClose={() => setPresetsOpen(false)}
          onSelect={(entry) => {
            setPresetsOpen(false)
            setEditing(entry)
          }}
        />
      )}
      {catalog && (
        <CatalogPicker
          kind={catalog}
          scope={scope ? `${scope.label} · ${scope.item.name}` : ''}
          onClose={() => setCatalog(null)}
          onSelect={(entry) => {
            setCatalog(null)
            setEditing(entry)
          }}
          onSkills={async (skills) => {
            await save((value) => ({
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
    </ScrollView>
  )
}
