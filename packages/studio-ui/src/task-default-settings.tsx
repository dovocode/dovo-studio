import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useConfirmation } from '@dovo/studio-core'
import { Disclosure } from './disclosure'
import {
  acpHarnessChoiceId,
  acpInstallationHarness,
  acpInstallationLabel,
  harnessDisplayName,
  settingsChangeCount,
  settingsChanges,
  selectDefaultPermissionPreset,
  resolveDefaultPermissionPolicy,
  permissionPolicyLabel,
} from '@dovo/protocol'
import { Struct } from 'effect'
import { Plus, Trash2, WandSparkles } from 'lucide-react'
import { useCallback, useEffect, useRef } from 'react'
import {
  accessLabel,
  runtimeComputerName,
  agentSchema,
  agentConnectionValue,
  changeAgentConnection,
  changeAgentProvider,
  decode,
  defaultTaskHarness,
  defaultWorktreeFromOrigin,
  executionSchema,
  modelCatalogSchema,
  modelDisplayName,
  projectTaskDefaultsSchema,
  providerSchema,
  providerDisplayName,
  randomUUID,
  scopedAgentEntries,
  scopedSettingsResultSchema,
  settingsScopes,
  settingsScopeLabels,
  sharedHarnessIssue,
  stripMachineOwnedAgentFields,
  taskDefaultOrigins,
  taskHarnessSchema,
  type AgentDiscovery,
  type ProjectTaskDefaults,
  type Repository,
  type SavedPrompt,
  type SettingsScope,
} from '@dovo/protocol'
import { useSettingsDraft, useWorkspace } from '@dovo/studio-core'
import { useApplicationState } from '@dovo/studio-core/state'
import { selectableAccessModes } from '@dovo/protocol'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import { Textarea } from './components/ui/textarea'
import { ChoicePicker } from './choice-picker'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './components/ui/select'
import { ModelSettings } from './model-settings'
import { SettingsGroup, SettingRow, SettingsSaveBar, Toggle } from './settings-layout'
import { PermissionPolicyFields, permissionPolicyUIIssue } from './permission-policy-fields'
import { SettingSource } from './setting-source'
import { ContainerSandboxSettings } from './container-sandbox-settings'

/** Local detail panels can expand this; dedicated settings pages show the form directly. */
export function TaskDefaultSettings(props: {
  repository?: Repository
  inline?: boolean
  scope?: SettingsScope
}) {
  const uiText = useInterfaceText()

  const [open, setOpen] = useApplicationState(false)
  const [editing, setEditing] = useApplicationState(false)
  const [saving, setSaving] = useApplicationState(false)
  const confirm = useConfirmation(
    JSON.stringify([open, editing, saving, props.scope, props.repository?.id]),
  )
  if (props.inline) return <TaskDefaultSettingsForm {...props} />
  return (
    <div className="space-y-3">
      <Button
        variant="outline"
        aria-expanded={open}
        disabled={saving}
        onClick={async () => {
          if (
            !open ||
            !editing ||
            (await confirm({
              title: 'Discard unsaved settings changes?',
              description: 'Your edits will be lost.',
              confirmLabel: 'Discard changes',
              destructive: true,
            }))
          )
            setOpen(!open)
        }}
      >
        {open ? 'Hide thread defaults' : uiText('Thread defaults')}
      </Button>
      {open && (
        <TaskDefaultSettingsForm {...props} onDirtyChange={setEditing} onSavingChange={setSaving} />
      )}
    </div>
  )
}

