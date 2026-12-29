import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { runtimeIconName } from '../runtime/connection/runtime-icon-name'
import { runtimeComputerName } from '@dovo/protocol'
import { SettingsChoice as Choice } from './settings-controls'
import { useRef, useState } from 'react'
import { Alert, View } from 'react-native'
import { randomUUID } from 'expo-crypto'
import { resetCreditsSchema, resetCreditResultSchema, type PlanLimit } from '@dovo/protocol'
import type { Schema } from 'effect'
import * as runtimeProvider from '../runtime/connection/provider'
import { sameArrayBy, useSelectedRuntime } from '../runtime/connection/selector'
import { SettingsAction as Action } from './settings-controls'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'
export function ResetCredits({ window }: { window: PlanLimit & { sourceId?: string } }) {
  const uiText = useInterfaceText()

  const { styles } = useTheme()

  const { sources, readRuntime, refreshRuntime } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      sources: runtime.overviews.flatMap((entry) => {
        const limit = entry.snapshot?.workspace.planLimits?.find(
          (limit) =>
            limit.provider === window.provider &&
            limit.account?.id === window.account?.id &&
            (!!limit.sourceTaskId || !!limit.agentId),
        )
        return limit && entry.connected
          ? [
              {
                profile: entry.profile,
                icon: runtimeIconName(entry.snapshot?.runtimeIcon),
                previewSupported: entry.snapshot?.resetCreditPreviewSupported === true,
                taskId:
                  limit.sourceTaskId &&
                  entry.snapshot?.workspace.tasks.some((task) => task.id === limit.sourceTaskId)
                    ? limit.sourceTaskId
                    : undefined,
                agentId: limit.agentId,
              },
            ]
          : []
      }),
      readRuntime: runtime.readRuntime,
      refreshRuntime: runtime.refreshRuntime,
    }),
    (a, b) =>
      a.readRuntime === b.readRuntime &&
      a.refreshRuntime === b.refreshRuntime &&
      sameArrayBy(
        a.sources,
        b.sources,
        (left, right) =>
          left.profile === right.profile &&
          left.icon === right.icon &&
          left.previewSupported === right.previewSupported &&
          left.taskId === right.taskId &&
          left.agentId === right.agentId,
      ),
  )
  const [runtimeId, setRuntimeId] = useState(window.sourceId ?? '')
  const source = sources.find((source) => source.profile.id === runtimeId) ?? sources[0]
  const profile = source?.profile
  const [credits, setCredits] = useState<Schema.Schema.Type<typeof resetCreditsSchema> | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [outcome, setOutcome] = useState('')
  const attempt = useRef<string | undefined>(undefined)
  const spending = useRef(false)
  const selection = JSON.stringify([
    profile?.id,
    window.provider,
    window.account?.id,
    source?.agentId,
    source?.taskId,
  ])
  const latest = useRef(selection)
  latest.current = selection
  const [checked, setChecked] = useState('')
  const preview = source?.previewSupported && checked === selection ? credits?.preview : undefined
  const input = { taskId: source?.taskId, agentId: source?.agentId, accountId: window.account?.id }
  const load = async () => {
    if (!profile) return
    const data = await readRuntime(
      profile,
      '/api/usage/resets/read',
      input,
      resetCreditsSchema,
      'POST',
    )
    if (latest.current !== selection) return
    attempt.current = data.pendingAttemptId
    setChecked(selection)
    setCredits(data)
    await refreshRuntime(profile)
  }
  const check = async () => {
    setBusy(true)
    setError('')
    try {
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  const consume = async () => {
    if (!profile || busy || spending.current || !preview || latest.current !== selection) return
    spending.current = true
    setBusy(true)
    setError('')
    attempt.current ??= randomUUID()
    try {
      const result = await readRuntime(
        profile,
        '/api/usage/resets/consume',
        {
          ...input,
          creditId: credits?.credits[0]?.id,
          confirmation: preview.confirmation,
          idempotencyKey: attempt.current,
        },
        resetCreditResultSchema,
        'POST',
      )
      setOutcome(`Provider result: ${result.outcome}`)
      attempt.current = undefined
      setCredits(null)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      spending.current = false
      setBusy(false)
    }
  }
  return (
    <View style={{ gap: 6 }}>
      {sources.length > 1 && (
        <Choice
          label={uiText('Server for reset')}
          value={profile?.id ?? ''}
          disabled={busy}
          items={sources.map((source) => ({
            id: source.profile.id,
            name: runtimeComputerName(source),
            icon: source.icon,
          }))}
          onChange={(id) => {
            setRuntimeId(id)
            setCredits(null)
            setError('')
          }}
        />
      )}
      <Action
        secondary
        label={busy ? uiText('Contacting provider…') : uiText('Check reset credits')}
        disabled={busy || !profile || !window.account || (!source?.taskId && !source?.agentId)}
        onPress={() => void check()}
      />
      {credits && checked === selection && (
        <>
          <Text style={styles.muted}>
            {credits.supported
              ? uiText('{value0} resets available', { value0: credits.availableCount })
              : credits.reason}
          </Text>
          {credits.availableCount > 0 && !credits.credits.length && (
            <Text style={styles.muted}>
              <InterfaceText>{'Credit expiry details not reported.'}</InterfaceText>
            </Text>
          )}
          {credits.credits.map((credit) => (
            <Text key={credit.id} style={styles.muted}>
              {credit.title} ·{' '}
              {credit.expiresAt
                ? uiText('Expires {value0}', {
                    value0: new Date(credit.expiresAt).toLocaleString(),
                  })
                : uiText('Expiry not reported')}
            </Text>
          ))}
          {credits.availableCount > 0 && (
            <Text style={styles.muted}>
              {preview
                ? uiText('{value0} · Reset {value1} · Unaffected {value2}', {
                    value0: window.account?.label,
                    value1: preview.eligible.join(', '),
                    value2: preview.unaffected.join(', ') || uiText('None'),
                  })
                : uiText('The affected limits could not be verified. Reset is unavailable.')}
            </Text>
          )}
          {preview && (
            <Action
              label={uiText('Use reset')}
              disabled={busy}
              onPress={() =>
                Alert.alert(
                  uiText('Use one reset credit?'),
                  uiText(
                    'Spend one of {value0} credits for {value1} to reset {value2}? Unaffected limits include {value3}.',
                    {
                      value0: credits.availableCount,
                      value1: window.account?.label,
                      value2: preview.eligible.join(', '),
                      value3: preview.unaffected.join(', ') || uiText('None'),
                    },
                  ),
                  [
                    { text: uiText('Cancel'), style: 'cancel' },
                    { text: uiText('Use reset'), onPress: () => void consume() },
                  ],
                )
              }
            />
          )}
        </>
      )}
      {!!outcome && <Text style={styles.muted}>{outcome}</Text>}
      {!!error && <Text style={styles.error}>{error}</Text>}
    </View>
  )
}
