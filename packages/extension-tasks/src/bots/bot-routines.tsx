import { useState } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { formatDateTime, useStudioHost, useWorkspace } from '@dovo/studio-core'
import {
  botResultSchema,
  botRoutines,
  botRunStatusLabel,
  botWakeupPresets,
  botWorkInbox,
  inferBotAutoWakeChecks,
  type BotWakeup,
} from '@dovo/protocol'
import { Button, Input, Switch, Textarea } from '@dovo/studio-ui'

/** Run links use the normal automation history, with its owning computer intact. */
export function BotRoutines({ taskId }: { taskId: string }) {
  const uiText = useInterfaceText()

  const { workspace, snapshot, activeRuntimeId, runtimes, connected, request, refreshRuntime } =
    useWorkspace()
  const host = useStudioHost()
  const routines = botRoutines(taskId, workspace.automations, snapshot?.runs ?? [])
  const task = workspace.tasks.find((t) => t.id === taskId)
  const wakeups = task?.bot?.wakeups ?? []
  const wakeupsSupported = snapshot?.botWakeupsSupported === true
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

  const [adding, setAdding] = useState(false)
  const [presetId, setPresetId] = useState<string>('15m')
  const [label, setLabel] = useState('')
  const [prompt, setPrompt] = useState('')
  const [customCron, setCustomCron] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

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
    await runAction(async () => {
      await request(
        '/api/bots/wakeup/upsert',
        {
          id: taskId,
          label: trimmedLabel,
          prompt: trimmedPrompt,
          kind: useCustomCron ? 'recurring' : (chosen?.kind ?? 'once'),
          ...(useCustomCron
            ? { schedule: customCron.trim(), timezone }
            : chosen?.kind === 'recurring'
              ? { schedule: chosen.schedule, timezone }
              : { delayMinutes: chosen?.delayMinutes ?? 15 }),
          enabled: true,
        },
        botResultSchema,
      )
      setLabel('')
      setPrompt('')
      setCustomCron('')
      setAdding(false)
    }, 'Wake-up scheduled.')
  }

  const toggleWakeup = (wakeup: BotWakeup, enabled: boolean) =>
    void runAction(async () => {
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
    })

  const deleteWakeup = (wakeupId: string) =>
    void runAction(async () => {
      await request('/api/bots/wakeup/delete', { id: taskId, wakeupId }, botResultSchema)
    })

  const triggerWakeup = (wakeupId?: string) =>
    void runAction(async () => {
      await request(
        '/api/bots/wakeup/trigger',
        { id: taskId, ...(wakeupId ? { wakeupId } : {}) },
        botResultSchema,
      )
    }, 'Wake-up sent to Bot.')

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
  return (
    <section className="grid gap-4" aria-label={uiText('Routines')}>
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Wake-ups</h2>
          {wakeupsSupported && (
            <div className="flex flex-wrap gap-1.5">
              <Button
                size="sm"
                variant="outline"
                disabled={!connected || busy || botPaused}
                onClick={() => triggerWakeup()}
              >
                Wake now
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={!connected || busy}
                onClick={() => setAdding((current) => !current)}
              >
                {adding ? 'Cancel' : 'Add wake-up'}
              </Button>
            </div>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          Schedule one-time or recurring wake-ups so this Bot checks connected MCP servers, mail,
          server updates, calendars, or open work automatically. Bots can also schedule their own
          follow-ups.
        </p>
        {wakeupsSupported && suggestedChecks.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[0.6875rem] text-muted-foreground">Quick checks:</span>
            {suggestedChecks.slice(0, 6).map((check) => (
              <Button
                key={check.id}
                size="sm"
                variant="outline"
                className="h-6 rounded-full px-2.5 text-[0.6875rem]"
                disabled={!connected || busy}
                onClick={() => {
                  setLabel(check.label)
                  setPrompt(check.promptHint)
                  setPresetId('custom')
                  setCustomCron(check.suggestedSchedule)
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
          <p role="status" className="text-xs text-muted-foreground">
            {notice}
          </p>
        )}
        {wakeupsSupported && adding && (
          <div className="grid gap-2.5 rounded-xl bg-muted/40 p-3">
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
                variant={presetId === 'custom' ? 'secondary' : 'ghost'}
                className="rounded-full text-xs"
                onClick={() => setPresetId('custom')}
              >
                Custom cron
              </Button>
            </div>
            {presetId === 'custom' && (
              <Input
                aria-label="Cron expression"
                placeholder="0 9 * * 1-5"
                value={customCron}
                onChange={(event) => setCustomCron(event.target.value)}
              />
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
            <div className="flex items-center justify-between gap-2">
              <span className="text-[0.6875rem] text-muted-foreground">Time zone: {timezone}</span>
              <Button size="sm" disabled={!connected || busy} onClick={() => void scheduleWakeup()}>
                Save wake-up
              </Button>
            </div>
          </div>
        )}
        {wakeupsSupported &&
          wakeups.map((wakeup) => (
            <div key={wakeup.id} className="grid gap-2 rounded-xl bg-muted/35 p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-medium">{wakeup.label}</span>
                    <span className="inline-flex items-center rounded-full bg-secondary px-2 py-0.5 text-[0.625rem] font-medium text-secondary-foreground">
                      {wakeup.kind === 'recurring' ? wakeup.schedule : 'One-time'}
                    </span>
                    {wakeup.source === 'bot' && (
                      <span className="inline-flex items-center rounded-full bg-secondary px-2 py-0.5 text-[0.625rem] font-medium text-secondary-foreground">
                        Self-scheduled
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">{wakeup.prompt}</p>
                  <p className="mt-1 text-[0.6875rem] text-muted-foreground">
                    {wakeup.enabled
                      ? `Next: ${formatDateTime(wakeup.wakeAt)}`
                      : wakeup.lastFiredAt
                        ? `Last ran: ${formatDateTime(wakeup.lastFiredAt)}`
                        : 'Paused'}
                  </p>
                  {wakeup.lastError && (
                    <p className="mt-1 text-[0.6875rem] text-destructive">{wakeup.lastError}</p>
                  )}
                </div>
                <Switch
                  aria-label={`Enable wake-up ${wakeup.label}`}
                  disabled={!connected || busy}
                  checked={wakeup.enabled}
                  onCheckedChange={(checked) => toggleWakeup(wakeup, checked)}
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!connected || busy || botPaused}
                  onClick={() => triggerWakeup(wakeup.id)}
                >
                  Wake now
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!connected || busy}
                  onClick={() => deleteWakeup(wakeup.id)}
                >
                  Delete
                </Button>
              </div>
            </div>
          ))}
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
