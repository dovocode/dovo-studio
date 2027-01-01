import { useMemo, useRef, useState } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { formatDateTime, useStudioHost, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  BOT_WAKEUP_MAX_CONSECUTIVE_FAILURES,
  botResultSchema,
  botRoutines,
  botRunStatusLabel,
  botWakeupPresets,
  botWorkInbox,
  formatBotWakeupSchedule,
  inferBotAutoWakeChecks,
  isBotWakeupSnoozed,
  previewWakeupOccurrences,
  type BotWakeup,
  type BotWakeupOutcomeKind,
  type BotWakeupQuietHours,
} from '@dovo/protocol'
import { Button, Input, Switch, Textarea } from '@dovo/studio-ui'
import { filterWakeupRecentRuns, type WakeupOutcomeFilter } from './bot-refinements'

function outcomeLabel(outcome: BotWakeupOutcomeKind): string {
  switch (outcome) {
    case 'fired':
      return 'Fired'
    case 'skipped-no-change':
      return 'Skipped · no changes (0 tokens)'
    case 'deferred-quiet-hours':
      return 'Deferred · quiet hours'
    case 'deferred-busy':
      return 'Deferred · Bot busy'
    case 'deferred-spend':
      return 'Deferred · spend limit'
    case 'failed':
      return 'Failed'
  }
}

