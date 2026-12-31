import { useTerminalViewed } from './use-terminal-viewed'
// iOS/Android entry: adapts the app runtime, preferences and theme to the package's native
// Ghostty session. Binaries built without expo-libghostty keep the WebView renderer.
import { useCallback, useMemo } from 'react'
import { View } from 'react-native'
import { responses } from '@dovo/protocol'
import {
  NativeTerminalSession,
  nativeTerminalAvailable,
  terminalSocketUrl,
  type NativeTerminalStatus,
} from '@dovo/terminal/native'
import { nerdFontFamily } from '@dovo/studio-core/fonts'
import { useApplicationState } from '../runtime/state/application-state'
import * as runtimeProvider from '../runtime/connection/provider'
import { sameRuntimeSlice, useSelectedRuntime } from '../runtime/connection/selector'
import { useMobilePreferences } from '../runtime/preferences/app-preferences'
import { Text } from '../ui/content/text'
import { triggerImpactHaptic } from '../ui/haptics'
import { mobileTerminalFontSize, mobileTerminalTheme } from './terminal-theme'
import { useTheme } from '../ui/theme'
import { WebViewTerminalSession, type MobileTerminalSessionProps } from './webview-terminal-session'

export function TerminalSession(props: MobileTerminalSessionProps) {
  return nativeTerminalAvailable ? (
    <GhosttyTerminalSession {...props} />
  ) : (
    <WebViewTerminalSession {...props} />
  )
}

function GhosttyTerminalSession({
  id,
  visible = true,
  covered = false,
  readOnly = false,
  exited,
  reconnectToken,
}: MobileTerminalSessionProps) {
  const { styles, colors, mode } = useTheme()
  const appearance = useMemo(() => mode && mobileTerminalTheme(mode, colors), [mode, colors])
  const preferences = useMobilePreferences()
  const { terminalFontFamily } = preferences
  const effectiveFontSize = mobileTerminalFontSize(preferences)
  const { call, connection, connected, refresh } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      call: runtime.call,
      refresh: runtime.refresh,
      connection: runtime.connection,
      connected: runtime.connected,
    }),
    sameRuntimeSlice,
  )
  const [state, setState] = useApplicationState<NativeTerminalStatus>({
    status: 'Loading terminal…',
    inputReady: false,
    error: '',
    notice: '',
  })
  const viewError = useTerminalViewed(
    id,
    visible && (state.inputReady || (readOnly && !state.status && !state.error)),
    covered,
  )
  // A new loader identity (runtime, device token or terminal change) reconnects the session.
  const openSocket = useCallback(async () => {
    if (!connection) throw new Error('Not connected to a computer.')
    return terminalSocketUrl(
      connection,
      await call('/api/terminals/ticket', { id }, responses.ticket),
    )
  }, [call, connection, id])
  return (
    <View style={styles.screen}>
      {!!viewError && <Text accessibilityRole="alert">{viewError}</Text>}
      <NativeTerminalSession
        id={id}
        visible={visible}
        offline={!connection || !connected}
        exited={exited}
        onReconnect={!connected ? refresh : undefined}
        onHaptic={triggerImpactHaptic}
        theme={appearance?.theme}
        chrome={appearance?.chrome}
        readOnly={readOnly}
        reconnectToken={reconnectToken}
        openSocket={openSocket}
        fontSize={effectiveFontSize}
        font={terminalFontFamily === nerdFontFamily ? 'bundled-nerd' : 'system'}
        onStatusChange={setState}
      />
    </View>
  )
}
