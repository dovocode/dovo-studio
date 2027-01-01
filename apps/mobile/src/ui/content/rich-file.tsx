import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ActivityIndicator, Alert, AppState, Image, Pressable, View } from 'react-native'
import { AppScrollView as ScrollView } from '../layout/scroll'
import WebView from 'react-native-webview'
import {
  taskFileShareSchema,
  localMarkdownLine,
  localMarkdownPath,
  markdownFileName,
  markdownMediaKind,
  artifactTemplatePrompt,
  type ArtifactTemplate,
  createRuntimeClient,
  parsePdfViewerMessage,
  type PdfViewState,
} from '@dovo/protocol'
import * as Crypto from 'expo-crypto'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { sameRuntimeSlice, useSelectedRuntime } from '../../runtime/connection/selector'
import { useTheme } from '../theme'
import { Action } from '../controls/action'
import { CodeBlock } from './code-block'
import { Text } from './text'
import { MobileFileTypeIcon } from './file-tree'
import { Sheet } from '../layout/sheet'
import { ConversationVisibilityContext } from './conversation-visibility'
import { openAppLink } from './open-link'
import { readTextWithLimit } from './read-text-limit'
import * as Clipboard from 'expo-clipboard'
import { userErrorMessage } from '../../runtime/diagnostics/error-message'

