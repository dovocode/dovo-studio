import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { usePreventSettingsDraftRemoval } from '../../../runtime/preferences/settings-draft-route'
import { SettingsSearchContext } from '../../../screens/settings-search'
import TaskLifecycleScreen from '../../../screens/task-lifecycle'
import type { ComponentType } from 'react'
import SettingsScreen from '../../../screens/settings'
import TaskDefaultsScreen from '../../../screens/task-defaults'
import AppUpdates from '../../../screens/app-updates'
import UsageScreen from '../../../screens/usage'
import GeneralScreen, {
  BatterySettingsScreen,
  ConversationSettingsScreen,
  SpeechSettingsScreen,
  TaskPreferencesScreen,
} from '../../../screens/general'
import NotificationsSettingsScreen from '../../../screens/settings-notifications'
import {
  TaskBehaviorSettingsScreen,
  PullSettingsScreen,
  RuntimeToolsSettingsScreen,
  ArtifactSettingsScreen,
  MemorySettingsScreen,
  WorktreeSettingsScreen,
  ActivitySettingsScreen,
} from '../../../screens/settings-computer'
import AppearanceScreen from '../../../screens/appearance'
import KeyboardSettingsScreen from '../../../screens/keyboard-settings'
import ReportProblemScreen from '../../../screens/report-problem'
import { router, useLocalSearchParams } from 'expo-router'
import { View } from 'react-native'
import AgentsScreen from '../../../screens/agents'
import DevicesScreen from '../../../screens/devices'
import DeviceHostsScreen from '../../../screens/device-host-settings'
import ResourcesScreen from '../../../screens/resources'
import SourceControlSettings from '../../../scm/connections/connections'
import { WorkbenchDetailRoute } from '../../../shell/workbench'
import { Action } from '../../../ui/controls/action'
import { ScreenBackContext, ScreenHeader } from '../../../ui/layout/screen-header'
import { useTheme } from '../../../ui/theme'

const screens: Readonly<Partial<Record<string, ComponentType>>> = {
  'app-preferences': () => <SettingsScreen categorySlug="app-preferences" />,
  'conversation-settings': () => <SettingsScreen categorySlug="conversation-settings" />,
  'thread-settings': () => <SettingsScreen categorySlug="thread-settings" />,
  'new-task-defaults': () => <SettingsScreen categorySlug="new-task-defaults" />,
  'running-task-settings': () => <SettingsScreen categorySlug="running-task-settings" />,
  'agent-settings': () => <SettingsScreen categorySlug="agent-settings" />,
  'git-settings': () => <SettingsScreen categorySlug="git-settings" />,
  'task-settings': () => <SettingsScreen categorySlug="task-settings" />,
  'computer-settings': () => <SettingsScreen categorySlug="computer-settings" />,
  'support-settings': () => <SettingsScreen categorySlug="support-settings" />,
  'history-settings': () => <SettingsScreen categorySlug="history-settings" />,
  'help-settings': () => <SettingsScreen categorySlug="help-settings" />,
  'report-problem': ReportProblemScreen,
  'device-hosts': DeviceHostsScreen,
  appearance: AppearanceScreen,
  'task-defaults': TaskDefaultsScreen,
  'task-lifecycle': TaskLifecycleScreen,
  updates: AppUpdates,
  general: GeneralScreen,
  devices: DevicesScreen,
  agents: AgentsScreen,
  resources: ResourcesScreen,
  'source-control': SourceControlSettings,
  usage: UsageScreen,
  notifications: NotificationsSettingsScreen,
  battery: BatterySettingsScreen,
  'task-behavior': TaskBehaviorSettingsScreen,
  'pull-requests': PullSettingsScreen,
  'runtime-tools': RuntimeToolsSettingsScreen,
  artifacts: ArtifactSettingsScreen,
  memory: MemorySettingsScreen,
  worktrees: WorktreeSettingsScreen,
  'activity-retention': ActivitySettingsScreen,
  conversation: ConversationSettingsScreen,
  speech: SpeechSettingsScreen,
  keyboard: KeyboardSettingsScreen,
  'task-preferences': TaskPreferencesScreen,
}

export default function SettingsSection() {
  const uiText = useInterfaceText()

  const { styles } = useTheme()
  usePreventSettingsDraftRemoval()

  const { section, setting } = useLocalSearchParams<{ section: string; setting?: string }>()
  const Screen = Object.hasOwn(screens, section) ? screens[section] : undefined
  return (
    <WorkbenchDetailRoute tab="settings" bottomInset="scroll">
      {Screen ? (
        <ScreenBackContext.Provider
          value={() => {
            if (router.canGoBack()) router.back()
            else router.dismissTo('/settings')
          }}
        >
          <SettingsSearchContext.Provider value={setting ?? ''}>
            <Screen />
          </SettingsSearchContext.Provider>
        </ScreenBackContext.Provider>
      ) : (
        <View style={styles.screen}>
          <ScreenHeader title={uiText('Settings')} />
          <Action
            label={uiText('Back to Settings')}
            onPress={() => router.dismissTo('/settings')}
          />
        </View>
      )}
    </WorkbenchDetailRoute>
  )
}
