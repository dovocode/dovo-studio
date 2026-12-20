import { useTerminalViewed } from './use-terminal-viewed'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
// WebView + xterm.js renderer: the Expo web build and the fallback for native binaries built
// without the expo-libghostty module (for example an older development client).
import { createRuntimeClient, mutableStruct, decode, responses } from '@dovo/protocol'
import { useApplicationState } from '../runtime/state/application-state'
import { useEffect, useRef } from 'react'
import { isPermanentTerminalError, startReconnecting } from '@dovo/client-runtime'
import { AppState, KeyboardAvoidingView, Platform, View } from 'react-native'
import { Text } from '../ui/content/text'
import { WebView } from 'react-native-webview'
import { Schema } from 'effect'
import terminalHtml from '../../assets/terminal.json'
import * as runtimeProvider from '../runtime/connection/provider'
import { sameRuntimeSlice, useSelectedRuntime } from '../runtime/connection/selector'
import { useMobilePreferences } from '../runtime/preferences/app-preferences'
import { useTheme } from '../ui/theme'
export type MobileTerminalSessionProps = {
  id: string
  covered?: boolean
  visible?: boolean
  readOnly?: boolean
  reconnectToken?: number
}

export function WebViewTerminalSession({
  id,
  visible = true,
  covered = false,
  readOnly = false,
  reconnectToken,
}: MobileTerminalSessionProps) {
  const uiText = useInterfaceText()

  const { styles, colors } = useTheme()
  const { terminalFontFamily, terminalFontSize, terminalCustomFontSize, uiTextSize } =
    useMobilePreferences()
  const effectiveFontSize =
    terminalCustomFontSize === false && typeof uiTextSize === 'number'
      ? Math.max(11, uiTextSize - 3)
      : terminalFontSize

  const {
      call,
      connection,
      connected: runtimeConnected,
    } = useSelectedRuntime(
      runtimeProvider,
      (runtime) => ({
        call: runtime.call,
        connection: runtime.connection,
        connected: runtime.connected,
      }),
      sameRuntimeSlice,
    ),
    view = useRef<WebView>(null),
    [error, setError] = useApplicationState(''),
    [status, setStatus] = useApplicationState('Loading terminal…')
  const [streamReady, setStreamReady] = useApplicationState(false)
  const [generation, setGeneration] = useApplicationState(0)
  const [ready, setReady] = useApplicationState(0)
  const [backgrounded, setBackgrounded] = useApplicationState(
    AppState.currentState === 'background',
  )
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') setBackgrounded(true)
      else if (state === 'active') setBackgrounded(false)
    })
    return () => subscription.remove()
  }, [setBackgrounded])
  useEffect(() => {
    if (ready)
      view.current?.injectJavaScript(
        `window.setTerminalFont(${JSON.stringify(terminalFontFamily)},${effectiveFontSize});true;`,
      )
  }, [ready, terminalFontFamily, effectiveFontSize])
  useEffect(() => {
    if (ready)
      view.current?.injectJavaScript(
        `window.setTerminalReadOnly(${readOnly || !runtimeConnected});true;`,
      )
  }, [ready, readOnly, runtimeConnected])
  const viewError = useTerminalViewed(id, visible && !!ready && streamReady && !error, covered)
  const sequence = useRef(0)
  const session = useRef<{
    attempt: number
    connected: () => void
    fail: (error: Error) => void
  } | null>(null)
  useEffect(() => {
    if (!ready || !connection || !runtimeConnected || backgrounded || !visible) return
    const reconnect = startReconnecting(
      async (signal, connected) => {
        setStreamReady(false)
        setStatus('Connecting terminal…')
        const ticket = await call('/api/terminals/ticket', { id }, responses.ticket)
        if (signal.aborted) return
        const url = createRuntimeClient(connection).socketUrl('/ws/terminal', ticket)
        const attempt = ++sequence.current
        await new Promise<void>((resolve, reject) => {
          const cleanup = () => {
            setStreamReady(false)
            clearTimeout(timeout)
            signal.removeEventListener('abort', abort)
            if (session.current?.attempt === attempt) session.current = null
            view.current?.injectJavaScript(`window.disconnectTerminal(${attempt});true;`)
          }
          const abort = () => {
            cleanup()
            resolve()
          }
          const fail = (error: Error) => {
            cleanup()
            reject(error)
          }
          const timeout = setTimeout(() => fail(new Error('Terminal connection timed out.')), 10000)
          session.current = {
            attempt,
            connected: () => {
              clearTimeout(timeout)
              connected()
              setStreamReady(true)
              setStatus('')
              setError('')
            },
            fail,
          }
          signal.addEventListener('abort', abort, { once: true })
          view.current?.injectJavaScript(
            `window.connectTerminal(${JSON.stringify(url.toString())},${attempt});true;`,
          )
        })
      },
      (error) => setError(uiText('{value0} Reconnecting…', { value0: error.message })),
      {
        isPermanentError: isPermanentTerminalError,
        onParked: (cause) => {
          setStatus('')
          setError(cause.message)
        },
      },
    )
    // Effect cleanup closes the socket and cancels retries on a true background stay.
    // Inactive permission prompts and Control Center preserve the healthy session.
    return () => {
      void reconnect.stop()
    }
  }, [ready, connection, call, id, backgrounded, visible, runtimeConnected, reconnectToken])
  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {!!viewError && <Text accessibilityRole="alert">{viewError}</Text>}
      <WebView
        key={generation}
        onContentProcessDidTerminate={() => {
          setReady(0)
          setStatus('Reloading terminal…')
          setError('')
          setGeneration((value) => value + 1)
        }}
        onRenderProcessGone={() => {
          setReady(0)
          setStatus('Reloading terminal…')
          setError('')
          setGeneration((value) => value + 1)
        }}
        ref={view}
        source={{
          html: terminalHtml,
        }}
        style={styles.screen}
        originWhitelist={['*']}
        allowFileAccess={false}
        mixedContentMode="always"
        keyboardDisplayRequiresUserAction={false}
        hideKeyboardAccessoryView
        onShouldStartLoadWithRequest={(request) => request.url === 'about:blank'}
        onError={(event) => setError(event.nativeEvent.description)}
        onMessage={(event) => {
          try {
            const message = decode(
              Schema.Union([
                mutableStruct({
                  error: Schema.String,
                  attempt: Schema.optional(Schema.Number),
                }),
                mutableStruct({
                  type: Schema.Literals(['ready', 'connected']),
                  attempt: Schema.optional(Schema.Number),
                }),
              ]),
              JSON.parse(event.nativeEvent.data),
            )
            if ('type' in message && message.type === 'ready') {
              setReady((value) => value + 1)
            } else if (message.attempt === session.current?.attempt && session.current) {
              if ('error' in message) session.current.fail(new Error(message.error))
              else session.current.connected()
            } else if ('error' in message && message.attempt === undefined) {
              setError(message.error)
            }
          } catch {
            setError(uiText('The terminal sent an invalid status message.'))
          }
        }}
      />
      {runtimeConnected && !!(error || status) && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            bottom: 0,
            left: 0,
            right: 0,
            backgroundColor: colors.surface,
            padding: 10,
          }}
        >
          <Text style={error ? styles.error : styles.muted}>{error || status}</Text>
        </View>
      )}
    </KeyboardAvoidingView>
  )
}
