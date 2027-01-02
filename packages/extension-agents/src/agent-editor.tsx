import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { sharedSettingsIssue } from '@dovo/protocol'
import { Disclosure } from '@dovo/studio-ui'
import { settingsChanges } from '@dovo/protocol'
import { secretReferenceIssue, responses } from '@dovo/protocol'
import { SecretEnvironmentEditor } from './secret-environment-editor'
import { selectPermissionPreset, permissionPolicyLabel } from '@dovo/protocol'
import { Schema } from 'effect'
import { useEffect, useId, useRef, type ReactNode } from 'react'
import { Check } from 'lucide-react'
import {
  agentConnectionValue,
  changeAgentConnection,
  changeAgentProvider,
  decode,
  decodeResult,
  formatAgentEnvironment,
  parseAgentEnvironment,
  providerDisplayName,
} from '@dovo/protocol'
import {
  agentSchema,
  providers,
  selectableAccessModes,
  supportsAccess,
  useSettingsDraft,
  type Agent,
} from '@dovo/studio-core'
import { errorText } from '@dovo/extension-tasks/error-text'
import { useSelectedWorkspace } from './workspace-selector'
import { useApplicationState } from '@dovo/studio-core/state'
import {
  AgentAvatar,
  PermissionPolicyFields,
  permissionPolicyUIIssue,
  agentIconChoices,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  FormField,
  SettingsSaveBar,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from '@dovo/studio-ui'
import { ModelSettings } from './model-settings'
import { AcpRegistry } from './acp-registry'
import { analyzeAgentEnvConflicts } from './agents-refinements'

export function AgentEditor({
  initial,
  creating,
  computerName,
  onClose,
  onSave,
  onDuplicate,
  inline = false,
  onDirtyChange,
  fixedProvider = false,
  shared = false,
  topContent,
  bottomContent,
  notice,
}: {
  initial: Agent
  creating: boolean
  computerName: string
  onClose: () => void
  onSave: (agent: Agent) => Promise<void>
  onDuplicate?: (agent: Agent) => void
  inline?: boolean
  onDirtyChange?: (dirty: boolean) => void
  fixedProvider?: boolean
  shared?: boolean
  topContent?: ReactNode
  bottomContent?: ReactNode
  notice?: string
}) {
  const uiText = useInterfaceText()

  const { connected, request, permissionPolicySupported, secretReferencesSupported } =
    useSelectedWorkspace((store) => ({
      connected: store.connected,
      request: store.request,
      permissionPolicySupported: store.snapshot?.permissionPolicySupported === true,
      secretReferencesSupported: !!store.snapshot?.secretReferencesSupported,
    }))
  const pending = useRef(false)
  const form = useRef<HTMLFormElement>(null)
  const cloudHelpId = useId()
  const accessHelpId = useId()
  const [busy, setBusy] = useApplicationState(false)
  const [agent, setAgent] = useApplicationState(initial)
  const [error, setError] = useApplicationState('')
  const [step, setStep] = useApplicationState(creating ? 0 : 2)
  const [environment, setEnvironment] = useApplicationState(formatAgentEnvironment(initial.env))
  const envConflicts = analyzeAgentEnvConflicts(environment, agent.envSecrets)
  const dirty =
    JSON.stringify(agent) !== JSON.stringify(initial) ||
    environment !== formatAgentEnvironment(initial.env)
  const profileName = agent.name.trim() || initial.name
  const profileLabel =
    profileName === initial.name
      ? initial.name
      : `${initial.name} · Renames to ${profileName} on save`
  useSettingsDraft(dirty, busy)
  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])
  const availableProviders = Object.keys(providers).map((id) =>
    decode(agentSchema.fields.provider, id),
  )
  const accessModes = selectableAccessModes(
    agent.permission,
    agent.provider,
    agent.acpInstallationId,
  )
  const discard = () => {
    setAgent(initial)
    setEnvironment(formatAgentEnvironment(initial.env))
    setError('')
  }
  return (
    <EditorShell
      inline={inline}
      busy={busy}
      creating={creating}
      computerName={computerName}
      onClose={onClose}
    >
      {creating && (
        <ol
          aria-label="Setup progress"
          className="mb-4 grid grid-cols-3 gap-1 rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset p-1"
        >
          {['Provider', 'Profile', 'Model & behavior'].map((label, index) => (
            <li
              key={label}
              data-active={step === index || undefined}
              aria-current={step === index ? 'step' : undefined}
              className={`studio-pane-tab flex items-center gap-2 px-2 py-1.5 text-xs ${step === index ? 'text-foreground' : 'text-muted-foreground'}`}
            >
              <span
                className={`flex size-5 shrink-0 items-center justify-center rounded-full border text-micro ${step >= index ? 'border-primary text-primary' : 'border-border-hairline'}`}
              >
                {step > index ? <Check className="size-3" /> : index + 1}
              </span>
              {label}
            </li>
          ))}
        </ol>
      )}
      <form
        ref={form}
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault()
          if (creating && step < 2) {
            if (step === 1 && !agent.name.trim()) {
              setError('Enter an agent name.')
              return
            }
            setError('')
            setStep(step + 1)
            return
          }
          let env: Record<string, string>
          const secretIssue = secretReferenceIssue(agent.envSecrets)
          if (secretIssue) {
            setError(secretIssue)
            return
          }
          try {
            env = parseAgentEnvironment(environment)
          } catch (cause) {
            setError(errorText(cause))
            return
          }
          const result = decodeResult(agentSchema, {
            ...agent,
            env: Object.keys(env).length ? env : undefined,
            name: agent.name.trim(),
          })
          if (!result.success) {
            setError('Enter an agent name.')
            return
          }
          const sharedIssue = shared && sharedSettingsIssue({ agents: [result.data] })
          if (sharedIssue) {
            setError(sharedIssue)
            return
          }
          if (
            pending.current ||
            !connected ||
            permissionPolicyUIIssue(agent, permissionPolicySupported)
          )
            return
          pending.current = true
          setBusy(true)
          setError('')
          void onSave(result.data)
            .then(() => {
              setAgent(result.data)
              setEnvironment(formatAgentEnvironment(result.data.env))
              onClose()
            })
            .catch((cause: unknown) => setError(errorText(cause)))
            .finally(() => {
              pending.current = false
              setBusy(false)
            })
        }}
      >
        <div
          data-agent-editor-scroll={!inline || undefined}
          className={
            inline ? 'studio-agents-detail-body' : '-mx-1 min-h-0 flex-1 overflow-y-auto px-1 pb-5'
          }
        >
          {topContent}
          <fieldset
            disabled={busy || !connected}
            className={inline ? 'min-w-0 divide-y divide-border-hairline' : 'min-w-0 space-y-5'}
          >
            <div className={inline ? 'divide-y divide-border-hairline' : 'space-y-5'}>
              {creating && step === 0 && (
                <section className="space-y-4">
                  <div>
                    <h3 className="text-sm font-semibold">{uiText('Choose a provider')}</h3>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Start with your provider’s normal installation and login.
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {availableProviders
                      .filter((id) => id !== 'acp')
                      .map((id) => (
                        <Button
                          key={id}
                          type="button"
                          variant="outline"
                          className={`h-auto min-h-10 justify-start gap-2 whitespace-normal p-3 text-left ${agent.provider === id ? 'studio-nav-selected' : 'border-border-hairline bg-surface-l2'}`}
                          aria-pressed={agent.provider === id}
                          onClick={() => setAgent(changeAgentProvider(agent, id))}
                        >
                          <AgentAvatar provider={id} className="size-5" />
                          <span>{providerDisplayName(id)}</span>
                          {agent.provider === id && <Check className="ml-auto size-3.5" />}
                        </Button>
                      ))}
                  </div>
                  <Disclosure title={<> More agents from the ACP registry </>}>
                    <div className="mt-3">
                      <AcpRegistry agent={changeAgentProvider(agent, 'acp')} onChange={setAgent} />
                    </div>
                  </Disclosure>
                </section>
              )}
              {(step === 1 || !creating) && (
                <section className={inline ? 'divide-y divide-border-hairline' : 'space-y-4'}>
                  {!creating && !inline && (
                    <h3 className="text-sm font-semibold">{uiText('Profile')}</h3>
                  )}
                  <div className={inline ? 'px-5 py-3' : undefined}>
                    <FormField layout="settings" label={uiText('Name')}>
                      <Input
                        aria-label={uiText('Name')}
                        required
                        value={agent.name}
                        placeholder="Give this profile a name"
                        onChange={(event) => setAgent({ ...agent, name: event.target.value })}
                      />
                    </FormField>
                  </div>
                  {!creating && !fixedProvider && (
                    <div className={inline ? 'px-5 py-3' : undefined}>
                      <FormField layout="settings" label={uiText('Provider')}>
                        <Select
                          value={agent.provider}
                          onValueChange={(value) =>
                            setAgent(
                              changeAgentProvider(
                                agent,
                                decode(agentSchema.fields.provider, value),
                              ),
                            )
                          }
                        >
                          <SelectTrigger aria-label={uiText('Provider')}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {availableProviders.map((id) => (
                              <SelectItem key={id} value={id}>
                                {providerDisplayName(id)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FormField>
                    </div>
                  )}
                  <div className={inline ? 'px-5 py-3' : undefined}>
                    <Disclosure open={creating ? true : undefined} title={<> Profile icon </>}>
                      <div
                        role="group"
                        aria-label="Agent icon"
                        className="mt-3 flex flex-wrap gap-1.5"
                      >
                        {Object.entries(agentIconChoices).map(([id, { label, icon: Icon }]) => (
                          <label key={id} title={label} className="cursor-pointer">
                            <input
                              type="radio"
                              name="agent-icon"
                              value={id}
                              aria-label={label}
                              checked={(agent.icon ?? 'bot') === id}
                              onChange={() =>
                                setAgent({
                                  ...agent,
                                  icon: decode(
                                    Schema.required(agentSchema.fields.icon.schema.schema),
                                    id,
                                  ),
                                })
                              }
                              className="peer sr-only"
                            />
                            <span className="flex size-8 items-center justify-center rounded-[var(--radius-control)] border border-transparent hover:bg-control-hover peer-checked:bg-[color-mix(in_oklch,var(--ink-accent)_7%,var(--surface-selection))] peer-checked:text-foreground peer-checked:[box-shadow:inset_0_0_0_1px_color-mix(in_oklch,var(--ink-accent)_32%,transparent)] peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
                              <Icon size={15} />
                            </span>
                          </label>
                        ))}
                      </div>
                    </Disclosure>
                  </div>
                </section>
              )}
              {step === 2 && (
                <>
                  <section
                    className={
                      inline
                        ? 'divide-y divide-border-hairline'
                        : 'space-y-4 border-t border-border-hairline pt-5'
                    }
                  >
                    {agent.provider === 'acp' && (
                      <div className={inline ? 'px-5 py-3' : undefined}>
                        <AcpRegistry agent={agent} onChange={setAgent} showRegistry={false} />
                      </div>
                    )}
                    <ModelSettings
                      agent={agent}
                      onChange={setAgent}
                      defaultScope={shared ? 'global' : 'server'}
                    />
                    <div className={inline ? 'space-y-2 px-5 py-3' : 'space-y-2'}>
                      <FormField layout="settings" label={uiText('Access mode')}>
                        <Select
                          value={
                            permissionPolicyLabel(agent) === 'Custom' ? 'custom' : agent.permission
                          }
                          onValueChange={(value) => {
                            // Radix's form bridge emits an empty value while switching to Custom.
                            if (!value || value === 'custom') return
                            setAgent(
                              selectPermissionPreset(
                                agent,
                                decode(agentSchema.fields.permission, value),
                              ),
                            )
                          }}
                        >
                          <SelectTrigger
                            aria-label={uiText('Access mode')}
                            aria-describedby={accessHelpId}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {permissionPolicyLabel(agent) === 'Custom' && (
                              <SelectItem value="custom" disabled>
                                {uiText('Custom')}
                              </SelectItem>
                            )}
                            {accessModes.map((mode) => (
                              <SelectItem
                                key={mode.id}
                                value={mode.id}
                                disabled={!supportsAccess(agent.provider, mode.id)}
                              >
                                {mode.name}
                                {supportsAccess(agent.provider, mode.id) ? '' : ' · Not supported'}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FormField>
                      <p
                        id={accessHelpId}
                        className="text-xs font-normal leading-relaxed text-muted-foreground"
                      >
                        {accessModes.find((mode) => mode.id === agent.permission)?.description}
                      </p>
                    </div>
                    {(agent.provider === 'claude' || agent.provider === 'codex') && (
                      <div className={inline ? 'space-y-2 px-5 py-3' : 'space-y-2'}>
                        <FormField layout="settings" label={uiText('Cloud integrations')}>
                          <Select
                            value={
                              agent.cloudIntegrations === undefined
                                ? 'default'
                                : String(agent.cloudIntegrations)
                            }
                            onValueChange={(value) => {
                              if (!value) return
                              setAgent({
                                ...agent,
                                cloudIntegrations:
                                  value === 'default' ? undefined : value === 'true',
                              })
                            }}
                          >
                            <SelectTrigger
                              aria-label={uiText('Cloud integrations')}
                              aria-describedby={cloudHelpId}
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="default">{uiText('Provider default')}</SelectItem>
                              <SelectItem value="true">{uiText('Enabled')}</SelectItem>
                              <SelectItem value="false">{uiText('Disabled')}</SelectItem>
                            </SelectContent>
                          </Select>
                        </FormField>
                        <p
                          id={cloudHelpId}
                          className="text-xs font-normal leading-relaxed text-muted-foreground"
                        >
                          Use apps already connected to your{' '}
                          {agent.provider === 'claude' ? 'Claude' : 'ChatGPT'} account, such as
                          Google Drive or Slack. Requires account sign-in on the computer running
                          the thread. Provider restrictions and tool approvals still apply.
                        </p>
                      </div>
                    )}
                    <div className={inline ? 'px-5 py-3' : undefined}>
                      <PermissionPolicyFields
                        value={agent}
                        layout="settings"
                        supported={permissionPolicySupported}
                        disabled={busy || !connected}
                        onChange={(policy) => setAgent({ ...agent, ...policy })}
                      />
                      {!supportsAccess(agent.provider, agent.permission) && (
                        <p role="alert" className="mt-2 text-xs text-destructive">
                          Choose an access mode supported by this provider.
                        </p>
                      )}
                    </div>
                    <div className={`studio-agent-instructions ${inline ? 'px-5 py-3.5' : ''}`}>
                      <FormField layout="settings" label={uiText('Instructions')}>
                        <Textarea
                          aria-label={uiText('Instructions')}
                          rows={6}
                          className="min-h-36 font-normal leading-relaxed text-foreground"
                          value={agent.instructions}
                          placeholder="Optional. Added to every thread that uses this profile…"
                          onChange={(event) =>
                            setAgent({ ...agent, instructions: event.target.value })
                          }
                        />
                      </FormField>
                    </div>
                  </section>
                  <section className={inline ? 'px-5 py-3.5' : undefined}>
                    <Disclosure title={<> {uiText('Connection & account')} </>}>
                      <div className="mt-4 space-y-4">
                        {shared && (
                          <p className="rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                            {uiText(
                              'Shared profiles use each computer’s installation and login. Use environment-variable names for credentials. Save local paths and literal values at Computer or Project on computer.',
                            )}
                          </p>
                        )}
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          Optional. Leave blank to use the provider installed and signed in on the
                          computer that runs the thread. Paths refer to that computer.
                        </p>
                        {agent.provider === 'hermes' && (
                          <p className="text-xs text-muted-foreground">
                            Uses Hermes installed on this computer, including its memory and skills.
                            Configure its provider with <code>hermes model</code>.
                          </p>
                        )}
                        {agent.provider === 'cursor' && (
                          <p className="text-xs text-muted-foreground">
                            Use CURSOR_API_KEY on this computer or the Cursor SDK browser login.
                            Cursor desktop login is separate.
                          </p>
                        )}
                        {agent.provider !== 'cursor' && (
                          <FormField
                            layout="settings"
                            label={
                              agent.provider === 'opencode'
                                ? uiText('Server URL')
                                : 'Connection / executable'
                            }
                          >
                            <Input
                              aria-label={
                                agent.provider === 'opencode'
                                  ? uiText('Server URL')
                                  : 'Connection / executable'
                              }
                              value={agentConnectionValue(agent)}
                              placeholder={
                                agent.provider === 'opencode'
                                  ? 'Automatic local OpenCode server'
                                  : 'Use provider default'
                              }
                              onChange={(event) =>
                                setAgent(changeAgentConnection(agent, event.target.value))
                              }
                            />
                          </FormField>
                        )}
                        {agent.provider === 'opencode' && !agent.endpoint.trim() && (
                          <FormField layout="settings" label="OpenCode executable path (optional)">
                            <Input
                              value={agent.executablePath ?? ''}
                              placeholder="opencode"
                              onChange={(event) =>
                                setAgent({ ...agent, executablePath: event.target.value })
                              }
                            />
                          </FormField>
                        )}
                        {(['codex', 'claude', 'vibe', 'hermes', 'copilot'] as const).some(
                          (provider) => provider === agent.provider,
                        ) && (
                          <FormField
                            layout="settings"
                            label={`Config directory (${
                              agent.provider === 'vibe'
                                ? 'VIBE_HOME'
                                : agent.provider === 'hermes'
                                  ? 'HERMES_HOME'
                                  : agent.provider === 'copilot'
                                    ? 'COPILOT_HOME'
                                    : agent.provider === 'codex'
                                      ? 'CODEX_HOME'
                                      : 'CLAUDE_CONFIG_DIR'
                            })`}
                          >
                            <Input
                              value={agent.configDirectory ?? ''}
                              placeholder={uiText('Provider default')}
                              onChange={(event) =>
                                setAgent({ ...agent, configDirectory: event.target.value })
                              }
                            />
                          </FormField>
                        )}
                        {agent.provider !== 'cursor' &&
                          (agent.provider !== 'opencode' || !agent.endpoint.trim()) && (
                            <FormField
                              layout="settings"
                              label="Executable arguments (one per line)"
                            >
                              <Textarea
                                value={(agent.args ?? []).join('\n')}
                                onChange={(event) =>
                                  setAgent({
                                    ...agent,
                                    args: event.target.value
                                      .split('\n')
                                      .filter((line) => line.trim()),
                                  })
                                }
                              />
                            </FormField>
                          )}
                        <FormField layout="settings" label="Environment variables">
                          <Textarea
                            aria-label="Environment variables"
                            value={environment}
                            onChange={(event) => setEnvironment(event.target.value)}
                            placeholder="EXAMPLE=value"
                          />
                          <p className="font-normal leading-relaxed">
                            One NAME=value per line. Stored as readable settings, so keep secrets in
                            the computer’s own environment.
                          </p>
                          {envConflicts.duplicateKeys.length > 0 && (
                            <p role="status" className="text-xs text-status-warning">
                              Duplicate keys in environment variables (last line wins):{' '}
                              <code className="font-mono">
                                {envConflicts.duplicateKeys.join(', ')}
                              </code>
                            </p>
                          )}
                          {envConflicts.shadowedBySecrets.length > 0 && (
                            <p role="status" className="text-xs text-status-warning">
                              Overridden by secret references below:{' '}
                              <code className="font-mono">
                                {envConflicts.shadowedBySecrets.join(', ')}
                              </code>
                            </p>
                          )}
                        </FormField>
                        {secretReferencesSupported && (
                          <SecretEnvironmentEditor
                            value={agent.envSecrets}
                            onChange={(envSecrets) => setAgent({ ...agent, envSecrets })}
                            disabled={busy || !connected}
                            onRefresh={async () => {
                              await request('/api/agents/secrets/refresh', {}, responses.ok)
                            }}
                          />
                        )}
                      </div>
                    </Disclosure>
                  </section>
                </>
              )}
            </div>
          </fieldset>
          {bottomContent}
        </div>
        <div
          data-settings-sticky-actions={
            inline && (creating || dirty || busy || error) ? '' : undefined
          }
          className={`min-w-0 shrink-0 ${inline ? 'border-t border-border-hairline px-5 py-3' : 'studio-scroll-gutter-match -mx-1 -mb-1 px-1 pb-1 pt-3'} ${inline && (creating || dirty || busy || error) ? 'studio-settings-sticky-footer' : ''}`}
        >
          <fieldset
            disabled={busy || !connected}
            className="min-w-0 space-y-2.5 [&>.studio-settings-savebar]:static [&>.studio-settings-savebar]:backdrop-blur-none"
          >
            {error && (
              <p role="alert" className="break-words text-xs text-destructive">
                {error}
              </p>
            )}
            {!creating ? (
              <>
                <SettingsSaveBar
                  surface={inline ? 'embedded' : 'embedded'}
                  changes={settingsChanges(
                    {
                      ...initial,
                      env: undefined,
                      environment: formatAgentEnvironment(initial.env),
                    },
                    { ...agent, env: undefined, environment },
                  )}
                  dirty={dirty}
                  saving={busy}
                  disabled={
                    !connected ||
                    !!permissionPolicyUIIssue(agent, permissionPolicySupported) ||
                    !supportsAccess(agent.provider, agent.permission)
                  }
                  description={`${profileLabel} · ${computerName}. Applies to new turns.`}
                  onDiscard={discard}
                  onSave={() => form.current?.requestSubmit()}
                />
                {onDuplicate && (
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={busy || !connected}
                      onClick={() => onDuplicate(agent)}
                    >
                      Duplicate profile
                    </Button>
                  </div>
                )}
                {notice && !dirty && !busy && (
                  <p role="status" className="text-xs text-muted-foreground">
                    {notice}
                  </p>
                )}
              </>
            ) : (
              <div className="flex flex-wrap items-center justify-end gap-3 border-t pt-4">
                <div className="flex gap-2">
                  {step > 0 && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setError('')
                        setStep(step - 1)
                      }}
                    >
                      {uiText('Back')}
                    </Button>
                  )}
                  <Button
                    type="submit"
                    disabled={
                      busy ||
                      !connected ||
                      (step === 2 &&
                        (!!permissionPolicyUIIssue(agent, permissionPolicySupported) ||
                          !supportsAccess(agent.provider, agent.permission)))
                    }
                  >
                    {busy ? uiText('Saving…') : step < 2 ? uiText('Next') : 'Add agent profile'}
                  </Button>
                </div>
              </div>
            )}
          </fieldset>
        </div>
      </form>
    </EditorShell>
  )
}

function EditorShell({
  inline,
  busy,
  creating,
  computerName,
  onClose,
  children,
}: {
  inline: boolean
  busy: boolean
  creating: boolean
  computerName: string
  onClose: () => void
  children: ReactNode
}) {
  // Let the existing profile pane bound inline sticky actions, including on narrow screens.
  if (inline) return <div className="contents">{children}</div>
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent className="studio-agent-editor flex max-h-[90dvh] max-w-2xl flex-col overflow-hidden p-6">
        <DialogHeader>
          <DialogTitle>{creating ? 'Add agent profile' : 'Edit agent profile'}</DialogTitle>
          <DialogDescription>
            Stored at {computerName} and inherited by more specific settings levels.{' '}
            {creating ? 'Add the profile to save these settings.' : 'Save changes to apply edits.'}
          </DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  )
}
