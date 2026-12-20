// iOS/Android terminal session: libghostty renders natively (Metal on iOS, libghostty-vt +
// Canvas on Android) while this component owns the runtime `/ws/terminal` socket. It has no
// app provider/preference imports: the host passes the socket loader, font and theme.
import { requireOptionalNativeModule } from 'expo'
import type { TerminalTheme, TerminalViewProps, TerminalViewRef } from 'expo-libghostty'
import type { ComponentType } from 'react'
import { useEffect, useRef, useState } from 'react'
import {
  AppState,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import { createRuntimeClient, extractTerminalUrls, type RuntimeConnection } from '@dovo/protocol'
import { isPermanentTerminalError, startReconnecting } from '@dovo/client-runtime'
import {
  fontFallbackNotice,
  nativeFontFamilySupported,
  nativeTerminalFontFamily,
  unsupportedFontNotice,
  type NativeTerminalFont,
} from './terminal-font'
import {
  bytesToBase64,
  openTerminalStream,
  terminalGridSize,
  type TerminalGridSize,
  type TerminalStream,
  type TerminalStreamProtocol,
} from './terminal-stream'

/** Props added by patches/expo-libghostty@0.8.1.patch (repo root). */
type GhosttyViewProps = TerminalViewProps & {
  fontFamily?: string
  onFontFallback?: (event: { nativeEvent: { fontFamily: string; message: string } }) => void
}

type ExpoViewConfigs = {
  expo?: {
    getViewConfig?(moduleName: string): { validAttributes?: Record<string, unknown> } | null
  }
}

const nativeModule = requireOptionalNativeModule<{ clipboardActions?: boolean }>('ExpoLibghostty')
const GhosttyView: ComponentType<GhosttyViewProps> | null = nativeModule
  ? // Loaded lazily: requiring the package registers a native view that may not exist.
    (require('expo-libghostty') as typeof import('expo-libghostty')).TerminalView
  : null

/**
 * False in binaries built without expo-libghostty (an older development client, Expo Go) and
 * on web; hosts should render their fallback renderer instead of NativeTerminalSession.
 */
export const nativeTerminalAvailable = !!GhosttyView

// A binary built without the font patch has no fontFamily prop; say so instead of ignoring it.
const fontFamilySupported =
  !!GhosttyView &&
  nativeFontFamilySupported((globalThis as ExpoViewConfigs).expo?.getViewConfig?.('ExpoLibghostty'))

/** Matches the web/WebView terminal. iOS applies the theme app-wide, keep its identity stable. */
export const defaultTerminalTheme: TerminalTheme = { background: '#101113', foreground: '#ededee' }

export type NativeTerminalStatus = {
  /**
   * Progress text ('Loading terminal…', 'Connecting terminal…', 'Replaying terminal history…');
   * empty once the terminal accepts input.
   */
  status: string
  /**
   * Whether keystrokes reach the shell. False until the reconnect replay has been consumed:
   * emulator answers to replayed queries and typed keys share one native input callback, so all
   * input is dropped until then. Retained output still supports selection and Copy.
   */
  inputReady: boolean
  /** Connection or render error; reconnect attempts continue while it is shown. */
  error: string
  /** Font notice when the chosen font cannot be shown; empty otherwise. */
  notice: string
}

export type NativeTerminalSessionProps = {
  /** Runtime terminal id. */
  id: string
  /** Connect only while true; hiding or a true background stay closes the socket. */
  visible?: boolean
  /** Keep the output available while blocking terminal input. */
  readOnly?: boolean
  /** Change to reconnect without remounting the terminal view. */
  reconnectToken?: number
  /**
   * Issues a fresh single-use ticket and returns the `/ws/terminal` URL (see
   * `terminalSocketUrl`). Called for every (re)connect. Keep it referentially stable: a new
   * function identity reconnects, which is how hosts react to connection/auth changes.
   */
  openSocket: (signal: AbortSignal) => Promise<string>
  /** Integer 8–32; other values use 12. iOS remounts and replays on change. */
  fontSize?: number
  font?: NativeTerminalFont
  theme?: TerminalTheme
  onStatusChange?: (status: NativeTerminalStatus) => void
  style?: StyleProp<ViewStyle>
  /** Test id of the tappable surface (tapping raises the keyboard). */
  testID?: string
  /**
   * Output stream: binary v1 (default; flow controlled, replay boundaries) or the legacy text
   * stream. Runtimes without binary v1 answer in text and are handled either way.
   */
  protocol?: TerminalStreamProtocol
}

/** The terminal socket URL for a ticket; keeps HTTP LAN/VPN runtimes on plain ws://. */
export function terminalSocketUrl(connection: RuntimeConnection, ticket: { ticket: string }) {
  return createRuntimeClient(connection).socketUrl('/ws/terminal', ticket).toString()
}

export function NativeTerminalSession({
  id,
  visible = true,
  readOnly = false,
  reconnectToken,
  openSocket,
  fontSize: requestedFontSize = 12,
  font = 'system',
  theme = defaultTerminalTheme,
  onStatusChange,
  style,
  testID = 'Terminal surface',
  protocol = 'binary-v1',
}: NativeTerminalSessionProps) {
  if (!GhosttyView) throw new Error('The native Ghostty terminal is not available in this build.')
  const TerminalView = GhosttyView
  const platform = Platform.OS === 'ios' ? 'ios' : 'android'
  const fontSize =
    Number.isInteger(requestedFontSize) && requestedFontSize >= 8 && requestedFontSize <= 32
      ? requestedFontSize
      : 12
  const fontFamily = nativeTerminalFontFamily(platform, font)
  // iOS rebuilds the Ghostty surface (and clears its grid) when the font size changes, so a
  // size change remounts the view and reconnects to receive the runtime replay. Android
  // reflows in place. Family changes are a live config update on both platforms.
  const viewKey = platform === 'ios' ? `font-${fontSize}` : 'terminal'
  const [status, setStatus] = useState('Loading terminal…')
  const [error, setError] = useState('')
  const [streamReady, setInputReady] = useState(false)
  const inputReady = streamReady && !readOnly && visible
  const [fontFallback, setFontFallback] = useState({ family: '', message: '' })
  const [backgrounded, setBackgrounded] = useState(AppState.currentState === 'background')
  const [readyKey, setReadyKey] = useState('')
  const [keyboardVisible, setKeyboardVisible] = useState(false)
  const [clipboardNotice, setClipboardNotice] = useState('')
  const [showKeyBar, setShowKeyBar] = useState(true)
  const [ctrlSticky, setCtrlSticky] = useState(false)
  const [altSticky, setAltSticky] = useState(false)
  const [recentUrls, setRecentUrls] = useState<string[]>([])
  const ready = readyKey === viewKey
  const terminal = useRef<TerminalViewRef>(null)
  const size = useRef<{ key: string; value: TerminalGridSize } | null>(null)
  const stream = useRef<TerminalStream | null>(null)
  const notice = !fontFamilySupported
    ? unsupportedFontNotice(platform, font)
    : fontFamily && fontFallback.family === fontFamily
      ? fontFallbackNotice(fontFallback.message)
      : ''

  const statusListener = useRef(onStatusChange)
  statusListener.current = onStatusChange
  useEffect(() => {
    statusListener.current?.({ status, error, notice, inputReady })
  }, [status, error, notice, inputReady])

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') setBackgrounded(true)
      else if (state === 'active') setBackgrounded(false)
    })
    return () => subscription.remove()
  }, [])

  useEffect(() => {
    if (!ready || backgrounded || !visible) return
    const reconnect = startReconnecting(
      async (signal, connected) => {
        setStatus('Connecting terminal…')
        const url = await openSocket(signal)
        if (signal.aborted) return
        await new Promise<void>((resolve, reject) => {
          const cleanup = () => {
            setInputReady(false)
            clearTimeout(timeout)
            signal.removeEventListener('abort', abort)
            if (stream.current === opened) stream.current = null
            opened.close()
          }
          const abort = () => {
            cleanup()
            resolve()
          }
          const timeout = setTimeout(() => {
            cleanup()
            reject(new Error('Terminal connection timed out.'))
          }, 10000)
          const opened = openTerminalStream({
            url,
            size: () => (size.current?.key === viewKey ? size.current.value : undefined),
            protocol,
            // Socket open only means the replay is coming; input is still unavailable.
            onOpen: () => {
              clearTimeout(timeout)
              setStatus('Replaying terminal history…')
            },
            onReady: () => {
              connected()
              setStatus('')
              setError('')
              setInputReady(true)
            },
            // Serialized by the stream; it resets the grid before each replay and acknowledges
            // binary output once the renderer accepted it.
            write: (output) => {
              const view = terminal.current
              if (!view) return Promise.reject(new Error('The terminal view is not ready.'))
              try {
                const decoded =
                  typeof output === 'string'
                    ? output
                    : new TextDecoder('utf-8', { fatal: false }).decode(output)
                const found = extractTerminalUrls(decoded.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, ''))
                if (found.length) {
                  setRecentUrls((prev) => {
                    const next = [...prev]
                    for (const hit of found) {
                      const existing = next.indexOf(hit.url)
                      if (existing !== -1) next.splice(existing, 1)
                      next.unshift(hit.url)
                    }
                    return next.slice(0, 4)
                  })
                }
              } catch {
                // URL scanning must never block terminal rendering.
              }
              return typeof output === 'string'
                ? view.writeText(output)
                : view.write(bytesToBase64(output))
            },
            onClose: (cause) => {
              cleanup()
              reject(cause)
            },
          })
          stream.current = opened
          signal.addEventListener('abort', abort, { once: true })
        })
      },
      (cause) => setError(`${cause.message} Reconnecting…`),
      {
        isPermanentError: isPermanentTerminalError,
        onParked: (cause) => {
          setStatus('')
          setError(`${cause.message} Reconnect when ready.`)
        },
      },
    )
    // Cleanup closes the socket and cancels retries on a true background stay, when hidden,
    // or when the id/loader changes. Inactive states (permission prompts) keep the session.
    return () => {
      void reconnect.stop()
    }
  }, [ready, backgrounded, visible, openSocket, id, viewKey, protocol, reconnectToken])

  return (
    <View
      testID={testID}
      style={[
        { flex: 1, minHeight: 0, backgroundColor: theme.background ?? '#101113' },
        style,
        // Retained output supports selection and Copy while reconnecting. Paste, keyboard
        // controls and forwarded input remain gated by the stream's input readiness.
        { pointerEvents: ready ? 'auto' : 'none' },
      ]}
    >
      {nativeModule?.clipboardActions && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Copy terminal selection"
            disabled={!ready}
            onPress={() => {
              setClipboardNotice('')
              void terminal.current
                ?.copySelection()
                .then((copied) =>
                  setClipboardNotice(
                    copied
                      ? 'Copied'
                      : 'Long press terminal output to select text, then choose Copy.',
                  ),
                )
                .catch((cause: unknown) =>
                  setClipboardNotice(
                    `Could not copy: ${cause instanceof Error ? cause.message : String(cause)}`,
                  ),
                )
            }}
            style={{ minHeight: 44, paddingHorizontal: 12, justifyContent: 'center' }}
          >
            <Text style={{ color: theme.foreground ?? '#ededee' }}>Copy</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Paste into terminal"
            disabled={!inputReady}
            onPress={() => {
              setClipboardNotice('')
              void terminal.current
                ?.pasteFromClipboard()
                .catch((cause: unknown) =>
                  setClipboardNotice(
                    `Could not paste: ${cause instanceof Error ? cause.message : String(cause)}`,
                  ),
                )
            }}
            style={{ minHeight: 44, paddingHorizontal: 12, justifyContent: 'center' }}
          >
            <Text style={{ color: theme.foreground ?? '#ededee' }}>Paste</Text>
          </Pressable>
        </View>
      )}
      {!!clipboardNotice && (
        <Text
          accessibilityLiveRegion="polite"
          style={{ color: theme.foreground ?? '#ededee', paddingHorizontal: 12 }}
        >
          {clipboardNotice}
        </Text>
      )}
      {platform === 'ios' && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={keyboardVisible ? 'Hide terminal keyboard' : 'Show terminal keyboard'}
          disabled={!inputReady}
          onPress={() => {
            const view = terminal.current
            if (!view || !inputReady) return
            void (keyboardVisible ? view.blur() : view.focus()).catch((cause: unknown) =>
              setError(
                cause instanceof Error
                  ? cause.message
                  : 'Could not change terminal keyboard visibility.',
              ),
            )
          }}
          style={{
            alignSelf: 'flex-end',
            minHeight: 40,
            paddingHorizontal: 12,
            justifyContent: 'center',
          }}
        >
          <Text style={{ color: theme.foreground ?? '#ededee', opacity: inputReady ? 1 : 0.5 }}>
            {keyboardVisible ? 'Hide keyboard' : 'Show keyboard'}
          </Text>
        </Pressable>
      )}
      <TerminalView
        key={viewKey}
        ref={terminal}
        style={{ flex: 1 }}
        fontSize={fontSize}
        theme={theme}
        {...(platform === 'ios'
          ? {
              onKeyboardVisibilityChange: ({
                nativeEvent,
              }: {
                nativeEvent: { visible: boolean }
              }) => setKeyboardVisible(nativeEvent.visible),
            }
          : {})}
        {...(fontFamilySupported ? { fontFamily } : {})}
        onFontFallback={({ nativeEvent }) =>
          setFontFallback({ family: nativeEvent.fontFamily, message: nativeEvent.message })
        }
        onInput={({ nativeEvent }) => {
          // The stream must still receive its replay barrier reply in read-only mode.
          const current = stream.current
          if (!visible || !current) return
          if (readOnly && current.inputReady) return
          let payload = nativeEvent.text
          if (current.inputReady && payload.length === 1 && (ctrlSticky || altSticky)) {
            if (ctrlSticky) {
              const code = payload.toUpperCase().charCodeAt(0)
              if (code >= 64 && code <= 95) payload = String.fromCharCode(code - 64)
              setCtrlSticky(false)
            }
            if (altSticky) {
              payload = `\x1b${payload}`
              setAltSticky(false)
            }
          }
          current.input(payload)
        }}
        onResize={({ nativeEvent }) => {
          const value = terminalGridSize(nativeEvent.cols, nativeEvent.rows)
          if (!value) return
          size.current = { key: viewKey, value }
          setReadyKey(viewKey)
          stream.current?.resize(value)
        }}
      />
      {recentUrls.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{
            flexGrow: 0,
            borderTopWidth: 0.5,
            borderColor: 'rgba(255,255,255,0.14)',
          }}
          contentContainerStyle={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingHorizontal: 8,
            paddingVertical: 4,
          }}
        >
          {recentUrls.map((url) => (
            <Pressable
              key={url}
              accessibilityRole="link"
              accessibilityLabel={`Open ${url}`}
              onPress={() => void Linking.openURL(url).catch(() => {})}
              style={{
                minHeight: 32,
                paddingHorizontal: 10,
                borderRadius: 6,
                justifyContent: 'center',
                backgroundColor: 'rgba(56,189,248,0.16)',
              }}
            >
              <Text numberOfLines={1} style={{ color: '#7dd3fc', fontSize: 12, maxWidth: 240 }}>
                {url}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
      {!readOnly && (
        <View
          style={{
            borderTopWidth: 0.5,
            borderColor: 'rgba(255,255,255,0.14)',
            paddingVertical: 4,
            paddingHorizontal: 6,
          }}
        >
          {showKeyBar ? (
            <ScrollView
              horizontal
              keyboardShouldPersistTaps="always"
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
            >
              {[
                { label: 'Esc', seq: '\x1b' },
                { label: 'Tab', seq: '\t' },
                { label: 'Ctrl', toggle: 'ctrl' as const },
                { label: 'Alt', toggle: 'alt' as const },
                { label: '↑', seq: '\x1b[A' },
                { label: '↓', seq: '\x1b[B' },
                { label: '←', seq: '\x1b[D' },
                { label: '→', seq: '\x1b[C' },
                { label: '^C', seq: '\x03' },
                { label: '^D', seq: '\x04' },
              ].map((item) => {
                const activeToggle =
                  (item.toggle === 'ctrl' && ctrlSticky) || (item.toggle === 'alt' && altSticky)
                return (
                  <Pressable
                    key={item.label}
                    accessibilityRole="button"
                    accessibilityLabel={`Terminal key ${item.label}`}
                    accessibilityState={item.toggle ? { selected: activeToggle } : undefined}
                    disabled={!inputReady}
                    onPress={() => {
                      if (!inputReady) return
                      if (item.toggle === 'ctrl') {
                        setCtrlSticky((v) => !v)
                        return
                      }
                      if (item.toggle === 'alt') {
                        setAltSticky((v) => !v)
                        return
                      }
                      if (item.seq) stream.current?.input(item.seq)
                    }}
                    style={{
                      minHeight: 36,
                      minWidth: 38,
                      paddingHorizontal: 10,
                      borderRadius: 6,
                      justifyContent: 'center',
                      alignItems: 'center',
                      backgroundColor: activeToggle
                        ? 'rgba(56,189,248,0.35)'
                        : 'rgba(255,255,255,0.1)',
                      opacity: inputReady ? 1 : 0.45,
                    }}
                  >
                    <Text
                      style={{
                        color: theme.foreground ?? '#ededee',
                        fontSize: 12,
                        fontWeight: activeToggle ? '700' : '500',
                      }}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                )
              })}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Hide terminal key bar"
                onPress={() => setShowKeyBar(false)}
                style={{
                  minHeight: 36,
                  paddingHorizontal: 8,
                  justifyContent: 'center',
                }}
              >
                <Text style={{ color: theme.foreground ?? '#ededee', opacity: 0.7, fontSize: 12 }}>
                  Hide
                </Text>
              </Pressable>
            </ScrollView>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Show terminal key bar"
              onPress={() => setShowKeyBar(true)}
              style={{
                alignSelf: 'flex-start',
                minHeight: 32,
                paddingHorizontal: 8,
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: theme.foreground ?? '#ededee', opacity: 0.75, fontSize: 12 }}>
                Keys (Esc / Tab / Ctrl / Arrows)
              </Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  )
}
