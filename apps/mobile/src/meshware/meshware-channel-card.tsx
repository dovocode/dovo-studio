import { View } from 'react-native'
import type {
  BlindedOracleGate,
  MeshwareChannel,
  MeshwarePeerGrant,
  ProtocolKernel,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { useTheme } from '../ui/theme'
import { summarizeMeshwareChannels } from './meshware-channel-summary'

export { summarizeMeshwareChannels, type MeshwareChannelsSummary } from './meshware-channel-summary'

export function MobileMeshwareChannelCard({
  supported,
  channels,
  kernels,
  oracleGates,
  grants = [],
  busy = false,
  onRefresh,
}: {
  supported: boolean
  channels: readonly MeshwareChannel[]
  kernels: readonly ProtocolKernel[]
  oracleGates: readonly BlindedOracleGate[]
  grants?: readonly MeshwarePeerGrant[]
  busy?: boolean
  onRefresh: () => void | Promise<void>
}) {
  const uiText = useInterfaceText()
  const { styles } = useTheme()

  if (!supported) {
    return (
      <View style={[styles.card, { gap: 6 }]}>
        <Text style={[styles.text, { fontWeight: '600' }]}>{uiText('Peer sharing')}</Text>
        <Text style={styles.muted}>
          {uiText('Update this computer to use peer sharing channels.')}
        </Text>
      </View>
    )
  }

  const summary = summarizeMeshwareChannels({ channels, kernels, oracleGates, grants })

  return (
    <View style={[styles.card, { gap: 10 }]}>
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <Text style={[styles.text, { fontWeight: '600' }]}>{uiText('Peer sharing')}</Text>
        <Action
          label={busy ? uiText('Loading…') : uiText('Refresh')}
          secondary
          disabled={busy}
          onPress={() => void onRefresh()}
        />
      </View>
      <Text style={styles.muted}>
        {uiText(
          '{value0} channels · {value1} kernels · {value2} lenses · {value3} verified gates',
          {
            value0: String(summary.channelCount),
            value1: String(summary.kernelCount),
            value2: String(summary.totalLenses),
            value3: String(summary.passedOracleGates),
          },
        )}
      </Text>
      {summary.activeGrantCount > 0 && (
        <Text style={[styles.muted, { fontSize: 12 }]}>
          {uiText('{value0} active counterparty grants', {
            value0: String(summary.activeGrantCount),
          })}
        </Text>
      )}
      {summary.channelCount === 0 && (
        <Text style={[styles.muted, { fontSize: 12 }]}>
          {uiText('No peer sharing channels registered on this computer yet.')}
        </Text>
      )}
    </View>
  )
}
