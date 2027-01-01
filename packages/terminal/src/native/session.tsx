// iOS/Android terminal session: libghostty renders natively (Metal on iOS, libghostty-vt +
// Canvas on Android) while this component owns the runtime `/ws/terminal` socket. It has no
// app provider/preference imports: the host passes the socket loader, font and theme.
import { requireOptionalNativeModule } from 'expo'
import type { TerminalTheme, TerminalViewProps, TerminalViewRef } from 'expo-libghostty'
import type { ComponentType } from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  AppState,
  Keyboard,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import { createRuntimeClient, type RuntimeConnection } from '@dovo/protocol'
import { isPermanentTerminalError, startReconnecting } from '@dovo/client-runtime'
import { TerminalKeyBar, type TerminalChrome } from './key-bar'
import { applyModifiers, isUserKey, noModifiers, toggleModifier } from './terminal-keys'
import { terminalUrlScanner } from './terminal-urls'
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

type ExpoViewConfigs = {
  expo?: {
    getViewConfig?(moduleName: string): { validAttributes?: Record<string, unknown> } | null
  }
}

const nativeModule = requireOptionalNativeModule<{ clipboardActions?: boolean }>('ExpoLibghostty')
const GhosttyView: ComponentType<TerminalViewProps> | null = nativeModule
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

/** Legacy fallback for hosts that do not supply a theme. */
export const defaultTerminalTheme = {
  background: '#101113',
  foreground: '#ededee',
} satisfies TerminalTheme

