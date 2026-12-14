import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRaceComparison } from '@dovo/studio-core/race-comparison'
import { View, Pressable, ScrollView } from 'react-native'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'
import { useRuntime } from '../../runtime/connection/provider'

export function RaceComparison({ raceId }: { raceId: string }) {
  const { connected, snapshot, connection } = useRuntime()
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const comparison = useRaceComparison(connected ? connection : null, snapshot, raceId)
  if (!comparison.available) return null
  return (
    <View style={{ paddingHorizontal: 16 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: comparison.expanded }}
        onPress={comparison.toggle}
        style={{ paddingVertical: 12 }}
      >
        <Text>{comparison.title}</Text>
      </Pressable>
      {comparison.expanded && (
        <ScrollView nestedScrollEnabled style={{ maxHeight: 260 }}>
          <Text style={styles.muted}>{comparison.description}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
            <Pressable
              accessibilityRole="button"
              disabled={comparison.busy}
              onPress={() => void comparison.run()}
              style={{ paddingVertical: 12 }}
            >
              <Text>{comparison.action}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={comparison.busy}
              onPress={() => void comparison.refresh()}
              style={{ paddingVertical: 12 }}
            >
              <Text>{uiText('Refresh')}</Text>
            </Pressable>
          </View>
          {comparison.error && <Text accessibilityRole="alert">{comparison.error}</Text>}
          {comparison.checkedAt && (
            <Text style={styles.muted}>{new Date(comparison.checkedAt).toLocaleString()}</Text>
          )}
          {comparison.recommendation && <Text>{comparison.recommendation}</Text>}
          {comparison.rows.map((row) => (
            <View key={row.id} style={{ paddingVertical: 4 }}>
              <Text>
                {row.label} · {row.revision.slice(0, 8)}
              </Text>
              <Text style={styles.muted}>{row.result}</Text>
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  )
}
