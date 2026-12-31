import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { type ComponentRef, type Ref } from 'react'
import { type TextInput, View } from 'react-native'
import { previewPresets, resolveBrowserAddressEdit } from '@dovo/protocol'
import { browserHostLabel } from '../../browser/browser-liveliness'
import { BrowserLoadProgress } from '../../browser/browser-load-progress'
import { useApplicationState } from '../../runtime/state/application-state'
import { Surface } from '../../ui/layout/surface'
import { Text } from '../../ui/content/text'
import { Field } from '../../ui/controls/field'
import { IconButton } from '../../ui/controls/icon-button'
import { useTheme } from '../../ui/theme'
import { BrowserMenu } from './browser-menu'

export type BrowserMode = 'remote' | 'web'

export function BrowserActivityPill({
  agentActive,
  audible,
}: {
  agentActive: boolean
  audible?: boolean
}) {
  const uiText = useInterfaceText()
  const { colors } = useTheme()
  if (!agentActive && !audible) return null
  return (
    <View
      pointerEvents="none"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        borderRadius: 12,
        paddingHorizontal: 8,
        height: 22,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
      }}
    >
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent }} />
      <Text numberOfLines={1} style={{ color: colors.text, fontSize: 12, fontWeight: '500' }}>
        {agentActive ? uiText('Agent browsing') : uiText('Playing audio')}
      </Text>
    </View>
  )
}

