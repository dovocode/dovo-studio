import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Platform, Pressable } from 'react-native'
import { Text } from '../content/text'
import { touchTarget } from '../touch-target'
import { IconButton } from './icon-button'
import { buttonBevel } from './button-bevel'
import { flushPressFill } from './press-fill'
import type { IconName } from './icon'
import { useTheme } from '../theme'
type ActionProps = {
  label: string
  onPress: () => void
  disabled?: boolean
  secondary?: boolean
  destructive?: boolean
  /** Text actions share the web button hierarchy; icon actions keep native styling. */
  variant?: 'default' | 'outline' | 'ghost'
  /** Full-width primary call to action, e.g. the one decision on a form. */
  wide?: boolean
  /** Compact rounded button proportions for inline detail bars. */
  compact?: boolean
  icon?: IconName
}
export function Action(props: ActionProps) {
  const uiText = useInterfaceText()
  const { colors } = useTheme()
  const secondary = props.variant ? props.variant !== 'default' : props.secondary

  const icon = props.icon
  if (icon)
    return (
      <IconButton
        label={props.label}
        onPress={props.onPress}
        disabled={props.disabled}
        icon={icon}
        color={props.destructive ? colors.error : undefined}
        variant={
          props.label === uiText('Back') || props.label === uiText('Back to PRs')
            ? 'bordered'
            : secondary
              ? 'plain'
              : 'filled'
        }
        prominent={!secondary}
        size={props.label === uiText('Send') || props.label === uiText('Stop') ? 48 : 44}
      />
    )
  return <TextAction {...props} />
}
function TextAction({
  label,
  onPress,
  disabled = false,
  secondary = false,
  variant = secondary ? 'ghost' : 'default',
  wide = false,
  compact = false,
  destructive: dangerous = false,
}: ActionProps) {
  const { colors, mode, highContrast } = useTheme()

  const danger = dangerous
  const filled = variant === 'default'
  const flush = variant === 'ghost' && !wide
  const raised = variant !== 'ghost' && !disabled && !highContrast
  return (
    <Pressable
      testID={label}
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      unstable_pressDelay={0}
      hitSlop={4}
      android_ripple={
        Platform.OS === 'android' && !flush
          ? { color: colors.selection, borderless: false }
          : undefined
      }
      onPress={onPress}
      style={({ pressed }) => ({
        minWidth: touchTarget,
        maxWidth: '100%',
        flexShrink: 1,
        alignSelf: wide ? 'stretch' : 'flex-start',
        minHeight: wide ? 50 : touchTarget,
        // Text-only actions align with the content they belong to; the hit area stays full size.
        paddingHorizontal: flush ? 0 : compact ? 14 : 16,
        paddingVertical: compact ? 9 : 10,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: compact || flush ? 12 : 999,
        borderWidth: variant === 'outline' ? 1 : 0,
        borderColor: colors.border,
        backgroundColor: filled
          ? disabled
            ? colors.selection
            : danger
              ? colors.error
              : colors.action
          : variant === 'outline'
            ? pressed
              ? colors.selection
              : colors.elevated
            : pressed && !flush
              ? colors.selection
              : 'transparent',
        boxShadow: !raised || pressed ? 'none' : buttonBevel(mode, filled ? 'solid' : 'neutral'),
        ...(flush && pressed ? flushPressFill(colors.selection) : {}),
        transform: [{ translateY: (raised || filled) && !disabled && pressed ? 1 : 0 }],
      })}
    >
      <Text
        style={{
          fontSize: compact ? 14 : 15,
          fontWeight: '600',
          color: disabled
            ? colors.muted
            : !filled
              ? danger
                ? colors.error
                : variant === 'outline'
                  ? colors.text
                  : colors.accent
              : danger
                ? colors.onError
                : colors.onAccent,
          textAlign: 'center',
        }}
      >
        {label}
      </Text>
    </Pressable>
  )
}
