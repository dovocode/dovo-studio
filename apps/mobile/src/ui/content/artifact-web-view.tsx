import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert } from 'react-native'
import { File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import * as Crypto from 'expo-crypto'
import WebView from 'react-native-webview'
import {
  ARTIFACT_DOWNLOAD_MAX_BYTES,
  artifactPreviewHtml,
  artifactDownloadMessageSchema,
  artifactDownloadName,
  decodeResult,
  mdxSignalDispatchResponseSchema,
  sanitizeSvgMarkup,
  type Artifact,
  type MdxSignalDispatchResponse,
  type MdxSignalEntry,
} from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { sameRuntimeSlice, useSelectedRuntime } from '../../runtime/connection/selector'
import { useTheme } from '../theme'
import { userErrorMessage } from '../../runtime/diagnostics/error-message'

const EMPTY_SIGNALS: readonly MdxSignalEntry[] = []

const selectArtifactSignalRuntime = (runtime: Runtime) => ({
  call: runtime.call,
  connected: runtime.connected,
  mdxSignalsSupported: runtime.snapshot?.mdxSignalsSupported === true,
  mdxSignals: runtime.snapshot?.mdxSignals,
})

export function ArtifactWebView({
  content,
  format,
  taskId,
  onError,
}: {
  content: string
  format?: Artifact['format']
  taskId?: string
  onError: () => void
}) {
  const uiText = useInterfaceText()

  const webViewRef = useRef<WebView>(null)
  const [generation, setGeneration] = useState(0)
  const [nonce] = useState(() => Crypto.randomUUID())
  const sharing = useRef(false)
  const loadedRef = useRef(false)
  const { mode, colors } = useTheme()
  const { call, connected, mdxSignalsSupported, mdxSignals } = useSelectedRuntime(
    runtimeProvider,
    selectArtifactSignalRuntime,
    sameRuntimeSlice,
  )
  const taskSignals = useMemo(() => {
    if (!taskId || !mdxSignals?.length) return EMPTY_SIGNALS
    const filtered = mdxSignals.filter((entry) => entry.taskId === taskId)
    return filtered.length > 0 ? filtered : EMPTY_SIGNALS
  }, [mdxSignals, taskId])

  const relayToArtifact = useCallback((payload: unknown) => {
    if (!loadedRef.current) return
    webViewRef.current?.injectJavaScript(
      `window.dovoRelayToArtifact?.(${JSON.stringify(payload)});true;`,
    )
  }, [])

  const syncSignals = useCallback(() => {
    if (!taskId) return
    relayToArtifact({
      type: 'dovo:signals',
      supported: mdxSignalsSupported && connected,
      signals: taskSignals,
    })
  }, [connected, mdxSignalsSupported, relayToArtifact, taskId, taskSignals])

  useEffect(() => {
    syncSignals()
  }, [syncSignals])

  const safeContent = useMemo(() => {
    if (format !== 'svg') return content
    return sanitizeSvgMarkup(content) ?? ''
  }, [content, format])

  const source = useMemo(
    () => ({
      html: artifactPreviewHtml(
        safeContent,
        {
          mode,
          background: colors.background,
          foreground: colors.text,
          surface: colors.surface,
          border: colors.border,
          accent: colors.accent,
        },
        { nonce },
      ),
    }),
    [safeContent, mode, colors, nonce],
  )

  const handleSignalMessage = useCallback(
    async (record: Record<string, unknown>) => {
      if (record.type === 'dovo:signals-ready') {
        syncSignals()
        return true
      }
      if (record.type !== 'dovo:signal-action') return false
      const id = typeof record.id === 'string' ? record.id : ''
      const key = typeof record.key === 'string' ? record.key : ''
      const eventName = typeof record.event === 'string' ? record.event : ''
      if (!id || !key || !eventName) return true
      const sendResult = (
        result: { ok: boolean; error?: string } & Partial<MdxSignalDispatchResponse>,
      ) => {
        relayToArtifact({ type: 'dovo:signal-action-result', id, result })
      }
      if (!taskId || !mdxSignalsSupported || !connected) {
        sendResult({ ok: false, error: 'Live signals are unavailable on this computer.' })
        return true
      }
      const payload = record.payload
      try {
        const response = await call(
          '/api/mdx-signals/dispatch',
          {
            taskId,
            key,
            event: eventName,
            ...(payload !== undefined ? { payload } : {}),
            confirmed: false,
          },
          mdxSignalDispatchResponseSchema,
        )
        if (!response.requiresConfirmation) {
          sendResult(response)
          return true
        }
        const confirmed = await new Promise<boolean>((resolve) =>
          Alert.alert(
            uiText('Confirm'),
            response.summary || `Confirm action "${eventName}" on signal "${key}"?`,
            [
              { text: uiText('Cancel'), style: 'cancel', onPress: () => resolve(false) },
              { text: uiText('Confirm'), onPress: () => resolve(true) },
            ],
            { cancelable: true, onDismiss: () => resolve(false) },
          ),
        )
        if (!confirmed) {
          sendResult({ ok: false, error: 'Action cancelled' })
          return true
        }
        const confirmedResponse = await call(
          '/api/mdx-signals/dispatch',
          {
            taskId,
            key,
            event: eventName,
            ...(payload !== undefined ? { payload } : {}),
            confirmed: true,
          },
          mdxSignalDispatchResponseSchema,
        )
        sendResult(confirmedResponse)
      } catch (cause) {
        sendResult({
          ok: false,
          error: cause instanceof Error ? cause.message : String(cause),
        })
      }
      return true
    },
    [call, connected, mdxSignalsSupported, relayToArtifact, syncSignals, taskId, uiText],
  )

  const download = async (input: string) => {
    if (input.length > Math.ceil(ARTIFACT_DOWNLOAD_MAX_BYTES / 3) * 4 + 2048) return
    let value: unknown
    try {
      value = JSON.parse(input)
    } catch {
      return
    }
    if (value && typeof value === 'object') {
      const handledSignal = await handleSignalMessage(value as Record<string, unknown>)
      if (handledSignal) return
    }
    if (sharing.current) return
    const message = decodeResult(artifactDownloadMessageSchema, value).data
    if (message?.nonce !== nonce) return
    if (message.error) {
      Alert.alert(uiText('Could not download file'), message.error)
      return
    }
    if (message.data === undefined || !message.name || !message.mime) return
    sharing.current = true
    let file: File | undefined
    try {
      if (!(await Sharing.isAvailableAsync()))
        throw new Error('File sharing is unavailable on this device.')
      const bytes = Uint8Array.from(atob(message.data), (char) => char.charCodeAt(0))
      if (bytes.length > ARTIFACT_DOWNLOAD_MAX_BYTES)
        throw new Error('Download exceeds the 20 MB mobile limit.')
      const name = artifactDownloadName(message.name)
      const mime = message.mime.split(';')[0]
      file = new File(Paths.cache, `artifact-${Crypto.randomUUID()}-${name}`)
      await file.write(bytes)
      await Sharing.shareAsync(file.uri, {
        mimeType: /^[\w.+-]+\/[\w.+-]+$/.test(mime) ? mime : 'application/octet-stream',
        dialogTitle: name,
      })
    } catch (cause) {
      Alert.alert(uiText('Could not download file'), userErrorMessage(cause, uiText))
    } finally {
      sharing.current = false
      if (file?.exists) file.delete()
    }
  }
  return (
    <WebView
      ref={webViewRef}
      key={generation}
      source={source}
      style={{ flex: 1, backgroundColor: colors.background }}
      originWhitelist={['*']}
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      javaScriptCanOpenWindowsAutomatically={false}
      sharedCookiesEnabled={false}
      thirdPartyCookiesEnabled={false}
      onShouldStartLoadWithRequest={(request) =>
        request.url === 'about:blank' ||
        (!request.isTopFrame && /^(about:|data:|blob:)/.test(request.url))
      }
      onLoadStart={() => {
        loadedRef.current = false
      }}
      onLoad={() => {
        loadedRef.current = true
        syncSignals()
      }}
      onError={onError}
      onMessage={(event) => {
        void download(event.nativeEvent.data)
      }}
      onContentProcessDidTerminate={() => {
        loadedRef.current = false
        setGeneration((value) => value + 1)
      }}
      onRenderProcessGone={() => {
        loadedRef.current = false
        setGeneration((value) => value + 1)
      }}
    />
  )
}