const NON_TEXT_FILE =
  /\.(?:pdf|html?|svg|png|jpe?g|webp|gif|heic|heif|ico|mp4|mov|webm|m4v|mp3|wav|m4a|ogg|zip|tar|gz|tgz|7z|rar|woff2?|ttf|otf|bin|exe|dmg|apk|ipa)(?:$|[?#])/i
const RASTER_IMAGE_FILE = /\.(?:png|jpe?g|webp|gif|heic|heif|ico)(?:$|[?#])/i
const MAX_NATIVE_TEXT_BYTES = 256 * 1024

function displayFileLocation(rawPath?: string, title?: string) {
  if (!rawPath) return ''
  const withoutScheme = rawPath.replace(/^file:\/\//i, '')
  let decoded: string
  try {
    decoded = decodeURIComponent(withoutScheme)
  } catch {
    decoded = withoutScheme
  }
  const normalized = decoded.replace(/\\/g, '/')
  if (title && normalized.endsWith(`/${title}`)) {
    const parent = normalized.slice(0, -title.length - 1)
    return parent || ''
  }
  return decoded
}

export function TemplateCard({
  template,
  onUse,
}: {
  template: ArtifactTemplate
  onUse?: (prompt: string) => void
}) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()
  return (
    <View
      accessibilityLabel={uiText('{value0} template', { value0: template.name })}
      style={{ padding: 14, borderWidth: 1, borderColor: colors.border, borderRadius: 12, gap: 8 }}
    >
      <Text>{template.name}</Text>
      <Text style={styles.muted}>
        <InterfaceText values={{ value0: template.kind.replaceAll('-', ' ') }}>
          {'{value0} template'}
        </InterfaceText>
      </Text>
      <Action
        label={onUse ? uiText('Use template') : uiText('Copy template prompt')}
        onPress={() => {
          const prompt = artifactTemplatePrompt(template)
          if (onUse) onUse(prompt)
          else
            void Clipboard.setStringAsync(prompt).catch((error: unknown) =>
              Alert.alert(uiText('Could not copy prompt'), userErrorMessage(error, uiText)),
            )
        }}
      />
    </View>
  )
}
const selectRichFileRuntime = (runtime: Runtime) => ({
  read: runtime.read,
  connected: runtime.connected,
  connection: runtime.connection,
})
/** The file grant resolves on its owning runtime, never on the phone's filesystem. */
export function RichFile({
  taskId,
  path,
  label,
  previewOnly = false,
  onClose,
}: {
  taskId?: string
  path: string
  label: string
  previewOnly?: boolean
  onClose?: () => void
}) {
  const uiText = useInterfaceText()

  const { read, connected, connection } = useSelectedRuntime(
    runtimeProvider,
    selectRichFileRuntime,
    sameRuntimeSlice,
  )
  const { colors, highContrast, styles, typography } = useTheme()
  const visible = useContext(ConversationVisibilityContext)
  const video = markdownMediaKind(path) === 'video'
  const [opened, setOpened] = useState(previewOnly)
  const [revision, setRevision] = useState(0)
  const [copied, setCopied] = useState(false)
  const [imageLoading, setImageLoading] = useState(false)
  const [imageFailed, setImageFailed] = useState(false)
  const [result, setResult] = useState<{
    key: string
    url?: string
    text?: string
    truncated?: boolean
    bridgeId?: string
    error?: string
  }>()
  const localPath = localMarkdownPath(path)
  const local = localPath !== undefined
  const isRasterImage = !video && RASTER_IMAGE_FILE.test(localPath ?? path)
  const transportAddress = connection ? createRuntimeClient(connection).url('/') : undefined
  const identity = JSON.stringify([
    taskId,
    path,
    connection?.address,
    connection?.token,
    transportAddress,
  ])
  const key = JSON.stringify([identity, revision])
  const currentKey = useRef(key)
  currentKey.current = opened ? key : ''
  const closePreview = useCallback(() => {
    currentKey.current = ''
    setOpened(false)
    if (video) setRevision((value) => value + 1)
    onClose?.()
  }, [video, onClose])
  useLayoutEffect(() => {
    if (video && opened && !visible) closePreview()
  }, [video, opened, visible, closePreview])
  const saved = useRef<{ identity: string; state: PdfViewState | null }>({ identity, state: null })
  if (saved.current.identity !== identity) saved.current = { identity, state: null }
  const web = useRef<WebView>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => {
    setCopied(false)
    setImageFailed(false)
    setImageLoading(isRasterImage)
  }, [key, isRasterImage])
  const recovered = useRef<string | null>(null)
  const retry = () => {
    currentKey.current = ''
    recovered.current = null
    setImageFailed(false)
    setRevision((value) => value + 1)
  }
  const processLost = () => {
    if (!mounted.current || currentKey.current !== key) return
    if (recovered.current !== identity && AppState.currentState !== 'background') {
      recovered.current = identity
      currentKey.current = ''
      setRevision((value) => value + 1)
    } else {
      setResult({ key, error: 'The preview stopped. Retry to open it again.' })
    }
  }
  useEffect(() => {
    if (!local || !opened || !taskId || !connected || !connection) return
    let active = true
    const controller = new AbortController()
    void read('/api/tasks/files/share', { taskId, path }, taskFileShareSchema)
      .then(async (share) => {
        if (!active) return
        const resolvedUrl = createRuntimeClient(connection).url(share.url)
        let content: { text: string; truncated: boolean } | undefined
        if (!video && !NON_TEXT_FILE.test(localPath ?? path)) {
          try {
            const response = await fetch(`${resolvedUrl}?content=1`, { signal: controller.signal })
            const contentType = response.headers.get('content-type') ?? ''
            if (response.ok && /^text\/plain\b/i.test(contentType)) {
              const body = await readTextWithLimit(response, MAX_NATIVE_TEXT_BYTES)
              const line = localMarkdownLine(path)
              // The web preview can still open a line past the part that was read here.
              if (body && !(body.truncated && line && line > body.text.split('\n').length))
                content = body
            } else {
              void response.body?.cancel?.()
            }
          } catch {
            // Fall back to the WebView preview when direct text fetch is unavailable.
          }
        }
        if (active)
          setResult({
            key,
            url: resolvedUrl,
            ...content,
            bridgeId: Crypto.randomUUID(),
          })
      })
      .catch((error: unknown) => {
        if (active) setResult({ key, error: String(error) })
      })
    return () => {
      active = false
      controller.abort()
    }
  }, [local, localPath, video, opened, taskId, path, read, connected, connection, key, revision])
  const current = result?.key === key ? result : undefined
  const url = local ? current?.url : path
  const embedBaseUrl = local && url ? `${url}?embed=1` : url
  const line = local ? localMarkdownLine(path) : undefined
  const previewUrl =
    embedBaseUrl &&
    (line
      ? `${embedBaseUrl}#L${line}`
      : current?.bridgeId
        ? `${embedBaseUrl}#dovo-pdf=${current.bridgeId}`
        : embedBaseUrl)
  const matchesPreviewOrigin = (candidate: string) => {
    const base = candidate.split('#')[0]
    return Boolean(url && (base === url || base === embedBaseUrl))
  }
  const sendRestore = () => {
    if (!current?.bridgeId || currentKey.current !== key) return
    const message = {
      channel: 'dovo-pdf',
      id: current.bridgeId,
      type: 'restore',
      state: saved.current.state,
    }
    web.current?.injectJavaScript(`window.postMessage(${JSON.stringify(message)}, '*');true;`)
  }
  const error =
    local && (!connected || !taskId)
      ? 'Connect to the file’s computer to preview it.'
      : current?.error
  const launch = (download: boolean) => {
    if (url && mounted.current && currentKey.current === key)
      void openAppLink(url + (local && download ? '?download=1' : ''), true).catch(
        (cause: unknown) =>
          Alert.alert(uiText('Could not open file'), userErrorMessage(cause, uiText)),
      )
  }
  const copySource = () => {
    if (current?.text === undefined) return
    void Clipboard.setStringAsync(current.text)
      .then(() => {
        if (mounted.current) setCopied(true)
      })
      .catch((cause: unknown) =>
        Alert.alert(uiText('Could not copy'), userErrorMessage(cause, uiText)),
      )
  }
  const hairline = highContrast ? 1 : 0.5
  const borderColor = colors.border ?? colors.surface
  const location = local ? displayFileLocation(localPath, label) : ''
  const nativeCode =
    !video && opened && current?.text !== undefined ? (
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 12, gap: 8 }}>
        {current.truncated && (
          <Text accessibilityRole="alert" style={styles.muted}>
            <InterfaceText>
              {
                'This file is too large to preview completely. Only the start is shown. Download the original to read all of it.'
              }
            </InterfaceText>
          </Text>
        )}
        <CodeBlock
          content={current.text}
          path={localPath}
          showLineNumbers
          highlightLine={line}
          onCopy={current.truncated ? undefined : copySource}
          copied={copied}
        />
      </ScrollView>
    ) : null
  const nativeImageUri =
    isRasterImage && !imageFailed && url ? (local ? `${url}?content=1` : url) : undefined
  const nativeImage =
    !video && opened && nativeImageUri ? (
      <View
        style={{
          flex: 1,
          minHeight: 0,
          borderRadius: 14,
          borderWidth: hairline,
          borderColor,
          overflow: 'hidden',
          backgroundColor: colors.background ?? colors.surface,
          alignItems: 'center',
          justifyContent: 'center',
          padding: 8,
        }}
      >
        <Image
          key={key}
          source={{ uri: nativeImageUri }}
          accessibilityLabel={label}
          resizeMode="contain"
          style={{ width: '100%', height: '100%' }}
          onLoadStart={() => setImageLoading(true)}
          onLoadEnd={() => setImageLoading(false)}
          onError={() => {
            setImageLoading(false)
            setImageFailed(true)
          }}
        />
        {imageLoading && (
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              inset: 0,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <ActivityIndicator color={colors.accent} />
          </View>
        )}
      </View>
    ) : null
  // Only the trusted capability page runs scripts; file HTML/SVG stays sandboxed.
  const webPreview = previewUrl ? (
    <View
      style={{
        flex: 1,
        minHeight: 0,
        borderRadius: 14,
        borderWidth: hairline,
        borderColor,
        overflow: 'hidden',
        backgroundColor: colors.surface,
      }}
    >
      <WebView
        key={key}
        ref={web}
        source={{ uri: previewUrl }}
        style={{ flex: 1, backgroundColor: colors.surface }}
        javaScriptEnabled={local}
        allowsInlineMediaPlayback
        // Android needs this for the fullscreen button. It rotates freely until fullscreen ends.
        allowsFullscreenVideo={video}
        mediaPlaybackRequiresUserAction
        originWhitelist={['http://*', 'https://*']}
        onShouldStartLoadWithRequest={(event) => {
          if (local && event.url === url + '?download=1') {
            launch(true)
            return false
          }
          return (
            (!local && /^https?:\/\//i.test(event.url)) ||
            event.url === 'about:blank' ||
            event.url === url ||
            event.url === embedBaseUrl ||
            event.url === previewUrl ||
            (local && event.url === url + '?content=1')
          )
        }}
        onFileDownload={() => launch(true)}
        onLoad={({ nativeEvent }) => {
          if (matchesPreviewOrigin(nativeEvent.url)) sendRestore()
        }}
        onMessage={({ nativeEvent }) => {
          if (
            !current?.bridgeId ||
            !url ||
            currentKey.current !== key ||
            !matchesPreviewOrigin(nativeEvent.url) ||
            nativeEvent.data.length > 2048
          )
            return
          let value: unknown
          try {
            value = JSON.parse(nativeEvent.data)
          } catch {
            return
          }
          const message = parsePdfViewerMessage(value, current.bridgeId)
          if (message?.type === 'ready') sendRestore()
          else if (message?.type === 'state') saved.current.state = message.state
        }}
        onContentProcessDidTerminate={processLost}
        onRenderProcessGone={processLost}
        onError={({ nativeEvent }) => {
          if (mounted.current && currentKey.current === key)
            setResult({ key, error: nativeEvent.description })
        }}
      />
    </View>
  ) : null
  const preview = nativeCode || nativeImage || webPreview
  const status = error ? (
    <View
      style={{
        gap: 10,
        padding: 14,
        borderRadius: 14,
        backgroundColor: colors.surface,
        borderWidth: hairline,
        borderColor,
      }}
    >
      <Text style={styles.muted}>{error}</Text>
      <Action label={uiText('Retry preview')} secondary onPress={retry} />
    </View>
  ) : !url ? (
    <View
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
        borderRadius: 14,
        backgroundColor: colors.surface,
        borderWidth: hairline,
        borderColor,
      }}
    >
      <ActivityIndicator color={colors.accent} />
      <Text style={styles.muted}>
        <InterfaceText>{'Loading preview…'}</InterfaceText>
      </Text>
    </View>
  ) : null
  const refreshDisabled = !connected || !taskId || (!url && !error)
  const footer = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={uiText('Open preview in browser')}
        accessibilityState={{ disabled: !url }}
        disabled={!url}
        onPress={() => {
          if (url) launch(false)
        }}
        style={{
          flex: 1,
          minHeight: 44,
          paddingHorizontal: 12,
          borderRadius: 12,
          justifyContent: 'center',
          alignItems: 'center',
          backgroundColor: colors.background ?? colors.surface,
          borderWidth: hairline,
          borderColor,
          opacity: !url ? 0.45 : 1,
        }}
      >
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.82}
          style={{
            fontSize: 13,
            fontWeight: '600',
            color: colors.text ?? colors.accent,
          }}
        >
          {uiText('Open preview in browser')}
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={uiText('Download original')}
        accessibilityState={{ disabled: !url }}
        disabled={!url}
        onPress={() => {
          if (url) launch(true)
        }}
        style={{
          flex: 1,
          minHeight: 44,
          paddingHorizontal: 12,
          borderRadius: 12,
          justifyContent: 'center',
          alignItems: 'center',
          backgroundColor: colors.action ?? colors.accent ?? colors.surface,
          opacity: !url ? 0.45 : 1,
        }}
      >
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.82}
          style={{
            fontSize: 13,
            fontWeight: '600',
            color: colors.onAccent ?? colors.text,
          }}
        >
          {uiText('Download original')}
        </Text>
      </Pressable>
    </View>
  )
  return (
    <View style={{ gap: 8 }}>
      {!previewOnly && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={uiText('Preview {value0}', { value0: label })}
          onPress={() => setOpened(true)}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            padding: 14,
            backgroundColor: colors.surface,
            borderWidth: hairline,
            borderColor,
            borderRadius: 14,
          }}
        >
          <MobileFileTypeIcon path={path} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1}>{label}</Text>
            <Text numberOfLines={1} style={styles.muted}>
              <InterfaceText values={{ value0: markdownFileName(path) }}>
                {'{value0} · Preview'}
              </InterfaceText>
            </Text>
          </View>
        </Pressable>
      )}
      {opened && (
        <Sheet
          title={label}
          scrollable={false}
          headerAction={
            local
              ? {
                  label: uiText('Refresh preview'),
                  icon: 'refresh',
                  disabled: refreshDisabled,
                  onPress: () => {
                    if (!refreshDisabled) retry()
                  },
                }
              : undefined
          }
          footer={footer}
          onClose={closePreview}
        >
          <View
            style={{
              flex: 1,
              minHeight: 0,
              paddingHorizontal: 12,
              paddingTop: 6,
              paddingBottom: 12,
              gap: 8,
            }}
          >
            {!!location && location !== label && (
              <Text
                numberOfLines={1}
                ellipsizeMode="head"
                style={{
                  ...styles.muted,
                  fontFamily: typography?.monospaceFontFamily,
                  fontSize: 12,
                  paddingHorizontal: 2,
                }}
              >
                {location}
              </Text>
            )}
            {status || preview}
          </View>
        </Sheet>
      )}
    </View>
  )
}
