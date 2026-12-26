import { useState } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRaceComparison } from '@dovo/studio-core/race-comparison'
import { Alert, View, Pressable, ScrollView } from 'react-native'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { useTheme } from '../../ui/theme'
import * as runtimeProvider from '../../runtime/connection/provider'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { useScreenActive } from '../../runtime/state/app-active'
import { taskHref } from '../../shell/task-route'
import { responses, type Task } from '@dovo/protocol'
import { router } from 'expo-router'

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
  const { activeId, connected, snapshot, connection, call } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      activeId: runtime.activeId,
      connected: runtime.connected,
      snapshot: runtime.snapshot,
      connection: runtime.connection,
      call: runtime.call,
    }),
    (left, right) =>
      left.activeId === right.activeId &&
      left.connected === right.connected &&
      left.connection === right.connection &&
      left.call === right.call &&
      (left.snapshot === right.snapshot ||
        (Boolean(left.snapshot) === Boolean(right.snapshot) &&
          left.snapshot?.modelRaceComparisonSupported ===
            right.snapshot?.modelRaceComparisonSupported &&
          sameRaceTasks(left.snapshot?.workspace.tasks, right.snapshot?.workspace.tasks, raceId))),
  )
  const screenActive = useScreenActive()
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const [pickingId, setPickingId] = useState<string | null>(null)
  const [pickError, setPickError] = useState('')
  const comparison = useRaceComparison(
    connected ? connection : null,
    snapshot,
    raceId,
    screenActive,
  )
  if (!comparison.available) return null

  const pickWinner = (winnerId: string, label: string) => {
    if (!connected || pickingId) return
    Alert.alert(label, 'Keep this competitor and archive the other race threads?', [
      { text: uiText('Cancel'), style: 'cancel' },
      {
        text: uiText('Continue'),
        onPress: () => {
          setPickingId(winnerId)
          setPickError('')
          void call('/api/tasks/race/pick-winner', { raceId, winnerTaskId: winnerId }, responses.ok)
            .then(() => {
              if (activeId) router.replace(taskHref(activeId, winnerId))
            })
            .catch((cause: unknown) =>
              setPickError(cause instanceof Error ? cause.message : String(cause)),
            )
            .finally(() => setPickingId(null))
        },
      },
    ])
  }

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
          {!!pickError && (
            <Text accessibilityRole="alert" style={styles.error}>
              {pickError}
            </Text>
          )}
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
              <Action
                secondary
                label={pickingId === row.id ? uiText('Working…') : uiText('Continue')}
                disabled={!connected || Boolean(pickingId)}
                onPress={() => pickWinner(row.id, row.label)}
              />
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  )
}
