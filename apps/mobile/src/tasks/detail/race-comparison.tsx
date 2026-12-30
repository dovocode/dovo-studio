import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRaceComparison } from '@dovo/studio-core/race-comparison'
import { View, Pressable } from 'react-native'
import { AppScrollView as ScrollView } from '../../ui/layout/scroll'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'
import * as runtimeProvider from '../../runtime/connection/provider'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { useScreenActive } from '../../runtime/state/app-active'
import type { Task } from '@dovo/protocol'

function sameRaceTasks(
  left: readonly Task[] | undefined,
  right: readonly Task[] | undefined,
  raceId: string,
): boolean {
  if (left === right) return true
  if (!left || !right) return false
  let li = 0
  let ri = 0
  const isMember = (task: Task) => task.raceId === raceId && !task.archived && !task.archivedAt
  while (true) {
    while (li < left.length && !isMember(left[li]!)) li++
    while (ri < right.length && !isMember(right[ri]!)) ri++
    if (li >= left.length || ri >= right.length) return li >= left.length && ri >= right.length
    const a = left[li]!
    const b = right[ri]!
    if (
      a !== b &&
      (a.id !== b.id ||
        a.status !== b.status ||
        a.updatedAt !== b.updatedAt ||
        a.turns?.at(-1)?.id !== b.turns?.at(-1)?.id)
    )
      return false
    li++
    ri++
  }
}

export function RaceComparison({ raceId }: { raceId: string }) {
  const { connected, snapshot, connection } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      connected: runtime.connected,
      snapshot: runtime.snapshot,
      connection: runtime.connection,
    }),
    (left, right) =>
      left.connected === right.connected &&
      left.connection === right.connection &&
      (left.snapshot === right.snapshot ||
        (Boolean(left.snapshot) === Boolean(right.snapshot) &&
          left.snapshot?.modelRaceComparisonSupported ===
            right.snapshot?.modelRaceComparisonSupported &&
          sameRaceTasks(left.snapshot?.workspace.tasks, right.snapshot?.workspace.tasks, raceId))),
  )
  const screenActive = useScreenActive()
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const comparison = useRaceComparison(
    connected ? connection : null,
    snapshot,
    raceId,
    screenActive,
  )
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
        <ScrollView nestedScrollEnabled style={{ maxHeight: 320 }}>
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
            <View key={row.id} style={{ paddingVertical: 6, gap: 6 }}>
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
