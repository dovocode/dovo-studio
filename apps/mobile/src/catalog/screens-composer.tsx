import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { defaultTaskHarness, type Agent, type Task } from '@dovo/protocol'
import { View } from 'react-native'
import { ConversationProvider } from '../tasks/conversation/state/provider'
import { Composer } from '../tasks/composer/composer'
import { HarnessSettings } from '../tasks/detail/harness-settings'
import { PermissionsSheet } from '../tasks/composer/permissions-sheet'
import { StartupThread } from '../tasks/creation/startup-thread'
import { TaskDetail } from '../tasks/detail/task-detail'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'
import {
  catalogAgentTask,
  catalogQueueTask,
  catalogRestingTask,
  catalogScreenTask,
} from './screens-runtime'

/** Actual conversation controller and entire composer; offline commands cannot leave this app. */
function ComposerScreen({ task }: { task: Task }) {
  const { colors } = useTheme()
  return (
    <View style={{ flex: 1, justifyContent: 'flex-end', minHeight: 560 }}>
      <Text style={{ color: colors.muted, padding: 16 }}>
        <InterfaceText>
          {
            'Full native composer · disconnected synthetic computer. Local drafts are saved only in the catalog app.'
          }
        </InterfaceText>
      </Text>
      <ConversationProvider
        task={task}
        temporary
        visible={false}
        openCheckpoint={() => undefined}
        openTerminal={() => undefined}
      >
        <Composer task={task} />
      </ConversationProvider>
    </View>
  )
}

export function MobileComposerScreen() {
  return <ComposerScreen task={catalogScreenTask} />
}

/** Without a draft the composer rests on one line, with its model and reasoning inside. */
export function MobileRestingComposerScreen() {
  return <ComposerScreen task={catalogRestingTask} />
}

export function MobileQueueComposerScreen() {
  return <ComposerScreen task={catalogQueueTask} />
}

export function MobileThreadScreen() {
  return <TaskDetail task={catalogScreenTask} onBack={() => undefined} />
}

export function MobileNewThreadScreen() {
  return (
    <StartupThread
      taskId="catalog-task-3"
      runtimeId="catalog-computer"
      onCommit={() => undefined}
      onBrowse={() => undefined}
      onNewThread={() => undefined}
    />
  )
}

export function MobileAgentModelScreen() {
  return <HarnessSettings task={catalogAgentTask} onClose={() => undefined} />
}

export function MobileAutomaticModelScreen() {
  return (
    <HarnessSettings
      task={{ ...catalogAgentTask, modelSelection: 'auto' }}
      onClose={() => undefined}
    />
  )
}

export function MobilePermissionsScreen() {
  const [agent, setAgent] = useState<Agent>({
    ...defaultTaskHarness('codex'),
    id: 'catalog-agent',
    name: 'Codex',
  })
  return (
    <PermissionsSheet
      task={catalogAgentTask}
      agent={agent}
      agents={[]}
      sandboxed={false}
      permissionPolicySupported
      disabled={false}
      onChange={setAgent}
      onClose={() => undefined}
    />
  )
}
