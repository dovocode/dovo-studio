import { View } from 'react-native'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'

/** Forges send lowercase states such as `open`. Trackers send their own workflow names. */
export const issueStateLabel = (state: string) => state.charAt(0).toUpperCase() + state.slice(1)

export function IssueStatePill({ state }: { state: string }) {
  const { colors, styles, highContrast } = useTheme()
  return (
    <View
      style={{
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 999,
        backgroundColor: colors.surface,
        borderWidth: highContrast ? 1 : 0.5,
        borderColor: colors.border,
      }}
    >
      <Text style={[styles.muted, { fontSize: 12, fontWeight: '600' }]}>
        {issueStateLabel(state)}
      </Text>
    </View>
  )
}
