import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { designTokens } from '@dovo/design'
import {
  claudeAutoRestrictionText,
  permissionPolicyLabel,
  permissionPolicySummary,
  selectPermissionPreset,
  selectableAccessModes,
  supportsAccess,
  type Agent,
  type Task,
} from '@dovo/protocol'
import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  PermissionPolicyControls,
  permissionPolicyUIIssue,
} from '../../agents/permission-policy-controls'
import { useHarnessAvailability } from '../../agents/use-harness-availability'
import { Text } from '../../ui/content/text'
import { Icon, type IconName } from '../../ui/controls/icon'
import { Sheet } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'

export function accessPermissionIcon(permission: Agent['permission']): IconName {
  switch (permission) {
    case 'ask':
      return 'lock'
    case 'workspace-write':
      return 'edit'
    case 'auto':
      return 'skill'
    case 'full-access':
      return 'lockOpen'
    case 'read-only':
      return 'preview'
  }
}

function shortPermissionLabel(permission: Agent['permission'], fallback: string) {
  switch (permission) {
    case 'ask':
      return 'Ask'
    case 'workspace-write':
      return 'Workspace'
    case 'auto':
      return 'Auto'
    case 'full-access':
      return 'Full'
    case 'read-only':
      return 'Read'
    default:
      return fallback
  }
}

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
  const { colors, styles, highContrast } = useTheme()
  const [advanced, setAdvanced] = useState(Boolean(agent.approvalPolicy || agent.sandboxMode))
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
  const modes = selectableAccessModes(
    agent.permission,
    agent.provider,
    agent.acpInstallationId,
  ).filter((mode) => supportsAccess(agent.provider, mode.id) || mode.id === agent.permission)
  const activeMode = modes.find((mode) => mode.id === agent.permission) ?? modes[0]
  const issue = permissionPolicyUIIssue(agent, permissionPolicySupported)

  return (
    <Sheet title={uiText('Permissions')} onClose={onClose}>
      <View style={{ gap: 14 }}>
        <View style={{ gap: 8 }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <Text
              style={[
                styles.muted,
                {
                  fontSize: 11,
                  fontWeight: '600',
                  letterSpacing: 0.4,
                  textTransform: 'uppercase',
                },
              ]}
            >
              <InterfaceText>{'Access mode'}</InterfaceText>
            </Text>
            <Text style={{ fontSize: 12, fontWeight: '500', color: colors.text }}>
              {uiText(permissionPolicyLabel(agent))}
            </Text>
          </View>
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel={uiText('Harness access')}
            style={{
              flexDirection: 'row',
              gap: 4,
              padding: 4,
              borderRadius: designTokens.radius.card,
              borderWidth: highContrast ? 1 : 0.5,
              borderColor: colors.border,
              backgroundColor: colors.surface,
            }}
          >
            {modes.map((mode) => {
              const modeDisabled =
                disabled ||
                !supportsAccess(agent.provider, mode.id) ||
                (mode.id === 'auto' && !!autoLimit)
              const selected =
                permissionPolicyLabel(agent) !== 'Custom' && agent.permission === mode.id
              return (
                <Pressable
                  key={mode.id}
                  accessibilityRole="radio"
                  accessibilityLabel={uiText(mode.name)}
                  accessibilityState={{ checked: selected, disabled: modeDisabled }}
                  disabled={modeDisabled}
                  onPress={() => onChange(selectPermissionPreset(agent, mode.id))}
                  style={({ pressed }) => ({
                    flex: 1,
                    flexDirection: 'column',
                    minHeight: 54,
                    paddingVertical: 8,
                    paddingHorizontal: 4,
                    borderRadius: designTokens.radius.control,
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 4,
                    backgroundColor: selected ? colors.selection : 'transparent',
                    borderWidth: selected ? 1 : 0,
                    borderColor: selected ? colors.accent : 'transparent',
                    opacity: modeDisabled ? 0.4 : pressed ? 0.7 : 1,
                  })}
                >
                  <Icon
                    name={accessPermissionIcon(mode.id)}
                    size={16}
                    color={
                      selected
                        ? colors.accent
                        : mode.id === 'full-access'
                          ? colors.warning
                          : colors.muted
                    }
                  />
                  <Text
                    numberOfLines={1}
                    style={{
                      fontSize: 11,
                      fontWeight: selected ? '600' : '500',
                      color: selected ? colors.accent : colors.text,
                    }}
                  >
                    {uiText(shortPermissionLabel(mode.id, mode.name))}
                  </Text>
                </Pressable>
              )
            })}
          </View>
          {activeMode && (
            <View
              style={{
                padding: 12,
                borderRadius: designTokens.radius.control,
                borderWidth: highContrast ? 1 : 0.5,
                borderColor: colors.border,
                backgroundColor: colors.surface,
                gap: 4,
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
                {uiText(activeMode.name)}
              </Text>
              <Text style={[styles.muted, { fontSize: 12, lineHeight: 17 }]}>
                {activeMode.id === 'auto' && autoLimit
                  ? uiText(claudeAutoRestrictionText[autoLimit])
                  : uiText(activeMode.description)}
              </Text>
            </View>
          )}
        </View>

        <View
          style={{
            borderTopWidth: 0.5,
            borderTopColor: colors.border,
            paddingTop: 10,
            gap: 8,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Advanced')}
            accessibilityState={{ expanded: advanced }}
            onPress={() => setAdvanced((prev) => !prev)}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              minHeight: 40,
            }}
          >
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={{ fontSize: 13, fontWeight: '500', color: colors.text }}>
                <InterfaceText>{'Advanced'}</InterfaceText>
              </Text>
              <Text numberOfLines={2} style={[styles.muted, { fontSize: 11.5 }]}>
                {permissionPolicySummary(agent)}
              </Text>
            </View>
            <Icon name={advanced ? 'down' : 'next'} size={14} color={colors.muted} />
          </Pressable>
          {advanced && (
            <PermissionPolicyControls
              value={agent}
              supported={permissionPolicySupported}
              disabled={disabled}
              onChange={(policy) => onChange({ ...agent, ...policy })}
            />
          )}
        </View>

        {(issue || error) && <Text style={styles.error}>{error || issue}</Text>}
      </View>
    </Sheet>
  )
}
