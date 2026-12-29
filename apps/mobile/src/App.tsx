import { useEffect, useMemo, useState } from 'react'
import { InterfaceLanguageProvider, interfaceDirection } from '@dovo/studio-core/interface-language'
import { resolveInterfaceLanguage } from '@dovo/protocol'
import { getLocales } from 'expo-localization'
import { MobileAccountProvider } from './runtime/connection/account-provider'
import { SettingsTargetProvider } from './runtime/preferences/settings-target'
import { PushNotificationProvider } from './notifications/provider'
import { InAppInputNotifications } from './notifications/in-app-input'
import { TaskQuickActions } from './shell/task-quick-actions'
import { AccentColorProvider } from './runtime/preferences/accent-color'
import { useTheme } from './ui/theme'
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
import { installCrashRecorder } from './runtime/diagnostics/crash-log'
// Before any screen renders, so a crash during startup is recorded as well.
installCrashRecorder()
export default function App() {
  return (
    <MobileAppearance>
      <ThemedApp />
    </MobileAppearance>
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
  const { accentColors, browserWorkspaceEnabled, interfaceLanguage } = useMobilePreferences()
  const deviceLanguages = useMemo(() => getLocales().map((locale) => locale.languageTag), [])
  const direction = useMemo(
    () => interfaceDirection(resolveInterfaceLanguage(interfaceLanguage, deviceLanguages)),
    [interfaceLanguage, deviceLanguages],
  )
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
