import { useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { runClientEffect } from '@dovo/client-runtime'
import {
  botResultSchema,
  botWakeupPresets,
  inferBotAutoWakeChecks,
  type BotWakeup,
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

export function BotWakeupsSection({ task }: { task: Task }) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  const { connected, callEffect, supported, hostResources } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      connected: runtime.connected,
      callEffect: runtime.callEffect,
      supported: runtime.snapshot?.botWakeupsSupported === true,
      hostResources: runtime.snapshot?.hostResources,
    }),
  )
  const { act, busy, error } = useAction()
  const [adding, setAdding] = useState(false)
  const [presetId, setPresetId] = useState<string>('15m')
  const [label, setLabel] = useState('')
  const [prompt, setPrompt] = useState('')
  const [customCron, setCustomCron] = useState('')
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

  const schedule = () => {
    const chosen = botWakeupPresets.find((item) => item.id === presetId)
    const trimmedPrompt = prompt.trim()
    const trimmedLabel = label.trim() || chosen?.label || 'Scheduled wake-up'
    if (!trimmedPrompt) return
    const useCustomCron = presetId === 'custom'
    setNotice('')
    act(async () => {
      await runClientEffect(
        callEffect(
          '/api/bots/wakeup/upsert',
          {
            id: task.id,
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
        ),
      )
      setLabel('')
      setPrompt('')
      setCustomCron('')
      setAdding(false)
      setNotice('Wake-up scheduled.')
    })
  }

  const toggle = (wakeup: BotWakeup, enabled: boolean) => {
    setNotice('')
    act(async () => {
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

  const remove = (wakeupId: string) => {
    setNotice('')
    act(async () => {
      await runClientEffect(
        callEffect('/api/bots/wakeup/delete', { id: task.id, wakeupId }, botResultSchema),
      )
    })
  }

  const trigger = (wakeupId?: string) => {
    setNotice('')
    act(async () => {
      await runClientEffect(
        callEffect(
          '/api/bots/wakeup/trigger',
          { id: task.id, ...(wakeupId ? { wakeupId } : {}) },
          botResultSchema,
        ),
      )
      setNotice('Wake-up sent to Bot.')
    })
  }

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
              onPress={() => setAdding((current) => !current)}
            />
          </View>
          {!!error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          )}
          {!!notice && <Text style={styles.muted}>{notice}</Text>}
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
                    setLabel(check.label)
                    setPrompt(check.promptHint)
                    setPresetId('custom')
                    setCustomCron(check.suggestedSchedule)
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
                {[...botWakeupPresets, { id: 'custom', label: 'Custom cron' }].map((item) => {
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
                })}
              </ScrollView>
              {presetId === 'custom' && (
                <Field
                  label={uiText('Cron')}
                  value={customCron}
                  onChangeText={setCustomCron}
                  placeholder="0 9 * * 1-5"
                />
              )}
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
              <Text style={styles.muted}>
                {uiText('Time zone: {value0}', { value0: timezone })}
              </Text>
              <Action
                label={uiText('Save wake-up')}
                disabled={!connected || busy || !prompt.trim()}
                onPress={schedule}
              />
            </View>
          )}
          {wakeups.map((wakeup) => (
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
                    {wakeup.kind === 'recurring' ? wakeup.schedule : 'One-time'}
                    {wakeup.source === 'bot' ? ' · Self-scheduled' : ''}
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
                {wakeup.enabled
                  ? `Next: ${new Date(wakeup.wakeAt).toLocaleString()}`
                  : wakeup.lastFiredAt
                    ? `Last ran: ${new Date(wakeup.lastFiredAt).toLocaleString()}`
                    : 'Paused'}
              </Text>
              {wakeup.lastError && <Text style={styles.error}>{wakeup.lastError}</Text>}
              <View style={styles.row}>
                <Action
                  label={uiText('Wake now')}
                  secondary
                  disabled={!connected || busy || paused}
                  onPress={() => trigger(wakeup.id)}
                />
                <Action
                  label={uiText('Delete')}
                  secondary
                  destructive
                  disabled={!connected || busy}
                  onPress={() => remove(wakeup.id)}
                />
              </View>
            </View>
          ))}
          {!wakeups.length && !adding && (
            <Text style={styles.muted}>{uiText('No wake-ups scheduled.')}</Text>
          )}
        </>
      )}
    </View>
  )
}
