import type { ReactNode } from 'react'
import { Pressable, View } from 'react-native'
import { designTokens } from '@dovo/design'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Icon, type IconName } from '../../ui/controls/icon'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'

export type ThreadScope = 'project' | 'auto' | 'none'

function ScopeSegment({
  icon,
  label,
  value,
  selected,
  disabled,
  shrink = false,
  onPress,
  children,
}: {
  icon: IconName
  label: string
  value?: string
  selected: boolean
  disabled: boolean
  /** Gives way when space is short. The fixed labels stay whole. */
  shrink?: boolean
  onPress: () => void
  children?: ReactNode
}) {
  const { colors } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityValue={value ? { text: value } : undefined}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexGrow: 1,
        flexShrink: shrink ? 1 : 0,
        flexBasis: 'auto',
        minWidth: designTokens.touchTarget,
        minHeight: designTokens.touchTarget,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 5,
        paddingHorizontal: 6,
        borderRadius: designTokens.radius.control,
        backgroundColor: selected || pressed ? colors.selection : 'transparent',
        opacity: disabled ? 0.45 : 1,
        transform: [{ scale: pressed ? 0.98 : 1 }],
      })}
    >
      <Icon name={icon} size={14} color={selected ? colors.accent : colors.muted} />
      <Text
        numberOfLines={1}
        style={{
          flexShrink: 1,
          fontSize: 13,
          lineHeight: 18,
          fontWeight: selected ? '600' : '500',
          color: selected ? colors.text : colors.muted,
        }}
      >
        {value ?? label}
      </Text>
      {children}
    </Pressable>
  )
}

/** One choice for where a thread starts: a project, automatic selection, or no project. */
export function ThreadScopeBar({
  scope,
  projectName,
  autoAvailable,
  disabled,
  onProject,
  onAuto,
  onNone,
}: {
  /** Undefined until a project is chosen. */
  scope?: ThreadScope
  projectName?: string
  autoAvailable: boolean
  disabled: boolean
  onProject: () => void
  onAuto: () => void
  /** Missing when this computer has no private thread folder. */
  onNone?: () => void
}) {
  const uiText = useInterfaceText()
  const { colors, highContrast } = useTheme()
  const project = scope === 'project'
  return (
    <View
      testID="Thread scope"
      style={{
        width: '100%',
        maxWidth: 420,
        alignSelf: 'center',
        flexDirection: 'row',
        padding: 3,
        gap: 2,
        borderRadius: designTokens.radius.control + 3,
        borderWidth: highContrast ? 1 : 0.5,
        borderColor: colors.border,
        backgroundColor: colors.surface,
      }}
    >
      <ScopeSegment
        icon="folder"
        label={uiText('Project')}
        value={project ? projectName : undefined}
        selected={project}
        disabled={disabled}
        shrink
        onPress={onProject}
      >
        <Icon name="down" size={10} color={colors.muted} />
      </ScopeSegment>
      {(autoAvailable || scope === 'auto') && (
        <ScopeSegment
          icon="scope"
          label={uiText('Auto')}
          selected={scope === 'auto'}
          disabled={disabled || !autoAvailable}
          onPress={onAuto}
        />
      )}
      {onNone && (
        <ScopeSegment
          icon="noProject"
          label={uiText('No project')}
          selected={scope === 'none'}
          disabled={disabled}
          onPress={onNone}
        />
      )}
    </View>
  )
}
