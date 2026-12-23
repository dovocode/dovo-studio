import { z } from 'zod'
z.config({ jitless: true })
import {
  AppBridge,
  PostMessageTransport,
  getPreferredDisplayMode,
  getViewDisplayModes,
} from '@modelcontextprotocol/ext-apps/app-bridge'
import type {
  McpUiDisplayMode,
  McpUiHostContext,
  McpUiResourceMeta,
} from '@modelcontextprotocol/ext-apps'
import {
  CallToolResultSchema,
  ReadResourceResultSchema,
  ListResourcesResultSchema,
  ListResourceTemplatesResultSchema,
  ListToolsResultSchema,
  ListPromptsResultSchema,
} from '@modelcontextprotocol/sdk/types.js'
import { resourceCsp, csp } from './security'
import sandbox from './sandbox.json'
import { isA2uiApp, type McpApp } from '@dovo/protocol'
import { runtimeRequestTimeout } from '@dovo/protocol/request-timeout'
const rootElement = document.getElementById('root')!
const appCalls = new Map<string, AbortController>()
let bridge: AppBridge | undefined
let frame: HTMLIFrameElement | undefined
let proxyURL: string | undefined
let nonce = ''
let loading = 0
let loadedApp: Pick<McpApp, 'id' | 'taskId'> | undefined
let hostContext: McpUiHostContext | undefined
let pendingNotify = false
let initialized = false
const pending = new Map<
  string,
  {
    resolve: (value: unknown) => void
    reject: (error: Error) => void
    cancel: () => void
    timer: ReturnType<typeof setTimeout>
  }
