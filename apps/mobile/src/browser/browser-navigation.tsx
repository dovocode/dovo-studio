import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState, type ComponentRef, type Ref } from 'react'
import { Pressable, TextInput, View } from 'react-native'
import { BrowserBarSurface } from './browser-bar-surface'
import { IconButton } from '../ui/controls/icon-button'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'

/** A single navigation row leaves the page and native app tabs their own space. */
export function BrowserNavigation({
  address,
  addressRef,
  onAddress,
  onEditing,
  onNavigate,
  changed,
  back,
  forward,
  onBack,
  onForward,
  compact = false,
  disabled,
  tabs,
  onTabs,
  onOptions,
}: {
  address: string
  addressRef?: Ref<ComponentRef<typeof TextInput>>
  onAddress: (address: string) => void
  onEditing: (editing: boolean) => void
  onNavigate: () => void
  changed: boolean
  back: boolean
  forward: boolean
  onBack: () => void
  onForward: () => void
  compact?: boolean
  disabled: boolean
  tabs: number
  onTabs: () => void
  onOptions: () => void
}) {
  const uiText = useInterfaceText()

  const { colors } = useTheme()
  const [focused, setFocused] = useState(false)
  let domain = address
  try {
    domain = new URL(address).host || address
  } catch {
    // Search text and incomplete addresses stay visible before navigation.
  }
  return (
    <View
      accessibilityLabel={uiText('Browser navigation')}
      style={{ paddingHorizontal: 10, paddingVertical: 4 }}
    >
      <BrowserBarSurface
        testID="Browser navigation surface"
        style={{
          borderRadius: 999,
          paddingHorizontal: 2,
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: 48,
        }}
      >
        <IconButton label={uiText('Browser options')} icon="more" onPress={onOptions} />
        {!focused && (
          <>
            <IconButton
              label={uiText('Back')}
              icon="back"
              disabled={disabled || !back}
              onPress={onBack}
            />
            {!compact && (
              <IconButton
                label={uiText('Forward')}
                icon="next"
                disabled={disabled || !forward}
                onPress={onForward}
              />
            )}
          </>
        )}
        <View style={{ flex: 1, minWidth: 0, height: 44, justifyContent: 'center' }}>
          <TextInput
            ref={addressRef}
            accessibilityLabel={uiText('Search or enter address')}
            testID="Search or enter address"
            placeholder={uiText('Search or enter address')}
            placeholderTextColor={colors.muted}
            selectionColor={colors.accent}
            value={address}
            onChangeText={onAddress}
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            selectTextOnFocus
            keyboardType="web-search"
            returnKeyType="go"
            onSubmitEditing={onNavigate}
            onFocus={() => {
              setFocused(true)
              onEditing(true)
            }}
            onBlur={() => {
              setFocused(false)
              onEditing(false)
            }}
            style={{
              height: 44,
              minWidth: 0,
              fontSize: 15,
              textAlign: 'center',
              color: focused ? colors.text : 'transparent',
              paddingHorizontal: 0,
              paddingVertical: 8,
            }}
            caretHidden={!focused}
          />
          {!focused && (
            <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0 }}>
              <Text
                numberOfLines={1}
                style={{
                  color: domain ? colors.text : colors.muted,
                  fontSize: 15,
                  fontWeight: '500',
                  letterSpacing: -0.2,
                  textAlign: 'center',
                }}
              >
                {domain || uiText('Search or enter address')}
              </Text>
            </View>
          )}
        </View>
        <IconButton
          label={changed ? uiText('Go') : uiText('Reload')}
          icon={changed ? 'next' : 'refresh'}
          disabled={disabled || !address.trim()}
          onPress={onNavigate}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={uiText('Tabs ({value0})', { value0: tabs })}
          onPress={onTabs}
          style={({ pressed }) => ({
            width: 44,
            height: 44,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <View
            style={{
              borderWidth: 1.5,
              borderColor: colors.text,
              borderRadius: 6,
              minWidth: 21,
              height: 21,
              paddingHorizontal: 4,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text
              style={{
                color: colors.text,
                fontSize: 11,
                fontWeight: '700',
                fontVariant: ['tabular-nums'],
              }}
            >
              {tabs}
            </Text>
          </View>
        </Pressable>
      </BrowserBarSurface>
    </View>
  )
}
