import { resolveBrowserAddressEdit } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState, type ComponentRef, type Ref } from 'react'
import { Pressable, TextInput, useWindowDimensions, View } from 'react-native'
import { BrowserBarSurface } from './browser-bar-surface'
import { browserHostLabel } from './browser-liveliness'
import { BrowserLoadProgress } from './browser-load-progress'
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
  loading = false,
  loadProgress,
  onStop,
  collapsed = false,
  onExpandCollapsed,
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
  loading?: boolean
  loadProgress?: number
  onStop?: () => void
  collapsed?: boolean
  onExpandCollapsed?: () => void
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

  const { colors, reduceMotion } = useTheme()
  const { width } = useWindowDimensions()
  const [focused, setFocused] = useState(false)
  const domain = browserHostLabel(address)
  const stop = !changed && loading ? onStop : undefined
  const clear = focused && address.length > 0
  const pillHeight = tabBarStyle ? TAB_BAR_PILL_HEIGHT : 44
  const showForwardInline = !compact && !onThreads
  const folded = collapsed && !focused && !!onExpandCollapsed
  const progress = (
    <BrowserLoadProgress
      loading={loading}
      loadProgress={loadProgress}
      color={colors.accent}
      reducedMotion={reduceMotion}
      inset={folded ? 15 : pillHeight / 2}
    />
  )
  if (folded)
    return (
      <View
        pointerEvents="box-none"
        accessibilityLabel={uiText('Browser navigation')}
        style={{ alignItems: 'center', paddingHorizontal: 16, paddingVertical: 5 }}
      >
        <BrowserBarSurface style={{ maxWidth: '100%', minWidth: 88, height: 34 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Show browser controls')}
            accessibilityHint={domain}
            hitSlop={5}
            onPress={onExpandCollapsed}
            style={({ pressed }) => ({
              flex: 1,
              justifyContent: 'center',
              paddingHorizontal: 16,
              borderRadius: 17,
              backgroundColor: pressed ? (colors.selection ?? 'transparent') : 'transparent',
            })}
          >
            <Text
              numberOfLines={1}
              ellipsizeMode="middle"
              style={{ color: colors.text, textAlign: 'center', fontSize: 14, fontWeight: '600' }}
            >
              {domain || uiText('Browser')}
            </Text>
          </Pressable>
          {progress}
        </BrowserBarSurface>
      </View>
    )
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
        <View onPointerDown={clear ? (event) => event.preventDefault() : undefined}>
          <IconButton
            label={clear ? uiText('Clear address') : uiText('Browser options')}
            icon={clear ? 'close' : 'filters'}
            color={clear ? colors.muted : colors.text}
            onPress={clear ? () => onAddress('') : onOptions}
          />
        </View>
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
            onChangeText={(text) => {
              const edit = resolveBrowserAddressEdit(address, text)
              if (edit.shouldSubmit) onNavigate()
              else onAddress(edit.value)
            }}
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
                ellipsizeMode="middle"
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
          label={changed ? uiText('Go') : stop ? uiText('Stop loading') : uiText('Reload')}
          icon={changed ? 'next' : stop ? 'close' : 'refresh'}
          color={changed ? colors.accent : colors.muted}
          disabled={disabled || (!stop && !address.trim())}
          onPress={stop ?? onNavigate}
        />
        {progress}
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
      {onNewTab && (!onThreads || width >= 375) && (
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
