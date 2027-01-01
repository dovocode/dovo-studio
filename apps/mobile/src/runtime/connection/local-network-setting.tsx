import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { canUseLocalNetwork } from '@dovo/protocol'
import { View } from 'react-native'
import { Text } from '../../ui/content/text'
import { Switch } from '../../ui/controls/switch'
import { useAction } from '../../ui/controls/use-action'
import { useTheme } from '../../ui/theme'
import { useRuntime } from './provider'
import { unsupportedFeatureText } from './runtime-support'

/** Opt in to a QR-paired computer's own LAN and VPN addresses. */
export function LocalNetworkSetting() {
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const runtime = useRuntime()
  const { profile, snapshot, setLocalNetworkEffect } = runtime
  const { busy, error, act } = useAction()
  if (!profile || !canUseLocalNetwork(profile.connection)) return null
  const enabled = profile.connection.localNetwork === true
  const supported = snapshot?.peerLocalNetworkSupported === true
  const label = uiText('Use local network when available')
  return (
    <View style={{ gap: 6 }}>
      <View style={[styles.row, { justifyContent: 'space-between' }]}>
        <Text style={[styles.text, { flex: 1 }]}>{label}</Text>
        <Switch
          accessibilityLabel={label}
          value={enabled}
          // An older computer cannot turn this on, but the choice stays reversible.
          disabled={busy || (!supported && !enabled)}
          onValueChange={(value) => act(() => setLocalNetworkEffect(profile.id, value))}
        />
      </View>
      <Text style={styles.muted}>
        {supported
          ? uiText(
              'Connect directly over LAN or VPN when this computer answers, and use Dovo Connect when you are away. Local connections can use HTTP without Dovo Connect encryption.',
            )
          : unsupportedFeatureText(
              runtime,
              uiText('Update Dovo on this computer to connect over its local network.'),
              uiText,
            )}
      </Text>
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
    </View>
  )
}
