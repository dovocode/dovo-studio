import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState, type ComponentRef, type Ref } from 'react'
import { Pressable, TextInput, View } from 'react-native'
import { BrowserBarSurface } from './browser-bar-surface'
import { IconButton } from '../ui/controls/icon-button'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'

/** Match iOS 26 floating NativeTabs bar metrics (62pt pill + 8pt gap + 62pt circular action). */
export const TAB_BAR_PILL_HEIGHT = 62
export const TAB_BAR_HORIZONTAL_INSET = 21
export const TAB_BAR_GAP = 8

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
  /** Match the floating native iOS tab bar height, margins, and detached right + button. */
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
  return (
    <View
      accessibilityLabel={uiText('Browser navigation')}
      style={{
        paddingHorizontal: tabBarStyle ? TAB_BAR_HORIZONTAL_INSET : 10,
        paddingTop: tabBarStyle ? 0 : 2,
        paddingBottom: tabBarStyle ? 0 : 6,
        flexDirection: 'row',
        alignItems: 'center',
        gap: TAB_BAR_GAP,
      }}
    >
      {onThreads && !focused && !tabBarStyle && (
        <BrowserBarSurface
          style={{
            borderRadius: 999,
            width: 44,
            height: 44,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <IconButton
            label={uiText('Threads')}
            icon="tasks"
            color={colors.text}
            onPress={onThreads}
          />
        </BrowserBarSurface>
      )}
      <BrowserBarSurface
        testID="Browser navigation surface"
        style={{
          flex: 1,
          minWidth: 0,
          borderRadius: 999,
          paddingHorizontal: tabBarStyle ? 8 : 4,
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: pillHeight,
          height: tabBarStyle ? pillHeight : undefined,
        }}
      >
        {!focused && (
          <>
            {onThreads && tabBarStyle && (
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
            {!compact && !onThreads && (
              <IconButton
                label={uiText('Forward')}
                icon="next"
                color={forward ? colors.text : colors.muted}
                disabled={disabled || !forward}
                onPress={onForward}
              />
            )}
          </>
        )}
        <View
          style={{
            flex: 1,
            minWidth: 0,
            height: tabBarStyle ? 48 : 42,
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
              height: tabBarStyle ? 48 : 42,
              minWidth: 0,
              fontSize: tabBarStyle ? 15.5 : 15,
              textAlign: 'center',
              color: focused ? colors.text : 'transparent',
              paddingHorizontal: 4,
              paddingVertical: 8,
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
                  fontSize: tabBarStyle ? 15.5 : 14.5,
                  fontWeight: '600',
                  letterSpacing: -0.25,
                  textAlign: 'center',
                  flexShrink: 1,
                }}
              >
                {domain}
              </Text>
            </View>
          )}
        </View>
        {(changed || focused || !onThreads) && (
          <IconButton
            label={changed ? uiText('Go') : uiText('Reload')}
            icon={changed ? 'next' : 'refresh'}
            color={changed ? colors.accent : colors.muted}
            disabled={disabled || !address.trim()}
            onPress={onNavigate}
          />
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={uiText('Tabs ({value0})', { value0: tabs })}
          onPress={onTabs}
          style={({ pressed }) => ({
            width: 38,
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
              minWidth: 20,
              height: 20,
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
        <IconButton
          label={uiText('Browser options')}
          icon="more"
          color={colors.muted}
          onPress={onOptions}
        />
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
