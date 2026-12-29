import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  botExternalTrustPolicySchema,
  mutableStruct,
  type BotExternalTrustPolicy,
} from '@dovo/protocol'
import { useEffect, useState } from 'react'
import { View } from 'react-native'
import * as runtimeProvider from '../runtime/connection/provider'
import { useSelectedRuntime } from '../runtime/connection/selector'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { useTheme } from '../ui/theme'

const policyResult = mutableStruct({ policy: botExternalTrustPolicySchema })

/** Who may ask this Bot from outside Dovo. Owner only keeps the approved senders for later. */
export function BotTrustPolicy({ botId }: { botId: string }) {
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const { connected, call } = useSelectedRuntime(runtimeProvider, (runtime) => ({
    connected: runtime.connected,
    call: runtime.call,
  }))
  const [policy, setPolicy] = useState<BotExternalTrustPolicy>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!connected) return
    let active = true
    call('/api/bot-trust/policy/get', { botId }, policyResult)
      .then((result) => {
        if (!active) return
        setPolicy(result.policy)
        setError('')
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause))
      })
    return () => {
      active = false
    }
  }, [connected, call, botId, attempt])
  const choose = async (mode: BotExternalTrustPolicy['mode']) => {
    setBusy(true)
    setError('')
    try {
      // Another client can approve a sender while this screen is open.
      const latest = await call('/api/bot-trust/policy/get', { botId }, policyResult)
      const saved = await call(
        '/api/bot-trust/policy/set',
        { botId, policy: { ...latest.policy, mode } },
        policyResult,
      )
      setPolicy(saved.policy)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <View style={{ gap: 8 }}>
      <Text accessibilityRole="header" style={{ fontWeight: '600', fontSize: 14 }}>
        {uiText('Who can ask')}
      </Text>
      {!!policy && (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Action
              label={uiText('Only you')}
              secondary={policy.mode !== 'owner-only'}
              disabled={!connected || busy}
              onPress={() => void choose('owner-only')}
            />
            <Action
              label={uiText('Approved senders')}
              secondary={policy.mode !== 'allowlist'}
              disabled={!connected || busy}
              onPress={() => void choose('allowlist')}
            />
          </View>
          <Text style={styles.muted}>
            {policy.mode === 'owner-only'
              ? uiText(
                  'Messages from other people wait as access requests. Approved senders: {value0}.',
                  {
                    value0: policy.allowedSenders.length,
                  },
                )
              : uiText(
                  'Approved senders can start work with their own access. Approved senders: {value0}.',
                  {
                    value0: policy.allowedSenders.length,
                  },
                )}
          </Text>
        </>
      )}
      {!!error && (
        <>
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
          <Action
            secondary
            label={uiText('Retry')}
            disabled={!connected || busy}
            onPress={() => setAttempt((value) => value + 1)}
          />
        </>
      )}
    </View>
  )
}
