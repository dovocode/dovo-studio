import { View } from 'react-native'
import type { Agent, Task } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { AccessModeList } from '../../agents/access-mode-list'
import {
  PermissionPolicyControls,
  permissionPolicyUIIssue,
} from '../../agents/permission-policy-controls'
import { useHarnessAvailability } from '../../agents/use-harness-availability'
import { Text } from '../../ui/content/text'
import { Sheet } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'

export function PermissionsSheet({
  task,
  agent,
  agents,
  sandboxed,
  permissionPolicySupported,
  disabled,
  error,
  onChange,
  onClose,
}: {
  task: Task
  agent: Agent
  agents: readonly Agent[]
  sandboxed: boolean
  permissionPolicySupported: boolean
  disabled: boolean
  error?: string
  onChange: (next: Agent) => void
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const availability = useHarnessAvailability(
    task.bot ? undefined : task.repositoryId,
    agents,
    sandboxed,
    { taskId: task.id },
  )
  const autoLimit =
    agent.provider === 'claude'
      ? availability.claudeAutoLimits.get(task.agentId ? `agent:${task.agentId}` : 'harness:claude')
      : undefined
  const issue = permissionPolicyUIIssue(agent, permissionPolicySupported)

  return (
    <Sheet title={uiText('Permissions')} onClose={onClose}>
      <View style={{ gap: 14 }}>
        <AccessModeList
          agent={agent}
          autoLimit={autoLimit}
          disabled={disabled}
          onChange={onChange}
        />
        <PermissionPolicyControls
          value={agent}
          supported={permissionPolicySupported}
          disabled={disabled}
          initiallyExpanded={Boolean(agent.approvalPolicy || agent.sandboxMode)}
          onChange={(policy) => onChange({ ...agent, ...policy })}
        />
        {(issue || error) && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error || issue}
          </Text>
        )}
      </View>
    </Sheet>
  )
}
