import { useMemo, useRef, useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { formatDateTime } from '../ui/content/format-date'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { runClientEffect } from '@dovo/client-runtime'
import {
  BOT_WAKEUP_MAX_CONSECUTIVE_FAILURES,
  botResultSchema,
  botWakeupPresets,
  formatBotWakeupSchedule,
  inferBotAutoWakeChecks,
  isBotWakeupSnoozed,
  previewWakeupOccurrences,
  type BotWakeup,
  type BotWakeupOutcomeKind,
  type Task,
} from '@dovo/protocol'
import * as runtimeProvider from '../runtime/connection/provider'
import { useSelectedRuntime } from '../runtime/connection/selector'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { Field } from '../ui/controls/field'
import { Switch } from '../ui/controls/switch'
import { useAction } from '../ui/controls/use-action'
import { useTheme } from '../ui/theme'

function outcomeText(
  uiText: ReturnType<typeof useInterfaceText>,
  outcome: BotWakeupOutcomeKind,
): string {
  switch (outcome) {
    case 'fired':
      return uiText('Fired')
    case 'skipped-no-change':
      return uiText('Skipped (no changes)')
    case 'deferred-quiet-hours':
      return uiText('Deferred (quiet hours)')
    case 'deferred-busy':
      return uiText('Deferred (Bot busy)')
    case 'deferred-spend':
      return uiText('Deferred (spend limit)')
    case 'failed':
      return uiText('Failed')
  }
}

export function BotWakeupsSection({ task }: { task: Task }) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  const { connected, callEffect, supported, controlsSupported, hostResources } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      connected: runtime.connected,
      callEffect: runtime.callEffect,
      supported: runtime.snapshot?.botWakeupsSupported === true,
      controlsSupported: runtime.snapshot?.botWakeupControlsSupported === true,
      hostResources: runtime.snapshot?.hostResources,
    }),
  )
  const { act, busy, error } = useAction()
  const [adding, setAdding] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [presetId, setPresetId] = useState<string>('15m')
  const [label, setLabel] = useState('')
  const [prompt, setPrompt] = useState('')
  const [customCron, setCustomCron] = useState('')
  const [onlyOnChange, setOnlyOnChange] = useState(false)
  const [skipIfBusy, setSkipIfBusy] = useState(true)
  const [quietEnabled, setQuietEnabled] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deletedUndo, setDeletedUndo] = useState<BotWakeup | null>(null)
  const [validationError, setValidationError] = useState('')
  const [notice, setNotice] = useState('')

  const wakeups = task.bot?.wakeups ?? []
  const paused = task.bot?.state === 'paused'
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const suggestedChecks = task.bot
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
        host: hostResources
          ? {
              pressure: hostResources.pressure,
              reasons: hostResources.reasons,
            }
          : undefined,
      })
    : []

  const activeCron = useMemo(() => {
    if (presetId === 'custom') return customCron.trim()
    const chosen = botWakeupPresets.find((item) => item.id === presetId)
    return chosen?.kind === 'recurring' ? chosen.schedule : ''
  }, [presetId, customCron])

  const schedulePreview = useMemo(() => {
    if (!activeCron) return { runs: [] as string[], error: '' }
    try {
      return { runs: previewWakeupOccurrences(activeCron, timezone, 3), error: '' }
    } catch (cause) {
      return {
        runs: [] as string[],
        error: cause instanceof Error ? cause.message : String(cause),
      }
    }
  }, [activeCron, timezone])

  const isFormRecurring =
    presetId === 'custom' ||
    botWakeupPresets.some((item) => item.id === presetId && item.kind === 'recurring')

  const resetForm = () => {
    setEditingId(null)
    setPresetId('15m')
    setLabel('')
    setPrompt('')
    setCustomCron('')
    setOnlyOnChange(false)
    setSkipIfBusy(true)
    setQuietEnabled(false)
    setValidationError('')
    setAdding(false)
  }

  const startEdit = (wakeup: BotWakeup) => {
    setValidationError('')
    setNotice('')
    setEditingId(wakeup.id)
    setLabel(wakeup.label)
    setPrompt(wakeup.prompt)
    setOnlyOnChange(Boolean(wakeup.onlyOnChange))
    setSkipIfBusy(wakeup.skipIfBusy ?? wakeup.kind === 'recurring')
    setQuietEnabled(Boolean(wakeup.quietHours))
    if (wakeup.kind === 'recurring') {
      const matched = botWakeupPresets.find(
        (item) => item.kind === 'recurring' && item.schedule === wakeup.schedule,
      )
      setPresetId(matched ? matched.id : 'custom')
      setCustomCron(matched ? '' : (wakeup.schedule ?? ''))
    } else {
      setPresetId('15m')
      setCustomCron('')
    }
    setAdding(true)
  }

  const schedule = () => {
    const chosen = botWakeupPresets.find((item) => item.id === presetId)
    const trimmedPrompt = prompt.trim()
    const trimmedLabel = label.trim() || chosen?.label || uiText('Scheduled wake-up')
    if (!trimmedPrompt) {
      setValidationError(uiText('Enter what this Bot should check or do when it wakes up.'))
      return
    }
    if (isFormRecurring && schedulePreview.error) {
      setValidationError(schedulePreview.error)
      return
    }
    setValidationError('')
    const useCustomCron = presetId === 'custom'
    setNotice('')
    act(async () => {
      await runClientEffect(
        callEffect(
          '/api/bots/wakeup/upsert',
          {
            id: task.id,
            ...(editingId ? { wakeupId: editingId } : {}),
            label: trimmedLabel,
            prompt: trimmedPrompt,
            kind: useCustomCron ? 'recurring' : (chosen?.kind ?? 'once'),
            ...(useCustomCron
              ? { schedule: customCron.trim(), timezone }
              : chosen?.kind === 'recurring'
                ? { schedule: chosen.schedule, timezone }
                : { delayMinutes: chosen?.delayMinutes ?? 15 }),
            ...(controlsSupported
              ? {
                  quietHours: quietEnabled ? { start: '22:00', end: '07:00', timezone } : null,
                  skipIfBusy,
                  onlyOnChange: isFormRecurring ? onlyOnChange : false,
                }
              : {}),
            enabled: true,
          },
          botResultSchema,
        ),
      )
      const wasEditing = Boolean(editingId)
      resetForm()
      setNotice(wasEditing ? uiText('Wake-up updated.') : uiText('Wake-up scheduled.'))
    })
  }

  const toggle = (wakeup: BotWakeup, enabled: boolean) => {
    setNotice('')
    act(async () => {
      if (controlsSupported) {
        await runClientEffect(
          callEffect(
            '/api/bots/wakeup/toggle',
            { id: task.id, wakeupId: wakeup.id, enabled },
            botResultSchema,
          ),
        )
        return
      }
      await runClientEffect(
        callEffect(
          '/api/bots/wakeup/upsert',
          {
            id: task.id,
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
        ),
      )
    })
  }

  const snooze = (wakeup: BotWakeup, snoozedUntil: string | null) => {
    setNotice('')
    act(async () => {
      await runClientEffect(
        callEffect(
          '/api/bots/wakeup/snooze',
          { id: task.id, wakeupId: wakeup.id, snoozedUntil },
          botResultSchema,
        ),
      )
      setNotice(snoozedUntil ? uiText('Wake-up snoozed.') : uiText('Wake-up resumed.'))
    })
  }

  const remove = (wakeup: BotWakeup) => {
    setNotice('')
    act(async () => {
      await runClientEffect(
        callEffect(
          '/api/bots/wakeup/delete',
          { id: task.id, wakeupId: wakeup.id },
          botResultSchema,
        ),
      )
      setConfirmDeleteId(null)
      setDeletedUndo(wakeup)
      setNotice(uiText('Wake-up deleted.'))
    })
  }

  const undoDelete = () => {
    if (!deletedUndo) return
    const item = deletedUndo
    setNotice('')
    act(async () => {
      await runClientEffect(
        callEffect(
          '/api/bots/wakeup/upsert',
          {
            id: task.id,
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
            enabled: item.enabled,
          },
          botResultSchema,
        ),
      )
      setDeletedUndo(null)
      setNotice(uiText('Wake-up restored.'))
    })
  }

  const pendingTriggerRef = useRef<Map<string, string>>(new Map())

  const trigger = (wakeupId?: string) => {
    setNotice('')
    const key = wakeupId ?? '__manual__'
    const requestId =
      pendingTriggerRef.current.get(key) ??
      `${task.id}:${key}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 10)}`
    pendingTriggerRef.current.set(key, requestId)
    act(async () => {
      try {
        await runClientEffect(
          callEffect(
            '/api/bots/wakeup/trigger',
            { id: task.id, ...(wakeupId ? { wakeupId } : {}), requestId },
            botResultSchema,
          ),
        )
        pendingTriggerRef.current.delete(key)
        setNotice(uiText('Wake-up sent to Bot.'))
      } catch (error) {
        throw error
      }
    })
  }

  const nowMs = Date.now()

  return (
    <View style={{ gap: 10 }}>
      <Text style={styles.title}>{uiText('Wake-ups')}</Text>
      <Text style={styles.muted}>
        {uiText(
          'Schedule one-time or recurring wake-ups so this Bot checks mail, calendars, or open work automatically. Bots can also schedule their own follow-ups.',
        )}
      </Text>
      {!supported ? (
        <Text style={styles.muted}>
          {uiText('Update this computer’s runtime to schedule Bot wake-ups.')}
        </Text>
      ) : (
        <>
          <View style={styles.row}>
            <Action
              label={uiText('Wake now')}
              secondary
              disabled={!connected || busy || paused}
              onPress={() => trigger()}
            />
            <Action
              label={adding ? uiText('Cancel') : uiText('Add wake-up')}
              disabled={!connected || busy}
              onPress={() => {
                if (adding) resetForm()
                else setAdding(true)
              }}
            />
          </View>
          {(!!error || !!validationError) && (
            <Text accessibilityRole="alert" style={styles.error}>
              {validationError || error}
            </Text>
          )}
          {!!notice && (
            <View style={[styles.row, { alignItems: 'center', justifyContent: 'space-between' }]}>
              <Text style={styles.muted}>{notice}</Text>
              {deletedUndo && (
                <Action
                  label={uiText('Undo')}
                  secondary
                  disabled={!connected || busy}
                  onPress={undoDelete}
                />
              )}
            </View>
          )}
          {suggestedChecks.length > 0 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8 }}
            >
              {suggestedChecks.slice(0, 6).map((check) => (
                <Pressable
                  key={check.id}
                  accessibilityRole="button"
                  disabled={!connected || busy}
                  onPress={() => {
                    setEditingId(null)
                    setLabel(check.label)
                    setPrompt(check.promptHint)
                    setPresetId('custom')
                    setCustomCron(check.suggestedSchedule)
                    setOnlyOnChange(true)
                    setSkipIfBusy(true)
                    setAdding(true)
                  }}
                  style={{
                    minHeight: 36,
                    paddingHorizontal: 12,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: colors.border,
                    justifyContent: 'center',
                  }}
                >
                  <Text style={styles.muted}>+ {check.label}</Text>
                </Pressable>
              ))}
            </ScrollView>
          )}
          {adding && (
            <View style={[styles.card, { gap: 10 }]}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 8 }}
              >
                {[...botWakeupPresets, { id: 'custom', label: uiText('Custom cron') }].map(
                  (item) => {
                    const active = presetId === item.id
                    return (
                      <Pressable
                        key={item.id}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => setPresetId(item.id)}
                        style={{
                          minHeight: 44,
                          paddingHorizontal: 14,
                          justifyContent: 'center',
                          borderRadius: 999,
                          backgroundColor: active ? colors.selection : colors.background,
                          borderWidth: active && highContrast ? 1 : 0,
                          borderColor: colors.text,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 13,
                            fontWeight: active ? '600' : '400',
                            color: active ? colors.text : colors.muted,
                          }}
                        >
                          {item.label}
                        </Text>
                      </Pressable>
                    )
                  },
                )}
              </ScrollView>
              {presetId === 'custom' && (
                <Field
                  label={uiText('Cron')}
                  value={customCron}
                  onChangeText={setCustomCron}
                  placeholder="0 9 * * 1-5"
                />
              )}
              {isFormRecurring &&
                (schedulePreview.error ? (
                  <Text style={styles.error}>{schedulePreview.error}</Text>
                ) : schedulePreview.runs.length > 0 ? (
                  <Text style={styles.muted}>
                    {uiText('Next: {value0}', {
                      value0: schedulePreview.runs.map((iso) => formatDateTime(iso)).join(' · '),
                    })}
                  </Text>
                ) : null)}
              <Field
                label={uiText('Label')}
                value={label}
                onChangeText={setLabel}
                placeholder={uiText('Morning inbox & calendar check')}
              />
              <Field
                label={uiText('Instructions')}
                value={prompt}
                onChangeText={setPrompt}
                placeholder={uiText('What should this Bot check when it wakes up?')}
                multiline
              />
              {controlsSupported && (
                <View style={{ gap: 8 }}>
                  {isFormRecurring && (
                    <View
                      style={[
                        styles.row,
                        { justifyContent: 'space-between', alignItems: 'center' },
                      ]}
                    >
                      <Text style={styles.text}>{uiText('Only wake on change')}</Text>
                      <Switch
                        accessibilityLabel={uiText('Only wake on change')}
                        value={onlyOnChange}
                        onValueChange={setOnlyOnChange}
                      />
                    </View>
                  )}
                  <View
                    style={[styles.row, { justifyContent: 'space-between', alignItems: 'center' }]}
                  >
                    <Text style={styles.text}>{uiText('Coalesce while busy')}</Text>
                    <Switch
                      accessibilityLabel={uiText('Coalesce while busy')}
                      value={skipIfBusy}
                      onValueChange={setSkipIfBusy}
                    />
                  </View>
                  <View
                    style={[styles.row, { justifyContent: 'space-between', alignItems: 'center' }]}
                  >
                    <Text style={styles.text}>{uiText('Quiet hours (22:00–07:00)')}</Text>
                    <Switch
                      accessibilityLabel={uiText('Quiet hours (22:00–07:00)')}
                      value={quietEnabled}
                      onValueChange={setQuietEnabled}
                    />
                  </View>
                </View>
              )}
              <Text style={styles.muted}>
                {uiText('Time zone: {value0}', { value0: timezone })}
              </Text>
              <Action
                label={editingId ? uiText('Update wake-up') : uiText('Save wake-up')}
                disabled={!connected || busy}
                onPress={schedule}
              />
            </View>
          )}
          {wakeups.map((wakeup) => {
            const snoozed = isBotWakeupSnoozed(wakeup, nowMs)
            const autoDisabled =
              !wakeup.enabled &&
              (wakeup.consecutiveFailures ?? 0) >= BOT_WAKEUP_MAX_CONSECUTIVE_FAILURES
            const inBackoff =
              wakeup.enabled && Boolean(wakeup.retryAfter) && Date.parse(wakeup.retryAfter!) > nowMs

            return (
              <View key={wakeup.id} style={[styles.card, { gap: 8 }]}>
                <View
                  style={[
                    styles.row,
                    { justifyContent: 'space-between', alignItems: 'center', flexWrap: 'nowrap' },
                  ]}
                >
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={[styles.text, { fontWeight: '600' }]}>{wakeup.label}</Text>
                    <Text style={styles.muted}>
                      {formatBotWakeupSchedule(wakeup)}
                      {wakeup.source === 'bot' ? ` · ${uiText('Self-scheduled')}` : ''}
                      {wakeup.onlyOnChange ? ` · ${uiText('Only on change')}` : ''}
                    </Text>
                  </View>
                  <Switch
                    accessibilityLabel={uiText('Enable wake-up {value0}', { value0: wakeup.label })}
                    value={wakeup.enabled}
                    disabled={!connected || busy}
                    onValueChange={(checked) => toggle(wakeup, checked)}
                  />
                </View>
                <Text style={styles.muted}>{wakeup.prompt}</Text>
                <Text style={styles.muted}>
                  {autoDisabled
                    ? uiText('Auto-disabled after {value0} failures', {
                        value0: String(wakeup.consecutiveFailures),
                      })
                    : inBackoff && wakeup.retryAfter
                      ? uiText('Retrying at {value0}', {
                          value0: formatDateTime(wakeup.retryAfter),
                        })
                      : snoozed && wakeup.snoozedUntil
                        ? uiText('Snoozed until {value0}', {
                            value0: formatDateTime(wakeup.snoozedUntil),
                          })
                        : wakeup.enabled
                          ? uiText('Next: {value0}', { value0: formatDateTime(wakeup.wakeAt) })
                          : wakeup.lastFiredAt
                            ? uiText('Last ran: {value0}', {
                                value0: formatDateTime(wakeup.lastFiredAt),
                              })
                            : uiText('Paused')}
                </Text>
                {wakeup.lastOutcome && (
                  <Text style={styles.muted}>
                    {outcomeText(uiText, wakeup.lastOutcome)}
                    {wakeup.lastOutcomeReason ? ` — ${wakeup.lastOutcomeReason}` : ''}
                  </Text>
                )}
                {wakeup.lastError && <Text style={styles.error}>{wakeup.lastError}</Text>}
                <View style={styles.row}>
                  {autoDisabled && (
                    <Action
                      label={uiText('Retry')}
                      disabled={!connected || busy}
                      onPress={() => toggle(wakeup, true)}
                    />
                  )}
                  <Action
                    label={uiText('Wake now')}
                    secondary
                    disabled={!connected || busy || paused}
                    onPress={() => trigger(wakeup.id)}
                  />
                  <Action
                    label={uiText('Edit')}
                    secondary
                    disabled={!connected || busy}
                    onPress={() => startEdit(wakeup)}
                  />
                  {controlsSupported &&
                    wakeup.enabled &&
                    (snoozed ? (
                      <Action
                        label={uiText('Resume')}
                        secondary
                        disabled={!connected || busy}
                        onPress={() => snooze(wakeup, null)}
                      />
                    ) : (
                      <Action
                        label={uiText('Snooze 1h')}
                        secondary
                        disabled={!connected || busy}
                        onPress={() =>
                          snooze(wakeup, new Date(Date.now() + 60 * 60_000).toISOString())
                        }
                      />
                    ))}
                  {confirmDeleteId === wakeup.id ? (
                    <>
                      <Action
                        label={uiText('Confirm delete')}
                        secondary
                        destructive
                        disabled={!connected || busy}
                        onPress={() => remove(wakeup)}
                      />
                      <Action
                        label={uiText('Cancel')}
                        secondary
                        disabled={busy}
                        onPress={() => setConfirmDeleteId(null)}
                      />
                    </>
                  ) : (
                    <Action
                      label={uiText('Delete')}
                      secondary
                      destructive
                      disabled={!connected || busy}
                      onPress={() => setConfirmDeleteId(wakeup.id)}
                    />
                  )}
                </View>
              </View>
            )
          })}
          {!wakeups.length && !adding && (
            <Text style={styles.muted}>{uiText('No wake-ups scheduled.')}</Text>
          )}
        </>
      )}
    </View>
  )
}
