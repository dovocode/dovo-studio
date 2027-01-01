import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState, useSyncExternalStore, type ReactNode } from 'react'
import type {
  HostUserProfile,
  LocalNeuralTtsConfig,
  ManagedHookEntry,
  OrchestratorPreset,
  OtlpExportConfig,
  PluginSourcePolicy,
  SidecarConfig,
  SidecarStatus,
} from '@dovo/protocol'
import { Button, Checkbox, FormField, Input, Textarea } from '@dovo/studio-ui'
import type { HostSetting, HostSettingSave } from './host-setting'

const panelClass =
  'divide-y divide-border-hairline overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2 text-xs'

/** Only the edited fields. The computer keeps its own value for a field that is left out. */
export type HostProfileChange = Partial<Pick<HostUserProfile, 'aboutMe' | 'globalAgentRules'>>
export type SupervisedSidecar = { config: SidecarConfig; status: SidecarStatus }
export type HostHookSummary = { hooks: readonly ManagedHookEntry[]; policy: PluginSourcePolicy }

/** Mounts an editor only after its saved value loads. */
function LoadedSetting<T, Change>({
  setting,
  connected,
  name,
  children,
}: {
  setting: HostSetting<T, Change>
  connected: boolean
  name: string
  children: (value: T, save: HostSettingSave) => ReactNode
}) {
  const uiText = useInterfaceText()
  const state = useSyncExternalStore(setting.subscribe, setting.getState, setting.getState)
  if (state.status === 'loaded') return children(state.value, state.save)
  if (!connected)
    return (
      <p role="status" className="px-3.5 py-2.5 text-muted-foreground">
        {uiText('Offline · Reconnect this computer to load {value0}.', { value0: name })}
      </p>
    )
  if (state.status === 'loading')
    return (
      <p role="status" className="px-3.5 py-2.5 text-muted-foreground">
        {uiText('Loading {value0}…', { value0: name })}
      </p>
    )
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
      <p role="alert" className="min-w-0 break-words text-destructive">
        {uiText('Could not load {value0}: {value1}', { value0: name, value1: state.error })}
      </p>
      <Button type="button" size="sm" variant="outline" onClick={() => void setting.load()}>
        {uiText('Retry')}
      </Button>
    </div>
  )
}

function SaveResult({ save, unsaved = false }: { save: HostSettingSave; unsaved?: boolean }) {
  const uiText = useInterfaceText()
  if (save.status === 'failed')
    return (
      <p role="alert" className="min-w-0 break-words text-destructive">
        {uiText('Not saved: {value0}', { value0: save.error })}
      </p>
    )
  if (save.status === 'saved' && !unsaved)
    return (
      <p role="status" className="text-muted-foreground">
        {uiText('Saved.')}
      </p>
    )
  return null
}

function SaveRow({
  label,
  save,
  unsaved,
  connected,
  onSave,
}: {
  label: string
  save: HostSettingSave
  unsaved: boolean
  connected: boolean
  onSave: () => void
}) {
  const uiText = useInterfaceText()
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <SaveResult save={save} unsaved={unsaved} />
      <Button
        type="button"
        size="sm"
        disabled={!connected || !unsaved}
        loading={save.status === 'saving'}
        onClick={onSave}
      >
        {save.status === 'failed' ? uiText('Retry save') : label}
      </Button>
    </div>
  )
}

/** #32: Planner + Executor Pairing. One thread plans with one model and executes with another. */
export function OrchestratorDualModelPanel({
  setting,
  connected,
}: {
  setting: HostSetting<OrchestratorPreset>
  connected: boolean
}) {
  const uiText = useInterfaceText()
  return (
    <section aria-label={uiText('Planner + Executor Pairing')} className={panelClass}>
      <LoadedSetting setting={setting} connected={connected} name={uiText('model pairing')}>
        {(preset, save) => (
          <OrchestratorForm
            preset={preset}
            save={save}
            connected={connected}
            onSave={(next) => void setting.save(next)}
          />
        )}
      </LoadedSetting>
    </section>
  )
}