export type NativeTerminalStatus = {
  /**
   * Progress text ('Loading terminal…', 'Connecting terminal…', 'Replaying terminal history…');
   * empty once the terminal accepts input.
   */
  status: string
  /** True when keys can reach the shell without waiting for history replay. */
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
  /** Integer 8 to 32; other values use 12. iOS remounts and replays on change. */
  fontSize?: number
  font?: NativeTerminalFont
  theme?: TerminalTheme
  chrome?: TerminalChrome
  onHaptic?: () => void
  offline?: boolean
  exited?: boolean
  onReconnect?: () => Promise<void>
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

const ANSI_ESCAPE_RE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g
const MAX_NATIVE_SEARCH_LINES = 2000

/** Persisted per-session in-memory default so collapsed state survives switching tabs. */
let persistedKeyBarCollapsed = false

export function stripAnsiForSearch(text: string): string {
  return text.replace(ANSI_ESCAPE_RE, '')
}
/** The terminal socket URL for a ticket; keeps HTTP LAN/VPN runtimes on plain ws://. */
export function terminalSocketUrl(connection: RuntimeConnection, ticket: { ticket: string }) {
  return createRuntimeClient(connection).socketUrl('/ws/terminal', ticket).toString()
}

export function NativeTerminalSession({
  id,
  visible = true,
  readOnly: requestedReadOnly = false,
  reconnectToken,
  openSocket,
  fontSize: requestedFontSize = 12,
  font = 'system',
  theme = defaultTerminalTheme,
  chrome,
  onHaptic,
  offline = false,
  exited = false,
  onReconnect,
  onStatusChange,
  style,
  testID = 'Terminal surface',
  protocol = 'binary-v1',
}: NativeTerminalSessionProps) {
  if (!GhosttyView) throw new Error('The native Ghostty terminal is not available in this build.')
  const TerminalView = GhosttyView
  const readOnly = requestedReadOnly || exited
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
  const surface = theme.background ?? defaultTerminalTheme.background
  const text = theme.foreground ?? defaultTerminalTheme.foreground
  const colors = chrome ?? {
    surface,
    elevated: surface,
    text,
    muted: text,
    accent: theme.cursorColor ?? text,
    border: text,
    selection: theme.selectionBackground ?? surface,
    action: text,
    onAccent: surface,
  }
  const [retry, setRetry] = useState(0)
  const [socketOpen, setSocketOpen] = useState(false)
  const [streamReady, setInputReady] = useState(false)
  const writable = socketOpen && !readOnly && !offline && visible
  const inputReady = streamReady && writable
  const [fontFallback, setFontFallback] = useState({ family: '', message: '' })
  const [backgrounded, setBackgrounded] = useState(AppState.currentState === 'background')
  const [readyKey, setReadyKey] = useState('')
  const [keyboardVisible, setKeyboardVisible] = useState(false)
  const [message, setMessage] = useState('')
  const [keys, setKeys] = useState(noModifiers)
  const [keyBarCollapsed, setKeyBarCollapsed] = useState(() => persistedKeyBarCollapsed)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchMatches, setSearchMatches] = useState<Array<{ lineNumber: number; text: string }>>(
    [],
  )
  const [searchIndex, setSearchIndex] = useState(0)
  const [showJumpPill, setShowJumpPill] = useState(false)
  const scrollbackLinesRef = useRef<string[]>([])
  const textDecoderRef = useRef<TextDecoder | null>(null)
  const modifiers = useRef(noModifiers)
  const changeKeys = (next: typeof keys) => {
    modifiers.current = next
    setKeys(next)
  }
  const [recentUrls, setRecentUrls] = useState<string[]>([])
  const [scanner] = useState(() =>
    terminalUrlScanner((urls) =>
      setRecentUrls((previous) => [...new Set([...urls, ...previous])].slice(0, 4)),
    ),
  )
  const ready = readyKey === viewKey
  const terminal = useRef<TerminalViewRef>(null)
  const size = useRef<{ key: string; value: TerminalGridSize } | null>(null)
  const stream = useRef<TerminalStream | null>(null)
  const [dismissedNotice, setDismissedNotice] = useState('')
  const notice = !fontFamilySupported
    ? unsupportedFontNotice(platform, font)
    : fontFamily && fontFallback.family === fontFamily
      ? fontFallbackNotice(fontFallback.message)
      : ''

  const sendKey = (data: string) => {
    if (readOnly || !visible || offline || !stream.current?.open) return
    const next = applyModifiers(data, modifiers.current)
    if (next.keys !== modifiers.current) changeKeys(next.keys)
    stream.current.input(next.data, 'user')
  }
  useLayoutEffect(() => {
    if (!writable) {
      changeKeys(noModifiers)
      stream.current?.discardPendingInput()
    }
  }, [writable])
  useEffect(() => {
    if (platform !== 'android') return
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardVisible(true))
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false))
    return () => {
      show.remove()
      hide.remove()
    }
  }, [platform])
  useEffect(() => {
    if (!message) return
    const timeout = setTimeout(() => setMessage(''), 3500)
    return () => clearTimeout(timeout)
  }, [message])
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
    if (!ready || backgrounded || !visible || offline) return
    const reconnect = startReconnecting(
      async (signal, connected) => {
        setStatus('Connecting terminal…')
        const url = await openSocket(signal)
        if (signal.aborted) return
        await new Promise<void>((resolve, reject) => {
          const cleanup = () => {
            setInputReady(false)
            setSocketOpen(false)
            scanner.reset()
            scrollbackLinesRef.current = []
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
            batchOutput: true,
            onInputOverflow: () => setMessage('Input buffer full. Wait for replay to finish.'),
            onOpen: () => {
              clearTimeout(timeout)
              setSocketOpen(true)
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
              scanner.append(output)
              const chunkText =
                typeof output === 'string'
                  ? output
                  : (textDecoderRef.current ??= new TextDecoder()).decode(output, { stream: true })
              const cleaned = stripAnsiForSearch(chunkText)
              if (cleaned) {
                const incoming = cleaned.split(/\r\n|\n/)
                const buf = scrollbackLinesRef.current
                if (buf.length && incoming.length) {
                  buf[buf.length - 1] = `${buf[buf.length - 1]}${incoming[0]}`
                  for (let i = 1; i < incoming.length; i++) buf.push(incoming[i]!)
                } else {
                  buf.push(...incoming)
                }
                if (buf.length > MAX_NATIVE_SEARCH_LINES) {
                  buf.splice(0, buf.length - MAX_NATIVE_SEARCH_LINES)
                }
                if (buf.length > 40) setShowJumpPill(true)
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
  }, [
    ready,
    backgrounded,
    visible,
    offline,
    openSocket,
    id,
    viewKey,
    protocol,
    reconnectToken,
    retry,
    scanner,
  ])

  useEffect(() => {
    const trimmed = searchQuery.trim().toLowerCase()
    if (!searchOpen || !trimmed) {
      setSearchMatches([])
      setSearchIndex(0)
      return
    }
    const found: Array<{ lineNumber: number; text: string }> = []
    const lines = scrollbackLinesRef.current
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? ''
      if (line.toLowerCase().includes(trimmed)) {
        found.push({ lineNumber: i + 1, text: line.trim() })
        if (found.length >= 200) break
      }
    }
    setSearchMatches(found)
    setSearchIndex(found.length ? found.length - 1 : 0)
  }, [searchOpen, searchQuery])

  const activeSearchMatch = searchMatches[searchIndex]
  const connectionStatus = offline
    ? 'Computer offline. Showing retained terminal output.'
    : error || status || (exited ? 'Process exited' : '')
  const feedback = (cause: unknown) =>
    setMessage(cause instanceof Error ? cause.message : String(cause))
  return (
    <View
      testID={testID}
      style={[
        { flex: 1, minHeight: 0, backgroundColor: surface },
        style,
        { pointerEvents: ready ? 'auto' : 'none' },
      ]}
    >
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
          const current = stream.current
          if (!visible || !current || offline) return
          if (!readOnly && isUserKey(nativeEvent.text)) sendKey(nativeEvent.text)
          else if (!readOnly || !current.inputReady) current.input(nativeEvent.text)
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
        <View
          style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface }}
        >
          <ScrollView
            horizontal
            keyboardShouldPersistTaps="always"
            showsHorizontalScrollIndicator={false}
            style={{ flex: 1 }}
            contentContainerStyle={{ alignItems: 'center', gap: 6, paddingHorizontal: 6 }}
          >
            {recentUrls.map((url) => (
              <Pressable
                key={url}
                accessibilityRole="link"
                accessibilityLabel={`Open ${url}`}
                onPress={() => void Linking.openURL(url).catch(feedback)}
                style={{
                  minHeight: 32,
                  paddingHorizontal: 12,
                  borderRadius: 16,
                  justifyContent: 'center',
                  backgroundColor: colors.selection,
                }}
              >
                <Text
                  numberOfLines={1}
                  style={{ color: colors.accent, fontSize: 12, maxWidth: 220 }}
                >
                  {url}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss terminal links"
            onPress={() => setRecentUrls([])}
            style={{ width: 40, height: 40, justifyContent: 'center', alignItems: 'center' }}
          >
            <Text style={{ color: colors.muted, fontSize: 18 }}>×</Text>
          </Pressable>
        </View>
      )}
      {searchOpen && (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingHorizontal: 8,
            paddingVertical: 6,
            backgroundColor: colors.surface,
            borderTopWidth: 1,
            borderColor: colors.border,
          }}
        >
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Find in scrollback…"
            placeholderTextColor={colors.muted}
            accessibilityLabel="Find in terminal scrollback"
            autoCapitalize="none"
            autoCorrect={false}
            style={{
              flex: 1,
              minHeight: 34,
              paddingHorizontal: 8,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.elevated,
              color: colors.text,
              fontSize: 13,
            }}
          />
          <Text style={{ color: colors.muted, fontSize: 12 }}>
            {searchQuery.trim()
              ? searchMatches.length
                ? `${searchIndex + 1}/${searchMatches.length}`
                : '0/0'
              : ''}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Previous match"
            disabled={!searchMatches.length}
            onPress={() =>
              setSearchIndex(
                (current) =>
                  (current - 1 + searchMatches.length) % Math.max(1, searchMatches.length),
              )
            }
            style={{ paddingHorizontal: 8, paddingVertical: 6 }}
          >
            <Text style={{ color: colors.text, fontSize: 14 }}>↑</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Next match"
            disabled={!searchMatches.length}
            onPress={() =>
              setSearchIndex((current) => (current + 1) % Math.max(1, searchMatches.length))
            }
            style={{ paddingHorizontal: 8, paddingVertical: 6 }}
          >
            <Text style={{ color: colors.text, fontSize: 14 }}>↓</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close terminal search"
            onPress={() => {
              setSearchOpen(false)
              setSearchQuery('')
            }}
            style={{ paddingHorizontal: 8, paddingVertical: 6 }}
          >
            <Text style={{ color: colors.muted, fontSize: 16 }}>×</Text>
          </Pressable>
        </View>
      )}
      {searchOpen && activeSearchMatch && (
        <View
          style={{
            paddingHorizontal: 10,
            paddingVertical: 4,
            backgroundColor: colors.elevated,
            borderTopWidth: 1,
            borderColor: colors.border,
          }}
        >
          <Text numberOfLines={2} style={{ color: colors.text, fontSize: 12 }}>
            L{activeSearchMatch.lineNumber}: {activeSearchMatch.text}
          </Text>
        </View>
      )}
      {!keyboardVisible && (
        <View
          pointerEvents="box-none"
          style={{
            position: 'absolute',
            right: 8,
            bottom: keyBarCollapsed ? 54 : 58,
            flexDirection: 'row',
            gap: 6,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={searchOpen ? 'Hide terminal search' : 'Find in terminal'}
            onPress={() => setSearchOpen((prev) => !prev)}
            style={{
              minHeight: 32,
              paddingHorizontal: 10,
              borderRadius: 16,
              justifyContent: 'center',
              backgroundColor: colors.elevated,
              borderWidth: 1,
              borderColor: searchOpen ? colors.accent : colors.border,
            }}
          >
            <Text style={{ color: searchOpen ? colors.accent : colors.text, fontSize: 12 }}>
              Find
            </Text>
          </Pressable>
          {showJumpPill && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Jump to latest terminal output"
              onPress={() => {
                setShowJumpPill(false)
                void terminal.current?.focus().catch(() => {})
                if (writable) sendKey('')
              }}
              style={{
                minHeight: 32,
                paddingHorizontal: 10,
                borderRadius: 16,
                justifyContent: 'center',
                backgroundColor: colors.selection,
                borderWidth: 1,
                borderColor: colors.accent,
              }}
            >
              <Text style={{ color: colors.accent, fontSize: 12, fontWeight: '600' }}>
                ↓ Latest
              </Text>
            </Pressable>
          )}
        </View>
      )}
      <TerminalKeyBar
        colors={colors}
        keys={keys}
        writable={writable}
        inputReady={inputReady}
        ready={ready}
        readOnly={readOnly}
        keyboardVisible={keyboardVisible}
        clipboard={!!nativeModule?.clipboardActions}
        collapsed={keyBarCollapsed}
        onCollapsedChange={(next) => {
          persistedKeyBarCollapsed = next
          setKeyBarCollapsed(next)
        }}
        onHaptic={onHaptic}
        onModifier={(key) => changeKeys(toggleModifier(modifiers.current, key, Date.now()))}
        onKey={sendKey}
        onCopy={() => {
          void terminal.current
            ?.copySelection()
            .then((copied) =>
              setMessage(
                copied ? 'Copied' : 'Long press terminal output to select text, then choose Copy.',
              ),
            )
            .catch(feedback)
        }}
        onPaste={() => {
          void terminal.current?.pasteFromClipboard().catch(feedback)
        }}
        onKeyboard={() => {
          const view = terminal.current
          if (view) void (keyboardVisible ? view.blur() : view.focus()).catch(feedback)
        }}
      />
      <View
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          left: 6,
          right: keyboardVisible ? 54 : 6,
          top: 6,
          gap: 4,
          alignItems: 'center',
        }}
      >
        {!!connectionStatus && (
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
              numberOfLines={2}
              accessibilityLiveRegion="polite"
              style={{ color: colors.text, flexShrink: 1, fontSize: 12, paddingVertical: 7 }}
            >
              {connectionStatus}
            </Text>
            {!exited && (!offline || onReconnect) && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Reconnect"
                onPress={() => {
                  if (onReconnect) void onReconnect().catch(feedback)
                  else setRetry((value) => value + 1)
                }}
                style={{ minHeight: 38, justifyContent: 'center', paddingLeft: 10 }}
              >
                <Text style={{ fontWeight: '600', color: colors.accent, fontSize: 13 }}>
                  Reconnect
                </Text>
              </Pressable>
            )}
          </View>
        )}
        {!!(message || (notice && notice !== dismissedNotice)) && (
          <Text
            accessibilityLiveRegion="polite"
            onPress={() => (message ? setMessage('') : setDismissedNotice(notice))}
            style={{
              color: colors.text,
              backgroundColor: colors.surface,
              borderRadius: 12,
              overflow: 'hidden',
              padding: 8,
              fontSize: 12,
            }}
          >
            {message || notice}
          </Text>
        )}
      </View>
    </View>
  )
}
