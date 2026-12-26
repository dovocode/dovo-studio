import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState, type ComponentRef, type Ref } from 'react'
import { Pressable, TextInput, View } from 'react-native'
import { BrowserBarSurface } from './browser-bar-surface'
import { IconButton } from '../ui/controls/icon-button'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'

/** Sleek iOS 26 Safari-style floating glass capsule metrics. */
export const TAB_BAR_PILL_HEIGHT = 48
export const TAB_BAR_HORIZONTAL_INSET = 10
export const TAB_BAR_GAP = 6

/** Safari-style overlapping rounded-squares tab switcher glyph with live tab count. */
export function BrowserTabsGlyph({ count, color }: { count: number; color: string }) {
  return (
    <View pointerEvents="none" style={{ width: 22, height: 22, position: 'relative' }}>
      <View
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          width: 15,
          height: 15,
          borderRadius: 4.5,
          borderWidth: 1.6,
          borderColor: color,
          opacity: 0.55,
        }}
      />
      <View
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          minWidth: 16,
          height: 16,
          paddingHorizontal: 2,
          borderRadius: 4.5,
          borderWidth: 1.6,
          borderColor: color,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text
          style={{
            color,
            fontSize: 11,
            fontWeight: '700',
            lineHeight: 11,
            fontVariant: ['tabular-nums'],
          }}
        >
          {count}
        </Text>
      </View>
    </View>
  )
}

/** Floating iOS 26 Safari-style glass capsules: [Threads | <] [options · URL · reload] (Tabs) (+). */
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
  tabBarStyle = false,
  disabled,
  tabs,
  onTabs,
  onOptions,
  onThreads,
  onNewTab,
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
  /** Floating iOS 26 Safari-style multi-capsule glass bar with Return to Threads. */
  tabBarStyle?: boolean
  disabled: boolean
  tabs: number
  onTabs: () => void
  onOptions: () => void
  onThreads?: () => void
  onNewTab?: () => void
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
  const pillHeight = tabBarStyle ? TAB_BAR_PILL_HEIGHT : 44
  const showForwardInline = !compact && !onThreads
  return (
    <View
      accessibilityLabel={uiText('Browser navigation')}
      style={{
        paddingHorizontal: 8,
        paddingTop: tabBarStyle ? 0 : 2,
        paddingBottom: tabBarStyle ? 0 : 6,
        flexDirection: 'row',
        alignItems: 'center',
        gap: TAB_BAR_GAP,
      }}
    >
      {!focused && (
        <BrowserBarSurface
          style={{
            borderRadius: 999,
            height: pillHeight,
            paddingHorizontal: compact ? 0 : 2,
            flexDirection: 'row',
            alignItems: 'center',
            flexShrink: 0,
          }}
        >
          {onThreads && (
            <IconButton
              label={uiText('Threads')}
              icon="tasks"
              color={colors.text}
              onPress={onThreads}
            />
          )}
          <IconButton
            label={uiText('Back')}
            icon="back"
            color={back ? colors.text : colors.muted}
            disabled={disabled || !back}
            onPress={onBack}
          />
          {showForwardInline && (
            <IconButton
              label={uiText('Forward')}
              icon="next"
              color={forward ? colors.text : colors.muted}
              disabled={disabled || !forward}
              onPress={onForward}
            />
          )}
        </BrowserBarSurface>
      )}
      <BrowserBarSurface
        testID="Browser navigation surface"
        style={{
          flex: 1,
          minWidth: 0,
          borderRadius: 999,
          paddingHorizontal: 0,
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: pillHeight,
          height: pillHeight,
        }}
      >
        <IconButton
          label={uiText('Browser options')}
          icon="filters"
          color={colors.text}
          onPress={onOptions}
        />
        <View
          style={{
            flex: 1,
            minWidth: 0,
            height: pillHeight - 4,
            justifyContent: 'center',
          }}
        >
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
              height: pillHeight - 4,
              minWidth: 0,
              fontSize: 15,
              textAlign: focused ? 'left' : 'center',
              color: focused ? colors.text : 'transparent',
              paddingHorizontal: 4,
              paddingVertical: 6,
            }}
            caretHidden={!focused}
          />
          {!focused && !!domain && (
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: 4,
                right: 4,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 5,
              }}
            >
              <Text
                numberOfLines={1}
                style={{
                  color: colors.text,
                  fontSize: 15,
                  fontWeight: '500',
                  letterSpacing: -0.2,
                  textAlign: 'center',
                  flexShrink: 1,
                }}
              >
                {domain}
              </Text>
            </View>
          )}
        </View>
        <IconButton
          label={changed ? uiText('Go') : uiText('Reload')}
          icon={changed ? 'next' : 'refresh'}
          color={changed ? colors.accent : colors.muted}
          disabled={disabled || !address.trim()}
          onPress={onNavigate}
        />
      </BrowserBarSurface>
      <BrowserBarSurface
        style={{
          borderRadius: 999,
          width: pillHeight,
          height: pillHeight,
          flexShrink: 0,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={uiText('Tabs ({value0})', { value0: tabs })}
          onPress={onTabs}
          style={({ pressed }) => ({
            width: pillHeight,
            height: pillHeight,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: pillHeight / 2,
            backgroundColor: pressed ? colors.selection : 'transparent',
          })}
        >
          <BrowserTabsGlyph count={tabs} color={colors.text} />
        </Pressable>
      </BrowserBarSurface>
      {onNewTab && (
        <BrowserBarSurface
          style={{
            borderRadius: 999,
            width: pillHeight,
            height: pillHeight,
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <IconButton
            label={uiText('New tab')}
            icon="add"
            size={tabBarStyle ? 48 : 44}
            color={colors.text}
            disabled={disabled}
            onPress={onNewTab}
          />
        </BrowserBarSurface>
      )}
    </View>
  )
}