function OrchestratorForm({
  preset,
  save,
  connected,
  onSave,
}: {
  preset: OrchestratorPreset
  save: HostSettingSave
  connected: boolean
  onSave: (next: OrchestratorPreset) => void
}) {
  const uiText = useInterfaceText()
  const [draft, setDraft] = useState(preset)
  const unsaved =
    draft.enabled !== preset.enabled ||
    draft.planner.model !== preset.planner.model ||
    draft.executor.model !== preset.executor.model
  return (
    <>
      <label className="flex items-center justify-between gap-3 px-3.5 py-2.5">
        <span className="min-w-0">
          <span className="block font-medium text-foreground">
            {uiText('Planner + Executor Pairing')}
          </span>
          <span className="mt-0.5 block text-muted-foreground">
            {uiText(
              'One model plans and a faster model executes inside the same thread. To supervise several threads, use Orchestrator in Bot Home.',
            )}
          </span>
        </span>
        <Checkbox
          aria-label={uiText('Planner + Executor Pairing')}
          checked={draft.enabled}
          onCheckedChange={(checked) => setDraft({ ...draft, enabled: Boolean(checked) })}
        />
      </label>
      <div className="space-y-2.5 px-3.5 py-2.5">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <FormField label={uiText('Planner model')}>
            <Input
              value={draft.planner.model}
              onChange={(event) =>
                setDraft({ ...draft, planner: { ...draft.planner, model: event.target.value } })
              }
              className="h-8 text-xs"
            />
          </FormField>
          <FormField label={uiText('Fast or local executor model')}>
            <Input
              value={draft.executor.model}
              onChange={(event) =>
                setDraft({ ...draft, executor: { ...draft.executor, model: event.target.value } })
              }
              className="h-8 text-xs"
            />
          </FormField>
        </div>
        <SaveRow
          label={uiText('Save pairing')}
          save={save}
          unsaved={unsaved}
          connected={connected}
          onSave={() => onSave(draft)}
        />
      </div>
    </>
  )
}

