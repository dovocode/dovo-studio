import { useTerminalViewed } from './use-terminal-viewed'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
// WebView + xterm.js renderer: the Expo web build and the fallback for native binaries built
// without the expo-libghostty module (for example an older development client).
import { createRuntimeClient, mutableStruct, decode, responses } from '@dovo/protocol'
import { useApplicationState } from '../runtime/state/application-state'
import { useEffect, useMemo, useRef } from 'react'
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
import { triggerImpactHaptic } from '../ui/haptics'
import { copyText, readClipboardText } from './terminal-clipboard'
import { mobileTerminalFontSize, mobileTerminalTheme } from './terminal-theme'

const terminalMessage = Schema.Union([
  mutableStruct({ error: Schema.String, attempt: Schema.optional(Schema.Number) }),
  mutableStruct({ type: Schema.Literal('ready') }),
  mutableStruct({ type: Schema.Literal('connected'), attempt: Schema.Number }),
  mutableStruct({ type: Schema.Literal('haptic') }),
  mutableStruct({ type: Schema.Literal('copy'), text: Schema.String }),
  mutableStruct({ type: Schema.Literal('paste'), attempt: Schema.Number }),
])

export type MobileTerminalSessionProps = {
  id: string
  covered?: boolean
  visible?: boolean
  readOnly?: boolean
  exited?: boolean
  reconnectToken?: number
}

export function WebViewTerminalSession({
  id,
  visible = true,
  covered = false,
  readOnly: requestedReadOnly = false,
  exited,
  reconnectToken,
}: MobileTerminalSessionProps) {
  const uiText = useInterfaceText()
  const readOnly = requestedReadOnly || !!exited

  const { styles, colors, mode } = useTheme()
  const appearance = useMemo(() => mode && mobileTerminalTheme(mode, colors), [mode, colors])
  const preferences = useMobilePreferences()
  const { terminalFontFamily } = preferences
  const effectiveFontSize = mobileTerminalFontSize(preferences)

  const {
      call,
      refresh,
      connection,
      connected: runtimeConnected,
    } = useSelectedRuntime(
      runtimeProvider,
      (runtime) => ({
        call: runtime.call,
        refresh: runtime.refresh,
        connection: runtime.connection,
        connected: runtime.connected,
      }),
      sameRuntimeSlice,
    ),
    view = useRef<WebView>(null),
    [error, setError] = useApplicationState(''),
    [status, setStatus] = useApplicationState('Loading terminal…')
  const [streamReady, setStreamReady] = useApplicationState(false)
  const [retry, setRetry] = useApplicationState(0)
  const [notice, setNotice] = useApplicationState('')
  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => setNotice(''), 3500)
    return () => clearTimeout(timeout)
  }, [notice])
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
    if (ready && appearance)
      view.current?.injectJavaScript(`window.setTerminalTheme(${JSON.stringify(appearance)});true;`)
  }, [ready, appearance])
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
  }, [ready, connection, call, id, backgrounded, visible, runtimeConnected, reconnectToken, retry])
  const connectionStatus = !runtimeConnected
    ? uiText('Computer offline. Showing retained terminal output.')
    : error || status || (exited ? uiText('Process exited') : '')
  const reconnect = () => {
    if (!runtimeConnected) void refresh().catch((cause) => setNotice(String(cause)))
    else if (!ready) setGeneration((value) => value + 1)
    else setRetry((value) => value + 1)
  }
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
        style={[styles.screen, { backgroundColor: colors.background }]}
        originWhitelist={['*']}
        allowFileAccess={false}
        mixedContentMode="always"
        keyboardDisplayRequiresUserAction={false}
        hideKeyboardAccessoryView
        onShouldStartLoadWithRequest={(request) => request.url === 'about:blank'}
        onError={(event) => setError(event.nativeEvent.description)}
        onMessage={(event) => {
          try {
            const message = decode(terminalMessage, JSON.parse(event.nativeEvent.data))
            if ('error' in message) {
              if (message.attempt === undefined) setError(message.error)
              else if (session.current?.attempt === message.attempt)
                session.current.fail(new Error(message.error))
            } else if (message.type === 'ready') {
              setReady((value) => value + 1)
            } else if (message.type === 'haptic') {
              triggerImpactHaptic()
            } else if (message.type === 'copy') {
              if (message.text)
                void copyText(message.text)
                  .then((result) => {
                    if (result === 'copied') setNotice(uiText('Copied'))
                  })
                  .catch((cause) => setNotice(String(cause)))
            } else if (message.attempt === session.current?.attempt) {
              if (message.type === 'connected') session.current.connected()
              else if (!readOnly && runtimeConnected && streamReady && visible) {
                void readClipboardText()
                  .then((text) => {
                    if (session.current?.attempt === message.attempt)
                      view.current?.injectJavaScript(
                        `window.pasteTerminal(${JSON.stringify(text)},${message.attempt});true;`,
                      )
                  })
                  .catch((cause) => setNotice(String(cause)))
              }
            }
          } catch {
            setError(uiText('The terminal sent an invalid status message.'))
          }
        }}
      />
      {!!(connectionStatus || notice) && (
        <View
          pointerEvents="box-none"
          style={{ position: 'absolute', top: 6, left: 6, right: 6, alignItems: 'center' }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              borderRadius: 20,
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.border,
              paddingHorizontal: 12,
            }}
          >
            <Text
              accessibilityLiveRegion="polite"
              numberOfLines={2}
              style={{ color: colors.text, fontSize: 12, flexShrink: 1, paddingVertical: 7 }}
            >
              {notice || connectionStatus}
            </Text>
            {!!connectionStatus && !exited && (
              <Text
                accessibilityRole="button"
                onPress={reconnect}
                style={{
                  fontWeight: '600',
                  color: colors.accent,
                  fontSize: 13,
                  paddingLeft: 10,
                  paddingVertical: 12,
                }}
              >
                {uiText('Reconnect')}
              </Text>
            )}
          </View>
        </View>
      )}
    </KeyboardAvoidingView>
  )
}
