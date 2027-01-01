import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Host, Menu } from '@expo/ui/swift-ui'
import {
  accessibilityAddTraits,
  accessibilityLabel,
  background,
  buttonStyle,
  contentShape,
  disabled as disabledModifier,
  frame,
  glassEffect,
  shapes,
} from '@expo/ui/swift-ui/modifiers'
import { Platform, Pressable, StyleSheet, View } from 'react-native'
import { Icon, type IconName } from './icon'
import { NativeIcon, NativeMenuButton } from './native-icon'
import type { MenuAction } from './action-menu'
import { useRef } from 'react'
import { touchTarget } from '../touch-target'
import { useLiquidGlass } from '../layout/floating-chrome'
import { useTheme } from '../theme'

type IconButtonProps = {
  label: string
  icon: IconName
  onPress: () => void
  onLongPress?: () => void
  menuActions?: MenuAction[]
  disabled?: boolean
  prominent?: boolean
  selected?: boolean
  size?: 44 | 48
  /** `bordered` has its own surface: system glass on iOS 26, a solid outlined circle elsewhere. */
  variant?: 'bordered' | 'plain' | 'filled'
  destructive?: boolean
  color?: string
}

/** Native buttons can share a Host when they form a toolbar. */
function NativeIconButton({
  label,
  icon,
  onPress,
  disabled = false,
  prominent = false,
  selected = false,
  size = 44,
  variant = 'plain',
  color,
}: IconButtonProps) {
  const { colors } = useTheme()
  const glass = variant === 'bordered'

  return (
    <Button
      testID={label}
      onPress={onPress}
      modifiers={[
        buttonStyle('plain'),
        frame({ width: size, height: size }),
        // On the button and not its label, because SwiftUI fades the label of a disabled button.
        ...(glass
          ? [
              glassEffect({
                glass: {
                  variant: 'regular',
                  interactive: !disabled,
                  ...(prominent && !disabled ? { tint: colors.action } : {}),
                },
                shape: 'circle',
              }),
            ]
          : selected
            ? [background(colors.selection, shapes.circle())]
            : []),
        contentShape(shapes.circle(), ['interaction', 'accessibility']),
        disabledModifier(disabled),
        accessibilityLabel(label),
        accessibilityAddTraits(selected ? ['isSelected'] : []),
      ]}
    >
      {/* Equal label bounds keep every icon button the same size. */}
      <NativeIcon
        name={icon}
        size={icon === 'stop' ? 18 : 20}
        color={
          color ??
          (glass && prominent && !disabled
            ? colors.onAccent
            : selected
              ? colors.accent
              : colors.text)
        }
        modifiers={[frame({ width: size, height: size })]}
      />
    </Button>
  )
}

/** Native menu used by composer controls; a primary action makes the menu open on hold. */
export function NativeActionMenu({
  label,
  icon,
  menuActions,
  onPrimaryAction,
  disabled,
  size = 44,
  variant = 'plain',
  destructive = false,
  color,
}: {
  label: string
  icon: IconName
  menuActions: MenuAction[]
  onPrimaryAction?: () => void
  disabled?: boolean
  size?: 44 | 48
  variant?: 'bordered' | 'plain' | 'filled'
  destructive?: boolean
  color?: string
}) {
  const { colors, mode: appearanceMode } = useTheme()
  const liquidGlass = useLiquidGlass()
  const menuDisabled =
    !!disabled && (!onPrimaryAction || menuActions.every((action) => action.disabled))
  return (
    <Host
      ignoreSafeArea="all"
      colorScheme={appearanceMode}
      style={{ width: size, height: size, flexShrink: 0 }}
    >
      <Menu
        testID={label}
        label={
          <NativeIcon
            name={icon}
            size={icon === 'stop' ? 18 : 20}
            color={
              variant === 'filled'
                ? destructive
                  ? colors.onError
                  : colors.onAccent
                : (color ?? colors.text)
            }
            modifiers={[
              ...(variant === 'filled'
                ? [
                    frame({ width: size - 12, height: size - 12 }),
                    background(destructive ? colors.error : colors.action, shapes.circle()),
                  ]
                : []),
              frame({ width: size, height: size }),
            ]}
          />
        }
        onPrimaryAction={
          onPrimaryAction
            ? () => {
                if (!disabled) onPrimaryAction()
              }
            : undefined
        }
        modifiers={[
          buttonStyle('plain'),
          frame({ width: size, height: size }),
          contentShape(shapes.circle(), ['interaction', 'accessibility']),
          ...(variant === 'bordered'
            ? [
                liquidGlass
                  ? glassEffect({
                      glass: { variant: 'regular', interactive: !menuDisabled },
                      shape: 'circle',
                    })
                  : background(colors.surface, shapes.circle()),
              ]
            : []),
          disabledModifier(menuDisabled),
          accessibilityLabel(label),
        ]}
      >
        {menuActions.map((action) => (
          <NativeMenuButton
            key={action.label}
            testID={action.label}
            label={action.title}
            icon={action.icon}
            modifiers={[disabledModifier(action.disabled), accessibilityLabel(action.label)]}
            onPress={action.onPress}
          />
        ))}
      </Menu>
    </Host>
  )
}

