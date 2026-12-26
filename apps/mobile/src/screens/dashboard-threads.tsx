import { useMemo } from 'react'
import { View } from 'react-native'
import { dashboardThreads, taskThreadInputSummary } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRuntime } from '../runtime/connection/provider'
import { useMobilePreferences } from '../runtime/preferences/app-preferences'
import { useNavigation } from '../shell/navigation'
import { taskListProjection } from '../tasks/list/task-list-projection'
import { TaskListRow } from '../tasks/list/task-list-row'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'

/** The Threads list row, so a dashboard shows the same status, project and age. */
export function DashboardThreads() {
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const { overviews, activeId } = useRuntime()
  const { threadDensity } = useMobilePreferences()
  const { navigate } = useNavigation()
  const rows = useMemo(() => {
    const overview = overviews.find((entry) => entry.profile.id === activeId)
    if (!overview) return []
    const projected = [...taskListProjection([overview], Date.now()).values()]
    return dashboardThreads(overview.snapshot?.workspace.tasks ?? []).flatMap((task) => {
      const entry = projected.find((candidate) => candidate.row.task.id === task.id)
      return entry
        ? [{ ...entry, inputText: taskThreadInputSummary(overview.snapshot, task.id)?.inputText }]
        : []
    })
  }, [overviews, activeId])
  if (!rows.length) return <Text style={styles.muted}>{uiText('No threads yet')}</Text>
  return (
    <View>
      {rows.map(({ row, owner, inputText }) => {
        const open = () => navigate('tasks', row.task.id, row.runtimeId)
        return (
          <TaskListRow
            key={row.task.id}
            row={row}
            owner={owner}
            inputText={inputText}
            now={Date.now()}
            density={threadDensity}
            testID={`Dashboard thread ${row.task.title}`}
            disabled={false}
            commands={{ open, details: open }}
          />
        )
      })}
    </View>
  )
}
