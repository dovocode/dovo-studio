import { mutableArray, mutableStruct } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Schema } from 'effect'
import { useCallback, useEffect, useState } from 'react'
import { View } from 'react-native'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { useTheme } from '../../ui/theme'
import { lockedUseAuditLabel } from '../../workspace/locked-use-session'

const auditSchema = mutableStruct({
  events: mutableArray(
    mutableStruct({
      id: Schema.String,
      action: Schema.String,
      actor: Schema.NullOr(Schema.String),
      timestamp: Schema.String,
      detail: Schema.NullOr(Schema.String),
    }),
  ),
})
const relockSchema = mutableStruct({ relocked: Schema.Boolean, cancelledRuns: Schema.Number })

export type LockedUseRequest = <S extends Schema.Codec<unknown, unknown, never, never>>(
  path: string,
  input: unknown,
  schema: S,
) => Promise<S['Type']>

/** The emergency relock and the events that explain who unlocked the computer. */
export function LockedUseControls({
  request,
  disabled = false,
}: {
  request: LockedUseRequest
  disabled?: boolean
}) {
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const [events, setEvents] = useState<(typeof auditSchema.Type)['events']>()
  const [historyError, setHistoryError] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string }>()
  const loadHistory = useCallback(async () => {
    try {
      setEvents((await request('/api/locked-use/audit', { limit: 50 }, auditSchema)).events)
      setHistoryError('')
    } catch (cause) {
      setHistoryError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [request])
  useEffect(() => {
    if (!disabled) void loadHistory()
  }, [disabled, loadHistory])
  const relock = async () => {
    setBusy(true)
    setResult(undefined)
    try {
      const { relocked, cancelledRuns } = await request(
        '/api/locked-use/panic-relock',
        {},
        relockSchema,
      )
      setResult(
        relocked
          ? {
              ok: true,
              text: uiText('Relocked. Access is revoked. Stopped runs: {value0}.', {
                value0: cancelledRuns,
              }),
            }
          : {
              ok: false,
              text: uiText(
                'The computer did not confirm the relock. Try again, or lock it yourself.',
              ),
            },
      )
    } catch (cause) {
      setResult({ ok: false, text: cause instanceof Error ? cause.message : String(cause) })
    } finally {
      setBusy(false)
    }
    await loadHistory()
  }
  return (
    <View style={{ gap: 8 }}>
      <Action
        label={busy ? uiText('Relocking…') : uiText('Relock & revoke now')}
        disabled={disabled || busy}
        onPress={() => void relock()}
      />
      <Text style={styles.muted}>
        {uiText('Stops the agent, revokes its access and locks the computer again.')}
      </Text>
      {result && (
        <Text accessibilityRole="alert" style={result.ok ? styles.muted : styles.error}>
          {result.text}
        </Text>
      )}
      <Text accessibilityRole="header" style={[styles.text, { fontWeight: '600' }]}>
        {uiText('Unlock history')}
      </Text>
      {!!historyError && <Text style={styles.error}>{historyError}</Text>}
      {events?.length === 0 && (
        <Text style={styles.muted}>{uiText('No unlocks on this computer yet.')}</Text>
      )}
      {events?.map((event) => (
        <View key={event.id} style={{ gap: 2, paddingVertical: 4 }}>
          <Text style={styles.text}>{uiText(lockedUseAuditLabel(event.action))}</Text>
          <Text style={styles.muted}>
            {[new Date(event.timestamp).toLocaleString(), event.actor, event.detail]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </View>
      ))}
    </View>
  )
}