function toDateTimeLocalValue(iso: string): string {
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** Run links use the normal automation history, with its owning computer intact. */
export function BotRoutines({ taskId }: { taskId: string }) {
  const uiText = useInterfaceText()

  const { workspace, snapshot, activeRuntimeId, runtimes, connected, request, refreshRuntime } =
    useSelectedWorkspace((store: WorkspaceContextValue) => ({
      workspace: store.workspace,
      snapshot: store.snapshot,
      activeRuntimeId: store.activeRuntimeId,
      runtimes: store.runtimes,
      connected: store.connected,
      request: store.request,
      refreshRuntime: store.refreshRuntime,
    }))
  const host = useStudioHost()
  const routines = botRoutines(taskId, workspace.automations, snapshot?.runs ?? [])
  const task = workspace.tasks.find((t) => t.id === taskId)
  const wakeups = task?.bot?.wakeups ?? []
  const wakeupsSupported = snapshot?.botWakeupsSupported === true
  const wakeupControlsSupported = snapshot?.botWakeupControlsSupported === true
  const botPaused = task?.bot?.state === 'paused'
  const suggestedChecks = task?.bot
    ? inferBotAutoWakeChecks({
        botTitle: task.title,
        role: task.bot.role,
        responsibilities: task.bot.responsibilities,
        instructions: task.harness?.instructions,
        focus: task.bot.lookAround?.focus,
        mcpServers: (task.bot.resources?.mcpServers ?? [])
          .filter((srv) => srv.enabled)
          .map((srv) => ({
            name: srv.name,
            transport: srv.transport,
            target: srv.transport === 'http' ? srv.url : srv.command,
          })),
        skills: (task.bot.resources?.skills ?? [])
          .filter((skill) => skill.enabled)
          .map((skill) => ({ name: skill.name, description: skill.description })),
        connectors: [],
        host: snapshot?.hostResources
          ? {
              pressure: snapshot.hostResources.pressure,
              reasons: snapshot.hostResources.reasons,
            }
          : undefined,
      })
    : []

  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

  const [adding, setAdding] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [presetId, setPresetId] = useState<string>('15m')
  const [label, setLabel] = useState('')
  const [prompt, setPrompt] = useState('')
  const [customCron, setCustomCron] = useState('')
  const [specificTime, setSpecificTime] = useState('')
  const [formTimezone, setFormTimezone] = useState(timezone)
  const [onlyOnChange, setOnlyOnChange] = useState(false)
  const [skipIfBusy, setSkipIfBusy] = useState(true)
  const [quietEnabled, setQuietEnabled] = useState(false)
  const [quietStart, setQuietStart] = useState('22:00')
  const [quietEnd, setQuietEnd] = useState('07:00')
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deletedUndo, setDeletedUndo] = useState<BotWakeup | null>(null)
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null)
  const [historyOutcomeFilter, setHistoryOutcomeFilter] = useState<WakeupOutcomeFilter>('all')
  const [pausedBatchIds, setPausedBatchIds] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const resetForm = () => {
    setEditingId(null)
    setPresetId('15m')
    setLabel('')
    setPrompt('')
    setCustomCron('')
    setSpecificTime('')
    setFormTimezone(timezone)
    setOnlyOnChange(false)
    setSkipIfBusy(true)
    setQuietEnabled(false)
    setQuietStart('22:00')
    setQuietEnd('07:00')
    setAdding(false)
  }

  const startEditing = (wakeup: BotWakeup) => {
    setError('')
    setNotice('')
    setEditingId(wakeup.id)
    setLabel(wakeup.label)
    setPrompt(wakeup.prompt)
    setFormTimezone(wakeup.timezone || timezone)
    setOnlyOnChange(Boolean(wakeup.onlyOnChange))
    setSkipIfBusy(wakeup.skipIfBusy ?? wakeup.kind === 'recurring')
    setQuietEnabled(Boolean(wakeup.quietHours))
    setQuietStart(wakeup.quietHours?.start ?? '22:00')
    setQuietEnd(wakeup.quietHours?.end ?? '07:00')
    if (wakeup.kind === 'recurring') {
      const matched = botWakeupPresets.find(
        (item) => item.kind === 'recurring' && item.schedule === wakeup.schedule,
      )
      if (matched) {
        setPresetId(matched.id)
        setCustomCron('')
      } else {
        setPresetId('custom')
        setCustomCron(wakeup.schedule ?? '')
      }
      setSpecificTime('')
    } else {
      setPresetId('at')
      setSpecificTime(toDateTimeLocalValue(wakeup.wakeAt))
      setCustomCron('')
    }
    setAdding(true)
  }

  const startDuplicating = (wakeup: BotWakeup) => {
    startEditing(wakeup)
    setEditingId(null)
    setLabel(`${wakeup.label} (copy)`)
  }

  const toggleAllWakeups = () => {
    const enabledWakeups = wakeups.filter((item) => item.enabled)
    if (enabledWakeups.length > 0) {
      const ids = enabledWakeups.map((item) => item.id)
      void runAction(
        async () => {
          for (const item of enabledWakeups) {
            if (wakeupControlsSupported) {
              await request(
                '/api/bots/wakeup/toggle',
                { id: taskId, wakeupId: item.id, enabled: false },
                botResultSchema,
              )
            } else {
              await request(
                '/api/bots/wakeup/upsert',
                {
                  id: taskId,
                  wakeupId: item.id,
                  label: item.label,
                  prompt: item.prompt,
                  kind: item.kind,
                  ...(item.kind === 'recurring'
                    ? { schedule: item.schedule, timezone: item.timezone ?? timezone }
                    : { wakeAt: item.wakeAt }),
                  enabled: false,
                },
                botResultSchema,
              )
            }
          }
          setPausedBatchIds(ids)
        },
        `Paused ${ids.length} wake-up${ids.length === 1 ? '' : 's'}.`,
      )
      return
    }
    const toResume =
      pausedBatchIds.length > 0
        ? wakeups.filter((item) => pausedBatchIds.includes(item.id) && !item.enabled)
        : wakeups.filter((item) => !item.enabled)
    if (!toResume.length) return
    void runAction(
      async () => {
        for (const item of toResume) {
          if (wakeupControlsSupported) {
            await request(
              '/api/bots/wakeup/toggle',
              { id: taskId, wakeupId: item.id, enabled: true },
              botResultSchema,
            )
          } else {
            await request(
              '/api/bots/wakeup/upsert',
              {
                id: taskId,
                wakeupId: item.id,
                label: item.label,
                prompt: item.prompt,
                kind: item.kind,
                ...(item.kind === 'recurring'
                  ? { schedule: item.schedule, timezone: item.timezone ?? timezone }
                  : { wakeAt: item.wakeAt }),
                enabled: true,
              },
              botResultSchema,
            )
          }
        }
        setPausedBatchIds([])
      },
      `Resumed ${toResume.length} wake-up${toResume.length === 1 ? '' : 's'}.`,
    )
  }

  const activeCron = useMemo(() => {
    if (presetId === 'custom') return customCron.trim()
    const chosen = botWakeupPresets.find((item) => item.id === presetId)
    return chosen?.kind === 'recurring' ? chosen.schedule : ''
  }, [presetId, customCron])

  const schedulePreview = useMemo(() => {
    if (!activeCron) return { runs: [] as string[], error: '' }
    try {
      return { runs: previewWakeupOccurrences(activeCron, formTimezone, 3), error: '' }
    } catch (cause) {
      return {
        runs: [] as string[],
        error: cause instanceof Error ? cause.message : String(cause),
      }
    }
  }, [activeCron, formTimezone])

  const runAction = async (fn: () => Promise<void>, message?: string) => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await fn()
      const activeProfile = runtimes.find((entry) => entry.profile.id === activeRuntimeId)?.profile
      if (activeProfile) await refreshRuntime(activeProfile)
      if (message) setNotice(message)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const scheduleWakeup = async () => {
    const chosen = botWakeupPresets.find((item) => item.id === presetId)
    const trimmedPrompt = prompt.trim()
    const trimmedLabel = label.trim() || chosen?.label || 'Scheduled wake-up'
    if (!trimmedPrompt) {
      setError('Enter what this Bot should check or do when it wakes up.')
      return
    }
    const useCustomCron = presetId === 'custom'
    const useSpecificTime = presetId === 'at'
    if ((useCustomCron || chosen?.kind === 'recurring') && schedulePreview.error) {
      setError(schedulePreview.error)
      return
    }
    let wakeAtIso: string | undefined
    if (useSpecificTime) {
      const parsed = new Date(specificTime)
      if (!specificTime || !Number.isFinite(parsed.getTime())) {
        setError('Pick a valid date and time for a one-time wake-up.')
        return
      }
      wakeAtIso = parsed.toISOString()
    }
    const isRecurring = useCustomCron || chosen?.kind === 'recurring'
    const quietHours: BotWakeupQuietHours | null | undefined = wakeupControlsSupported
      ? quietEnabled
        ? { start: quietStart, end: quietEnd, timezone: formTimezone }
        : null
      : undefined

    await runAction(
      async () => {
        await request(
          '/api/bots/wakeup/upsert',
          {
            id: taskId,
            ...(editingId ? { wakeupId: editingId } : {}),
            label: trimmedLabel,
            prompt: trimmedPrompt,
            kind: isRecurring ? 'recurring' : 'once',
            ...(useCustomCron
              ? { schedule: customCron.trim(), timezone: formTimezone }
              : chosen?.kind === 'recurring'
                ? { schedule: chosen.schedule, timezone: formTimezone }
                : useSpecificTime
                  ? { wakeAt: wakeAtIso }
                  : { delayMinutes: chosen?.delayMinutes ?? 15 }),
            ...(wakeupControlsSupported
              ? {
                  quietHours,
                  skipIfBusy,
                  onlyOnChange: isRecurring ? onlyOnChange : false,
                }
              : {}),
            enabled: true,
          },
          botResultSchema,
        )
        resetForm()
      },
      editingId ? 'Wake-up updated.' : 'Wake-up scheduled.',
    )
  }

  const toggleWakeup = (wakeup: BotWakeup, enabled: boolean, message?: string) =>
    void runAction(async () => {
      if (wakeupControlsSupported) {
        await request(
          '/api/bots/wakeup/toggle',
          { id: taskId, wakeupId: wakeup.id, enabled },
          botResultSchema,
        )
        return
      }
      await request(
        '/api/bots/wakeup/upsert',
        {
          id: taskId,
          wakeupId: wakeup.id,
          label: wakeup.label,
          prompt: wakeup.prompt,
          kind: wakeup.kind,
          ...(wakeup.kind === 'recurring'
            ? { schedule: wakeup.schedule, timezone: wakeup.timezone ?? timezone }
            : { wakeAt: wakeup.wakeAt }),
          enabled,
        },
        botResultSchema,
      )
    }, message)

  const snoozeWakeup = (wakeup: BotWakeup, snoozedUntil: string | null) =>
    void runAction(
      async () => {
        await request(
          '/api/bots/wakeup/snooze',
          { id: taskId, wakeupId: wakeup.id, snoozedUntil },
          botResultSchema,
        )
      },
      snoozedUntil ? `Snoozed "${wakeup.label}".` : `Resumed "${wakeup.label}".`,
    )

  const deleteWakeup = (wakeup: BotWakeup) =>
    void runAction(async () => {
      await request('/api/bots/wakeup/delete', { id: taskId, wakeupId: wakeup.id }, botResultSchema)
      setConfirmDeleteId(null)
      setDeletedUndo(wakeup)
    }, `Deleted "${wakeup.label}".`)

  const restoreDeletedWakeup = () => {
    if (!deletedUndo) return
    const item = deletedUndo
    void runAction(async () => {
      await request(
        '/api/bots/wakeup/upsert',
        {
          id: taskId,
          label: item.label,
          prompt: item.prompt,
          kind: item.kind,
          ...(item.kind === 'recurring'
            ? { schedule: item.schedule, timezone: item.timezone ?? timezone }
            : {
                wakeAt:
                  Date.parse(item.wakeAt) > Date.now()
                    ? item.wakeAt
                    : new Date(Date.now() + 15 * 60_000).toISOString(),
              }),
          ...(wakeupControlsSupported
            ? {
                ...(item.quietHours ? { quietHours: item.quietHours } : {}),
                ...(item.skipIfBusy !== undefined ? { skipIfBusy: item.skipIfBusy } : {}),
                ...(item.onlyOnChange !== undefined ? { onlyOnChange: item.onlyOnChange } : {}),
              }
            : {}),
          enabled: item.enabled,
        },
        botResultSchema,
      )
      setDeletedUndo(null)
    }, `Restored "${item.label}".`)
  }

  const pendingWakeupRequestsRef = useRef<Map<string, string>>(new Map())

  const triggerWakeup = (wakeupId?: string) => {
    const key = wakeupId ?? '__manual__'
    const requestId =
      pendingWakeupRequestsRef.current.get(key) ??
      `${taskId}:${key}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 10)}`
    pendingWakeupRequestsRef.current.set(key, requestId)
    return void runAction(async () => {
      await request(
        '/api/bots/wakeup/trigger',
        { id: taskId, ...(wakeupId ? { wakeupId } : {}), requestId },
        botResultSchema,
      )
      pendingWakeupRequestsRef.current.delete(key)
    }, 'Wake-up sent to Bot.')
  }

  const inbox = task
    ? botWorkInbox(
        task,
        workspace.tasks,
        workspace.automations,
        snapshot?.runs ?? [],
        [...(snapshot?.approvals ?? []), ...(snapshot?.questions ?? [])].map(
          (input) => input.taskId,
        ),
        snapshot?.runtimeId,
      )
    : []
  const open = (automationId: string, runId?: string) =>
    host.navigate({
      viewId: 'jobs',
      entityId: runId ?? automationId,
      ...(activeRuntimeId
        ? { automationTarget: { runtimeId: activeRuntimeId, automationId, runId } }
        : {}),
    })

  const nowMs = Date.now()
  const isFormRecurring =
    presetId === 'custom' ||
    botWakeupPresets.some((item) => item.id === presetId && item.kind === 'recurring')

  return (
    <section className="grid gap-4" aria-label={uiText('Routines')}>
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Wake-ups</h2>
          {wakeupsSupported && (
            <div className="flex flex-wrap gap-1.5">
              {wakeups.length > 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!connected || busy}
                  onClick={toggleAllWakeups}
                >
                  {wakeups.some((item) => item.enabled) ? 'Pause all wake-ups' : 'Resume all'}
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                disabled={!connected || busy || botPaused}
                title={botPaused ? 'Resume this Bot before sending a wake-up.' : undefined}
                onClick={() => triggerWakeup()}
              >
                Wake now
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={!connected || busy}
                onClick={() => {
                  if (adding) resetForm()
                  else setAdding(true)
                }}
              >
                {adding ? uiText('Cancel') : 'Add wake-up'}
              </Button>
            </div>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          Schedule one-time or recurring wake-ups so this Bot checks connected MCP servers, mail,
          server updates, calendars, or open work automatically. Bots can also schedule their own
          follow-ups.
        </p>
        {botPaused && (
          <p role="status" className="text-xs text-muted-foreground">
            This Bot is paused. Scheduled and manual wake-ups resume once the Bot is unpaused.
          </p>
        )}
        {wakeupsSupported && suggestedChecks.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-micro text-muted-foreground">Quick checks:</span>
            {suggestedChecks.slice(0, 6).map((check) => (
              <Button
                key={check.id}
                size="sm"
                variant="outline"
                className="h-6 rounded-full px-2.5 text-micro"
                disabled={!connected || busy}
                onClick={() => {
                  setEditingId(null)
                  setLabel(check.label)
                  setPrompt(check.promptHint)
                  setPresetId('custom')
                  setCustomCron(check.suggestedSchedule)
                  setFormTimezone(timezone)
                  setOnlyOnChange(true)
                  setSkipIfBusy(true)
                  setAdding(true)
                }}
              >
                + {check.label}
              </Button>
            ))}
          </div>
        )}
        {!wakeupsSupported && (
          <p role="status" className="text-xs text-muted-foreground">
            Update this computer’s runtime to schedule Bot wake-ups.
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        {notice && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground"
          >
            <span>{notice}</span>
            {deletedUndo && (
              <Button
                size="sm"
                variant="outline"
                disabled={!connected || busy}
                onClick={restoreDeletedWakeup}
              >
                Undo delete
              </Button>
            )}
          </div>
        )}
        {wakeupsSupported && adding && (
          <div className="grid gap-2.5 rounded-xl bg-muted/40 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium">
                {editingId ? 'Edit wake-up' : 'New wake-up'}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {botWakeupPresets.map((item) => (
                <Button
                  key={item.id}
                  size="sm"
                  variant={presetId === item.id ? 'secondary' : 'ghost'}
                  className="rounded-full text-xs"
                  onClick={() => setPresetId(item.id)}
                >
                  {item.label}
                </Button>
              ))}
              <Button
                size="sm"
                variant={presetId === 'at' ? 'secondary' : 'ghost'}
                className="rounded-full text-xs"
                onClick={() => {
                  setPresetId('at')
                  if (!specificTime) {
                    setSpecificTime(
                      toDateTimeLocalValue(new Date(Date.now() + 30 * 60_000).toISOString()),
                    )
                  }
                }}
              >
                Specific time
              </Button>
              <Button
                size="sm"
                variant={presetId === 'custom' ? 'secondary' : 'ghost'}
                className="rounded-full text-xs"
                onClick={() => setPresetId('custom')}
              >
                Custom cron
              </Button>
            </div>
            {presetId === 'at' && (
              <Input
                type="datetime-local"
                aria-label="Wake-up date and time"
                value={specificTime}
                onChange={(event) => setSpecificTime(event.target.value)}
              />
            )}
            {presetId === 'custom' && (
              <Input
                aria-label="Cron expression"
                placeholder="0 9 * * 1-5"
                value={customCron}
                onChange={(event) => setCustomCron(event.target.value)}
              />
            )}
            {isFormRecurring && (
              <div className="grid gap-1 text-micro">
                {schedulePreview.error ? (
                  <p role="alert" className="text-destructive">
                    {schedulePreview.error}
                  </p>
                ) : schedulePreview.runs.length > 0 ? (
                  <p className="text-muted-foreground">
                    Next runs: {schedulePreview.runs.map((iso) => formatDateTime(iso)).join(' · ')}
                  </p>
                ) : null}
              </div>
            )}
            <Input
              aria-label="Wake-up label"
              placeholder="Label (e.g. Morning inbox & calendar check)"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
            />
            <Textarea
              aria-label="Wake-up instructions"
              rows={3}
              placeholder="What should this Bot check or do when it wakes up?"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
            />
            {wakeupControlsSupported && (
              <div className="grid gap-2 rounded-lg bg-background/50 p-2.5 text-xs">
                {isFormRecurring && (
                  <label className="flex items-center justify-between gap-2">
                    <span>
                      <span className="font-medium">Only wake on change</span>
                      <span className="block text-micro text-muted-foreground">
                        Skip unchanged polls with 0 tokens using the signal gate.
                      </span>
                    </span>
                    <Switch
                      aria-label="Only wake on change"
                      checked={onlyOnChange}
                      onCheckedChange={setOnlyOnChange}
                    />
                  </label>
                )}
                <label className="flex items-center justify-between gap-2">
                  <span>
                    <span className="font-medium">Coalesce while busy</span>
                    <span className="block text-micro text-muted-foreground">
                      Defer if this Bot is already working or has this wake-up queued.
                    </span>
                  </span>
                  <Switch
                    aria-label="Coalesce while busy"
                    checked={skipIfBusy}
                    onCheckedChange={setSkipIfBusy}
                  />
                </label>
                <label className="flex items-center justify-between gap-2">
                  <span>
                    <span className="font-medium">Quiet hours</span>
                    <span className="block text-micro text-muted-foreground">
                      Defer automatic runs during local quiet hours.
                    </span>
                  </span>
                  <Switch
                    aria-label="Enable quiet hours"
                    checked={quietEnabled}
                    onCheckedChange={setQuietEnabled}
                  />
                </label>
                {quietEnabled && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <Input
                      type="time"
                      aria-label="Quiet hours start"
                      className="h-7 w-28 text-xs"
                      value={quietStart}
                      onChange={(event) => setQuietStart(event.target.value)}
                    />
                    <span className="text-muted-foreground">to</span>
                    <Input
                      type="time"
                      aria-label="Quiet hours end"
                      className="h-7 w-28 text-xs"
                      value={quietEnd}
                      onChange={(event) => setQuietEnd(event.target.value)}
                    />
                  </div>
                )}
              </div>
            )}
            <div className="flex items-center justify-between gap-2">
              <span className="text-micro text-muted-foreground">Time zone: {formTimezone}</span>
              <div className="flex gap-1.5">
                {editingId && (
                  <Button size="sm" variant="ghost" disabled={busy} onClick={resetForm}>
                    {uiText('Cancel')}
                  </Button>
                )}
                <Button
                  size="sm"
                  disabled={!connected || busy}
                  onClick={() => void scheduleWakeup()}
                >
                  {editingId ? 'Update wake-up' : 'Save wake-up'}
                </Button>
              </div>
            </div>
          </div>
        )}
        {wakeupsSupported &&
          wakeups.map((wakeup) => {
            const snoozed = isBotWakeupSnoozed(wakeup, nowMs)
            const autoDisabled =
              !wakeup.enabled &&
              (wakeup.consecutiveFailures ?? 0) >= BOT_WAKEUP_MAX_CONSECUTIVE_FAILURES
            const inBackoff =
              wakeup.enabled && Boolean(wakeup.retryAfter) && Date.parse(wakeup.retryAfter!) > nowMs
            const historyExpanded = expandedHistoryId === wakeup.id
            const runs = wakeup.recentRuns ?? []

            return (
              <div key={wakeup.id} className="grid gap-2 rounded-xl bg-muted/35 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-medium">{wakeup.label}</span>
                      <span
                        title={wakeup.schedule}
                        className="inline-flex items-center rounded-full bg-secondary px-2 py-0.5 text-micro font-medium text-secondary-foreground"
                      >
                        {formatBotWakeupSchedule(wakeup)}
                      </span>
                      {wakeup.source === 'bot' && (
                        <span className="inline-flex items-center rounded-full bg-secondary px-2 py-0.5 text-micro font-medium text-secondary-foreground">
                          Self-scheduled
                        </span>
                      )}
                      {wakeup.onlyOnChange && (
                        <span className="inline-flex items-center rounded-full bg-secondary px-2 py-0.5 text-micro font-medium text-secondary-foreground">
                          Only on change
                        </span>
                      )}
                      {wakeup.quietHours && (
                        <span className="inline-flex items-center rounded-full bg-secondary px-2 py-0.5 text-micro font-medium text-secondary-foreground">
                          Quiet {wakeup.quietHours.start}–{wakeup.quietHours.end}
                        </span>
                      )}
                      {snoozed && wakeup.snoozedUntil && (
                        <span className="inline-flex items-center rounded-full bg-secondary px-2 py-0.5 text-micro font-medium text-secondary-foreground">
                          Snoozed until {formatDateTime(wakeup.snoozedUntil)}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{wakeup.prompt}</p>
                    <p className="mt-1 text-micro text-muted-foreground">
                      {autoDisabled
                        ? `Auto-disabled after ${wakeup.consecutiveFailures} failures`
                        : inBackoff && wakeup.retryAfter
                          ? `Retrying at ${formatDateTime(wakeup.retryAfter)} (attempt ${wakeup.consecutiveFailures}/${BOT_WAKEUP_MAX_CONSECUTIVE_FAILURES})`
                          : snoozed && wakeup.snoozedUntil
                            ? `Snoozed until ${formatDateTime(wakeup.snoozedUntil)}`
                            : wakeup.enabled
                              ? `Next: ${formatDateTime(wakeup.wakeAt)}${wakeup.timezone ? ` (${wakeup.timezone})` : ''}`
                              : wakeup.lastFiredAt
                                ? `Last ran: ${formatDateTime(wakeup.lastFiredAt)}`
                                : uiText('Paused')}
                    </p>
                    {wakeup.lastOutcome && (
                      <p className="mt-0.5 text-micro text-muted-foreground">
                        Last outcome: {outcomeLabel(wakeup.lastOutcome)}
                        {wakeup.lastOutcomeReason ? `: ${wakeup.lastOutcomeReason}` : ''}
                      </p>
                    )}
                    {wakeup.lastError && (
                      <p className="mt-1 text-micro text-destructive">{wakeup.lastError}</p>
                    )}
                  </div>
                  <Switch
                    aria-label={`Enable wake-up ${wakeup.label}`}
                    disabled={!connected || busy}
                    checked={wakeup.enabled}
                    onCheckedChange={(checked) => toggleWakeup(wakeup, checked)}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {autoDisabled && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!connected || busy}
                      onClick={() => toggleWakeup(wakeup, true, `Re-enabled "${wakeup.label}".`)}
                    >
                      Retry & re-enable
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!connected || busy || botPaused}
                    title={botPaused ? 'Resume this Bot before sending a wake-up.' : undefined}
                    onClick={() => triggerWakeup(wakeup.id)}
                  >
                    Wake now
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!connected || busy}
                    onClick={() => startEditing(wakeup)}
                  >
                    {uiText('Edit')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!connected || busy}
                    onClick={() => startDuplicating(wakeup)}
                  >
                    Duplicate
                  </Button>
                  {wakeupControlsSupported &&
                    wakeup.enabled &&
                    (snoozed ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={!connected || busy}
                        onClick={() => snoozeWakeup(wakeup, null)}
                      >
                        Clear snooze
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={!connected || busy}
                        onClick={() =>
                          snoozeWakeup(wakeup, new Date(Date.now() + 60 * 60_000).toISOString())
                        }
                      >
                        Snooze 1h
                      </Button>
                    ))}
                  {runs.length > 0 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setExpandedHistoryId(historyExpanded ? null : wakeup.id)}
                    >
                      {historyExpanded ? 'Hide history' : `History (${runs.length})`}
                    </Button>
                  )}
                  {confirmDeleteId === wakeup.id ? (
                    <>
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={!connected || busy}
                        onClick={() => deleteWakeup(wakeup)}
                      >
                        Confirm delete
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        {uiText('Cancel')}
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!connected || busy}
                      onClick={() => setConfirmDeleteId(wakeup.id)}
                    >
                      {uiText('Delete')}
                    </Button>
                  )}
                </div>
                {historyExpanded &&
                  runs.length > 0 &&
                  (() => {
                    const filteredRuns = filterWakeupRecentRuns(runs, historyOutcomeFilter)
                    return (
                      <div className="grid gap-1.5 rounded-lg bg-background/50 p-2 text-micro text-muted-foreground">
                        <div
                          role="group"
                          aria-label="Filter wake-up history"
                          className="flex flex-wrap items-center gap-1"
                        >
                          {(
                            [
                              ['all', 'All'],
                              ['fired', 'Fired'],
                              ['skipped', 'Skipped'],
                              ['deferred', 'Deferred'],
                              ['failed', 'Failed'],
                            ] as const
                          ).map(([filterKey, filterLabel]) => (
                            <button
                              key={filterKey}
                              type="button"
                              aria-pressed={historyOutcomeFilter === filterKey}
                              onClick={() => setHistoryOutcomeFilter(filterKey)}
                              className={`rounded-full border px-2 py-0.5 text-micro ${
                                historyOutcomeFilter === filterKey
                                  ? 'border-primary/50 bg-primary/10 font-medium text-foreground'
                                  : 'border-border-hairline text-muted-foreground hover:text-foreground'
                              }`}
                            >
                              {filterLabel}
                            </button>
                          ))}
                        </div>
                        {filteredRuns.length === 0 ? (
                          <p className="text-micro text-muted-foreground">
                            No runs match this outcome filter.
                          </p>
                        ) : (
                          <ul aria-label={`${wakeup.label} recent runs`} className="grid gap-1">
                            {filteredRuns.slice(0, 10).map((run, idx) => (
                              <li key={`${run.at}-${idx}`}>
                                {formatDateTime(run.at)} · {outcomeLabel(run.outcome)}
                                {run.reason ? `: ${run.reason}` : ''}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )
                  })()}
              </div>
            )
          })}
        {wakeupsSupported && !wakeups.length && !adding && (
          <p className="text-xs text-muted-foreground">No wake-ups scheduled.</p>
        )}
      </div>

      <h2 className="font-semibold">Work inbox</h2>
      <p className="text-xs text-muted-foreground">
        Work runs in isolated workers. Your conversation stays available. Review requests and
        failures appear first.
      </p>
      {inbox.length ? (
        inbox.map((item) => (
          <Button
            key={item.key}
            variant="outline"
            size="sm"
            className="h-auto justify-start whitespace-normal text-left"
            onClick={() =>
              item.taskId
                ? host.navigate({
                    viewId: 'tasks',
                    entityId: item.taskId,
                  })
                : item.automationId && open(item.automationId, item.runId)
            }
          >
            {item.title} · {item.status}
          </Button>
        ))
      ) : (
        <p className="text-xs text-muted-foreground">No work yet.</p>
      )}
      <h2 className="font-semibold">{uiText('Routines')}</h2>
      {routines.map(({ flow: routine, runs, triggers, steps }) => {
        return (
          <div key={routine.id} className="grid min-w-0 gap-2 rounded-xl bg-muted/35 p-3">
            <Button
              variant="ghost"
              size="sm"
              className="h-auto justify-start whitespace-normal text-left"
              onClick={() => open(routine.id)}
            >
              {routine.name}
            </Button>
            <p className="text-xs text-muted-foreground">
              {routine.enabled ? 'Triggers enabled' : 'Triggers disabled'}
            </p>
            <p className="text-xs text-muted-foreground">
              {triggers.join(' · ') || 'No trigger configured'}
            </p>
            <ul aria-label={`${routine.name} steps`} className="grid gap-1 text-xs">
              {steps.map((step) => (
                <li key={step.id}>
                  {step.label} ·{' '}
                  {step.botJob
                    ? 'This Bot'
                    : step.review
                      ? 'Human review'
                      : step.botId
                        ? 'Bot job'
                        : 'Agent task'}
                </li>
              ))}
            </ul>
            {!runs.length && <p className="text-xs text-muted-foreground">No runs yet.</p>}
            {runs.slice(0, 3).map((run) => (
              <Button
                key={run.id}
                variant="ghost"
                size="sm"
                className="h-auto justify-start whitespace-normal text-left text-xs"
                aria-label={`Open ${routine.name} run ${formatDateTime(run.createdAt)}`}
                onClick={() => open(routine.id, run.id)}
              >
                {formatDateTime(run.createdAt)} · {botRunStatusLabel(run)}
              </Button>
            ))}
            {!!runs.length && (
              <Button variant="outline" size="sm" onClick={() => open(routine.id)}>
                View run history
              </Button>
            )}
          </div>
        )
      })}
      {!routines.length && (
        <p className="text-xs text-muted-foreground">
          No routines target this Bot. In Automations, target this Bot from a task step to run
          isolated work and report back.
        </p>
      )}
    </section>
  )
}
