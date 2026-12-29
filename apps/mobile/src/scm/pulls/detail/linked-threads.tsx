import { Chip } from '../../../ui/controls/chip'
import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useEffectEvent, useState } from 'react'
import { AddPullsToThread } from '../list/add-to-thread'
import type { PullSummary } from '@dovo/protocol'
import { View } from 'react-native'
import {
  orderLinkedThreads,
  pullLinkedTasks,
  runtimeComputerName,
  watchRuntimeSettled,
} from '@dovo/protocol'
import { useRuntime } from '../../../runtime/connection/provider'
import { useNavigation } from '../../../shell/navigation'
import { useSheetNavigation } from '../../../ui/layout/sheet'
import { Action } from '../../../ui/controls/action'
import { Text } from '../../../ui/content/text'
import { useTheme } from '../../../ui/theme'

export function PullLinkedThreads({ pull }: { pull: PullSummary }) {
  const uiText = useInterfaceText()

  const [linking, setLinking] = useState(false)
  const { overviews } = useRuntime()
  const { navigate } = useNavigation()
  const navigateAfterSheet = useSheetNavigation()
  const { styles } = useTheme()
  const connections = JSON.stringify(overviews.map((runtime) => runtime.profile.connection))
  const subscribe = useEffectEvent(() =>
    overviews.map((runtime) => watchRuntimeSettled(runtime.profile.connection)),
  )
  useEffect(() => {
    const stops = subscribe()
    return () => stops.forEach((stop) => stop())
  }, [connections])
  const threads = orderLinkedThreads(
    overviews.flatMap((runtime) =>
      pullLinkedTasks(runtime.snapshot?.workspace.tasks ?? [], pull.url).map((task) => ({
        task,
        runtime,
      })),
    ),
  )
  return (
    <View accessibilityLabel={uiText('Linked Studio threads')} style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={[styles.muted, { flex: 1, minWidth: 0 }]}>
          <InterfaceText values={{ value0: threads.length }}>
            {'Linked threads · {value0}'}
          </InterfaceText>
        </Text>
        <Chip icon="link" label={uiText('Link thread')} onPress={() => setLinking(true)} />
      </View>
      {linking && <AddPullsToThread pulls={[pull]} onClose={() => setLinking(false)} />}
      {threads.map(({ task, runtime }) => (
        <Action
          key={JSON.stringify([runtime.profile.id, task.id])}
          secondary
          label={`${task.archivedAt ? uiText('Archived') + ' · ' : task.archived ? uiText('Settled') + ' · ' : ''}${task.title} · ${runtimeComputerName(runtime)}${runtime.connected ? '' : uiText(' · Offline')}`}
          onPress={() => navigateAfterSheet(() => navigate('tasks', task.id, runtime.profile.id))}
        />
      ))}
    </View>
  )
}
