import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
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
import { Button, Checkbox, Input } from '@dovo/studio-ui'

const panelClass =
  'divide-y divide-border-hairline overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2 text-xs'

/** #32: Planner + Executor Pairing. One thread plans with one model and executes with another. */
export function OrchestratorDualModelPanel({
  supported,
  preset,
  onSave,
}: {
  supported: boolean
  preset: OrchestratorPreset
  onSave: (next: OrchestratorPreset) => void
}) {
  const uiText = useInterfaceText()
  const [draft, setDraft] = useState(preset)
  if (!supported) return null
  return (
    <section aria-label={uiText('Planner + Executor Pairing')} className={panelClass}>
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
          <Input
            aria-label={uiText('Planner model')}
            value={draft.planner.model}
            onChange={(e) =>
              setDraft({ ...draft, planner: { ...draft.planner, model: e.target.value } })
            }
            placeholder={uiText('Planner model')}
            className="h-8 text-xs"
          />
          <Input
            aria-label={uiText('Executor model')}
            value={draft.executor.model}
            onChange={(e) =>
              setDraft({ ...draft, executor: { ...draft.executor, model: e.target.value } })
            }
            placeholder={uiText('Fast or local executor model')}
            className="h-8 text-xs"
          />
        </div>
        <div className="flex justify-end">
          <Button type="button" size="sm" onClick={() => onSave(draft)}>
            {uiText('Save pairing')}
          </Button>
        </div>
      </div>
    </section>
  )
}

/** #40: Trust-gated declarative Supervised Sidecars panel. */
export function SupervisedSidecarsPanel({
  supported,
  sidecars,
  onToggle,
}: {
  supported: boolean
  sidecars: readonly { config: SidecarConfig; status: SidecarStatus }[]
  onToggle: (config: SidecarConfig) => void
}) {
  const uiText = useInterfaceText()

  if (!supported) return null
  return (
    <section aria-label="Supervised sidecars" className={panelClass}>
      <div className="px-3.5 py-2.5 font-medium text-foreground">
        Supervised Sidecars ({sidecars.length})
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
            onClick={() => onToggle({ ...config, trusted: true, enabled: !config.enabled })}
          >
            {config.enabled ? uiText('Disable') : 'Trust & Enable'}
          </Button>
        </div>
      ))}
    </section>
  )
}

/** #41/#43/#44/#50/#52/#58: Host "About me" & global rules, Local TTS, Hooks, Plugin Policy, and Local OTLP panel. */
export function HostProfileAndObservabilityPanel({
  profile,
  tts,
  otlp,
  hooks,
  pluginPolicy,
  onSaveProfile,
  onSaveTts,
  onSaveOtlp,
  onExportAuditCsv,
}: {
  profile: HostUserProfile
  tts: LocalNeuralTtsConfig
  otlp: OtlpExportConfig
  hooks: readonly ManagedHookEntry[]
  pluginPolicy: PluginSourcePolicy
  onSaveProfile: (next: { aboutMe: string; globalAgentRules: string }) => void
  onSaveTts: (next: LocalNeuralTtsConfig) => void
  onSaveOtlp: (next: OtlpExportConfig) => void
  onExportAuditCsv: () => void
}) {
  const [aboutMe, setAboutMe] = useState(profile.aboutMe)
  const [rules, setRules] = useState(profile.globalAgentRules)
  const [otlpEndpoint, setOtlpEndpoint] = useState(otlp.endpointUrl)
  const [otlpEnabled, setOtlpEnabled] = useState(otlp.enabled)

  return (
    <div className="space-y-3 text-xs">
      <section aria-label="Host profile and global rules" className={panelClass}>
        <div className="px-3.5 py-2.5 font-medium text-foreground">
          Host "About me" &amp; global agent rules
        </div>
        <div className="space-y-2 px-3.5 py-2.5">
          <Input
            aria-label="About me"
            value={aboutMe}
            onChange={(e) => setAboutMe(e.target.value)}
            placeholder="Short background shared across all agents on this computer…"
            className="h-8 text-xs"
          />
          <Input
            aria-label="Global agent rules"
            value={rules}
            onChange={(e) => setRules(e.target.value)}
            placeholder="Global preferences & constraints…"
            className="h-8 text-xs"
          />
          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              onClick={() => onSaveProfile({ aboutMe, globalAgentRules: rules })}
            >
              Save host profile
            </Button>
          </div>
        </div>
      </section>

      <section aria-label="Local neural TTS and audit export" className={panelClass}>
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-foreground">Voice engine:</span>
            {(['system', 'supertonic-local', 'onnx-local'] as const).map((engine) => (
              <Button
                key={engine}
                type="button"
                size="sm"
                variant={tts.engine === engine ? 'secondary' : 'outline'}
                onClick={() => onSaveTts({ ...tts, engine })}
              >
                {engine}
              </Button>
            ))}
          </div>
          <Button type="button" size="sm" variant="outline" onClick={onExportAuditCsv}>
            Export audit trail CSV
          </Button>
        </div>
      </section>

      <section aria-label="Local OpenTelemetry export" className={panelClass}>
        <label className="flex items-center justify-between gap-3 px-3.5 py-2.5">
          <span className="font-medium text-foreground">
            Local OpenTelemetry (OTLP/HTTP) · source: {otlp.source}
          </span>
          <Checkbox
            checked={otlpEnabled}
            onCheckedChange={(checked) => setOtlpEnabled(Boolean(checked))}
          />
        </label>
        <div className="space-y-2 px-3.5 py-2.5">
          <Input
            aria-label="OTLP collector URL"
            value={otlpEndpoint}
            onChange={(e) => setOtlpEndpoint(e.target.value)}
            placeholder="http://127.0.0.1:4318"
            className="h-8 font-mono text-xs"
          />
          <div className="flex flex-wrap items-center justify-between gap-2 text-micro text-muted-foreground">
            <span>
              {hooks.length} managed hooks · {pluginPolicy.allow.length} allowed /{' '}
              {pluginPolicy.deny.length} denied plugin rules
            </span>
            <Button
              type="button"
              size="sm"
              onClick={() =>
                onSaveOtlp({
                  ...otlp,
                  enabled: otlpEnabled,
                  endpointUrl: otlpEndpoint,
                  source: 'settings',
                })
              }
            >
              Save OTLP settings
            </Button>
          </div>
        </div>
      </section>
    </div>
  )
}
