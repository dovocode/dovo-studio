import { Component, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Pressable, Text as NativeText, useColorScheme, View } from 'react-native'
import {
  InterfaceLanguageProvider,
  InterfaceText,
  interfaceDirection,
} from '@dovo/studio-core/interface-language'
import { diagnosticMessage, resolveInterfaceLanguage } from '@dovo/protocol'
import { getLocales } from 'expo-localization'
import { MobileAccountProvider } from './runtime/connection/account-provider'
import { SettingsTargetProvider } from './runtime/preferences/settings-target'
import { PushNotificationProvider } from './notifications/provider'
import { InAppInputNotifications } from './notifications/in-app-input'
import { TaskQuickActions } from './shell/task-quick-actions'
import { AccentColorProvider } from './runtime/preferences/accent-color'
import { touchTarget } from './ui/touch-target'
import { syncNativeDirection } from './ui/native-direction'
import { createMobileTheme, useTheme } from './ui/theme'
import { MobileAppearance } from './ui/appearance'
import { MobileSkinOverlay } from './ui/skin-overlay'
import { RegistryProvider } from '@effect/atom-react'
import { LiveActivityProvider } from './live-activities/provider'
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { RuntimeProvider } from './runtime/connection/provider'
import { Workbench } from './shell/workbench'
import { TaskWidgetProvider } from './widgets/provider'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { BrowserWorkspaceProvider } from './browser/browser-workspace'
import { WorkspaceViewProvider } from './workspace/workspace-view'
import { NativeBrowserProvider } from './browser/native-browser'
import { useMobilePreferences } from './runtime/preferences/app-preferences'
import { installCrashRecorder, recordCrash } from './runtime/diagnostics/crash-log'
// Before any screen renders, so a crash during startup is recorded as well.
installCrashRecorder()

/** Follows the appearance last applied to the system, because no theme provider is mounted here. */
function RootErrorFallback({ message, onRetry }: { message: string; onRetry: () => void }) {
  const mode = useColorScheme() === 'dark' ? 'dark' : 'light'
  const { colors } = useMemo(() => createMobileTheme('dovo', mode), [mode])
  return (
    <View
      accessibilityRole="alert"
      style={{
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        padding: 24,
        gap: 12,
        backgroundColor: colors.background,
      }}
    >
      <NativeText
        style={{ fontSize: 18, fontWeight: '600', color: colors.text, textAlign: 'center' }}
      >
        <InterfaceText>{'This screen hit a problem'}</InterfaceText>
      </NativeText>
      <NativeText
        selectable
        numberOfLines={6}
        style={{ fontSize: 13, color: colors.muted, textAlign: 'center' }}
      >
        {message}
      </NativeText>
      <Pressable
        accessibilityRole="button"
        onPress={onRetry}
        style={{
          marginTop: 4,
          minHeight: touchTarget,
          justifyContent: 'center',
          paddingHorizontal: 16,
          borderRadius: 8,
          backgroundColor: colors.action,
        }}
      >
        <NativeText style={{ fontSize: 14, fontWeight: '600', color: colors.onAccent }}>
          <InterfaceText>{'Try again'}</InterfaceText>
        </NativeText>
      </Pressable>
    </View>
  )
}

/** Root-most fallback above every provider so a provider startup error still renders a recovery
 * control instead of white-screening the app. Uses zero provider hooks. */
class MobileRootErrorBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state: { error: string | null } = { error: null }

  static getDerivedStateFromError(error: unknown) {
    return { error: diagnosticMessage(error) }
  }

  componentDidCatch(error: unknown) {
    void recordCrash(error, true)
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <RootErrorFallback
        message={this.state.error}
        onRetry={() => this.setState({ error: null })}
      />
    )
  }
}

export default function App() {
  return (
    <MobileRootErrorBoundary>
      <MobileAppearance>
        <ThemedApp />
      </MobileAppearance>
    </MobileRootErrorBoundary>
  )
}
function DeferredQuickActions() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const frame = requestAnimationFrame(() => setReady(true))
    return () => cancelAnimationFrame(frame)
  }, [])
  return ready ? <TaskQuickActions /> : null
}

function ThemedApp() {
  const { colors, mode } = useTheme()
  const { accentColors, browserWorkspaceEnabled, interfaceLanguage, ready } = useMobilePreferences()
  const deviceLanguages = useMemo(() => getLocales().map((locale) => locale.languageTag), [])
  const direction = useMemo(
    () => interfaceDirection(resolveInterfaceLanguage(interfaceLanguage, deviceLanguages)),
    [interfaceLanguage, deviceLanguages],
  )
  useEffect(() => {
    if (ready) syncNativeDirection(direction)
  }, [ready, direction])
  const theme = useMemo(() => {
    const base = mode === 'dark' ? DarkTheme : DefaultTheme
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: colors.accent,
        background: colors.background,
        card: colors.background,
        text: colors.text,
        border: colors.border,
        notification: colors.accent,
      },
    }
  }, [mode, colors.accent, colors.background, colors.text, colors.border])
  return (
    <InterfaceLanguageProvider language={interfaceLanguage} deviceLanguages={deviceLanguages}>
      <GestureHandlerRootView
        style={{
          flex: 1,
          direction,
        }}
      >
        <SafeAreaProvider>
          <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
          <ThemeProvider value={theme}>
            <AccentColorProvider value={accentColors}>
              <RegistryProvider>
                <RuntimeProvider>
                  <MobileAccountProvider>
                    <SettingsTargetProvider>
                      <PushNotificationProvider>
                        <LiveActivityProvider>
                          <TaskWidgetProvider>
                            <NativeBrowserProvider enabled={browserWorkspaceEnabled}>
                              <BrowserWorkspaceProvider>
                                <WorkspaceViewProvider>
                                  <Workbench />
                                  <InAppInputNotifications />
                                  <MobileSkinOverlay />
                                </WorkspaceViewProvider>
                              </BrowserWorkspaceProvider>
                            </NativeBrowserProvider>
                            <DeferredQuickActions />
                          </TaskWidgetProvider>
                        </LiveActivityProvider>
                      </PushNotificationProvider>
                    </SettingsTargetProvider>
                  </MobileAccountProvider>
                </RuntimeProvider>
              </RegistryProvider>
            </AccentColorProvider>
          </ThemeProvider>
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </InterfaceLanguageProvider>
  )
}
