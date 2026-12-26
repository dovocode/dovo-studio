import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  claudeAutoRestrictionText,
  permissionPolicyLabel,
  selectPermissionPreset,
  selectableAccessModes,
  supportsAccess,
  type Agent,
} from '@dovo/protocol'
import { designTokens } from '@dovo/design'
import { Pressable, View } from 'react-native'
import { Choice } from '../ui/controls/choice'
import { Icon, type IconName } from '../ui/controls/icon'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'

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

const usableAccessModes = (agent: Agent) =>
  selectableAccessModes(agent.permission, agent.provider, agent.acpInstallationId).filter(
    (mode) => supportsAccess(agent.provider, mode.id) || mode.id === agent.permission,
  )

type AccessModeProps = {
  agent: Agent
  /** Why Claude cannot use Auto on this account. */
  autoLimit?: keyof typeof claudeAutoRestrictionText
  disabled: boolean
  onChange: (next: Agent) => void
}

/** The access mode as one line beside the other options of a model. */
export function AccessModeChoice({ agent, autoLimit, disabled, onChange }: AccessModeProps) {
  const uiText = useInterfaceText()
  const modes = usableAccessModes(agent)
  return (
    <Choice
      row
      alignValue="trailing"
      label={uiText('Access mode')}
      value={permissionPolicyLabel(agent) === 'Custom' ? 'custom' : agent.permission}
      selectedLabel={uiText(permissionPolicyLabel(agent))}
      disabled={disabled}
      items={modes.map((mode) => ({
        id: mode.id,
        name: uiText(mode.name),
        disabled: !supportsAccess(agent.provider, mode.id) || (mode.id === 'auto' && !!autoLimit),
      }))}
      onChange={(id) => {
        const mode = modes.find((candidate) => candidate.id === id)
        if (mode) onChange(selectPermissionPreset(agent, mode.id))
      }}
    />
  )
}

/** Every access mode with what it allows, so nobody has to select one to find out. */
export function AccessModeList({ agent, autoLimit, disabled, onChange }: AccessModeProps) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  const hairline = highContrast ? 1 : 0.5
  const custom = permissionPolicyLabel(agent) === 'Custom'
  const modes = usableAccessModes(agent)
  return (
    <View style={{ gap: 6 }}>
      <View
        style={{
          minHeight: 32,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          paddingHorizontal: 4,
        }}
      >
        <Text style={[styles.muted, { fontSize: 13, fontWeight: '600' }]}>
          {uiText('Access mode')}
        </Text>
        {custom && <Text style={{ fontSize: 13, color: colors.warning }}>{uiText('Custom')}</Text>}
      </View>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={uiText('Access mode')}
        style={{
          borderRadius: designTokens.radius.card,
          borderWidth: highContrast ? 1 : 0,
          borderColor: colors.border,
          backgroundColor: colors.surface,
          overflow: 'hidden',
        }}
      >
        {modes.map((mode, index) => {
          const unavailable =
            !supportsAccess(agent.provider, mode.id) || (mode.id === 'auto' && !!autoLimit)
          const modeDisabled = disabled || unavailable
          const selected = !custom && agent.permission === mode.id
          const ink =
            mode.id === 'full-access' ? colors.warning : selected ? colors.accent : colors.muted
          return (
            <Pressable
              key={mode.id}
              accessibilityRole="radio"
              accessibilityLabel={uiText(mode.name)}
              accessibilityState={{ checked: selected, disabled: modeDisabled }}
              disabled={modeDisabled}
              onPress={() => onChange(selectPermissionPreset(agent, mode.id))}
              style={({ pressed }) => ({
                minHeight: 56,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                paddingVertical: 9,
                paddingHorizontal: 14,
                borderTopWidth: index ? hairline : 0,
                borderTopColor: colors.border,
                backgroundColor: selected || pressed ? colors.selection : 'transparent',
              })}
            >
              <Icon
                name={accessPermissionIcon(mode.id)}
                size={17}
                color={modeDisabled ? colors.muted : ink}
              />
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text
                  style={{
                    fontSize: 15,
                    fontWeight: '500',
                    color: modeDisabled ? colors.muted : colors.text,
                  }}
                >
                  {uiText(mode.name)}
                </Text>
                <Text style={[styles.muted, { fontSize: 13, lineHeight: 17 }]}>
                  {mode.id === 'auto' && autoLimit
                    ? uiText(claudeAutoRestrictionText[autoLimit])
                    : uiText(mode.description)}
                </Text>
              </View>
              {selected && <Icon name="check" size={16} color={colors.accent} />}
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}
