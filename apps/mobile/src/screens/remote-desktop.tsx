import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useEffect, useRef, useState } from 'react'
import { AppState, View } from 'react-native'
import { WebView } from 'react-native-webview'
import {
  formatRemoteTransportBadge,
  parseRemoteDesktopPrefs,
  remoteDesktopPrefsKey,
  serializeRemoteDesktopPrefs,
} from './mobile-refinements'
import { Schema } from 'effect'
import { runClientEffect } from '@dovo/client-runtime'
import {
  createRuntimeClient,
  decodeResult,
  mutableStruct,
  uuidSchema,
  remoteDesktopRequestSchema,
  remoteDesktopResponseSchema,
  responses,
  type RuntimeProfile,
} from '@dovo/protocol'
import html from '../../assets/remote-desktop.json'
import { useRuntime } from '../runtime/connection/provider'
import { SafeModal } from '../ui/layout/safe-modal'
import { IconButton } from '../ui/controls/icon-button'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'
import type { BotDvrFrame, BotWebRtcSignal } from '@dovo/protocol'
import {
  defaultLensViewport,
  focusCaptchaLens,
  selectRemoteDesktopTransport,
  type LensViewport,
  type RemoteInputMode,
} from './remote-desktop-controls'
import { BotDvrTimelineScrubber, RemoteDesktopControlStrip } from './remote-desktop-overlays'

const messageSchema = Schema.Union([
  mutableStruct({ channel: Schema.Literal('dovo-desktop'), type: Schema.Literal('ready') }),
  mutableStruct({
    channel: Schema.Literal('dovo-desktop'),
    type: Schema.Literal('request'),
    id: Schema.Number,
    action: Schema.Literal('desktop'),
    input: remoteDesktopRequestSchema,
  }),
  mutableStruct({
    channel: Schema.Literal('dovo-desktop'),
    type: Schema.Literal('request'),
    id: Schema.Number,
    action: Schema.Literals(['unlock', 'stream']),
    sessionId: uuidSchema,
  }),
])