export function IconButton(props: IconButtonProps) {
  const uiText = useInterfaceText()

  const { colors, mode: appearanceMode, highContrast } = useTheme()
  const liquidGlass = useLiquidGlass()
  const held = useRef(false)

  const {
    label,
    icon,
    onPress,
    onLongPress,
    menuActions,
    disabled,
    prominent,
    selected,
    size: requestedSize = 44,
    variant = 'plain',
    destructive = false,
    color,
  } = props
  const size = requestedSize === 48 ? 48 : touchTarget
  if (Platform.OS === 'ios' && menuActions) {
    return (
      <NativeActionMenu
        label={label}
        icon={icon}
        menuActions={menuActions}
        onPrimaryAction={onLongPress ? onPress : undefined}
        disabled={disabled}
        size={size}
        variant={variant}
        destructive={destructive}
        color={color}
      />
    )
  }
  // The filled Send/Stop control belongs to the TextInput's React Native responder tree.
  // A SwiftUI button can blur the input on touch-down, moving the composer before touch-up
  // and cancelling the press. Keep native SwiftUI controls for the other toolbar buttons.
  const native = variant === 'plain' || (variant === 'bordered' && liquidGlass)
  if (Platform.OS === 'ios' && native && !onLongPress)
    return (
      // React Native owns this control's frame and keyboard avoidance.
      <Host
        ignoreSafeArea="all"
        colorScheme={appearanceMode}
        style={{ width: size, height: size, flexShrink: 0 }}
      >
        <NativeIconButton {...props} />
      </Host>
    )
  const triggerDisabled =
    !!disabled && (!onLongPress || !menuActions?.some((action) => !action.disabled))
  return (
    <Pressable
      testID={label}
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: triggerDisabled, selected }}
      disabled={triggerDisabled}
      onPressIn={() => {
        held.current = false
      }}
      onPress={() => {
        if (!held.current && !disabled) onPress()
      }}
      onLongPress={
        onLongPress
          ? () => {
              held.current = true
              onLongPress()
            }
          : undefined
      }
      accessibilityHint={onLongPress ? uiText('Hold for message actions') : undefined}
      accessibilityActions={
        onLongPress ? [{ name: 'messageActions', label: uiText('Message actions') }] : undefined
      }
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === 'messageActions') onLongPress?.()
      }}
      style={({ pressed }) => ({
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor:
          (selected || pressed) && variant === 'plain'
            ? colors.selection
            : variant === 'filled'
              ? pressed
                ? colors.selection
                : 'transparent'
              : variant !== 'bordered'
                ? 'transparent'
                : prominent && !disabled
                  ? colors.action
                  : pressed
                    ? colors.selection
                    : colors.surface,
        borderWidth: variant !== 'bordered' ? 0 : highContrast ? 1 : StyleSheet.hairlineWidth,
        borderColor: colors.border,
        transform: [
          { scale: pressed && (selected || prominent || variant === 'filled') ? 0.96 : 1 },
        ],
      })}
    >
      <View
        style={
          variant === 'filled'
            ? {
                width: size - 12,
                height: size - 12,
                borderRadius: size,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: disabled
                  ? colors.selection
                  : destructive
                    ? colors.error
                    : colors.action,
              }
            : undefined
        }
      >
        <Icon
          name={icon}
          size={icon === 'stop' ? 18 : 20}
          filled={icon === 'stop'}
          color={
            disabled
              ? colors.muted
              : variant === 'filled'
                ? destructive
                  ? colors.onError
                  : colors.onAccent
                : (color ??
                  (variant === 'bordered' && prominent && !disabled
                    ? colors.onAccent
                    : selected
                      ? colors.accent
                      : colors.text))
          }
        />
      </View>
    </Pressable>
  )
}
