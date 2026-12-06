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

type TactileControl = { id: string; label: string; enabled: boolean; reason?: string }
type GateResult = { canAdvance: boolean; phase: string; reason: string }
type RaceResult = {
  winnerRequestId: string | null
  requests: Array<{ requestId: string; deviceId: string; status: string }>
}

export default function FrontierLabsScreen() {
  const uiText = useInterfaceText()
  const { connected, call } = useRuntime()
  const { colors, styles } = useTheme()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [proofState, setProofState] = useState<'passed' | 'failed' | 'stale'>('passed')
  const [controls, setControls] = useState<TactileControl[]>([
    { id: 'promote', label: 'Promote abc1234', enabled: true },
  ])
  const [deviceLocked, setDeviceLocked] = useState(true)
  const [releaseGate, setReleaseGate] = useState<GateResult | null>(null)
  const [raceResult, setRaceResult] = useState<RaceResult | null>(null)

  const run = async (fn: () => Promise<void>, haptic: 'success' | 'warning' = 'success') => {
    if (busy || !connected) return
    triggerNotificationHaptic(haptic)
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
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

      {/* 1. Proof-Gated Tactile Remote */}
      <View style={[styles.card, { gap: 10 }]}>
        <Text style={[styles.text, { fontWeight: '600' }]}>
          {uiText('Proof-Gated Tactile Remote')}
        </Text>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {(['passed', 'failed', 'stale'] as const).map((state) => (
            <Pressable
              key={state}
              accessibilityRole="button"
              onPress={() => {
                setProofState(state)
                void run(
                  async () => {
                    const res = (await call(
                      '/api/labs/tactile-remote',
                      {
                        revision: 'abc1234',
                        proofState: state,
                        exactRevisionMatch: true,
                        canRollback: true,
                      },
                      anySchema,
                    )) as { controls: TactileControl[] }
                    setControls(res.controls)
                  },
                  state === 'failed' ? 'warning' : 'success',
                )
              }}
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
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {controls.map((c) => (
            <Action
              key={c.id}
              label={c.enabled ? `✓ ${c.label}` : `🔒 ${c.label}`}
              secondary={!c.enabled}
              disabled={!c.enabled}
              onPress={() => triggerNotificationHaptic(c.id === 'rollback' ? 'warning' : 'success')}
            />
          ))}
        </View>
      </View>

      {/* 2. Physical-Device Release Gate */}
      <View style={[styles.card, { gap: 10 }]}>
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
            label={uiText('Check readiness')}
            disabled={busy || !connected}
            onPress={() =>
              void run(async () => {
                const res = (await call(
                  '/api/devices/release-gate',
                  {
                    targetRevision: 'abc1234',
                    linuxTestRevision: 'abc1234',
                    linuxPassed: true,
                    macSignedRevision: 'abc1234',
                    macSigned: true,
                    deviceVerifiedRevision: 'abc1234',
                    deviceVerified: !deviceLocked,
                    deviceLocked,
                  },
                  anySchema,
                )) as GateResult
                setReleaseGate(res)
              })
            }
          />
        </View>
        {releaseGate && (
          <Text
            style={[styles.muted, { color: releaseGate.canAdvance ? colors.accent : colors.text }]}
          >
            {releaseGate.canAdvance ? '✓ Ready to advance · ' : '⏸ '}
            {releaseGate.reason}
          </Text>
        )}
      </View>

      {/* 3. One-Tap Real-Phone Race */}
      <View style={[styles.card, { gap: 10 }]}>
        <Text style={[styles.text, { fontWeight: '600' }]}>
          {uiText('On-Command Real-Phone Race')}
        </Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Action
            label={uiText('Run: iOS first')}
            disabled={busy || !connected}
            onPress={() =>
              void run(async () => {
                await call(
                  '/api/dev/race-gate',
                  { action: 'create', gateId: 'mobile-seat', resource: 'seat-1' },
                  anySchema,
                )
                await call(
                  '/api/dev/race-gate',
                  { action: 'hold', gateId: 'mobile-seat', requestId: 'ios', deviceId: 'iPhone' },
                  anySchema,
                )
                await call(
                  '/api/dev/race-gate',
                  {
                    action: 'hold',
                    gateId: 'mobile-seat',
                    requestId: 'android',
                    deviceId: 'Android',
                  },
                  anySchema,
                )
                await call(
                  '/api/dev/race-gate',
                  {
                    action: 'release',
                    gateId: 'mobile-seat',
                    requestId: 'ios',
                    releaseId: `ios-${Date.now()}`,
                  },
                  anySchema,
                )
                const res = (await call(
                  '/api/dev/race-gate',
                  {
                    action: 'release',
                    gateId: 'mobile-seat',
                    requestId: 'android',
                    releaseId: `and-${Date.now()}`,
                  },
                  anySchema,
                )) as { gate: RaceResult }
                setRaceResult(res.gate)
              })
            }
          />
          <Action
            secondary
            label={uiText('Flip: Android first')}
            disabled={busy || !connected}
            onPress={() =>
              void run(async () => {
                await call(
                  '/api/dev/race-gate',
                  { action: 'create', gateId: 'mobile-seat', resource: 'seat-1' },
                  anySchema,
                )
                await call(
                  '/api/dev/race-gate',
                  { action: 'hold', gateId: 'mobile-seat', requestId: 'ios', deviceId: 'iPhone' },
                  anySchema,
                )
                await call(
                  '/api/dev/race-gate',
                  {
                    action: 'hold',
                    gateId: 'mobile-seat',
                    requestId: 'android',
                    deviceId: 'Android',
                  },
                  anySchema,
                )
                await call(
                  '/api/dev/race-gate',
                  {
                    action: 'release',
                    gateId: 'mobile-seat',
                    requestId: 'android',
                    releaseId: `and-${Date.now()}`,
                  },
                  anySchema,
                )
                const res = (await call(
                  '/api/dev/race-gate',
                  {
                    action: 'release',
                    gateId: 'mobile-seat',
                    requestId: 'ios',
                    releaseId: `ios-${Date.now()}`,
                  },
                  anySchema,
                )) as { gate: RaceResult }
                setRaceResult(res.gate)
              }, 'warning')
            }
          />
        </View>
        {raceResult && (
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {raceResult.requests.map((r) => (
              <Text
                key={r.requestId}
                style={[
                  styles.muted,
                  { color: r.status === 'won' ? colors.accent : colors.muted, fontWeight: '600' },
                ]}
              >
                {r.deviceId}: {r.status}
              </Text>
            ))}
          </View>
        )}
      </View>

      {!!error && <Text style={styles.error}>{error}</Text>}
    </ScrollView>
  )
}
