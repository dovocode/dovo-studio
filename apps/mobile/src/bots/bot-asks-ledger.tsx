import { View } from 'react-native'
import { designTokens } from '@dovo/design'
import type { BotAskRecord } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'

const askStateLabels = {
  waiting: 'Waiting',
  answered: 'Answered',
  delivered: 'Delivered',
  dismissed: 'Dismissed',
} as const satisfies Record<BotAskRecord['state'], string>

/** What a Bot asked, and whether the answer reached it. */
export function MobileBotAsksLedger({ asks }: { asks: readonly BotAskRecord[] }) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  if (asks.length === 0) return null
  return (
    <View>
      {asks.map((ask) => (
        <View
          key={ask.id}
          style={{
            minHeight: designTokens.touchTarget,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            paddingVertical: 8,
          }}
        >
          <Text style={{ flex: 1, minWidth: 0, fontSize: 14, lineHeight: 20 }} numberOfLines={2}>
            {ask.prompt}
          </Text>
          <Text style={[styles.caption, ask.state === 'waiting' && { color: colors.warning }]}>
            {uiText(askStateLabels[ask.state])}
          </Text>
        </View>
      ))}
    </View>
  )
}
