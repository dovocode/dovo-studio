import { useRef } from 'react'
import { useConfirmation } from '@dovo/studio-core'
import * as Popover from '@radix-ui/react-popover'
import { useOptionalSettingsTarget, useWorkspace } from '@dovo/studio-core'
import { useApplicationState } from '@dovo/studio-core/state'
import {
  scopedSettingsResultSchema,
  settingBaseLabel,
  settingLayers,
  settingOverrides,
  settingValueLabel,
  settingValueDescription,
  settingValuePreview,
  settingSourceName,
  settingInheritanceIsCurrent,
  runtimeComputerName,
  type SettingSourceSetting,
  type SettingOverride,
} from '@dovo/protocol'
import {
  CornerDownRight,
  SlidersHorizontal,
  Undo2,
  Layers,
  Check,
  ArrowUpRight,
} from 'lucide-react'
import { settingsScopeLabels, type SettingsScope } from '@dovo/protocol'
import { Button } from './components/ui/button'

export type SettingOrigin = {
  source: SettingsScope | 'built-in' | 'computer-default'
  overridden: boolean
}
const popoverClassName =
  'studio-menu-surface z-50 max-h-[min(480px,70vh)] w-80 max-w-[calc(100vw-24px)] overflow-y-auto rounded-2xl border bg-[var(--studio-floating-fill)] p-3 text-popover-foreground'
const overrideName = (entry: SettingOverride) =>
  [entry.project, entry.computer].filter(Boolean).join(' on ')