>()
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {}
function post(value: Record<string, unknown>) {
  const envelope = { ...value, nonce }
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(envelope))
  else parent.postMessage(envelope, '*')
}
function rpc(method: string, params: unknown, signal?: AbortSignal): Promise<unknown> {
  if (pending.size >= 16) return Promise.reject(new Error('Too many pending app requests'))
  const requestId = [...crypto.getRandomValues(new Uint8Array(16))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => {
        cancel()
      },
      runtimeRequestTimeout('/api/mcp-apps/rpc', { method }),
    )
    const cancel = () => {
      if (!pending.has(requestId)) return
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
      pending.delete(requestId)
      post({
        type: 'request',
        requestId: `cancel_${requestId}`,
        method: 'ui/cancel',
        params: { requestId },
      })
      reject(new Error('App request cancelled'))
    }
    signal?.addEventListener('abort', cancel, { once: true })
    pending.set(requestId, {
      resolve: (value) => {
        signal?.removeEventListener('abort', cancel)
        resolve(value)
      },
      reject: (error) => {
        signal?.removeEventListener('abort', cancel)
        reject(error)
      },
      cancel,
      timer,
    })
    if (signal?.aborted) {
      cancel()
      return
    }
    post({ type: 'request', requestId, method, params })
  })
}
function reply(value: unknown) {
  const data = record(value)
  if (data.nonce !== nonce || typeof data.requestId !== 'string') return
  const entry = pending.get(data.requestId)
  if (!entry) return
  pending.delete(data.requestId)
  clearTimeout(entry.timer)
  if (typeof data.error === 'string') entry.reject(new Error(data.error))
  else entry.resolve(data.result)
}
async function cleanup() {
  post({ type: 'app-tools', tools: [] })
  for (const controller of appCalls.values()) controller.abort()
  appCalls.clear()
  for (const entry of pending.values()) entry.cancel()
  pending.clear()
  if (bridge) {
    await bridge.teardownResource({}, { timeout: 500 }).catch(() => {})
    await bridge.close()
    bridge = undefined
  }
  frame?.remove()
  frame = undefined
  if (proxyURL) URL.revokeObjectURL(proxyURL)
  proxyURL = undefined
  rootElement.replaceChildren()
  loadedApp = undefined
  hostContext = undefined
  pendingNotify = false
  initialized = false
}
async function load(app: McpApp, nextNonce: string, theme: 'dark' | 'light', mobile: boolean) {
  document.documentElement.style.colorScheme = theme
  // Theme changes update the existing guest. Recreating it would lose local input and view state.
  if (
    bridge &&
    hostContext &&
    nonce === nextNonce &&
    loadedApp?.id === app.id &&
    loadedApp.taskId === app.taskId
  ) {
    hostContext = { ...hostContext, theme }
    if (frame) frame.style.colorScheme = theme
    bridge.setHostContext(hostContext)
    return
  }
  const ticket = ++loading
  await cleanup()
  if (ticket !== loading) return
  nonce = nextNonce
  if (app.format !== 'apps')
    throw new Error('Legacy MCP UI is no longer supported. Update this server to MCP Apps.')
  const resource = record(app.resource)
  const meta = record(resource._meta)
  const ui = record(meta.ui)
  const builtInA2ui = isA2uiApp(app)
  const policy = resourceCsp(builtInA2ui ? {} : ui.csp)
  let html =
    typeof resource.text === 'string'
      ? resource.text
      : typeof resource.blob === 'string'
        ? new TextDecoder().decode(
            Uint8Array.from(atob(resource.blob), (char) => char.charCodeAt(0)),
          )
        : ''
  const hostPolicy = document.createElement('meta')
  hostPolicy.httpEquiv = 'Content-Security-Policy'
  hostPolicy.content = csp(policy, builtInA2ui)
    .replace("script-src 'unsafe-inline'", "script-src 'unsafe-inline' 'unsafe-eval'")
    .replace(/frame-src [^;]*;/, `frame-src about: data: blob: ${policy.frameDomains.join(' ')};`)
  document.head.append(hostPolicy)
  const hostDisplayModes: readonly McpUiDisplayMode[] = ['inline', 'fullscreen']
  const resourceUiMeta = ui as McpUiResourceMeta
  const allowedDisplayModes = getViewDisplayModes(resourceUiMeta)?.filter((mode) =>
    hostDisplayModes.includes(mode),
  )
  const availableDisplayModes: McpUiDisplayMode[] = allowedDisplayModes?.length
    ? allowedDisplayModes
    : [...hostDisplayModes]
  const initialDisplayMode =
    getPreferredDisplayMode(resourceUiMeta, availableDisplayModes) ??
    availableDisplayModes[0] ??
    'inline'
  if (initialDisplayMode === 'fullscreen') post({ type: 'display', mode: 'fullscreen' })
  hostContext = {
    theme,
    platform: mobile ? 'mobile' : 'desktop',
    displayMode: initialDisplayMode,
    availableDisplayModes,
    locale: navigator.language,
    viewState: app.viewState ?? null,
  }
  loadedApp = app
  bridge = new AppBridge(
    null,
    { name: 'Dovo Studio', version: '1.0.0' },
    {
      openLinks: {},
      downloadFile: {},
      serverTools: { listChanged: true },
      serverResources: { listChanged: true },
      logging: {},
      message: { text: {} },
      updateModelContext: { text: {}, structuredContent: {} },
      viewState: { maxBytes: 32768 },
      sandbox: { csp: policy, permissions: {} },
    },
    {
      hostContext,
    },
  )
  const current = bridge
  current.oncalltool = async (params, extra) => {
    const controller = new AbortController()
    const signal = AbortSignal.any([extra.mcpReq.signal, controller.signal])
    const progressToken = extra.mcpReq._meta?.progressToken
    const started = performance.now()
    const report = () =>
      extra.mcpReq
        .notify({
          method: 'notifications/progress',
          params: {
            progressToken,
            progress: (performance.now() - started) / 1000,
            message: 'Waiting for approval or tool result',
          },
        })
        .catch((error: unknown) => controller.abort(error))
    // App.callServerTool resets its inactivity timer on progress, including approval waits.
    const progress = typeof progressToken === 'string' || typeof progressToken === 'number'
    const heartbeat = progress ? setInterval(() => void report(), 20000) : undefined
    try {
      if (progress) await report()
      return CallToolResultSchema.parse(await rpc('tools/call', params, signal))
    } finally {
      clearInterval(heartbeat)
    }
  }
  current.onreadresource = async (params) =>
    ReadResourceResultSchema.parse(await rpc('resources/read', params))
  current.onlistresources = async (params) =>
    ListResourcesResultSchema.parse(await rpc('resources/list', params))
  current.onlistresourcetemplates = async (params) =>
    ListResourceTemplatesResultSchema.parse(await rpc('resources/templates/list', params))
  current.setRequestHandler(
    'tools/list',
    {
      params: z
        .object({
          cursor: z.string().optional(),
          _meta: z.record(z.string(), z.unknown()).optional(),
        })
        .optional(),
    },
    async (params, extra) =>
      ListToolsResultSchema.parse(await rpc('tools/list', params, extra.mcpReq.signal)),
  )
  current.onlistprompts = async (params) =>
    ListPromptsResultSchema.parse(await rpc('prompts/list', params))
  current.onmessage = async (params) => {
    await rpc('ui/message', params)
    return {}
  }
  current.onupdatemodelcontext = async (params) => {
    await rpc('ui/update-model-context', params)
    return {}
  }
  current.onsetviewstate = async ({ state }) => {
    await rpc('ui/set-view-state', { state })
    return {}
  }
  current.ondownloadfile = async (params) => {
    await rpc('ui/download-file', params)
    return {}
  }
  current.onopenlink = async (params) => {
    await rpc('ui/open-link', params)
    return {}
  }
  current.onloggingmessage = ({ level, data }) => {
    if (level === 'error' || level === 'warning')
      post({ type: 'notice', message: JSON.stringify(data).slice(0, 2000) })
  }
  current.onrequestdisplaymode = async ({ mode }) => {
    const viewModes = getViewDisplayModes(resourceUiMeta, current.getAppCapabilities())
    const permitted = viewModes?.length
      ? availableDisplayModes.filter((candidate) => viewModes.includes(candidate))
      : availableDisplayModes
    const displayMode =
      mode === 'fullscreen' && permitted.includes('fullscreen')
        ? 'fullscreen'
        : permitted.includes('inline')
          ? 'inline'
          : (permitted[0] ?? 'inline')
    post({ type: 'display', mode: displayMode })
    if (bridge === current && hostContext) {
      hostContext = { ...hostContext, displayMode }
      current.setHostContext(hostContext)
    }
    return { mode: displayMode }
  }
  current.onsizechange = ({ height }) => {
    if (typeof height === 'number' && Number.isFinite(height)) post({ type: 'height', height })
  }
  const publishTools = async () => {
    if (bridge !== current || !current.getAppCapabilities()?.tools) return
    const result = await current.listTools({})
    if (bridge === current) post({ type: 'app-tools', tools: result.tools })
  }
  current.setNotificationHandler('notifications/tools/list_changed', () => {
    void publishTools().catch((error) => post({ type: 'notice', message: String(error) }))
  })
  current.oninitialized = async () => {
    await current.sendToolInput({ arguments: record(app.input) })
    await current.sendToolResult(CallToolResultSchema.parse(app.result))
    await publishTools()
    if (bridge === current) {
      initialized = true
      if (pendingNotify) {
        pendingNotify = false
        notify()
      }
    }
  }
  current.onsandboxready = async () => {
    await current.sendSandboxResourceReady({
      html,
      csp: policy,
      permissions: {},
      sandbox: 'allow-scripts allow-forms',
    })
  }
  const proxy = builtInA2ui ? sandbox.replace('<html>', '<html data-dovo-a2ui>') : sandbox
  proxyURL = URL.createObjectURL(new Blob([proxy], { type: 'text/html' }))
  frame = document.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.style.cssText = 'border:0;width:100%;height:100%;min-height:160px;display:block'
  frame.style.colorScheme = theme
  rootElement.append(frame)
  await current.connect(new PostMessageTransport(frame.contentWindow!, frame.contentWindow!))
  frame.src = proxyURL
}
function notify() {
  if (!bridge || !initialized) {
    pendingNotify = true
    return
  }
  pendingNotify = false
  void Promise.all([
    bridge.sendToolListChanged(),
    bridge.sendResourceListChanged(),
    bridge.sendPromptListChanged(),
  ]).catch((error) => post({ type: 'error', message: String(error) }))
}
function appToolMessage(input: unknown) {
  const value = record(input)
  if (value.nonce !== nonce || typeof value.requestId !== 'string') return
  if (value.type === 'app-tool-cancel') {
    appCalls.get(value.requestId)?.abort()
    return
  }
  if (value.type !== 'app-tool-call' || typeof value.name !== 'string') return
  const current = bridge,
    key = nonce,
    requestId = value.requestId
  if (!current) return
  const controller = new AbortController()
  appCalls.set(requestId, controller)
  void current
    .callTool(
      { name: value.name, arguments: record(value.arguments) },
      { signal: controller.signal, timeout: 30000 },
    )
    .then((result) => {
      if (bridge === current && nonce === key) post({ type: 'app-tool-result', requestId, result })
    })
    .catch((error) => {
      if (bridge === current && nonce === key)
        post({ type: 'app-tool-result', requestId, error: String(error) })
    })
    .finally(() => appCalls.delete(requestId))
}
window.dovoMcpAppTool = appToolMessage
window.addEventListener('message', (event) => {
  if (event.source !== parent) return
  appToolMessage(event.data)
  if (event.data?.type === 'load')
    void load(event.data.app, event.data.nonce, event.data.theme, false).catch((error) =>
      post({ type: 'error', message: String(error) }),
    )
  if (event.data?.type === 'reply') reply(event.data)
  if (event.data?.type === 'notify') notify()
  if (event.data?.type === 'teardown') void cleanup()
})
window.dovoMcpLoad = (app, key, theme) => {
  void load(app, key, theme, true).catch((error) => post({ type: 'error', message: String(error) }))
}
window.dovoMcpReply = reply
window.dovoMcpNotify = notify
window.addEventListener('pagehide', () => {
  void cleanup()
})
post({ type: 'ready' })
declare global {
  interface Window {
    ReactNativeWebView?: { postMessage(value: string): void }
    dovoMcpLoad: (app: McpApp, key: string, theme: 'dark' | 'light') => void
    dovoMcpReply: (value: unknown) => void
    dovoMcpNotify: () => void
    dovoMcpAppTool: (value: unknown) => void
  }
}