/** Native and host-rendered pages use the same navigation row. */
export function BrowserToolbar({
  address,
  changed,
  onAddress,
  onNavigate,
  back,
  forward,
  onBack,
  onForward,
  onReload,
  loading = false,
  loadProgress,
  onStop,
  agentActive = false,
  preset,
  onPreset,
  onRotate,
  onScreenshot,
  screenshotDisabled = false,
  reloadDisabled = false,
  onKeyboard,
  onExternal,
  externalLabel,
  available = true,
  onReconnect,
  reconnectLabel,
  onEditing,
  onCloseSession,
  onDiagnostics,
  onSiteInfo,
  addressRef,
  mode: browserMode,
  onMode,
  onExpand,
}: {
  mode?: BrowserMode
  onMode?: (mode: BrowserMode) => void
  onExpand?: () => void
  addressRef?: Ref<ComponentRef<typeof TextInput>>
  onCloseSession?: () => void
  onDiagnostics?: () => void
  onSiteInfo?: () => void
  address: string
  changed: boolean
  onAddress: (value: string) => void
  onNavigate: () => void
  back: boolean
  forward: boolean
  onBack: () => void
  onForward: () => void
  onReload: () => void
  loading?: boolean
  loadProgress?: number
  onStop?: () => void
  agentActive?: boolean
  preset: string
  onPreset: (value: string) => void
  onRotate: () => void
  onScreenshot: () => void
  screenshotDisabled?: boolean
  reloadDisabled?: boolean
  onKeyboard?: () => void
  onExternal?: () => void
  externalLabel?: string
  available?: boolean
  onReconnect?: () => void
  reconnectLabel?: string
  onEditing?: (editing: boolean) => void
}) {
  const uiText = useInterfaceText()

  const { colors, highContrast, reduceMotion } = useTheme()
  const [focused, setFocused] = useApplicationState(false)
  const addressAction = () => {
    if (!available)
      return (
        <IconButton
          label={reconnectLabel ?? uiText('Reconnect')}
          icon="refresh"
          disabled={!onReconnect}
          onPress={() => onReconnect?.()}
        />
      )
    if (changed)
      return (
        <IconButton
          label={uiText('Go to address')}
          icon="next"
          disabled={!address.trim()}
          onPress={onNavigate}
        />
      )
    if (loading && onStop)
      return <IconButton label={uiText('Stop loading')} icon="close" onPress={onStop} />
    return (
      <IconButton
        label={uiText('Reload')}
        icon="refresh"
        disabled={reloadDisabled || !address}
        onPress={onReload}
      />
    )
  }
  return (
    <View
      accessibilityLabel={uiText('Browser navigation')}
      style={{
        paddingHorizontal: 8,
        paddingVertical: 4,
      }}
    >
      <Surface
        testID="Browser toolbar surface"
        style={{
          borderRadius: 28,
          paddingHorizontal: 4,
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: 52,
        }}
      >
        <IconButton
          label={uiText('Back')}
          icon="back"
          disabled={!available || !back}
          onPress={onBack}
        />
        <View
          style={{
            flex: 1,
            minWidth: 0,
            justifyContent: 'center',
            height: 44,
            overflow: 'hidden',
            borderRadius: 22,
            borderWidth: 1,
            borderColor: focused || agentActive ? colors.accent : colors.border,
            ...(highContrast ? { backgroundColor: colors.surface } : {}),
          }}
        >
          <Field
            inputRef={addressRef}
            selectTextOnFocus
            placeholder={focused ? uiText('Enter website address') : ''}
            style={{
              backgroundColor: 'transparent',
              borderWidth: 0,
              borderRadius: 0,
              minHeight: 0,
              height: 46,
              paddingHorizontal: 8,
              paddingVertical: 0,
              fontSize: 16,
              textAlign: 'center',
              color: focused ? colors.text : 'transparent',
            }}
            label={uiText('Preview URL')}
            hideLabel
            value={address}
            multiline={false}
            numberOfLines={1}
            caretHidden={!focused}
            onChangeText={(text) => {
              const edit = resolveBrowserAddressEdit(address, text)
              if (edit.shouldSubmit) onNavigate()
              else onAddress(edit.value)
            }}
            editable={available}
            keyboardType="url"
            autoCorrect={false}
            spellCheck={false}
            returnKeyType="go"
            onSubmitEditing={onNavigate}
            onFocus={() => {
              setFocused(true)
              onEditing?.(true)
            }}
            onBlur={() => {
              setFocused(false)
              onEditing?.(false)
            }}
          />
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              inset: 0,
              justifyContent: 'center',
              opacity: focused ? 0 : 1,
              paddingLeft: onSiteInfo ? 44 : 0,
            }}
          >
            <Text
              accessible={false}
              numberOfLines={1}
              ellipsizeMode="middle"
              style={{
                color: address ? colors.text : colors.muted,
                fontSize: 16,
                textAlign: 'center',
              }}
            >
              {address ? browserHostLabel(address) : uiText('Enter website address')}
            </Text>
          </View>
          {onSiteInfo && !focused && (
            <View style={{ position: 'absolute', left: 0 }}>
              <IconButton label={uiText('Site information')} icon="info" onPress={onSiteInfo} />
            </View>
          )}
        </View>
        {addressAction()}
        {onKeyboard && (
          <IconButton
            label={uiText('Keyboard')}
            icon="keyboard"
            disabled={!available}
            onPress={onKeyboard}
          />
        )}
        <View style={{ width: 44, height: 44, flexShrink: 0 }}>
          <BrowserMenu
            items={[
              ...(forward && available
                ? [{ id: 'forward', name: uiText('Forward'), icon: 'next' as const }]
                : []),
              ...(onExternal
                ? [
                    {
                      id: 'external',
                      name: externalLabel ?? uiText('Open in default browser'),
                      icon: 'external' as const,
                    },
                  ]
                : []),
              ...(onMode && browserMode
                ? [
                    {
                      id: 'mode',
                      name: browserMode === 'remote' ? 'Browse on this device' : 'Browse on host',
                      icon: 'web' as const,
                    },
                  ]
                : []),
              ...(onExpand
                ? [{ id: 'expand', name: uiText('Expand page'), icon: 'expand' as const }]
                : []),
              {
                id: 'screenshot',
                name: uiText('Take screenshot'),
                disabled: !available || screenshotDisabled,
              },
              ...previewPresets.map((item) => ({
                id: item.id,
                name: `Viewport · ${item.name}${preset === item.id ? ' ✓' : ''}`,
                disabled: !available,
              })),
              {
                id: 'rotate',
                name: uiText('Rotate viewport'),
                disabled: !available || preset === 'fill',
              },
              ...(onDiagnostics ? [{ id: 'diagnostics', name: uiText('Connection details') }] : []),
              ...(onSiteInfo ? [{ id: 'certificate', name: uiText('Site information') }] : []),
              ...(onCloseSession ? [{ id: 'close', name: uiText('Close browser session') }] : []),
            ]}
            onChange={(value) => {
              if (value === 'forward') onForward()
              else if (value === 'screenshot') onScreenshot()
              else if (value === 'rotate') onRotate()
              else if (value === 'external') onExternal?.()
              else if (value === 'mode') onMode?.(browserMode === 'remote' ? 'web' : 'remote')
              else if (value === 'expand') onExpand?.()
              else if (value === 'diagnostics') onDiagnostics?.()
              else if (value === 'certificate') onSiteInfo?.()
              else if (value === 'close') onCloseSession?.()
              else if (previewPresets.some((item) => item.id === value)) onPreset(value)
            }}
          />
        </View>
        <BrowserLoadProgress
          loading={available && loading}
          loadProgress={loadProgress}
          color={colors.accent}
          reducedMotion={reduceMotion}
          inset={26}
        />
      </Surface>
    </View>
  )
}