/** #40: Trust-gated declarative Supervised Sidecars panel. */
export function SupervisedSidecarsPanel({
  setting,
  connected,
}: {
  setting: HostSetting<readonly SupervisedSidecar[], SidecarConfig>
  connected: boolean
}) {
  const uiText = useInterfaceText()
  return (
    <section aria-label={uiText('Supervised sidecars')} className={panelClass}>
      <LoadedSetting setting={setting} connected={connected} name={uiText('supervised sidecars')}>
        {(sidecars, save) => (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
              <span className="font-medium text-foreground">
                {uiText('Supervised sidecars ({value0})', { value0: sidecars.length })}
              </span>
              <SaveResult save={save} />
            </div>
            {sidecars.map(({ config, status }) => (
              <div
                key={config.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2"
              >
                <div className="min-w-0">
                  <div className="font-medium text-foreground">{config.displayName}</div>
                  <div className="truncate font-mono text-micro text-muted-foreground">
                    {config.command} · {config.restartPolicy} · {status.state}
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant={config.enabled ? 'secondary' : 'outline'}
                  disabled={!connected || save.status === 'saving'}
                  onClick={() =>
                    void setting.save({ ...config, trusted: true, enabled: !config.enabled })
                  }
                >
                  {config.enabled ? uiText('Disable') : uiText('Trust & Enable')}
                </Button>
              </div>
            ))}
          </>
        )}
      </LoadedSetting>
    </section>
  )
}

/** #41: "About me" and the rules every agent on this computer receives. */
export function HostProfilePanel({
  setting,
  connected,
}: {
  setting: HostSetting<HostUserProfile, HostProfileChange>
  connected: boolean
}) {
  const uiText = useInterfaceText()
  return (
    <section aria-label={uiText('Host profile and global rules')} className={panelClass}>
      <div className="px-3.5 py-2.5 font-medium text-foreground">
        {uiText('Host "About me" & global agent rules')}
      </div>
      <LoadedSetting setting={setting} connected={connected} name={uiText('the host profile')}>
        {(profile, save) => (
          <HostProfileForm
            profile={profile}
            save={save}
            connected={connected}
            onSave={(next) => void setting.save(next)}
          />
        )}
      </LoadedSetting>
    </section>
  )
}

function HostProfileForm({
  profile,
  save,
  connected,
  onSave,
}: {
  profile: HostUserProfile
  save: HostSettingSave
  connected: boolean
  onSave: (next: HostProfileChange) => void
}) {
  const uiText = useInterfaceText()
  const [edits, setEdits] = useState<HostProfileChange>({})
  const unsaved = unsavedProfileFields(edits, profile)
  const edit = (change: HostProfileChange) => setEdits({ ...unsaved, ...change })
  return (
    <div className="space-y-2.5 px-3.5 py-2.5">
      <FormField label={uiText('About me')}>
        <Textarea
          rows={2}
          value={unsaved.aboutMe ?? profile.aboutMe}
          maxLength={4000}
          onChange={(event) => edit({ aboutMe: event.target.value })}
          placeholder={uiText('Short background shared across all agents on this computer…')}
          className="text-xs"
        />
      </FormField>
      <FormField label={uiText('Global agent rules')}>
        <Textarea
          rows={4}
          value={unsaved.globalAgentRules ?? profile.globalAgentRules}
          maxLength={8000}
          onChange={(event) => edit({ globalAgentRules: event.target.value })}
          placeholder={uiText('Global preferences & constraints…')}
          className="text-xs"
        />
      </FormField>
      <SaveRow
        label={uiText('Save host profile')}
        save={save}
        unsaved={Object.keys(unsaved).length > 0}
        connected={connected}
        onSave={() => {
          setEdits(unsaved)
          onSave(unsaved)
        }}
      />
    </div>
  )
}

/** Drops fields that match the computer, so an old saved edit never hides a newer value. */
function unsavedProfileFields(edits: HostProfileChange, saved: HostUserProfile): HostProfileChange {
  const { aboutMe = saved.aboutMe, globalAgentRules = saved.globalAgentRules } = edits
  return {
    ...(aboutMe !== saved.aboutMe && { aboutMe }),
    ...(globalAgentRules !== saved.globalAgentRules && { globalAgentRules }),
  }
}

/** #43/#44: Local voice engine and the audit trail export. */
export function VoiceAndAuditPanel({
  setting,
  connected,
  auditExport,
}: {
  setting: HostSetting<LocalNeuralTtsConfig>
  connected: boolean
  auditExport: ReactNode
}) {
  const uiText = useInterfaceText()
  return (
    <section aria-label={uiText('Local neural TTS and audit export')} className={panelClass}>
      <LoadedSetting setting={setting} connected={connected} name={uiText('the voice engine')}>
        {(tts, save) => (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
            <div
              role="group"
              aria-label={uiText('Voice engine')}
              className="flex flex-wrap items-center gap-1.5"
            >
              <span className="font-medium text-foreground">{uiText('Voice engine')}</span>
              {(['system', 'supertonic-local', 'onnx-local'] as const).map((engine) => (
                <Button
                  key={engine}
                  type="button"
                  size="sm"
                  variant={tts.engine === engine ? 'secondary' : 'outline'}
                  aria-pressed={tts.engine === engine}
                  disabled={!connected || save.status === 'saving'}
                  onClick={() => void setting.save({ ...tts, engine })}
                >
                  {engine}
                </Button>
              ))}
            </div>
            <SaveResult save={save} />
          </div>
        )}
      </LoadedSetting>
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
        {auditExport}
      </div>
    </section>
  )
}

/** #58: Opt-in export of traces to an OpenTelemetry collector. */
export function OtlpExportPanel({
  setting,
  connected,
}: {
  setting: HostSetting<OtlpExportConfig>
  connected: boolean
}) {
  const uiText = useInterfaceText()
  return (
    <section aria-label={uiText('Local OpenTelemetry export')} className={panelClass}>
      <LoadedSetting
        setting={setting}
        connected={connected}
        name={uiText('OpenTelemetry settings')}
      >
        {(config, save) => (
          <OtlpExportForm
            config={config}
            save={save}
            connected={connected}
            onSave={(next) => void setting.save(next)}
          />
        )}
      </LoadedSetting>
    </section>
  )
}

function OtlpExportForm({
  config,
  save,
  connected,
  onSave,
}: {
  config: OtlpExportConfig
  save: HostSettingSave
  connected: boolean
  onSave: (next: OtlpExportConfig) => void
}) {
  const uiText = useInterfaceText()
  const [enabled, setEnabled] = useState(config.enabled)
  const [endpointUrl, setEndpointUrl] = useState(config.endpointUrl)
  return (
    <>
      <label className="flex items-center justify-between gap-3 px-3.5 py-2.5">
        <span className="font-medium text-foreground">
          {uiText('Local OpenTelemetry (OTLP/HTTP) · source: {value0}', { value0: config.source })}
        </span>
        <Checkbox checked={enabled} onCheckedChange={(checked) => setEnabled(Boolean(checked))} />
      </label>
      <div className="space-y-2.5 px-3.5 py-2.5">
        <FormField label={uiText('OTLP collector URL')}>
          <Input
            type="url"
            value={endpointUrl}
            onChange={(event) => setEndpointUrl(event.target.value)}
            placeholder="http://127.0.0.1:4318"
            className="h-8 font-mono text-xs"
          />
        </FormField>
        <SaveRow
          label={uiText('Save OTLP settings')}
          save={save}
          unsaved={enabled !== config.enabled || endpointUrl !== config.endpointUrl}
          connected={connected}
          onSave={() => onSave({ ...config, enabled, endpointUrl, source: 'settings' })}
        />
      </div>
    </>
  )
}

/** #50/#52: How many lifecycle hooks and plugin source rules apply on this computer. */
export function HookSummaryPanel({
  setting,
  connected,
}: {
  setting: HostSetting<HostHookSummary, never>
  connected: boolean
}) {
  const uiText = useInterfaceText()
  return (
    <section aria-label={uiText('Managed hooks and plugin rules')} className={panelClass}>
      <LoadedSetting
        setting={setting}
        connected={connected}
        name={uiText('hooks and plugin rules')}
      >
        {({ hooks, policy }) => (
          <p className="px-3.5 py-2.5 text-muted-foreground">
            {uiText('{value0} managed hooks · {value1} allowed / {value2} denied plugin rules', {
              value0: hooks.length,
              value1: policy.allow.length,
              value2: policy.deny.length,
            })}
          </p>
        )}
      </LoadedSetting>
    </section>
  )
}
