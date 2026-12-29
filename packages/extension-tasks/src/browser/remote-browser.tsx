import { liveThumbnailKey, rememberScreenshot } from '@dovo/extension-runtime/live-thumbnails'
import { useScreenshotAttachment } from './screenshot-attachment'
import {
  createRuntimeClient,
  decodeResult,
  remoteBrowserMessageSchema,
  type RemoteBrowserMessage,
  type RemoteBrowserInput,
} from '@dovo/protocol'
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useLayoutEffect,
  useImperativeHandle,
  type Ref,
} from 'react'
import {
  useResolvedTheme,
  remoteBrowserHtml,
  remoteBrowserTicketSchema,
  responses,
  readAppPreferences,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  browserSessionKey,
  previousBrowserSession,
  rememberBrowserSession,
} from '@dovo/studio-core/browser-session-history'
import { copyTextToClipboard, readTextFromClipboard } from '@dovo/studio-ui/clipboard'
export type RemoteBrowserControls = {
  input: (input: RemoteBrowserInput) => void
  keyboard: () => void
  screenshot: () => void
  capture: () => Promise<string | undefined>
  viewport: (preset: string, landscape: boolean, safeArea?: boolean) => void
  reconnect: () => void
  certificate: () => void
  performance: () => void
}
function selectRemoteBrowserWorkspace(store: WorkspaceContextValue) {
  return {
    activeRuntimeId: store.activeRuntimeId,
    connection: store.connection,
    request: store.request,
  }
}

