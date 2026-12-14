import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { router } from 'expo-router'
import { useCallback } from 'react'
import { View } from 'react-native'
import { WorkbenchScene } from '../../../shell/workbench'
import { useTaskPanes } from '../../../shell/task-panes'
import * as runtimeProvider from '../../../runtime/connection/provider'
import type { Runtime } from '../../../runtime/connection/context'
import { useSelectedRuntime } from '../../../runtime/connection/selector'
import { Action } from '../../../ui/controls/action'
import { Text } from '../../../ui/content/text'
import { ScreenHeader } from '../../../ui/layout/screen-header'
import { useTheme } from '../../../ui/theme'
export default function Screen() {
  const uiText = useInterfaceText()

  const { expanded } = useTaskPanes()
  const { styles } = useTheme()
  const hasConnectedRuntime = useSelectedRuntime(
    runtimeProvider,
    useCallback(
      (runtime: Runtime) => expanded && runtime.overviews.some((entry) => entry.connected),
      [expanded],
    ),
  )
  if (!expanded) return <WorkbenchScene tab="tasks" />
  return (
    <View
      style={[
        styles.screen,
        { alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
      ]}
    >
      <ScreenHeader title={uiText('Threads')} hidden />
      <Text style={styles.title}>
        <InterfaceText>{'Select a thread'}</InterfaceText>
      </Text>
      <Text style={[styles.muted, { textAlign: 'center' }]}>
        <InterfaceText>{'Open a thread from the list, or start something new.'}</InterfaceText>
      </Text>
      <Action
        label={uiText('New thread')}
        disabled={!hasConnectedRuntime}
        onPress={() => router.push('/new', { withAnchor: true })}
      />
    </View>
  )
}
