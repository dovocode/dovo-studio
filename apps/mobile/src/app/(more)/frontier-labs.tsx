import { useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { router } from 'expo-router'
import { Schema } from 'effect'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRuntime } from '../../runtime/connection/provider'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { triggerNotificationHaptic } from '../../ui/haptics'
import { useTheme } from '../../ui/theme'

const anySchema = Schema.Unknown

export default function FrontierLabsScreen() {
  const uiText = useInterfaceText()
  const { connected, call } = useRuntime()
  const { colors, styles } = useTheme()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [output, setOutput] = useState('')
  const [proofState, setProofState] = useState<'passed' | 'failed' | 'stale'>('passed')
  const [deviceLocked, setDeviceLocked] = useState(true)

  const runApi = (
    path: string,
    body?: unknown,
    haptic: 'success' | 'warning' = 'success',
    method: 'GET' | 'POST' = 'POST',
  ) => {
    if (busy || !connected) return
    triggerNotificationHaptic(haptic)
    setBusy(true)
    setError('')
    void call(path, body, anySchema, method)
      .then((res) => setOutput(JSON.stringify(res, null, 2)))
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusy(false))
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={[styles.title, { fontSize: 20 }]}>{uiText('Frontier Labs')}</Text>
        <Pressable accessibilityRole="button" onPress={() => router.back()}>
          <Text style={[styles.muted, { color: colors.accent, fontWeight: '600' }]}>
            {uiText('Done')}
          </Text>
        </Pressable>
      </View>

      <View style={[styles.card, { gap: 8 }]}>
        <Text style={[styles.text, { fontWeight: '600' }]}>
          {uiText('Tactile Remote Controls')}
        </Text>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {(['passed', 'failed', 'stale'] as const).map((state) => (
            <Pressable
              key={state}
              accessibilityRole="button"
              onPress={() => setProofState(state)}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 5,
                borderRadius: 999,
                backgroundColor: proofState === state ? colors.accent : colors.surface,
                borderWidth: 0.5,
                borderColor: colors.border,
              }}
            >
              <Text
                style={[
                  styles.muted,
                  {
                    color: proofState === state ? colors.onAccent : colors.text,
                    fontWeight: '600',
                  },
                ]}
              >
                {state}
              </Text>
            </Pressable>
          ))}
        </View>
        <Action
          label={uiText('Compile proof-gated controls')}
          disabled={busy || !connected}
          onPress={() =>
            runApi(
              '/api/labs/tactile-remote',
              { revision: 'abc1234', proofState, exactRevisionMatch: true, canRollback: true },
              proofState === 'failed' ? 'warning' : 'success',
            )
          }
        />
      </View>

      <View style={[styles.card, { gap: 8 }]}>
        <Text style={[styles.text, { fontWeight: '600' }]}>
          {uiText('Physical-Device Release Gate')}
        </Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Action
            secondary
            label={deviceLocked ? uiText('iPhone: Locked') : uiText('iPhone: Unlocked')}
            onPress={() => setDeviceLocked((v) => !v)}
          />
          <Action
            label={uiText('Evaluate gate')}
            disabled={busy || !connected}
            onPress={() =>
              runApi('/api/devices/release-gate', {
                targetRevision: 'abc1234',
                linuxTestRevision: 'abc1234',
                linuxPassed: true,
                macSignedRevision: 'abc1234',
                macSigned: true,
                deviceVerifiedRevision: 'abc1234',
                deviceVerified: !deviceLocked,
                deviceLocked,
              })
            }
          />
        </View>
      </View>

      <View style={[styles.card, { gap: 8 }]}>
        <Text style={[styles.text, { fontWeight: '600' }]}>
          {uiText('On-Command Real-Phone Race Gate')}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Action
            secondary
            label={uiText('Create')}
            disabled={busy || !connected}
            onPress={() =>
              runApi('/api/dev/race-gate', {
                action: 'create',
                gateId: 'mobile-seat',
                resource: 'seat-1',
              })
            }
          />
          <Action
            secondary
            label={uiText('Hold both')}
            disabled={busy || !connected}
            onPress={() =>
              runApi('/api/dev/race-gate', {
                action: 'hold',
                gateId: 'mobile-seat',
                requestId: 'ios',
                deviceId: 'iphone',
              })
            }
          />
          <Action
            label={uiText('Release iOS')}
            disabled={busy || !connected}
            onPress={() =>
              runApi('/api/dev/race-gate', {
                action: 'release',
                gateId: 'mobile-seat',
                requestId: 'ios',
                releaseId: `rel-${Date.now()}`,
              })
            }
          />
          <Action
            secondary
            label={uiText('Reset')}
            disabled={busy || !connected}
            onPress={() =>
              runApi('/api/dev/race-gate', { action: 'reset', gateId: 'mobile-seat' }, 'warning')
            }
          />
        </View>
      </View>

      <View style={[styles.card, { gap: 8 }]}>
        <Text style={[styles.text, { fontWeight: '600' }]}>
          {uiText('Fleet Diagnostics & Labs')}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Action
            secondary
            label={uiText('Device reservations')}
            disabled={busy || !connected}
            onPress={() => runApi('/api/devices/reservations', undefined, 'success', 'GET')}
          />
          <Action
            secondary
            label={uiText('Model scorecard')}
            disabled={busy || !connected}
            onPress={() => runApi('/api/analytics/model-scorecard', undefined, 'success', 'GET')}
          />
          <Action
            secondary
            label={uiText('Chaos suite')}
            disabled={busy || !connected}
            onPress={() => runApi('/api/labs/chaos-suite', undefined, 'success', 'GET')}
          />
        </View>
      </View>

      {!!error && <Text style={styles.error}>{error}</Text>}
      {!!output && (
        <View style={[styles.card, { backgroundColor: colors.surface }]}>
          <Text style={[styles.muted, { fontFamily: 'Menlo', fontSize: 11 }]}>{output}</Text>
        </View>
      )}
    </ScrollView>
  )
}
