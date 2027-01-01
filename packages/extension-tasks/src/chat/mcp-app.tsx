import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  createRuntimeClient,
  randomUUID,
  responses,
  mcpAppDownloads,
  mcpAppResponseSchema,
  mcpAppRpcResponseSchema,
  isA2uiApp,
  type McpAppReference,
  type McpApp,
} from '@dovo/protocol'
import { startMcpAppTools, useConfirmation, clientScopeKey } from '@dovo/studio-core'
import { memo, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ConversationVisibilityContext } from './conversation-visibility'
import { useResolvedTheme, useStudioHost, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import html from '../../../studio-ui/mcp-apps/host.json'
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? Object.fromEntries(Object.entries(value)) : {}
const subscribeVisibility = (notify: () => void) => {
  document.addEventListener('visibilitychange', notify)
  return () => document.removeEventListener('visibilitychange', notify)
}
const documentVisible = () => document.visibilityState === 'visible'
export const McpAppView = memo(function McpAppView({
  reference,
  extension,
  embedded = false,
}: {
  reference: McpAppReference
  extension?: { id: string; contributionId: string }
  embedded?: boolean
}) {
  const uiText = useInterfaceText()

  const { id: extensionId, contributionId } = extension ?? {}
  const paneVisible = useContext(ConversationVisibilityContext)
  const documentIsVisible = useSyncExternalStore(
    subscribeVisibility,
    documentVisible,
    documentVisible,
  )
  const visible = paneVisible && documentIsVisible
  const { request, connected, activeRuntimeId, connection, repositoryId } = useSelectedWorkspace(
    (store: WorkspaceContextValue) => ({
      request: store.request,
      connected: store.connected,
      activeRuntimeId: store.activeRuntimeId,
      connection: store.connection,
      repositoryId: store.workspace.tasks.find((task) => task.id === reference.taskId)
        ?.repositoryId,
    }),
  )
  const { openLink } = useStudioHost()
  const [app, setApp] = useState<McpApp>()
  const inline = !!app && isA2uiApp(app)
  const operationScope = JSON.stringify([
    activeRuntimeId,
    clientScopeKey(connection),
    reference.taskId,
    reference.id,
    connected,
    app?.connected,
  ])
  const confirm = useConfirmation(operationScope)
  const currentScope = useRef(operationScope)
  currentScope.current = operationScope
  const linkOrigin = useRef<{ runtimeId?: string; repositoryId?: string }>({})
  linkOrigin.current = {
    runtimeId: activeRuntimeId ?? undefined,
    repositoryId,
  }
  const linkOperation = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    linkOperation.current = controller
    return () => controller.abort()
  }, [operationScope])
  const theme = useResolvedTheme()
  const frame = useRef<HTMLIFrameElement>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [height, setHeight] = useState(320)
  const [full, setFull] = useState(false)
  const nonce = useRef(randomUUID())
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
    nonce.current = randomUUID()
  }, [activeRuntimeId, reference.taskId, reference.id])
  useEffect(() => {
    if (!connected || !visible) return
    let disposed = false
    setError('')
    void request(
      '/api/mcp-apps/read',
      { taskId: reference.taskId, id: reference.id },
      mcpAppResponseSchema,
    )
      .then(({ app }) => {
        if (!disposed)
          setApp((previous) =>
            previous
              ? previous.connected === app.connected
                ? previous
                : { ...previous, connected: app.connected }
              : app,
          )
      })
      .catch((cause: unknown) => {
        if (!disposed) setError(String(cause))
      })
    return () => {
      disposed = true
    }
  }, [request, activeRuntimeId, reference.taskId, reference.id, connected, visible])
  useEffect(() => {
    if (!connected || !connection || !app?.connected || app.format !== 'apps') return
    const key = nonce.current
    const sendTool = (value: unknown) => frame.current?.contentWindow?.postMessage(value, '*')
    let issued: { ticket: string } | undefined
    const current = startMcpAppTools({
      socketUrl: (ticket) =>
        createRuntimeClient(connection).socketUrl(
          '/ws/mcp-app',
          issued?.ticket === ticket ? issued : ticket,
        ),
      ticket: async () => {
        issued = await request(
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
    request,
    reference.taskId,
    reference.id,
  ])
  useEffect(() => tools.current?.setVisible(visible), [visible])
  const send = () => {
    if (app && ready.current)
      frame.current?.contentWindow?.postMessage(
        { type: 'load', app, nonce: nonce.current, theme },
        '*',
      )
  }
  useEffect(send, [app?.id, theme])
  useEffect(() => {
    if (reference.revision) frame.current?.contentWindow?.postMessage({ type: 'notify' }, '*')
  }, [reference.revision])
  useEffect(() => {
    const receive = (event: MessageEvent<unknown>) => {
      if (event.source !== frame.current?.contentWindow) return
      const value = object(event.data)
      if (value.type === 'ready') return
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
      // Listener updates do not invalidate requests; their captured app scope does.
      const operation = linkOperation.current
      const isCurrent = () =>
        operation !== null &&
        !operation.signal.aborted &&
        key === nonce.current &&
        currentScope.current === operationScope
      const assertCurrent = () => {
        if (!isCurrent()) throw new Error('This app interaction is no longer active')
      }
      const perform = async () => {
        assertCurrent()
        if (!connected || !app?.connected)
          throw new Error('Reconnect the runtime before interacting with this app')
        if (value.method === 'ui/download-file') {
          if (
            !(await confirm({
              title: 'Download MCP App files?',
              description: `Allow “${reference.title}” to download the files it offers to this device.`,
              confirmLabel: 'Download files',
            }))
          )
            throw new Error('Download declined')
          assertCurrent()
          let resourceIndex = 0
          const files = await mcpAppDownloads(value.params, async (uri) => {
            assertCurrent()
            const response = await request(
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
            assertCurrent()
            return response.result
          })
          for (const file of files) {
            assertCurrent()
            const bytes =
              file.text !== undefined
                ? file.text
                : Uint8Array.from(atob(file.blob ?? ''), (char) => char.charCodeAt(0))
            const url = URL.createObjectURL(new Blob([bytes], { type: file.mime }))
            const anchor = document.createElement('a')
            anchor.href = url
            anchor.download = file.name
            anchor.click()
            setTimeout(() => URL.revokeObjectURL(url), 30_000)
          }
          return {}
        }
        if (value.method === 'ui/open-link') {
          const url = object(value.params).url
          if (typeof url !== 'string' || !['http:', 'https:'].includes(new URL(url).protocol))
            throw new Error('Unsupported app link')
          if (!openLink) throw new Error('The link chooser is unavailable')
          openLink(url, { origin: linkOrigin.current, signal: linkOperation.current?.signal })
          return {}
        }
        if (value.method === 'ui/message') {
          if (
            !(await confirm({
              title: 'Send MCP App message?',
              description: `Review the complete message from “${reference.title}” before sending it to this thread.`,
              confirmLabel: 'Send message',
              details: JSON.stringify(value.params, null, 2),
            }))
          )
            throw new Error('Message declined')
        }
        assertCurrent()
        const result = await request(
          '/api/mcp-apps/rpc',
          {
            taskId: reference.taskId,
            id: reference.id,
            requestId: `${key}_${requestId}`,
            method: value.method,
            ...(extensionId && contributionId
              ? { extension: { id: extensionId, contributionId } }
              : {}),
            params:
              value.method === 'ui/cancel'
                ? { requestId: `${key}_${String(object(value.params).requestId)}` }
                : value.params,
          },
          mcpAppRpcResponseSchema,
        )
        return result.result
      }
      void perform()
        .then((result) => {
          if (isCurrent())
            frame.current?.contentWindow?.postMessage(
              { type: 'reply', nonce: key, requestId, result },
              '*',
            )
        })
        .catch((cause: unknown) => {
          if (isCurrent())
            frame.current?.contentWindow?.postMessage(
              { type: 'reply', nonce: key, requestId, error: String(cause) },
              '*',
            )
        })
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [
    app,
    connected,
    request,
    openLink,
    reference.id,
    reference.taskId,
    reference.title,
    confirm,
    operationScope,
    inline,
    extensionId,
    contributionId,
  ])
  const disconnected = !connected || app?.connected === false
  const [wideConstrained, setWideConstrained] = useState(false)
  return (
    <div
      data-chat-wide-surface={!embedded && !full ? 'html' : undefined}
      data-wide-constrained={wideConstrained ? 'true' : undefined}
      className={
        full
          ? 'fixed inset-4 z-50 flex flex-col rounded-[var(--radius-overlay)] border border-border-hairline bg-surface-l3 p-3 shadow-[var(--skin-shadow-elevation-3)]'
          : embedded
            ? 'flex min-h-0 flex-1 flex-col'
            : inline
              ? 'min-w-0'
              : 'min-w-0 rounded-lg border bg-background p-2'
      }
    >
      {(!embedded || full) && (
        <div className="mb-2 flex shrink-0 items-center justify-between gap-2 text-xs">
          <span>
            {reference.title}
            {disconnected ? ' · disconnected' : ''}
          </span>
          {!inline && (
            <div className="flex items-center gap-2">
              {!embedded && (
                <button
                  type="button"
                  onClick={() => {
                    window.dispatchEvent(
                      new CustomEvent('dovo:pin-mcp-app', {
                        detail: { appId: reference.id, title: reference.title },
                      }),
                    )
                    setNotice('Ready to pin to a dashboard.')
                  }}
                >
                  {uiText('Pin')}
                </button>
              )}
              {!embedded && !full && (
                <button
                  type="button"
                  className="studio-chat-wide-toggle"
                  aria-pressed={!wideConstrained}
                  onClick={() => setWideConstrained((value) => !value)}
                >
                  {wideConstrained ? 'Wide' : 'Fit thread'}
                </button>
              )}
              <button type="button" onClick={() => setFull(!full)}>
                {full ? 'Close expanded view' : uiText('Expand')}
              </button>
            </div>
          )}
        </div>
      )}
      {embedded && !full && disconnected && (
        <p
          role="status"
          className="shrink-0 border-b border-border-hairline bg-status-warning/10 px-3 py-1 text-micro text-status-warning"
        >
          App disconnected
        </p>
      )}
      {notice ? (
        <p
          role="status"
          className={
            embedded
              ? 'shrink-0 border-b border-border-hairline bg-surface-l2/60 px-3 py-1 text-xs text-muted-foreground'
              : 'text-xs text-muted-foreground'
          }
        >
          {notice}
        </p>
      ) : null}
      {error && !app ? (
        <p
          role="alert"
          className={embedded ? 'p-3.5 text-xs text-destructive' : 'text-xs text-destructive'}
        >
          {error}
        </p>
      ) : app ? (
        <iframe
          ref={frame}
          srcDoc={html}
          sandbox="allow-scripts"
          title={reference.title}
          className={
            embedded || full
              ? 'block min-h-0 w-full flex-1 border-0 bg-transparent'
              : 'block w-full border-0 bg-transparent'
          }
          scrolling={inline && !full && !embedded ? 'no' : 'auto'}
          style={{
            height: full ? 'calc(100% - 32px)' : embedded ? '100%' : height,
            minHeight: embedded && !full ? (inline ? Math.max(160, height) : 260) : undefined,
            colorScheme: theme,
          }}
          onLoad={() => {
            ready.current = true
            send()
          }}
        />
      ) : (
        <p
          className={
            embedded ? 'p-3.5 text-xs text-muted-foreground' : 'text-xs text-muted-foreground'
          }
        >
          Loading app…
        </p>
      )}
    </div>
  )
})
