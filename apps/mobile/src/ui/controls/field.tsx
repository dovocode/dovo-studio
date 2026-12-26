import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { designTokens } from '@dovo/design'
import { FieldValidationContext } from './validation-fields'
import { Pressable, TextInput, View, type TextInputProps } from 'react-native'
import { Text } from '../content/text'
import { useLiquidGlass } from '../layout/floating-chrome'
import { Surface } from '../layout/surface'
import { useTheme } from '../theme'
import { Icon, type IconName } from './icon'
import { useContext, useEffect, useId, useRef, type ComponentRef, type Ref } from 'react'

export type SearchFieldTrailingAction = {
  label: string
  icon: IconName
  selected?: boolean
  onPress: () => void
}

export function SearchField({
  label,
  style,
  value,
  onChangeText,
  editable,
  clearButtonMode,
  inputRef,
  trailingAction,
  inBar = false,
  ...props
}: TextInputProps & {
  label: string
  /** Match the Liquid Glass of the header this field sits in. */
  inBar?: boolean
  inputRef?: Ref<ComponentRef<typeof TextInput>>
  trailingAction?: SearchFieldTrailingAction
}) {
  const uiText = useInterfaceText()

  const { colors } = useTheme()
  const input = useRef<ComponentRef<typeof TextInput>>(null)
  const glass = useLiquidGlass() && inBar
  const clearable = !!value && !!onChangeText && editable !== false && clearButtonMode !== 'never'

  return (
    <Surface
      glass={glass}
      interactive={glass}
      borderRadius={glass ? 999 : designTokens.touchTarget / 2}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingLeft: 13,
        paddingRight: 2,
        minHeight: 40,
      }}
    >
      <Icon name="search" size={15} color={colors.muted} />
      <TextInput
        ref={(node) => {
          input.current = node
          if (typeof inputRef === 'function') inputRef(node)
          else if (inputRef) inputRef.current = node
        }}
        value={value}
        onChangeText={onChangeText}
        editable={editable}
        accessibilityLabel={label}
        testID={label}
        placeholderTextColor={colors.muted}
        selectionColor={colors.accent}
        autoCapitalize="none"
        autoCorrect={false}
        clearButtonMode="never"
        returnKeyType="search"
        style={[
          {
            flex: 1,
            minWidth: 0,
            minHeight: 40,
            paddingVertical: 8,
            color: colors.text,
            fontSize: 15,
          },
          style,
        ]}
        {...props}
      />
      {trailingAction ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 0 }}>
          {clearable && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={uiText('Clear {value0}', { value0: label.toLowerCase() })}
              onPress={() => {
                onChangeText?.('')
                input.current?.focus()
              }}
              style={({ pressed }) => ({
                width: designTokens.touchTarget,
                minHeight: designTokens.touchTarget,
                borderRadius: designTokens.touchTarget / 2,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: pressed ? colors.selection : 'transparent',
              })}
            >
              <Icon name="close" size={15} color={colors.muted} />
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={trailingAction.label}
            accessibilityState={{ selected: !!trailingAction.selected }}
            testID={trailingAction.label}
            onPress={trailingAction.onPress}
            style={({ pressed }) => ({
              width: designTokens.touchTarget,
              minHeight: designTokens.touchTarget,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: designTokens.touchTarget / 2,
              backgroundColor: pressed ? colors.selection : 'transparent',
            })}
          >
            <Icon
              name={trailingAction.icon}
              size={18}
              color={trailingAction.selected ? colors.accent : colors.muted}
            />
          </Pressable>
        </View>
      ) : (
        <View
          style={{
            width: designTokens.touchTarget,
            minHeight: designTokens.touchTarget,
            flexShrink: 0,
          }}
        >
          {clearable && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={uiText('Clear {value0}', { value0: label.toLowerCase() })}
              onPress={() => {
                onChangeText?.('')
                input.current?.focus()
              }}
              style={({ pressed }) => ({
                width: designTokens.touchTarget,
                minHeight: designTokens.touchTarget,
                borderRadius: designTokens.touchTarget / 2,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: pressed ? colors.selection : 'transparent',
              })}
            >
              <Icon name="close" size={15} color={colors.muted} />
            </Pressable>
          )}
        </View>
      )}
    </Surface>
  )
}

export function Field({
  label,
  hideLabel = false,
  error,
  hint,
  style,
  inputRef,
  accessibilityHint,
  ...props
}: TextInputProps & {
  label: string
  hideLabel?: boolean
  error?: string
  hint?: string
  inputRef?: Ref<ComponentRef<typeof TextInput>>
}) {
  const { colors, styles } = useTheme()
  const input = useRef<ComponentRef<typeof TextInput>>(null)
  const register = useContext(FieldValidationContext)
  const id = useId()
  useEffect(() => {
    register?.(id, { input: input.current, invalid: !!error && props.editable !== false })
  }, [register, id, error, props.editable])
  useEffect(() => () => register?.(id, null), [register, id])

  return (
    <View style={{ gap: 6 }}>
      {!hideLabel && <Text style={styles.muted}>{label}</Text>}
      <TextInput
        ref={(node) => {
          input.current = node
          if (typeof inputRef === 'function') inputRef(node)
          else if (inputRef) inputRef.current = node
        }}
        accessibilityLabel={label}
        accessibilityHint={[error, hint, accessibilityHint].filter(Boolean).join('. ') || undefined}
        testID={label}
        placeholderTextColor={colors.muted}
        autoCapitalize="none"
        selectionColor={colors.accent}
        style={[
          styles.input,
          props.multiline && { minHeight: 96, textAlignVertical: 'top' },
          style,
          !!error && { borderColor: colors.error, borderWidth: 1 },
        ]}
        {...props}
      />
      {!!hint && !error && <Text style={[styles.muted, { fontSize: 12 }]}>{hint}</Text>}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
    </View>
  )
}