export function RemoteBrowser({
  taskId,
  active = true,
  profileId = 'default',
  initialUrl,
  deviceId,
  tabId,
  targetId,
  onState,
  onScreenshot,
  onClosed,
  reloadToken,
  ref,
  externalNavigation = false,
  onConnection,
  onFocusAddress,
  onPerformance,
  onShortcut,
}: {
  taskId: string
  active?: boolean
  profileId?: string
  initialUrl?: string
  deviceId?: string
  tabId?: string
  targetId?: string
  onState?: (state: Extract<RemoteBrowserMessage, { type: 'state' }>) => void
  onScreenshot?: (image: string) => void
  onClosed?: () => void
  reloadToken?: number
  ref?: Ref<RemoteBrowserControls>
  externalNavigation?: boolean
  onConnection?: (online: boolean, ended: boolean) => void
  onFocusAddress?: () => void
  onPerformance?: (details: string) => void
  onShortcut?: (key: 't' | 'w' | 'd', shift: boolean) => void
}) {
  const { activeRuntimeId, connection, request } = useSelectedWorkspace(
    selectRemoteBrowserWorkspace,
  )
  const sessionKey = browserSessionKey(
    connection?.runtimeId ??
      (connection ? JSON.stringify([activeRuntimeId, connection.address]) : undefined),
    taskId,
    deviceId ? undefined : tabId,
    profileId,
  )
  const botRuntimeId = useSelectedWorkspace(({ workspace, snapshot, activeRuntimeId }) =>
    workspace?.tasks.some((task) => task.id === taskId && task.bot)
      ? (snapshot?.runtimeId ?? activeRuntimeId ?? '')
      : undefined,
  )
  const theme = useResolvedTheme()
  const hasWorkspaceShortcuts = !!onShortcut
  const appearance = useRef(theme)
  const screenshots = useScreenshotAttachment(taskId)
  const attachScreenshot = useEffectEvent(async (image: string) => {
    if (onScreenshot) onScreenshot(image)
    else await screenshots.attach(image)
  })
  const reportState = useEffectEvent((state: Extract<RemoteBrowserMessage, { type: 'state' }>) =>
    onState?.(state),
  )
  const reportClosed = useEffectEvent(() => onClosed?.())
  const reportConnection = useEffectEvent((online: boolean) =>
    onConnection?.(online, sessionEnded.current),
  )
  const reportPerformance = useEffectEvent((details: string) => onPerformance?.(details))
  const focusAddress = useEffectEvent(() => onFocusAddress?.())
  const shortcut = useEffectEvent((key: 't' | 'w' | 'd', shift: boolean) =>
    onShortcut?.(key, shift),
  )
  const address = useRef(initialUrl === 'about:blank' ? '' : initialUrl)
  useEffect(() => {
    address.current = initialUrl === 'about:blank' ? '' : initialUrl
  }, [initialUrl])
  const visibility = useRef(active)
  const online = useRef(false)
  const sessionEnded = useRef(false)
  const frame = useRef<HTMLIFrameElement>(null)
  const captures = useRef(new Map<number, (image?: string) => void>())
  const captureId = useRef(0)
  const version = useRef(0)
  const pending = useRef(false)
  const post = useCallback((message: object) => {
    frame.current?.contentWindow?.postMessage({ channel: 'dovo-browser', ...message }, '*')
  }, [])
  const capture = useCallback(
    () =>
      new Promise<string | undefined>((resolve) => {
        const id = ++captureId.current
        const finish = (image?: string) => {
          clearTimeout(timer)
          captures.current.delete(id)
          resolve(image)
        }
        const timer = setTimeout(() => finish(), 500)
        captures.current.set(id, finish)
        post({ type: 'snapshot', id })
      }),
    [post],
  )
  useEffect(() => {
    if (!active || botRuntimeId === undefined) return
    const key = liveThumbnailKey(botRuntimeId, taskId, deviceId ? 'devices' : 'browser')
    const timer = setInterval(() => {
      if (online.current && !document.hidden)
        void capture()
          .then((image) => (image ? rememberScreenshot(key, image) : undefined))
          // Live views show an icon when no still is available.
          .catch(() => {})
    }, 15_000)
    return () => clearInterval(timer)
  }, [active, botRuntimeId, taskId, deviceId, capture])
  useImperativeHandle(
    ref,
    () => ({
      input: (input) => post({ type: 'input', input }),
      keyboard: () => post({ type: 'keyboard' }),
      screenshot: () => post({ type: 'screenshot' }),
      capture,
      reconnect: () => post({ type: 'reconnect' }),
      certificate: () => post({ type: 'certificate' }),
      performance: () => post({ type: 'performance' }),
      viewport: (preset, landscape, safeArea) =>
        post({
          type: 'viewport',
          preset,
          landscape,
          ...(safeArea === undefined ? {} : { safeArea }),
        }),
    }),
    [post, capture],
  )
  useLayoutEffect(() => {
    appearance.current = theme
    post({ type: 'appearance', theme })
  }, [theme, post])
  useEffect(() => {
    visibility.current = active
    if (active) reportConnection(online.current)
    if (tabId) post({ type: 'visibility', visible: active })
    if (active && externalNavigation) post({ type: 'input', input: { type: 'status' } })
  }, [active, tabId, post, externalNavigation])
  useEffect(() => {
    if (reloadToken) post({ type: 'reload' })
  }, [reloadToken, post])
  const connect = useCallback(async () => {
    if (!connection || pending.current) return
    const generation = version.current
    pending.current = true
    post({ type: 'opening' })
    post({ type: 'appearance', theme: appearance.current })
    if (externalNavigation)
      post({
        type: 'presentation',
        expanded: true,
        externalNavigation: true,
        workspaceShortcuts: hasWorkspaceShortcuts,
      })
    if (!deviceId) post({ type: 'configure', viewport: readAppPreferences().browserViewport })
    if (deviceId)
      post({
        type: 'configure',
        device: {
          platform: /(?:^|:)(?:ios|physical-ios):/.test(deviceId) ? 'ios' : 'android',
        },
      })
    try {
      const result = await request(
        deviceId ? '/api/previews/simulator/open' : '/api/previews/browser/open',
        {
          taskId,
          id: deviceId,
          tabId,
          ...(targetId ? { targetId } : {}),
          profileId,
          url: address.current,
        },
        remoteBrowserTicketSchema,
      )
      if (generation !== version.current) return
      if (tabId && (result.tabId !== tabId || result.profileId !== profileId))
        throw new Error('Update the connected runtime to use remote browser tabs.')
      const target = createRuntimeClient(connection).socketUrl(
        deviceId ? '/ws/simulator' : '/ws/browser',
        result,
      )
      if (tabId) post({ type: 'visibility', visible: visibility.current })
      post({
        type: 'connect',
        url: target,
        device: result.device,
        viewerControl: result.viewerControl,
        previousSessionId: previousBrowserSession(sessionKey),
        previousEndReason: result.previousEndReason,
      })
    } catch (error) {
      if (generation === version.current)
        post({ type: 'error', message: error instanceof Error ? error.message : String(error) })
    } finally {
      if (generation === version.current) pending.current = false
    }
  }, [
    connection,
    request,
    taskId,
    deviceId,
    tabId,
    targetId,
    profileId,
    post,
    externalNavigation,
    hasWorkspaceShortcuts,
    sessionKey,
  ])
  useEffect(() => {
    const receive = (event: MessageEvent<unknown>) => {
      if (event.source !== frame.current?.contentWindow) return
      const data = event.data
      if (
        !data ||
        typeof data !== 'object' ||
        !('channel' in data) ||
        data.channel !== 'dovo-browser' ||
        !('type' in data)
      )
        return
      if (
        data.type === 'screenshot' &&
        'image' in data &&
        typeof data.image === 'string' &&
        visibility.current &&
        !screenshots.busy
      )
        void attachScreenshot(data.image).catch((error) =>
          post({ type: 'error', message: String(error) }),
        )
      if (data.type === 'snapshot' && 'id' in data && typeof data.id === 'number') {
        const image =
          'image' in data &&
          typeof data.image === 'string' &&
          data.image.startsWith('data:image/png;base64,') &&
          data.image.length <= 20_000_000
            ? data.image
            : undefined
        captures.current.get(data.id)?.(image)
      }
      if (data.type === 'closed') {
        const result = decodeResult(remoteBrowserMessageSchema, data)
        if (result.success && result.data.type === 'closed') {
          if (result.data.reason ? result.data.reason === 'page' : result.data.byPage) {
            rememberBrowserSession(sessionKey, undefined)
            reportClosed()
          } else if (!deviceId) {
            sessionEnded.current = true
            online.current = false
            reportConnection(false)
          }
        }
      }
      if (data.type === 'state') {
        const state = decodeResult(remoteBrowserMessageSchema, data)
        if (state.success && state.data.type === 'state') {
          rememberBrowserSession(sessionKey, state.data.sessionId)
          address.current = state.data.url === 'about:blank' ? '' : state.data.url
          reportState(state.data)
        }
      }
      if (data.type === 'connection' && 'online' in data && typeof data.online === 'boolean') {
        online.current = data.online
        if (data.online) sessionEnded.current = false
        reportConnection(data.online)
      }
      if (data.type === 'performance' && 'details' in data && typeof data.details === 'string')
        reportPerformance(data.details.slice(0, 2000))
      if (data.type === 'focusAddress') focusAddress()
      if (data.type === 'copyText' && 'text' in data && typeof data.text === 'string')
        void copyTextToClipboard(data.text.slice(0, 16000)).catch(() => {})
      if (data.type === 'requestPaste')
        void readTextFromClipboard()
          .then((text) => {
            if (text) post({ type: 'input', input: { type: 'text', text: text.slice(0, 16000) } })
          })
          .catch(() => {})
      if (
        data.type === 'shortcut' &&
        'key' in data &&
        (data.key === 't' || data.key === 'w' || data.key === 'd') &&
        'shift' in data &&
        typeof data.shift === 'boolean'
      )
        shortcut(data.key, data.shift)
      if (data.type === 'cancelOpening') {
        version.current++
        pending.current = false
      }
      if (data.type === 'reconnect') void connect()
      if (data.type === 'close') {
        rememberBrowserSession(sessionKey, undefined)
        void request(
          deviceId ? '/api/previews/simulator/close' : '/api/previews/browser/close',
          {
            taskId,
            id: deviceId,
            tabId,
            ...(targetId ? { targetId } : {}),
            profileId,
            url: address.current,
          },
          responses.ok,
        ).catch((error) => post({ type: 'error', message: String(error) }))
      }
    }
    window.addEventListener('message', receive)
    return () => {
      window.removeEventListener('message', receive)
    }
  }, [
    connect,
    request,
    taskId,
    deviceId,
    tabId,
    targetId,
    profileId,
    post,
    screenshots.busy,
    sessionKey,
  ])
  useLayoutEffect(
    () => () => {
      version.current++
      pending.current = false
      for (const finish of captures.current.values()) finish()
    },
    [sessionKey, connection, deviceId, targetId],
  )
  return (
    <>
      {screenshots.editor}
      {screenshots.error && (
        <p role="alert" className="p-2 text-xs text-destructive">
          {screenshots.error}
        </p>
      )}
      <iframe
        ref={frame}
        title="Host browser"
        srcDoc={remoteBrowserHtml}
        className="h-0 min-h-0 w-full flex-1 border-0"
        sandbox="allow-scripts allow-forms allow-downloads"
        onLoad={() => void connect()}
      />
    </>
  )
}