export function SettingSource({
  origin,
  onReset,
  label,
  disabled = false,
  setting,
}: {
  origin: SettingOrigin
  setting?: SettingSourceSetting
  onReset?: () => void
  label: string
  disabled?: boolean
}) {
  const { runtimes, activeRuntimeId, snapshot, connected, request, readRuntime, refreshRuntime } =
    useWorkspace()
  const settingsTarget = useOptionalSettingsTarget()
  const [resetState, setResetState] = useApplicationState<{ busy: boolean; message: string }>({
    busy: false,
    message: '',
  })
  const computers = runtimes.map((entry) => ({
    id: entry.profile.id,
    name: runtimeComputerName(entry),
  }))
  const computer = runtimes.find((entry) => entry.profile.id === activeRuntimeId)
  const name = settingSourceName(origin.source, {
    project: setting?.repository?.name,
    computer: computer ? runtimeComputerName(computer) : undefined,
  })
  const sourceCurrent =
    !setting ||
    origin.overridden ||
    settingInheritanceIsCurrent(snapshot?.defaults, setting, origin.source)
  const inheritedLabel = setting
    ? settingValueDescription(setting.field, setting.inheritedValue, computers)
    : undefined
  const valueLabel = setting
    ? settingValueDescription(
        setting.field,
        setting.value === undefined ? setting.inheritedValue : setting.value,
        computers,
      )
    : undefined
  const resetLabel = inheritedLabel
    ? `Use inherited value: ${settingValuePreview(inheritedLabel)}`
    : 'Use inherited value'
  const sourceLabel = origin.overridden
    ? `Set here · ${name}`
    : sourceCurrent
      ? `Inherited from ${name}`
      : 'Inherited · source snapshot outdated'
  const Icon = origin.overridden ? SlidersHorizontal : CornerDownRight
  // Origin-only badges render outside the settings pages; only field badges read the fleet.
  const sources = setting
    ? runtimes.map((entry) => ({
        profile: entry.profile,
        name: runtimeComputerName(entry),
        connected: entry.profile.id === activeRuntimeId ? connected : entry.connected,
        snapshot: entry.profile.id === activeRuntimeId ? snapshot : entry.snapshot,
      }))
    : []
  const overrides = setting
    ? settingOverrides(sources, setting.field, {
        scope: setting.scope,
        repository: setting.repository,
        environmentId:
          setting.scope === 'environment' || setting.scope === 'environment-project'
            ? (activeRuntimeId ?? undefined)
            : undefined,
      })
    : []
  const confirm = useConfirmation(JSON.stringify([setting, overrides, disabled, resetState.busy]))
  const confirming = useRef(false)
  async function resetOverrides() {
    if (!setting || confirming.current) return
    confirming.current = true
    let accepted: boolean
    try {
      accepted = await confirm({
        title: 'Reset later overrides?',
        description: `Remove the ${label.toLowerCase()} override at ${overrides.length} later ${overrides.length === 1 ? 'level' : 'levels'}? They inherit the earlier value again.`,
        confirmLabel: 'Reset overrides',
        destructive: true,
      })
    } finally {
      confirming.current = false
    }
    if (!accepted) return
    setResetState({ busy: true, message: '' })
    const failures: string[] = []
    let done = 0
    for (const entry of overrides) {
      const source = sources.find((candidate) => candidate.profile.id === entry.environmentId)
      const where = `${settingsScopeLabels[entry.scope]} · ${overrideName(entry)}`
      if (!source?.connected) {
        failures.push(`${where}: ${source?.name ?? 'computer'} is offline`)
        continue
      }
      const call = (path: string, input: unknown) =>
        source.profile.id === activeRuntimeId
          ? request(path, input, scopedSettingsResultSchema)
          : readRuntime(source.profile, path, input, scopedSettingsResultSchema, 'POST')
      try {
        const scoped = { scope: entry.scope, repositoryId: entry.repositoryId }
        const current = await call('/api/agents/settings/read', scoped)
        const kept = Object.fromEntries(
          Object.entries(current.value[setting.field.group] ?? {}).filter(
            ([key]) => key !== setting.field.key,
          ),
        )
        await call('/api/agents/settings/save', {
          ...scoped,
          projectKey: current.projectKey,
          before: current.value,
          after: { ...current.value, [setting.field.group]: kept },
        })
        done++
        if (typeof refreshRuntime === 'function')
          await Promise.resolve(refreshRuntime(source.profile)).catch(() => undefined)
      } catch (error) {
        failures.push(`${where}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    setResetState({
      busy: false,
      message: [done ? `Reset ${done} ${done === 1 ? 'override' : 'overrides'}.` : '', ...failures]
        .filter(Boolean)
        .join(' '),
    })
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 text-xs">
      {!setting && (
        <span role="img" title={sourceLabel} aria-label={sourceLabel}>
          <Icon className="size-3.5" aria-hidden="true" />
        </span>
      )}
      {setting && (
        <Popover.Root>
          <Popover.Trigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={`size-6 shrink-0 rounded-md p-0 ${
                origin.overridden
                  ? 'border border-ink-accent/30 bg-surface-selection text-ink-accent hover:bg-surface-selection'
                  : 'text-muted-foreground/80 hover:text-foreground'
              }`}
              title={sourceLabel}
              aria-label={`View inheritance for ${label.toLowerCase()}`}
            >
              <Icon className="size-3.5" aria-hidden="true" />
            </Button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              sideOffset={6}
              align="start"
              className={popoverClassName}
              onInteractOutside={(event) => {
                if (confirming.current) event.preventDefault()
              }}
            >
              <p className="mb-1 text-xs font-semibold">{label} · inheritance</p>
              <p className="mb-1 break-words text-xs [overflow-wrap:anywhere]">{sourceLabel}</p>
              <p className="mb-3 break-words text-xs font-medium [overflow-wrap:anywhere]">
                At this level: {valueLabel && settingValuePreview(valueLabel)}
              </p>
              <p className="mb-3 text-xs text-muted-foreground">
                Project overrides Computer; Project on computer wins over both. The check marks the
                effective value for each computer, including later overrides.
              </p>
              {!sourceCurrent && (
                <p className="mb-3 text-xs text-status-warning">
                  The value above comes from the latest settings read. Source details below use
                  saved snapshots.
                </p>
              )}
              <p className="mb-3 break-words text-xs [overflow-wrap:anywhere]">
                Use inherited value: {inheritedLabel}
              </p>
              {origin.overridden && onReset && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-auto min-h-7 min-w-0 max-w-full whitespace-normal text-xs [overflow-wrap:anywhere]"
                  disabled={disabled}
                  onClick={onReset}
                >
                  {resetLabel}
                </Button>
              )}
              {runtimes.map((entry) => {
                const active = entry.profile.id === activeRuntimeId
                const state = active ? snapshot : entry.snapshot
                const repository = active
                  ? setting.repository
                  : setting.repository?.gitIdentity
                    ? state?.workspace.repositories.find(
                        (repo) =>
                          !repo.kind && repo.gitIdentity === setting.repository?.gitIdentity,
                      )
                    : undefined
                if (setting.repository && !repository && state) return null
                const online = active ? connected : entry.connected
                const rows = settingLayers(
                  state?.defaults,
                  repository,
                  setting.field,
                  active ? { scope: setting.scope, value: setting.value } : undefined,
                )
                return (
                  <section key={entry.profile.id} className="mb-3 last:mb-0">
                    <p className="mb-1 text-xs font-medium">
                      {runtimeComputerName(entry)}
                      {active ? ' · editing' : ''}
                      {!online ? ' · offline, saved snapshot' : ''}
                    </p>
                    {!state ? (
                      <p className="text-xs text-muted-foreground">No snapshot available</p>
                    ) : (
                      <>
                        {rows.map((row) => (
                          <div
                            key={row.scope}
                            className={`ml-1 flex items-start gap-2 rounded border-l border-border/60 px-2 py-1.5 text-xs ${row.effective ? 'bg-primary/10 text-foreground' : 'text-muted-foreground'}`}
                          >
                            <span className="mt-0.5 w-3 shrink-0">
                              {row.effective && (
                                <Check
                                  aria-label="Effective value"
                                  className="size-3 text-primary"
                                />
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="break-words [overflow-wrap:anywhere]">
                                {row.value === undefined
                                  ? 'Inherit'
                                  : settingValueDescription(setting.field, row.value, computers)}
                              </p>
                              <p className="text-[11px] text-muted-foreground">
                                {settingSourceName(row.scope, {
                                  project: repository?.name,
                                  computer: runtimeComputerName(entry),
                                })}
                                {row.effective ? ' · effective' : ''}
                                {active && row.scope === setting.scope ? ' · current draft' : ''}
                              </p>
                            </div>
                          </div>
                        ))}
                        <p className="px-2 text-xs text-muted-foreground">
                          {!rows.some((row) => row.effective) ? '✓ ' : ''}
                          {settingBaseLabel(setting.field)}
                        </p>
                      </>
                    )}
                  </section>
                )
              })}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
      {setting && overrides.length > 0 && (
        <Popover.Root>
          <Popover.Trigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="size-7 shrink-0 p-0 text-status-warning"
              title={`${overrides.length} ${overrides.length === 1 ? 'override keeps its own value' : 'overrides keep their own values'}`}
              aria-label={`${label}: overridden at ${overrides.length} later ${overrides.length === 1 ? 'level' : 'levels'}`}
            >
              <Layers className="size-3.5" aria-hidden="true" />
            </Button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              sideOffset={6}
              align="start"
              className={popoverClassName}
              onInteractOutside={(event) => {
                if (confirming.current) event.preventDefault()
              }}
            >
              <p className="mb-1 text-xs font-semibold">{label} · later levels</p>
              <p className="mb-3 text-[11px] leading-relaxed text-muted-foreground">
                These levels keep their own value when {settingsScopeLabels[setting.scope]} changes.
                Open one to edit it, or reset them all to inherit again.
              </p>
              {overrides.map((entry) => (
                <div
                  key={`${entry.scope}:${entry.environmentId}:${entry.repositoryId ?? ''}`}
                  className="flex items-center gap-2 rounded px-2 py-1 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <p className="break-words [overflow-wrap:anywhere]">
                      {settingValueLabel(entry.value)}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {settingsScopeLabels[entry.scope]} · {overrideName(entry)}
                    </p>
                  </div>
                  {settingsTarget && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 shrink-0 px-1.5 text-[11px]"
                      aria-label={`Open ${settingsScopeLabels[entry.scope]} settings for ${overrideName(entry)}`}
                      onClick={() => settingsTarget.setTarget(entry.target)}
                    >
                      Open <ArrowUpRight className="size-3" />
                    </Button>
                  )}
                </div>
              ))}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={disabled || resetState.busy}
                  aria-label={`Reset all later ${label.toLowerCase()} overrides`}
                  onClick={() => void resetOverrides()}
                >
                  <Undo2 className="size-3" />
                  {resetState.busy ? 'Resetting…' : 'Reset all'}
                </Button>
                {resetState.message && (
                  <p role="status" className="text-[11px] text-muted-foreground">
                    {resetState.message}
                  </p>
                )}
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
      {setting && overrides.length === 0 && resetState.message && (
        <p role="status" className="text-[11px] text-muted-foreground">
          {resetState.message}
        </p>
      )}
      {origin.overridden && onReset && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="size-6 shrink-0 rounded-md p-0 text-muted-foreground/80 hover:text-foreground"
          disabled={disabled}
          title={inheritedLabel}
          aria-label={`Use inherited ${label.toLowerCase()}: ${inheritedLabel}`}
          onClick={onReset}
        >
          <Undo2 className="size-3.5" aria-hidden="true" />
        </Button>
      )}
    </div>
  )
}
