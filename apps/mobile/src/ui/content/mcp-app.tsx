import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  createRuntimeClient,
  mcpAppDownloads,
  responses,
  mcpAppResponseSchema,
  mcpAppRpcResponseSchema,
  isA2uiApp,
  type McpAppReference,
  type McpApp,
} from '@dovo/protocol'
import { startMcpAppTools } from '@dovo/client-runtime'
import { SafeModal } from '../layout/safe-modal'
import { File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import { memo, useEffect, useRef, useState } from 'react'
import { Alert, View } from 'react-native'
import { Action } from '../controls/action'
import { IconButton } from '../controls/icon-button'
import * as Crypto from 'expo-crypto'
import WebView from 'react-native-webview'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { Text } from './text'
import { useOpenAppLink } from './open-link'
import { useTheme } from '../theme'
import html from '../../../../../packages/studio-ui/mcp-apps/host.json'
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? Object.fromEntries(Object.entries(value)) : {}
const selectMcpAppRuntime = (runtime: Runtime) => ({
  call: runtime.call,
  read: runtime.read,
  connected: runtime.connected,
  activeId: runtime.activeId,
  connection: runtime.connection,
})

export const McpAppView = memo(function McpAppView({
  reference,
  visible,
  extension,
}: {
  reference: McpAppReference
  visible: boolean
  extension?: { id: string; contributionId: string }
}) {
  const uiText = useInterfaceText()

  const { colors, styles, mode } = useTheme()

  const openLink = useOpenAppLink(reference.taskId)
  const { call, read, connected, activeId, connection } = useSelectedRuntime(
    runtimeProvider,
    selectMcpAppRuntime,
  )
  const view = useRef<WebView>(null)
  const [app, setApp] = useState<McpApp>()
  const inline = !!app && isA2uiApp(app)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [height, setHeight] = useState(320)
  const [full, setFull] = useState(false)
  const nonce = useRef(Crypto.randomUUID())
  const ready = useRef(false)
  const tools = useRef<ReturnType<typeof startMcpAppTools>>(undefined)
  const advertisedTools = useRef<unknown[]>([])
  useEffect(() => {
    setApp(undefined)
    setError('')
    setHeight(320)
    setFull(false)
    ready.current = false
    advertisedTools.current = []
    nonce.current = Crypto.randomUUID()
  }, [activeId, reference.taskId, reference.id])
  useEffect(() => {
    if (!connected || !visible) return
    let disposed = false
    setError('')
    void read(
      '/api/mcp-apps/read',
      { taskId: reference.taskId, id: reference.id },
      mcpAppResponseSchema,
    )
      .then(({ app }) => {
        if (!disposed)
          setApp((previous) => (previous ? { ...previous, connected: app.connected } : app))
      })
      .catch((cause: unknown) => {
        if (!disposed) setError(String(cause))
      })
    return () => {
      disposed = true
    }
  }, [read, activeId, reference.id, reference.taskId, connected, visible])
  useEffect(() => {
    if (!connected || !connection || !app?.connected || app.format !== 'apps') return
    const key = nonce.current
    const sendTool = (value: unknown) =>
      view.current?.injectJavaScript(`window.dovoMcpAppTool(${JSON.stringify(value)});true;`)
    let issued: { ticket: string } | undefined
    const current = startMcpAppTools({
      socketUrl: (ticket) =>
        createRuntimeClient(connection).socketUrl(
          '/ws/mcp-app',
          issued?.ticket === ticket ? issued : ticket,
        ),
      ticket: async () => {
        issued = await call(
          '/api/mcp-apps/ticket',
          { taskId: reference.taskId, id: reference.id },
          responses.ticket,
        )
        return issued.ticket
      },
      call: (value) => sendTool({ ...value, type: 'app-tool-call', nonce: key }),
      cancel: (requestId) => sendTool({ type: 'app-tool-cancel', requestId, nonce: key }),
      onError: (cause) => setNotice(cause.message),
      visible,
    })
    tools.current = current
    current.setTools(advertisedTools.current)
    return () => {
      tools.current = undefined
      void current.stop()
    }
  }, [
    connected,
    connection?.address,
    app?.id,
    app?.connected,
    call,
    reference.taskId,
    reference.id,
  ])
  useEffect(() => tools.current?.setVisible(visible), [visible])
  const pendingNotify = useRef(false)
  const load = () => {
    if (ready.current && app) {
      view.current?.injectJavaScript(
        `window.dovoMcpLoad(${JSON.stringify(app)},${JSON.stringify(nonce.current)},${JSON.stringify(mode)});true;`,
      )
      if (pendingNotify.current) {
        pendingNotify.current = false
        view.current?.injectJavaScript('window.dovoMcpNotify?.();true;')
      }
    }
  }
  useEffect(() => {
    ready.current = false
  }, [full])
  useEffect(load, [app?.id, mode])
  useEffect(() => {
    if (!reference.revision) return
    if (ready.current && app) {
      view.current?.injectJavaScript('window.dovoMcpNotify?.();true;')
    } else {
      pendingNotify.current = true
    }
  }, [reference.revision])
  const browser =
    error && !app ? (
      <Text style={styles.error}>{error}</Text>
    ) : app ? (
      <WebView
        ref={view}
        source={{ html }}
        style={{
          height: full ? undefined : height,
          flex: full ? 1 : undefined,
          backgroundColor: 'transparent',
        }}
        originWhitelist={['*']}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        javaScriptCanOpenWindowsAutomatically={false}
        sharedCookiesEnabled={false}
        thirdPartyCookiesEnabled={false}
        scrollEnabled={!inline || full}
        onShouldStartLoadWithRequest={(request) =>
          request.url === 'about:blank' ||
          (!request.isTopFrame && /^(https?:|blob:|data:|about:)/.test(request.url))
        }
        onLoadStart={() => {
          ready.current = false
        }}
        onLoad={() => {
          ready.current = true
          load()
        }}
        onContentProcessDidTerminate={() => {
          ready.current = false
          view.current?.reload()
        }}
        onRenderProcessGone={() => {
          ready.current = false
          view.current?.reload()
        }}
        onError={() => setError(uiText('Could not load MCP App'))}
        onMessage={(event) => {
          let data: unknown
          try {
            data = JSON.parse(event.nativeEvent.data)
          } catch {
            return
          }
          const value = object(data)
          if (value.nonce !== nonce.current) return
          if (value.type === 'app-tools' && Array.isArray(value.tools)) {
            advertisedTools.current = value.tools
            tools.current?.setTools(value.tools)
          }
          if (value.type === 'app-tool-result' && typeof value.requestId === 'string')
            tools.current?.reply({
              requestId: value.requestId,
              result: value.result,
              error: typeof value.error === 'string' ? value.error : undefined,
            })
          if (value.type === 'notice' && typeof value.message === 'string')
            setNotice(value.message.slice(0, 2000))
          if (
            value.type === 'height' &&
            typeof value.height === 'number' &&
            Number.isFinite(value.height)
          )
            setHeight(Math.max(160, inline ? Math.ceil(value.height) : Math.min(700, value.height)))
          if (value.type === 'display') setFull(value.mode === 'fullscreen')
          if (value.type === 'error' && typeof value.message === 'string') setError(value.message)
          if (
            value.type !== 'request' ||
            typeof value.requestId !== 'string' ||
            typeof value.method !== 'string'
          )
            return
          const requestId = value.requestId,
            key = nonce.current
          const perform = async () => {
            if (!connected || !app.connected)
              throw new Error('Reconnect the runtime before interacting with this app')
            if (value.method === 'ui/download-file') {
              const accepted = await new Promise<boolean>((resolve) =>
                Alert.alert(
                  uiText('MCP App export'),
                  uiText('Save or share files offered by this app?'),
                  [
                    { text: uiText('Cancel'), style: 'cancel', onPress: () => resolve(false) },
                    { text: uiText('Continue'), onPress: () => resolve(true) },
                  ],
                  { cancelable: true, onDismiss: () => resolve(false) },
                ),
              )
              if (!accepted) throw new Error('Download declined')
              if (!(await Sharing.isAvailableAsync()))
                throw new Error('File sharing is unavailable')
              let resourceIndex = 0
              const files = await mcpAppDownloads(
                value.params,
                async (uri) =>
                  (
                    await call(
                      '/api/mcp-apps/rpc',
                      {
                        taskId: reference.taskId,
                        id: reference.id,
                        requestId: `${key}_${requestId}_read_${resourceIndex++}`,
                        method: 'resources/read',
                        params: { uri },
                      },
                      mcpAppRpcResponseSchema,
                    )
                  ).result,
              )
              for (const item of files) {
                const file = new File(Paths.cache, `${Crypto.randomUUID()}-${item.name}`)
                try {
                  if (item.text !== undefined) await file.write(item.text)
                  else await file.write(item.blob ?? '', { encoding: 'base64' })
                  await Sharing.shareAsync(file.uri, { mimeType: item.mime })
                } finally {
                  if (file.exists) file.delete()
                }
              }
              return {}
            }
            if (value.method === 'ui/open-link') {
              const url = object(value.params).url
              if (typeof url !== 'string' || !['http:', 'https:'].includes(new URL(url).protocol))
                throw new Error('Unsupported app link')
              await openLink(url)
              return {}
            }
            if (value.method === 'ui/message') {
              const accepted = await new Promise<boolean>((resolve) =>
                Alert.alert(
                  uiText('MCP App message'),
                  uiText('Send this message to the thread?\n\n{value0}', {
                    value0: JSON.stringify(value.params).slice(0, 500),
                  }),
                  [
                    { text: uiText('Cancel'), style: 'cancel', onPress: () => resolve(false) },
                    { text: uiText('Send'), onPress: () => resolve(true) },
                  ],
                  { cancelable: true, onDismiss: () => resolve(false) },
                ),
              )
              if (!accepted) throw new Error('Message declined')
            }
            return (
              await call(
                '/api/mcp-apps/rpc',
                {
                  taskId: reference.taskId,
                  id: reference.id,
                  requestId: `${key}_${requestId}`,
                  method: value.method,
                  ...(extension ? { extension } : {}),
                  params:
                    value.method === 'ui/cancel'
                      ? { requestId: `${key}_${String(object(value.params).requestId)}` }
                      : value.params,
                },
                mcpAppRpcResponseSchema,
              )
            ).result
          }
          const respond = (response: Record<string, unknown>) => {
            if (key === nonce.current)
              view.current?.injectJavaScript(
                `window.dovoMcpReply(${JSON.stringify({ ...response, nonce: key, requestId })});true;`,
              )
          }
          void perform()
            .then((result) => respond({ result }))
            .catch((cause: unknown) => respond({ error: String(cause) }))
        }}
      />
    ) : (
      <Text style={styles.muted}>
        <InterfaceText>{'Loading app…'}</InterfaceText>
      </Text>
    )
  return (
    <View
      style={{
        borderWidth: inline ? 0 : 1,
        borderColor: colors.border,
        borderRadius: 10,
        padding: inline ? 0 : 8,
        gap: 8,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={[styles.text, { flex: 1 }]}>
          {reference.title}
          {!connected || app?.connected === false ? uiText(' · disconnected') : ''}
        </Text>
        {!inline && <Action label={uiText('Expand')} secondary onPress={() => setFull(true)} />}
      </View>
      {notice ? (
        <Text accessibilityLiveRegion="polite" style={styles.muted}>
          {notice}
        </Text>
      ) : null}
      {full ? (
        <SafeModal onRequestClose={() => setFull(false)}>
          <View style={{ flex: 1, backgroundColor: colors.background }}>
            <View style={{ padding: 12, alignItems: 'flex-end' }}>
              <IconButton
                label={uiText('Close')}
                icon="close"
                variant="bordered"
                onPress={() => setFull(false)}
              />
            </View>
            {browser}
          </View>
        </SafeModal>
      ) : (
        browser
      )}
    </View>
  )
})
