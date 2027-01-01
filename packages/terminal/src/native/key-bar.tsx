import { useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { terminalKeys, type Modifiers } from './terminal-keys'

export type TerminalChrome = {
  surface: string
  elevated: string
  border: string
  text: string
  muted: string
  accent: string
  selection: string
  action: string
  onAccent: string
}

type KeyBarProps = {
  colors: TerminalChrome
  keys: Modifiers
  writable: boolean
  inputReady: boolean
  ready: boolean
  readOnly: boolean
  keyboardVisible: boolean
  clipboard: boolean
  onHaptic?: () => void
  onModifier: (key: keyof Modifiers) => void
  onKey: (data: string) => void
  onCopy: () => void
  onPaste: () => void
  onKeyboard: () => void
  collapsed?: boolean
  onCollapsedChange?: (collapsed: boolean) => void
}

export function TerminalKeyBar({
  colors,
  keys,
  writable,
  inputReady,
  ready,
  readOnly,
  keyboardVisible,
  clipboard,
  onHaptic,
  onModifier,
  onKey,
  onCopy,
  onPaste,
  onKeyboard,
  collapsed: controlledCollapsed,
  onCollapsedChange,
}: KeyBarProps) {
  const [internalCollapsed, setInternalCollapsed] = useState(false)
  const collapsed = controlledCollapsed ?? internalCollapsed
  const setCollapsed = (next: boolean) => {
    setInternalCollapsed(next)
    onCollapsedChange?.(next)
  }
  function button(
    label: string,
    title: string,
    enabled: boolean,
    press: () => void,
    modifier?: Modifiers['Ctrl'],
  ) {
    const locked = modifier === 'locked'
    const armed = typeof modifier === 'object'
    return (
      <Pressable
        key={label}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: !enabled, selected: modifier && modifier !== 'off' }}
        accessibilityValue={
          modifier ? { text: locked ? 'Locked' : armed ? 'Armed' : 'Off' } : undefined
        }
        accessibilityHint={
          modifier ? 'Tap for the next key, double tap to lock, tap again to clear.' : undefined
        }
        disabled={!enabled}
        onPress={() => {
          onHaptic?.()
          press()
        }}
        style={({ pressed }) => ({
          minHeight: 40,
          minWidth: 42,
          paddingHorizontal: 9,
          borderRadius: 10,
          alignItems: 'center',
          justifyContent: 'center',
          borderWidth: 1,
          borderColor: armed ? colors.accent : colors.border,
          backgroundColor: locked
            ? colors.action
            : pressed || armed
              ? colors.selection
              : colors.elevated,
          transform: [{ scale: pressed ? 0.96 : 1 }],
        })}
      >
        <Text
          style={{
            color: !enabled
              ? colors.muted
              : locked
                ? colors.onAccent
                : armed
                  ? colors.accent
                  : colors.text,
            fontSize: title.length === 1 ? 18 : 13,
            fontWeight: '600',
            textDecorationLine: locked ? 'underline' : 'none',
          }}
        >
          {title}
        </Text>
      </Pressable>
    )
  }
  const keyboard = button(
    keyboardVisible ? 'Hide terminal keyboard' : 'Show terminal keyboard',
    keyboardVisible ? '⌄' : '⌨',
    keyboardVisible || writable,
    onKeyboard,
  )
  // The patched native view supplies its own accessory row while the IME is up.
  if (keyboardVisible)
    return <View style={{ position: 'absolute', right: 6, top: 6 }}>{keyboard}</View>
  const copy = clipboard && button('Copy terminal selection', 'Copy', ready, onCopy)
  if (readOnly || collapsed)
    return (
      <View style={{ position: 'absolute', right: 6, bottom: 6 }}>
        {readOnly ? copy : button('Show terminal key bar', 'Keys', true, () => setCollapsed(false))}
      </View>
    )
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        padding: 4,
        backgroundColor: colors.surface,
        borderTopWidth: 1,
        borderColor: colors.border,
      }}
    >
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="always"
        showsHorizontalScrollIndicator={false}
        style={{ flex: 1 }}
        contentContainerStyle={{ alignItems: 'center', gap: 5 }}
      >
        {terminalKeys.map(([title, data]) =>
          data === null
            ? button(`Terminal key ${title}`, title, writable, () => onModifier(title), keys[title])
            : button(`Terminal key ${title}`, title, writable, () => onKey(data)),
        )}
        {copy}
        {clipboard && button('Paste into terminal', 'Paste', inputReady, onPaste)}
        {button('Hide terminal key bar', 'Hide', true, () => setCollapsed(true))}
      </ScrollView>
      {keyboard}
    </View>
  )
}