/** Only desktop commands and one-use socket tickets cross this bridge, never Mac credentials. */
export function MobileRemoteDesktop({
  onClose,
  botId,
  botName,
  webrtcSignal,
  dvrFrames,
  targetProfile,
}: {
  onClose: () => void
  botId?: string
  botName?: string
  webrtcSignal?: BotWebRtcSignal | null
  dvrFrames?: readonly BotDvrFrame[]
  targetProfile?: RuntimeProfile
}) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()
  const runtime = useRuntime()
  const prefsProfileId = targetProfile?.id ?? runtime.activeId ?? 'default'
  const targetOverview = targetProfile
    ? runtime.overviews.find((entry) => entry.profile.id === targetProfile.id)
    : undefined
  const connected = targetProfile ? (targetOverview?.connected ?? false) : runtime.connected
  const snapshot = targetProfile ? (targetOverview?.snapshot ?? null) : runtime.snapshot
  const connection = targetProfile ? targetProfile.connection : runtime.connection
  const runRequest = <A,>(
    path: string,
    input: unknown,
    schema: Schema.Codec<A, unknown, never, never>,
  ): Promise<A> =>
    targetProfile
      ? runtime.readRuntime(targetProfile, path, input, schema, 'POST')
      : runClientEffect(runtime.readEffect(path, input, schema))
  const isBot = Boolean(botId)
  const enabled = isBot
    ? snapshot?.botDesktopSupported === true
    : snapshot?.remoteDesktopEnabled === true
  const multiDisplaySupported = !isBot && snapshot?.remoteDesktopMultiDisplaySupported === true
  const session = isBot ? undefined : snapshot?.remoteDesktopSession
  const web = useRef<WebView>(null)
  const [foreground, setForeground] = useState(AppState.currentState !== 'background')
  const [generation, setGeneration] = useState(0)
  const [error, setError] = useState('')
  const [inputMode, setInputMode] = useState<RemoteInputMode>('direct-tap')
  const [lens, setLens] = useState<LensViewport>(() =>
    defaultLensViewport({ width: 1440, height: 900 }),
  )
  const [preferHttpFallback, setPreferHttpFallback] = useState(false)
  const [dvrIndex, setDvrIndex] = useState(0)
  const prefsLoadedRef = useRef(false)
  useEffect(() => {
    let active = true
    prefsLoadedRef.current = false
    void AsyncStorage.getItem(remoteDesktopPrefsKey(prefsProfileId))
      .then((raw) => {
        if (!active) return
        const restored = parseRemoteDesktopPrefs(raw)
        setInputMode(restored.inputMode)
        setPreferHttpFallback(restored.preferHttpFallback)
        prefsLoadedRef.current = true
      })
      .catch(() => {
        if (active) prefsLoadedRef.current = true
      })
    return () => {
      active = false
    }
  }, [prefsProfileId])
  useEffect(() => {
    if (!prefsLoadedRef.current) return
    void AsyncStorage.setItem(
      remoteDesktopPrefsKey(prefsProfileId),
      serializeRemoteDesktopPrefs({ inputMode, preferHttpFallback }),
    ).catch(() => {})
  }, [prefsProfileId, inputMode, preferHttpFallback])
  const transport = selectRemoteDesktopTransport(webrtcSignal, {
    webrtcAvailable: typeof globalThis.RTCPeerConnection === 'function',
    preferHttpFallback,
    frontierWorkflowsSupported: snapshot?.frontierWorkflowsSupported === true,
  })
  const transportBadge = formatRemoteTransportBadge(
    transport.transport,
    snapshot?.remoteDesktopStreamSupported === true,
  )
  const ready = useRef(false)
  const epoch = useRef(0)
  const live = useRef({ active: true, id: null as string | null })
  const resumeOnForeground = useRef(false)
  const post = (value: object) =>
    web.current?.injectJavaScript(
      `window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify({ channel: 'dovo-desktop', ...value }).replace(/</g, '\\u003c')}}));true;`,
    )
  const configurationMessage = (autoResume?: boolean) => ({
    type: 'configure',
    connected,
    enabled,
    streamSupported: snapshot?.remoteDesktopStreamSupported === true,
    multiDisplaySupported,
    ...(botId ? { botId } : {}),
    ...(autoResume !== undefined ? { autoResume } : {}),
  })
  const stop = async (id = live.current.id) => {
    if (!id) return
    try {
      await runRequest('/api/remote-desktop', { action: 'stop', id }, remoteDesktopResponseSchema)
      if (live.current.id === id) live.current.id = null
    } catch {
      if (live.current.active)
        setError(
          uiText('Stop could not be confirmed. The host ends idle sessions after 30 seconds.'),
        )
    }
  }
  const stopCurrent = useRef(stop)
  stopCurrent.current = stop
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      // iOS briefly becomes inactive for native keyboard/password UI. Only background ends sharing.
      if (state === 'inactive') return
      live.current.active = state === 'active'
      if (state === 'background') {
        resumeOnForeground.current = Boolean(live.current.id)
        ready.current = false
        epoch.current++
        void stopCurrent.current()
      } else if (state === 'active' && resumeOnForeground.current) {
        setGeneration((value) => value + 1)
      }
      setForeground(state === 'active')
    })
    return () => {
      subscription.remove()
      live.current.active = false
      epoch.current++
      void stopCurrent.current()
    }
  }, [])
  useEffect(() => {
    if (ready.current) post(configurationMessage())
  }, [connected, enabled, snapshot?.remoteDesktopStreamSupported, multiDisplaySupported, botId])
  return (
    <SafeModal visible animationType="slide" onRequestClose={onClose}>
      <View
        style={[
          styles.row,
          { paddingHorizontal: 16, paddingVertical: 8, justifyContent: 'space-between' },
        ]}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 }}>
          <Text style={styles.text} numberOfLines={1}>
            {isBot ? (
              botName ? (
                `${botName} · ${uiText('Bot computer')}`
              ) : (
                <InterfaceText>{'Bot computer'}</InterfaceText>
              )
            ) : (
              <InterfaceText>{'Remote desktop'}</InterfaceText>
            )}
          </Text>
          <View
            accessibilityLabel={`${uiText('Transport')}: ${transportBadge}`}
            style={{
              paddingHorizontal: 8,
              paddingVertical: 2,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: transportBadge === 'WebRTC' ? colors.accent : colors.border,
              backgroundColor: colors.surface,
            }}
          >
            <Text
              style={{
                color: transportBadge === 'WebRTC' ? colors.accent : colors.muted,
                fontSize: 12,
                fontWeight: '600',
              }}
            >
              {transportBadge}
            </Text>
          </View>
        </View>
        <IconButton label={uiText('Close')} icon="close" variant="bordered" onPress={onClose} />
      </View>
      {isBot && (
        <Text style={styles.muted}>
          {uiText(
            'Switch to view only before closing to return control. Disconnecting during control keeps the Bot paused.',
          )}
        </Text>
      )}
      {!isBot &&
        !live.current.id &&
        (session?.lockedUseActive ? (
          <Text style={styles.text}>
            <InterfaceText>{'Locked computer-use session in progress on this Mac'}</InterfaceText>
          </Text>
        ) : (
          snapshot?.cuaUnlockRecoverySupported === true &&
          (session?.agentWaitingForUnlock ||
            snapshot.computerUseTasks?.some((task) => task.state === 'waiting_for_unlock')) && (
            <Text style={styles.text}>
              <InterfaceText>{'Agent paused waiting for unlock'}</InterfaceText>
            </Text>
          )
        ))}
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      <RemoteDesktopControlStrip
        inputMode={inputMode}
        onToggleInputMode={(next) => {
          setInputMode(next)
          if (ready.current) post({ type: 'input-mode', mode: next })
        }}
        lens={lens}
        onToggleCaptchaLens={() => {
          const next = lens.active
            ? defaultLensViewport({ width: 1440, height: 900 })
            : focusCaptchaLens(
                { x: 520, y: 340, width: 400, height: 220 },
                { width: 1440, height: 900 },
                2.75,
              )
          setLens(next)
          if (ready.current) post({ type: 'lens', lens: next })
        }}
        transport={transport}
        preferHttpFallback={preferHttpFallback}
        onTogglePreferHttpFallback={(next) => {
          setPreferHttpFallback(next)
          if (ready.current) {
            post({
              type: 'transport',
              transport: next ? 'http-fallback' : transport.transport,
            })
          }
        }}
        onSendAutoFill={(keystrokes) => {
          if (ready.current) post({ type: 'autofill-keystrokes', keystrokes })
        }}
      />
      {foreground ? (
        <WebView
          key={generation}
          ref={web}
          style={styles.screen}
          // A trustworthy local document enables Web Crypto for macOS ARD authentication.
          // The paired runtime and its socket may still use HTTP/WS over LAN/VPN.
          source={{ html, baseUrl: 'http://localhost/' }}
          originWhitelist={['*']}
          allowFileAccess={false}
          mixedContentMode="always"
          keyboardDisplayRequiresUserAction={false}
          hideKeyboardAccessoryView
          allowsBackForwardNavigationGestures={false}
          bounces={false}
          onShouldStartLoadWithRequest={(request) =>
            ['about:blank', 'http://localhost/'].includes(request.url)
          }
          onContentProcessDidTerminate={() => {
            ready.current = false
            epoch.current++
            void stopCurrent.current().then(() => setGeneration((value) => value + 1))
          }}
          onRenderProcessGone={() => {
            ready.current = false
            epoch.current++
            void stopCurrent.current().then(() => setGeneration((value) => value + 1))
          }}
          onMessage={(event) => {
            let value: unknown
            try {
              value = JSON.parse(event.nativeEvent.data)
            } catch {
              return
            }
            const parsed = decodeResult(messageSchema, value)
            if (!parsed.success || !live.current.active) return
            const message = parsed.data
            if (message.type === 'ready') {
              ready.current = true
              const shouldResume = resumeOnForeground.current
              resumeOnForeground.current = false
              post(configurationMessage(shouldResume))
              return
            }
            const version = epoch.current
            const respond = async () => {
              if (message.action !== 'desktop') {
                if (isBot && message.action === 'unlock')
                  throw new Error('Unlock is not supported for a Bot computer')
                if (!connection || message.sessionId !== live.current.id)
                  throw new Error('Desktop session ended')
                const ticketPath =
                  message.action === 'stream'
                    ? '/api/remote-desktop/stream-ticket'
                    : '/api/remote-desktop/unlock-ticket'
                const socketPath =
                  message.action === 'stream'
                    ? '/ws/remote-desktop/stream'
                    : '/ws/remote-desktop/unlock'
                const ticket = await runRequest(
                  ticketPath,
                  { id: message.sessionId },
                  responses.ticket,
                )
                return createRuntimeClient(connection).socketUrl(socketPath, ticket)
              }
              const input = message.input
              const isStart = input.action === 'start' || input.action === 'start-bot'
              if (isBot) {
                if (input.action === 'start')
                  throw new Error('Use start-bot to open a Bot computer')
                if (input.action === 'start-bot' && input.botId !== botId)
                  throw new Error('Wrong Bot computer target')
              } else if (input.action === 'start-bot') {
                throw new Error('Unsupported desktop action')
              }
              if (isStart) {
                if (live.current.id && live.current.id !== input.id)
                  throw new Error('Stop the current desktop session first')
                live.current.id = input.id
              } else if (input.id !== live.current.id) throw new Error('Desktop session ended')
              const result = await runRequest(
                '/api/remote-desktop',
                input,
                remoteDesktopResponseSchema,
              )
              if (
                (input.action === 'stop' || (isStart && !result.session)) &&
                live.current.id === input.id
              )
                live.current.id = null
              if ((!live.current.active || version !== epoch.current) && isStart)
                await stop(input.id)
              return result
            }
            void respond()
              .then((value) => {
                if (live.current.active && version === epoch.current)
                  post({ type: 'result', id: message.id, value })
              })
              .catch((cause: unknown) => {
                if (live.current.active && version === epoch.current)
                  post({
                    type: 'result',
                    id: message.id,
                    error: cause instanceof Error ? cause.message : String(cause),
                  })
              })
          }}
        />
      ) : (
        <Text style={styles.muted}>
          <InterfaceText>{'Sharing ended while Studio was in the background.'}</InterfaceText>
        </Text>
      )}
      {isBot && dvrFrames && dvrFrames.length > 0 && (
        <BotDvrTimelineScrubber
          frames={dvrFrames}
          selectedIndex={dvrIndex}
          onSelectIndex={(index) => {
            setDvrIndex(index)
            const target = dvrFrames[index]
            if (target && ready.current) post({ type: 'dvr-seek', seq: target.seq })
          }}
        />
      )}
    </SafeModal>
  )
}