function TaskDefaultSettingsForm({
  repository,
  scope: selectedScope,
  onDirtyChange,
  onSavingChange,
}: {
  repository?: Repository
  scope?: SettingsScope
  onDirtyChange?: (dirty: boolean) => void
  onSavingChange?: (saving: boolean) => void
}) {
  const uiText = useInterfaceText()

  const { connected, request, snapshot, runtimes } = useWorkspace()
  const [localScope, setScope] = useApplicationState<SettingsScope>(
    repository ? 'environment-project' : 'environment',
  )
  const scope = selectedScope ?? localScope
  const [settings, setSettings] = useApplicationState<
    typeof scopedSettingsResultSchema.Type | null
  >(null)
  const [loadedScope, setLoadedScope] = useApplicationState('')
  const [draft, setDraft] = useApplicationState<ProjectTaskDefaults>({})
  const [prompts, setPrompts] = useApplicationState<SavedPrompt[]>([])
  const [busy, setBusy] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const [saved, setSaved] = useApplicationState(false)
  const [retry, setRetry] = useApplicationState(0)
  const [showSetupCommand, setShowSetupCommand] = useApplicationState(false)
  const confirm = useConfirmation(JSON.stringify([scope, repository?.id, draft, prompts, busy]))
  const protectDraft = useRef(false)
  useEffect(() => {
    let active = true
    if (protectDraft.current && loadedScope === `${scope}:${repository?.id ?? ''}`) return
    setSettings(null)
    setError('')
    setSaved(false)
    if (connected)
      void request(
        '/api/agents/settings/read',
        { scope, repositoryId: repository?.id },
        scopedSettingsResultSchema,
      )
        .then((value) => {
          if (!active) return
          setSettings(value)
          setDraft(value.value.taskDefaults ?? {})
          setPrompts(value.value.prompts ?? [])
          setShowSetupCommand(!!value.value.taskDefaults?.setupCommand)
          setLoadedScope(`${scope}:${repository?.id ?? ''}`)
        })
        .catch((cause: unknown) => {
          if (active) setError(String(cause))
        })
    return () => {
      active = false
    }
  }, [connected, request, repository?.id, scope, retry])
  const loadModels = useCallback(
    (input: AgentDiscovery) => request('/api/agents/models', input, modelCatalogSchema),
    [request],
  )
  const inherited = settings?.inherited.taskDefaults ?? {}
  const inheritedHarness = inherited.harness ?? defaultTaskHarness('codex')
  const harness = draft.harness
  const sharedScope = scope === 'global' || scope === 'project'
  const sharedIssue = sharedScope && harness ? sharedHarnessIssue(harness) : undefined
  const policySupported = snapshot?.permissionPolicySupported === true
  const effectiveHarness = harness ?? inheritedHarness
  const defaultPolicy = resolveDefaultPermissionPolicy(effectiveHarness, inherited, draft)
  const policyIssue =
    (!policySupported && (draft.approvalPolicy === null || draft.sandboxMode === null)
      ? 'Update this runtime to reset inherited approval and sandbox controls.'
      : undefined) ||
    permissionPolicyUIIssue(defaultPolicy, policySupported) ||
    (harness && permissionPolicyUIIssue(harness, policySupported)) ||
    sharedIssue
  const disabled =
    !connected || busy || !settings || loadedScope !== `${scope}:${repository?.id ?? ''}`
  const origins = taskDefaultOrigins(snapshot?.defaults, repository, scope, draft)
  const source = (key: keyof ProjectTaskDefaults) => {
    const origin = origins.find((entry) => entry.key === key)
    return (
      origin && (
        <SettingSource
          origin={origin}
          setting={{
            field: { group: 'taskDefaults', key },
            repository,
            scope,
            value: draft[key],
            inheritedValue: inherited[key],
          }}
          label={origin.label}
          disabled={
            disabled || ((key === 'approvalPolicy' || key === 'sandboxMode') && !policySupported)
          }
          onReset={() => change({ ...draft, [key]: undefined })}
        />
      )
    )
  }
  const projectServers = runtimes.filter((entry) =>
    entry.snapshot?.workspace.repositories.some(
      (item) => repository?.gitIdentity && item.gitIdentity === repository.gitIdentity,
    ),
  )
  const configurations = scopedAgentEntries(
    snapshot?.defaults,
    repository,
    snapshot?.workspace.agents ?? [],
    settingsScopes[settingsScopes.indexOf(scope) + 1],
  )
  const dirty =
    !!settings &&
    JSON.stringify({ taskDefaults: draft, prompts }) !==
      JSON.stringify({
        taskDefaults: settings.value.taskDefaults ?? {},
        prompts: settings.value.prompts ?? [],
      })
  protectDraft.current = dirty
  useSettingsDraft(dirty, busy)
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange])
  useEffect(() => onSavingChange?.(busy), [busy, onSavingChange])
  function change(value: ProjectTaskDefaults) {
    setDraft(value)
    setSaved(false)
    if (value.setupCommand === undefined) setShowSetupCommand(false)
  }
  function changePrompts(value: SavedPrompt[]) {
    setPrompts(value)
    setSaved(false)
  }
  async function save() {
    if (!settings || disabled || policyIssue) return
    setBusy(true)
    setError('')
    setSaved(false)
    try {
      const value = decode(projectTaskDefaultsSchema, draft)
      const result = await request(
        '/api/agents/settings/save',
        {
          scope,
          repositoryId: repository?.id,
          projectKey: settings.projectKey,
          before: settings.value,
          after: {
            ...settings.value,
            taskDefaults: value,
            prompts: prompts.map((prompt) => ({
              ...prompt,
              name: prompt.name.trim().replace(/\s+/g, '-'),
              text: prompt.text.trim(),
            })),
          },
        },
        scopedSettingsResultSchema,
      )
      setSettings(result)
      setDraft(result.value.taskDefaults ?? {})
      setPrompts(result.value.prompts ?? [])
      setSaved(true)
    } catch (cause) {
      setError(String(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="space-y-6">
      {!selectedScope && (
        <div className="space-y-2">
          <p className="text-xs font-medium">{uiText('Settings scope')}</p>
          <Select
            value={scope}
            disabled={busy}
            onValueChange={async (value) => {
              if (
                !dirty ||
                (await confirm({
                  title: 'Discard unsaved settings changes?',
                  description: 'Your edits will be lost.',
                  confirmLabel: 'Discard changes',
                  destructive: true,
                }))
              )
                setScope(settingsScopes.find((entry) => entry === value) ?? 'environment')
            }}
          >
            <SelectTrigger aria-label={uiText('Settings scope')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {settingsScopes
                .filter(
                  (value) => repository || (value !== 'project' && value !== 'environment-project'),
                )
                .filter((value) => value !== 'project' || !!repository?.gitIdentity)
                .map((value) => (
                  <SelectItem key={value} value={value}>
                    {settingsScopeLabels[value]}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
      )}
      <fieldset disabled={disabled} className="min-w-0 space-y-6">
        <SettingsGroup
          title={uiText('New threads')}
          description="Applies when you create a thread. Existing conversations keep their agent and permissions."
        >
          {repository && scope === 'project' && runtimes.length > 1 && (
            <SettingRow
              label={uiText('Preferred computer')}
              description="Prefer this computer for the project. If it is offline, use another online copy."
              source={source('defaultServerId')}
            >
              <ChoicePicker
                aria-label={uiText('Preferred computer')}
                value={draft.defaultServerId ?? ''}
                onValueChange={(value) => change({ ...draft, defaultServerId: value || undefined })}
              >
                <option value="">Automatic · prefer current computer</option>
                {draft.defaultServerId &&
                  !projectServers.some((entry) => entry.profile.id === draft.defaultServerId) && (
                    <option value={draft.defaultServerId}>{uiText('Unavailable computer')}</option>
                  )}
                {projectServers.map((entry) => (
                  <option key={entry.profile.id} value={entry.profile.id}>
                    {runtimeComputerName(entry)}
                    {entry.connected ? '' : uiText(' · Offline')}
                  </option>
                ))}
              </ChoicePicker>
            </SettingRow>
          )}
          {(snapshot?.smartModelSelectionEnabled === true || draft.modelSelection === 'smart') && (
            <SettingRow
              label={uiText('Model selection')}
              description="Maestro chooses a harness and model once from the first prompt. Inherit and Tune are thread-only choices."
              source={source('modelSelection')}
            >
              <ChoicePicker
                aria-label="Default model selection"
                icons={{ smart: <WandSparkles className="size-4" /> }}
                value={draft.modelSelection ?? ''}
                onValueChange={(value) =>
                  change({
                    ...draft,
                    modelSelection:
                      value === 'smart' ? 'smart' : value === 'fixed' ? 'fixed' : undefined,
                  })
                }
              >
                <option value="">{uiText('Use inherited setting')}</option>
                <option value="fixed">{uiText('Configured harness and model')}</option>
                <option value="smart" disabled={snapshot?.smartModelSelectionEnabled !== true}>
                  Maestro
                </option>
              </ChoicePicker>
            </SettingRow>
          )}
          <SettingRow
            label={uiText('Agent configuration')}
            description={`${harnessDisplayName(harness ?? inheritedHarness, snapshot?.acpInstallations ?? [])} · ${modelDisplayName((harness ?? inheritedHarness).model) || 'Provider default model'}`}
            source={source('harness')}
          >
            <ChoicePicker
              aria-label={uiText('Agent configuration')}
              value={harness ? 'custom' : 'inherit'}
              onValueChange={(value) => {
                const agent = configurations.find(
                  (entry) => `agent:${entry.agent.id}` === value,
                )?.agent
                const chosenHarness =
                  value === 'inherit'
                    ? undefined
                    : agent
                      ? decode(taskHarnessSchema.mapFields(Struct.omit(['resources'])), agent)
                      : inheritedHarness
                change({
                  ...draft,
                  ...(agent
                    ? {
                        permission: agent.permission,
                        approvalPolicy:
                          agent.approvalPolicy ?? (policySupported ? null : undefined),
                        sandboxMode: agent.sandboxMode ?? (policySupported ? null : undefined),
                      }
                    : {}),
                  harness:
                    chosenHarness && sharedScope
                      ? stripMachineOwnedAgentFields(chosenHarness)
                      : chosenHarness,
                })
              }}
            >
              <option value="inherit">
                Inherit ({harnessDisplayName(inheritedHarness, snapshot?.acpInstallations ?? [])})
              </option>
              {harness && (
                <option value="custom">
                  Custom · {harnessDisplayName(harness, snapshot?.acpInstallations ?? [])}
                </option>
              )}
              {!harness && <option value="custom">Customize inherited agent</option>}
              {configurations.map(({ agent }) => (
                <option key={agent.id} value={`agent:${agent.id}`}>
                  {uiText('Use')} {agent.name}
                </option>
              ))}
            </ChoicePicker>
          </SettingRow>
          <SettingRow
            label={uiText('Access mode')}
            description={`Access for new threads, whichever agent you choose. ${permissionPolicyLabel(defaultPolicy)}`}
            source={source('permission')}
          >
            <Select
              value={
                permissionPolicyLabel(defaultPolicy) === 'Custom'
                  ? 'custom'
                  : (draft.permission ?? 'inherit')
              }
              onValueChange={(value) => {
                // Custom is a display value, never a permission sent to the runtime.
                if (!value || value === 'custom') return
                change(
                  selectDefaultPermissionPreset(
                    draft,
                    value === 'inherit' ? undefined : decode(agentSchema.fields.permission, value),
                    policySupported,
                  ),
                )
              }}
            >
              <SelectTrigger aria-label={uiText('Access mode')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {permissionPolicyLabel(defaultPolicy) === 'Custom' && (
                  <SelectItem value="custom" disabled>
                    {uiText('Custom')}
                  </SelectItem>
                )}
                <SelectItem value="inherit">
                  Inherit ({accessLabel(inherited.permission ?? 'full-access')})
                </SelectItem>
                {selectableAccessModes(draft.permission).map((mode) => (
                  <SelectItem key={mode.id} value={mode.id}>
                    {mode.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingRow>
          <div className="space-y-3 p-4">
            <PermissionPolicyFields
              sources={{
                approvalPolicy: source('approvalPolicy'),
                sandboxMode: source('sandboxMode'),
              }}
              value={{
                ...defaultPolicy,
                approvalPolicy: draft.approvalPolicy ?? undefined,
                sandboxMode: draft.sandboxMode ?? undefined,
              }}
              inherited={resolveDefaultPermissionPolicy(effectiveHarness, inherited)}
              resetFields={[
                ...(draft.approvalPolicy === null ? ['approvalPolicy' as const] : []),
                ...(draft.sandboxMode === null ? ['sandboxMode' as const] : []),
              ]}
              onResetField={(field) => change({ ...draft, [field]: null })}
              supported={policySupported}
              disabled={disabled}
              layout="settings"
              onReset={() => change(selectDefaultPermissionPreset(draft, defaultPolicy.permission))}
              onChange={(policy, field) =>
                change(field ? { ...draft, [field]: policy[field] } : { ...draft, ...policy })
              }
            />
            {policyIssue && (
              <p role="alert" className="text-xs text-destructive">
                {policyIssue}
              </p>
            )}
          </div>
        </SettingsGroup>
        {harness && (
          <SettingsGroup
            title={uiText('Custom agent defaults')}
            description="Customize the inherited agent. Provider, model and instructions are saved together."
          >
            <SettingRow label={uiText('Provider')}>
              <Select
                value={
                  harness.provider === 'acp' && harness.acpInstallationId
                    ? acpHarnessChoiceId(harness.acpInstallationId)
                    : harness.provider
                }
                onValueChange={(value) => {
                  const installation = (snapshot?.acpInstallations ?? []).find(
                    (item) => acpHarnessChoiceId(item.id) === value,
                  )
                  if (installation) {
                    const next = changeAgentProvider(
                      { ...harness, ...defaultPolicy, id: 'defaults', name: 'Defaults' },
                      'acp',
                    )
                    change({
                      ...draft,
                      permission: next.permission,
                      approvalPolicy: next.approvalPolicy ?? (policySupported ? null : undefined),
                      sandboxMode: next.sandboxMode ?? (policySupported ? null : undefined),
                      harness: {
                        ...acpInstallationHarness(installation, next.permission),
                        approvalPolicy: next.approvalPolicy,
                        sandboxMode: next.sandboxMode,
                      },
                    })
                    return
                  }
                  const next = changeAgentProvider(
                    { ...harness, ...defaultPolicy, id: 'defaults', name: 'Defaults' },
                    decode(providerSchema, value),
                  )
                  change({
                    ...draft,
                    permission: next.permission,
                    approvalPolicy: next.approvalPolicy ?? (policySupported ? null : undefined),
                    sandboxMode: next.sandboxMode ?? (policySupported ? null : undefined),
                    harness: {
                      ...defaultTaskHarness(next.provider),
                      permission: next.permission,
                      approvalPolicy: next.approvalPolicy,
                      sandboxMode: next.sandboxMode,
                    },
                  })
                }}
              >
                <SelectTrigger aria-label={uiText('Provider')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {providerSchema.literals.map((provider) => (
                    <SelectItem key={provider} value={provider}>
                      {provider === 'acp' && !harness.acpInstallationId
                        ? harnessDisplayName(harness, snapshot?.acpInstallations ?? [])
                        : providerDisplayName(provider)}
                    </SelectItem>
                  ))}
                  {(sharedScope
                    ? (snapshot?.acpInstallations ?? []).filter(
                        (installation) => installation.id === harness.acpInstallationId,
                      )
                    : (snapshot?.acpInstallations ?? [])
                  ).map((installation) => (
                    <SelectItem key={installation.id} value={acpHarnessChoiceId(installation.id)}>
                      {acpInstallationLabel(installation)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SettingRow>
            <div className="studio-agent-editor">
              <ModelSettings
                layout="settings"
                agent={{ ...harness, id: 'defaults', name: 'Thread defaults' }}
                connected={connected}
                loadModels={loadModels}
                onChange={(agent) =>
                  change({
                    ...draft,
                    harness: decode(taskHarnessSchema.mapFields(Struct.omit(['resources'])), agent),
                  })
                }
              />
            </div>
            <div className="space-y-2 px-5 py-3.5">
              <label htmlFor="default-agent-instructions" className="text-xs font-medium">
                {uiText('Instructions')}
              </label>
              <Textarea
                id="default-agent-instructions"
                aria-label={uiText('Instructions')}
                rows={4}
                value={harness.instructions}
                placeholder="Additional instructions for new threads…"
                onChange={(event) =>
                  change({ ...draft, harness: { ...harness, instructions: event.target.value } })
                }
              />
            </div>
            {harness.provider !== 'cursor' && (
              <div className="px-5 py-3">
                <Disclosure title={<> Connection override </>}>
                  <div className="mt-3 space-y-2">
                    {sharedScope && (
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        Shared defaults accept bare commands or URLs without credentials. Save local
                        paths at Computer or Project on computer.
                      </p>
                    )}
                    <label className="text-xs font-medium" htmlFor="default-agent-connection">
                      {harness.provider === 'opencode'
                        ? uiText('Server URL')
                        : uiText('Executable (optional)')}
                    </label>
                    <Input
                      id="default-agent-connection"
                      aria-label={
                        harness.provider === 'opencode'
                          ? uiText('Server URL')
                          : uiText('Executable (optional)')
                      }
                      value={agentConnectionValue({ ...harness, id: 'defaults', name: 'Defaults' })}
                      placeholder="Use the provider’s normal installation"
                      onChange={(event) =>
                        change({
                          ...draft,
                          harness: changeAgentConnection(
                            { ...harness, id: 'defaults', name: 'Defaults' },
                            event.target.value,
                          ),
                        })
                      }
                    />
                    {sharedIssue && (
                      <p role="alert" className="text-xs text-destructive">
                        {sharedIssue}
                      </p>
                    )}
                  </div>
                </Disclosure>
              </div>
            )}
          </SettingsGroup>
        )}
        {!repository?.kind && (
          <>
            <SettingsGroup
              title={uiText('Workspace & setup')}
              description="How a new thread checks out your code and prepares its workspace."
            >
              <SettingRow
                label={uiText('Working directory')}
                description="Use your checkout or give each thread an isolated worktree."
                source={source('execution')}
              >
                <Select
                  value={draft.execution ?? 'inherit'}
                  onValueChange={(value) =>
                    change({
                      ...draft,
                      execution: value === 'inherit' ? undefined : decode(executionSchema, value),
                    })
                  }
                >
                  <SelectTrigger aria-label={uiText('Working directory')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="inherit">
                      Inherit ({inherited.execution === 'worktree' ? 'Worktree' : 'Local checkout'})
                    </SelectItem>
                    <SelectItem value="main">{uiText('Local checkout')}</SelectItem>
                    <SelectItem value="worktree">{uiText('New worktree')}</SelectItem>
                  </SelectContent>
                </Select>
              </SettingRow>
              <SettingRow
                label={uiText('Start from origin')}
                description="Prefer the latest matching origin branch for new worktrees, falling back to origin’s default branch. You can still select a local base branch for a thread."
                source={source('worktreeFromOrigin')}
              >
                <Toggle
                  label={uiText('Start from origin')}
                  checked={
                    draft.worktreeFromOrigin ??
                    inherited.worktreeFromOrigin ??
                    defaultWorktreeFromOrigin
                  }
                  onChange={(worktreeFromOrigin) => change({ ...draft, worktreeFromOrigin })}
                />
              </SettingRow>
            </SettingsGroup>
            <SettingsGroup
              advanced
              title={uiText('Advanced workspace setup')}
              description="Submodules and commands to run before starting a thread."
            >
              <SettingRow
                label={uiText('Submodules')}
                description="Choose which submodules to initialize before setup."
                source={source('submodules')}
              >
                <Select
                  disabled={!snapshot?.taskBehaviorSupported}
                  value={draft.submodules ?? 'inherit'}
                  onValueChange={(value) =>
                    change({
                      ...draft,
                      submodules:
                        value === 'none' || value === 'direct' || value === 'recursive'
                          ? value
                          : undefined,
                    })
                  }
                >
                  <SelectTrigger aria-label={uiText('Submodules')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="inherit">
                      Inherit (
                      {inherited.submodules === 'recursive'
                        ? 'All levels'
                        : inherited.submodules === 'direct'
                          ? 'Top level only'
                          : 'None'}
                      )
                    </SelectItem>
                    <SelectItem value="none">{uiText('None')}</SelectItem>
                    <SelectItem value="direct">Top level only</SelectItem>
                    <SelectItem value="recursive">All levels</SelectItem>
                  </SelectContent>
                </Select>
              </SettingRow>
              <SettingRow
                label={uiText('Worktree setup')}
                description={
                  draft.setupCommand === ''
                    ? 'Setup is disabled at this level.'
                    : (draft.setupCommand ?? inherited.setupCommand) || 'No setup command.'
                }
                source={source('setupCommand')}
              >
                <Select
                  value={
                    draft.setupCommand === undefined
                      ? 'inherit'
                      : showSetupCommand
                        ? 'custom'
                        : 'disabled'
                  }
                  onValueChange={(value) => {
                    setShowSetupCommand(value === 'custom')
                    change({
                      ...draft,
                      setupCommand:
                        value === 'inherit'
                          ? undefined
                          : value === 'disabled'
                            ? ''
                            : inherited.setupCommand || '',
                    })
                  }}
                >
                  <SelectTrigger aria-label={uiText('Worktree setup')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="inherit">
                      Inherit
                      {inherited.setupCommand ? ' command' : ' (no setup)'}
                    </SelectItem>
                    <SelectItem value="custom">{uiText('Custom command')}</SelectItem>
                    <SelectItem value="disabled">{uiText('Disable setup')}</SelectItem>
                  </SelectContent>
                </Select>
              </SettingRow>
              {draft.setupCommand !== undefined && showSetupCommand && (
                <div className="space-y-2 p-4">
                  <label className="text-xs font-medium" htmlFor="task-setup-command">
                    {uiText('Setup command')}
                  </label>
                  <Textarea
                    id="task-setup-command"
                    aria-label={uiText('Setup command')}
                    value={draft.setupCommand}
                    placeholder="pnpm install --frozen-lockfile"
                    onChange={(event) => change({ ...draft, setupCommand: event.target.value })}
                  />
                  <p className="text-xs text-muted-foreground">
                    Runs in each new worktree before the agent starts. Leave empty to disable setup.
                    Five-minute limit; failures stop startup.
                  </p>
                </div>
              )}
            </SettingsGroup>
          </>
        )}
        {snapshot?.containerSandboxSupported && (
          <ContainerSandboxSettings
            value={draft.containerSandbox}
            inherited={inherited.containerSandbox}
            status={snapshot.containerSandbox}
            source={source('containerSandbox')}
            onChange={(containerSandbox) => change({ ...draft, containerSandbox })}
          />
        )}
        <SettingsGroup
          title={uiText('Saved prompts')}
          description="Type #name in the composer to reuse a prompt. A matching name overrides an earlier level."
        >
          <div className="divide-y divide-border/50">
            {(settings?.inherited.prompts ?? [])
              .filter(
                (prompt) =>
                  !prompts.some((entry) => entry.name.toLowerCase() === prompt.name.toLowerCase()),
              )
              .map((prompt) => (
                <div
                  key={prompt.name}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-medium text-foreground">
                        #{prompt.name}
                      </span>
                      <span className="text-micro text-muted-foreground">
                        {uiText('Inherited')}
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                      {prompt.text}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`Override inherited #${prompt.name}`}
                    disabled={prompts.length >= 40}
                    onClick={() => changePrompts([...prompts, prompt])}
                  >
                    {uiText('Override')}
                  </Button>
                </div>
              ))}
            {prompts.map((prompt, index) => (
              <div key={prompt.id} className="space-y-2.5 px-5 py-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <Input
                      aria-label={uiText('Prompt name')}
                      className="max-w-56 font-mono text-xs"
                      placeholder="review"
                      value={prompt.name}
                      onChange={(event) =>
                        changePrompts(
                          prompts.map((entry, i) =>
                            i === index ? { ...entry, name: event.target.value } : entry,
                          ),
                        )
                      }
                    />
                    <span className="truncate text-micro text-muted-foreground">
                      Set at {settingsScopeLabels[scope]}
                    </span>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={uiText('Remove prompt override')}
                    title={uiText('Remove prompt override')}
                    onClick={() => changePrompts(prompts.filter((_, i) => i !== index))}
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    {uiText('Remove')}
                  </Button>
                </div>
                <Textarea
                  aria-label={uiText('Prompt text')}
                  rows={3}
                  placeholder="What should the agent do?"
                  value={prompt.text}
                  onChange={(event) =>
                    changePrompts(
                      prompts.map((entry, i) =>
                        i === index ? { ...entry, text: event.target.value } : entry,
                      ),
                    )
                  }
                />
              </div>
            ))}
            {!prompts.length && !settings?.inherited.prompts?.length && (
              <p className="px-5 py-3.5 text-xs text-muted-foreground">
                Save a review checklist, test instructions or another prompt you use often.
              </p>
            )}
            <div className="flex items-center justify-between bg-muted/15 px-5 py-2.5">
              <span className="text-micro text-muted-foreground">
                {prompts.length}/40 prompts at this level
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={prompts.length >= 40}
                onClick={() =>
                  changePrompts([...prompts, { id: randomUUID(), name: '', text: '' }])
                }
              >
                <Plus className="size-3.5" aria-hidden="true" />
                {uiText('Add prompt')}
              </Button>
            </div>
          </div>
        </SettingsGroup>
      </fieldset>
      <SettingsSaveBar
        changes={settingsChanges(
          { ...settings?.value.taskDefaults, prompts: settings?.value.prompts ?? [] },
          { ...draft, prompts },
        )}
        saveError={error}
        readLatestChanges={async () =>
          settingsChanges(
            settings?.value ?? {},
            (
              await request(
                '/api/agents/settings/read',
                { scope, repositoryId: repository?.id },
                scopedSettingsResultSchema,
              )
            ).value,
          )
        }
        dirty={dirty}
        changeCount={
          settingsChangeCount(settings?.value.taskDefaults ?? {}, draft) +
          (JSON.stringify(prompts) !== JSON.stringify(settings?.value.prompts ?? []) ? 1 : 0)
        }
        saving={busy}
        disabled={!!policyIssue || disabled}
        saved={saved}
        description="Changes apply to new threads."
        onSave={() => void save()}
        onDiscard={() => {
          setDraft(settings?.value.taskDefaults ?? {})
          setPrompts(settings?.value.prompts ?? [])
          setShowSetupCommand(!!settings?.value.taskDefaults?.setupCommand)
          setSaved(false)
          setError('')
        }}
      >
        <Button variant="ghost" size="sm" disabled={disabled} onClick={() => change({})}>
          Reset thread defaults to inherited settings
        </Button>
      </SettingsSaveBar>
      {!connected && (
        <p role="status" className="text-xs text-muted-foreground">
          This computer is offline. Your unsaved edits are kept here; reconnect to save.
        </p>
      )}
      {connected && !settings && !error && (
        <p role="status" className="text-xs text-muted-foreground">
          Loading defaults…
        </p>
      )}
      {error && (
        <div role="alert" className="flex items-center gap-2 text-xs text-destructive">
          {error}
          <Button
            variant="ghost"
            disabled={!connected || busy}
            onClick={async () => {
              if (
                dirty &&
                !(await confirm({
                  title: 'Reload saved settings?',
                  description:
                    'Your unsaved edits will be discarded and replaced with the latest saved settings.',
                  confirmLabel: 'Discard and reload',
                  destructive: true,
                }))
              )
                return
              protectDraft.current = false
              setSettings(null)
              setRetry(retry + 1)
            }}
          >
            {uiText('Reload settings')}
          </Button>
        </div>
      )}
    </section>
  )
}
