import { View } from 'react-native'
import type {
  BehavioralFork,
  BlindProvingVerdict,
  TacticCapsule,
  TacticPeerTrust,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { useTheme } from '../ui/theme'
import { summarizeTacticCommons } from './tactic-commons-summary'

export { summarizeTacticCommons, type TacticCommonsSummary } from './tactic-commons-summary'

export function MobileTacticCommonsCard({
  supported,
  capsules,
  forks,
  verdicts,
  trustedPeers = [],
  busy = false,
  onRefresh,
}: {
  supported: boolean
  capsules: readonly TacticCapsule[]
  forks: readonly BehavioralFork[]
  verdicts: readonly BlindProvingVerdict[]
  trustedPeers?: readonly TacticPeerTrust[]
  busy?: boolean
  onRefresh: () => void | Promise<void>
}) {
  const uiText = useInterfaceText()
  const { styles } = useTheme()

  if (!supported) {
    return (
      <View style={[styles.card, { gap: 6 }]}>
        <Text style={[styles.text, { fontWeight: '600' }]}>{uiText('Tactic Commons')}</Text>
        <Text style={styles.muted}>
          {uiText('Update this computer to use tactic capsules and behavioral forks.')}
        </Text>
      </View>
    )
  }

  const summary = summarizeTacticCommons({ capsules, forks, verdicts, trustedPeers })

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
        <Text style={[styles.text, { fontWeight: '600' }]}>{uiText('Tactic Commons')}</Text>
        <Action
          label={busy ? uiText('Loading…') : uiText('Refresh')}
          secondary
          disabled={busy}
          onPress={() => void onRefresh()}
        />
      </View>
      <Text style={styles.muted}>
        {uiText('{value0} verified capsules · {value1} active forks · {value2} auto-retired', {
          value0: `${summary.verifiedCapsuleCount}/${summary.capsuleCount}`,
          value1: String(summary.activeForkCount),
          value2: String(summary.retiredForkCount),
        })}
      </Text>
      {summary.trustedPeerCount > 0 && (
        <Text style={[styles.muted, { fontSize: 12 }]}>
          {uiText('{value0} trusted signed capsule peers', {
            value0: String(summary.trustedPeerCount),
          })}
        </Text>
      )}
      {summary.capsuleCount === 0 && summary.activeForkCount === 0 && (
        <Text style={[styles.muted, { fontSize: 12 }]}>
          {uiText('No tactic capsules or behavioral forks recorded on this computer yet.')}
        </Text>
      )}
    </View>
  )
}
