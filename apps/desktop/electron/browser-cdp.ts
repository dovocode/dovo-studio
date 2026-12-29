import { inspect } from 'node:util'
import { createServer, type IncomingHttpHeaders } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdirSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Debugger, WebContents, WebFrameMain } from 'electron'
import { WebSocketServer, WebSocket } from 'ws'
import { Schema } from 'effect'
import {
  decode,
  mutableStruct,
  desktopBrowserHostSchema,
  STUDIO_BROWSER_SCOPE,
  isPrivateBrowserProfile,
  type BrowserConsoleDelta,
  type BrowserConsoleEntry,
  type BrowserFocusedFrameOrigin,
  type BrowserPageCertificate,
} from '@dovo/protocol'

export const DEFAULT_MAX_IN_FLIGHT_REPLIES = 4096
export const DEFAULT_CONSOLE_RING_CAPACITY = 200
const MAX_CONSOLE_TEXT_LENGTH = 2048
const MAX_CONSOLE_SOURCE_LENGTH = 1024
const FORBIDDEN_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const commandSchema = mutableStruct({
  id: Schema.Number.pipe(Schema.check(Schema.isInt())),
  method: Schema.String,
  params: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  sessionId: Schema.optional(Schema.String),
})

const consoleDeltaParamsSchema = mutableStruct({
  after: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(0)),
    ),
  ),
  generation: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(0)),
    ),
  ),
  clear: Schema.optional(Schema.Boolean),
})

const focusedFrameOriginParamsSchema = mutableStruct({
  expectedOrigin: Schema.optional(Schema.String),
  requireMatch: Schema.optional(Schema.Boolean),
})

export type CdpTargetContents = Pick<
  WebContents,
  'debugger' | 'getTitle' | 'getURL' | 'isDestroyed'
> & {
  readonly mainFrame?: Pick<WebFrameMain, 'url' | 'processId' | 'routingId' | 'frameTreeNodeId'>
  readonly focusedFrame?: Pick<
    WebFrameMain,
    'url' | 'processId' | 'routingId' | 'frameTreeNodeId'
  > | null
  on?: WebContents['on'] | ((event: string, listener: (...args: unknown[]) => void) => unknown)
  removeListener?:
    | WebContents['removeListener']
    | ((event: string, listener: (...args: unknown[]) => void) => unknown)
}

export type BrowserConsoleRing = {
  record: (entry: {
    level: BrowserConsoleEntry['level']
    text: string
    timestamp?: number
    source?: string
    line?: number
  }) => BrowserConsoleEntry
  reset: () => void
  readDelta: (options?: {
    after?: number
    generation?: number
    clear?: boolean
  }) => BrowserConsoleDelta
}

/** Bounded per-tab console ring buffer with generation and sequence watermarks. */
export function createBrowserConsoleRing(
  capacity = DEFAULT_CONSOLE_RING_CAPACITY,
): BrowserConsoleRing {
  const limit = Math.max(1, Math.min(2000, Math.floor(capacity)))
  let generation = 1
  let nextSeq = 0
  let entries: BrowserConsoleEntry[] = []
  return {
    record({ level, text, timestamp = Date.now(), source, line }) {
      const entry: BrowserConsoleEntry = {
        seq: ++nextSeq,
        level,
        text: text.slice(0, MAX_CONSOLE_TEXT_LENGTH),
        timestamp,
        ...(source ? { source: source.slice(0, MAX_CONSOLE_SOURCE_LENGTH) } : {}),
        ...(typeof line === 'number' && Number.isInteger(line) ? { line } : {}),
      }
      entries.push(entry)
      if (entries.length > limit) {
        entries.splice(0, entries.length - limit)
      }
      return entry
    },
    reset() {
      generation++
      entries = []
    },
    readDelta(options) {
      const after = options?.after ?? 0
      const requestedGeneration = options?.generation
      const reset = requestedGeneration !== undefined && requestedGeneration !== generation
      let filtered: BrowserConsoleEntry[]
      let dropped = 0
      if (reset) {
        filtered = [...entries]
      } else {
        const oldestSeq = entries[0]?.seq
        if (oldestSeq !== undefined && after > 0 && oldestSeq > after + 1) {
          dropped = oldestSeq - (after + 1)
        }
        filtered = entries.filter((entry) => entry.seq > after)
      }
      const delta: BrowserConsoleDelta = {
        generation,
        latestSeq: nextSeq,
        reset,
        dropped,
        entries: filtered,
      }
      if (options?.clear) {
        generation++
        entries = []
      }
      return delta
    },
  }
}

function mapElectronConsoleLevel(level: unknown): BrowserConsoleEntry['level'] {
  if (level === 0 || level === 'debug' || level === 'verbose') return 'verbose'
  if (level === 2 || level === 'warning') return 'warning'
  if (level === 3 || level === 'error') return 'error'
  return 'info'
}

/** Validate `Host` header strictly against the bound loopback port to defeat DNS rebinding. */
export function isAllowedLoopbackHost(hostHeader: string | undefined, port: number): boolean {
  if (!hostHeader || port <= 0) return false
  const normalized = hostHeader.trim().toLowerCase()
  return (
    normalized === `127.0.0.1:${port}` ||
    normalized === `localhost:${port}` ||
    normalized === `[::1]:${port}`
  )
}

/** Reject requests carrying browser-originated fetch metadata headers before token matching.
 * Note: Node's undici `fetch` sends `sec-fetch-mode: cors` without `sec-fetch-site`/`sec-fetch-dest`,
 * whereas browsers always send `Sec-Fetch-Site`, `Sec-Fetch-Dest`, and/or `Origin`. */
export function hasForbiddenBrowserHeaders(headers: IncomingHttpHeaders): boolean {
  return Boolean(
    headers.origin !== undefined ||
    headers['sec-fetch-site'] !== undefined ||
    headers['sec-fetch-dest'] !== undefined,
  )
}

/** Constant-time token comparison. */
export function timingSafeTokenMatch(candidate: string | undefined, expected: string): boolean {
  if (typeof candidate !== 'string' || candidate.length === 0) return false
  const a = Buffer.from(candidate, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

/** Recursively reject own prototype-chain keys and non-finite numbers in untrusted CDP JSON. */
export function assertSafeCdpJsonValue(value: unknown, depth = 0): void {
  if (depth > 32) throw new Error('CDP payload nesting limit exceeded')
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('CDP payload contains a non-finite number')
    return
  }
  if (!value || typeof value !== 'object') return
  if (Array.isArray(value)) {
    for (const item of value) assertSafeCdpJsonValue(item, depth + 1)
    return
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (FORBIDDEN_PROTO_KEYS.has(key)) {
      throw new Error(`CDP payload contains forbidden key: ${key}`)
    }
    assertSafeCdpJsonValue((value as Record<string, unknown>)[key], depth + 1)
  }
}

/** Parse untrusted CDP JSON text and validate it against prototype-pollution keys and schema. */
export function parseCdpCommand(rawText: string) {
  const parsed: unknown = JSON.parse(rawText)
  assertSafeCdpJsonValue(parsed)
  return decode(commandSchema, parsed)
}

/** Read the authoritative main-process focused-frame origin without querying page JS. */
export function readFocusedFrameOrigin(
  contents: CdpTargetContents,
  navGeneration: number,
  expectedOrigin?: string,
): BrowserFocusedFrameOrigin {
  const mainFrame = contents.mainFrame
  const focused = contents.focusedFrame ?? mainFrame
  const url = focused?.url || contents.getURL() || 'about:blank'
  let origin = 'null'
  try {
    const parsed = new URL(url)
    origin = parsed.origin === 'null' ? 'null' : parsed.origin
  } catch {
    origin = 'null'
  }
  const isMainFrame = !focused || !mainFrame || focused === mainFrame
  const framePart =
    focused && typeof focused.processId === 'number' && typeof focused.routingId === 'number'
      ? `${focused.processId}:${focused.routingId}${typeof focused.frameTreeNodeId === 'number' ? `:${focused.frameTreeNodeId}` : ''}`
      : 'main'
  const documentId = `${framePart}:nav${navGeneration}`
  const matched = expectedOrigin !== undefined ? origin === expectedOrigin : undefined
  return {
    origin,
    url,
    documentId,
    isMainFrame,
    ...(matched !== undefined ? { matched } : {}),
  }
}

type Target = {
  /** Numeric transport identity, independent of the caller's window/tab lookup key. */
  pageId: string
  taskId: string
  tabId?: string
  readCertificate?: (origin: string) => Promise<BrowserPageCertificate>
  profileId: string
  contents: CdpTargetContents
  token: string
  epoch: number
  navGeneration: number
  consoleRing: BrowserConsoleRing
  detachListeners?: () => void
  clients: Set<WebSocket>
}

// Agent clients and short-lived certificate observations can use the same Electron transport.
const attachments = new WeakMap<Debugger, { users: number; owned: boolean }>()
export function retainBrowserDebugger(api: Debugger) {
  let attachment = attachments.get(api)
  if (!attachment || !api.isAttached()) {
    const owned = !api.isAttached()
    if (owned) api.attach('1.3')
    attachment = { users: 0, owned }
    attachments.set(api, attachment)
  }
  attachment.users++
  return () => {
    if (--attachment.users === 0 && attachments.get(api) === attachment) {
      attachments.delete(api)
      if (attachment.owned && api.isAttached()) api.detach()
    }
  }
}

export type BrowserCdpOptions = {
  maxInFlightReplies?: number
  consoleCapacity?: number
}

/** A page-only CDP transport: never exposes the Electron application or other targets. */
export async function createBrowserCdp(
  directory: string,
  connectionChanged?: (id: string, connected: boolean) => void,
  options?: BrowserCdpOptions,
) {
  const maxInFlightReplies = Math.max(
    1,
    Math.floor(options?.maxInFlightReplies ?? DEFAULT_MAX_IN_FLIGHT_REPLIES),
  )
  const consoleCapacity = options?.consoleCapacity ?? DEFAULT_CONSOLE_RING_CAPACITY
  const targets = new Map<string, Target>()
  const path = join(directory, 'desktop-browser-host.json')
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 })
  let port = 0
  let nextPageId = 0
  let nextEpoch = 0
  let consentGeneration = 0

  const websocketUrl = (target: Target) =>
    `ws://127.0.0.1:${port}/${target.token}/devtools/page/${target.pageId}`

  const save = (currentTargets = [...targets.values()]) => {
    const host = decode(desktopBrowserHostSchema, {
      pid: process.pid,
      targets: currentTargets.map((target) => ({
        taskId: target.taskId,
        ...(target.tabId ? { tabId: target.tabId } : {}),
        ...(target.tabId && target.readCertificate ? { certificateSupported: true } : {}),
        epoch: target.epoch,
        consoleDeltaSupported: true,
        focusedFrameOriginSupported: true,
        profileId: target.profileId,
        endpoint: websocketUrl(target),
      })),
    })
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    writeFileSync(`${path}.tmp`, JSON.stringify(host), { mode: 0o600 })
    renameSync(`${path}.tmp`, path)
  }

  const match = (raw = '') => {
    const parts = raw.split('/')
    const token = parts[1]
    let matched: [string, Target] | undefined
    // Scan every target with timingSafeEqual to avoid early-exit timing leaks.
    for (const entry of targets) {
      const [, target] = entry
      const equal = timingSafeTokenMatch(token, target.token)
      if (equal && !target.contents.isDestroyed() && !matched) {
        matched = entry
      }
    }
    return matched
  }

  const server = createServer((request, response) => {
    // Reject DNS-rebinding Host headers and browser-originated fetch headers before token lookup.
    if (
      !isAllowedLoopbackHost(request.headers.host, port) ||
      hasForbiddenBrowserHeaders(request.headers)
    ) {
      response.writeHead(403).end()
      return
    }
    const found = match(request.url)
    if (
      !found ||
      request.method !== 'GET' ||
      !/^\/[^/]+\/json(?:\/list)?$/.test(request.url ?? '')
    ) {
      response.writeHead(404).end()
      return
    }
    const [, target] = found
    response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    response.end(
      JSON.stringify([
        {
          id: target.pageId,
          type: 'page',
          title: target.contents.getTitle(),
          url: target.contents.getURL(),
          webSocketDebuggerUrl: websocketUrl(target),
        },
      ]),
    )
  })

  server.on('upgrade', (request, socket, head) => {
    // Reject foreign Host and browser fetch headers BEFORE token lookup.
    if (
      !isAllowedLoopbackHost(request.headers.host, port) ||
      hasForbiddenBrowserHeaders(request.headers)
    ) {
      socket.destroy()
      return
    }
    const found = match(request.url)
    if (!found || request.url !== `/${found[1].token}/devtools/page/${found[1].pageId}`) {
      socket.destroy()
      return
    }
    const [id, target] = found
    const upgradeConsentGeneration = consentGeneration
    const upgradeEpoch = target.epoch
    sockets.handleUpgrade(request, socket, head, (client) => {
      if (
        upgradeConsentGeneration !== consentGeneration ||
        targets.get(id) !== target ||
        target.epoch !== upgradeEpoch ||
        target.contents.isDestroyed()
      ) {
        client.close(4001, 'Automation target is no longer active')
        return
      }
      const debuggerApi = target.contents.debugger
      let release: () => void
      try {
        release = retainBrowserDebugger(debuggerApi)
      } catch {
        client.close(1011, 'Debugger unavailable')
        return
      }
      const first = !target.clients.size
      target.clients.add(client)
      if (first) connectionChanged?.(id, true)
      let inFlightReplies = 0
      const stillServing = () =>
        upgradeConsentGeneration === consentGeneration &&
        targets.get(id) === target &&
        target.epoch === upgradeEpoch &&
        !target.contents.isDestroyed() &&
        client.readyState === WebSocket.OPEN
      const event = (
        _event: Electron.Event,
        method: string,
        params: unknown,
        sessionId?: string,
      ) => {
        if (stillServing())
          client.send(JSON.stringify({ method, params, ...(sessionId ? { sessionId } : {}) }))
      }
      const detached = () => client.close(1011, 'Debugger detached')
      debuggerApi.on('message', event)
      debuggerApi.on('detach', detached)
      client.on('message', (raw) => {
        if (inFlightReplies >= maxInFlightReplies) {
          if (client.readyState === WebSocket.OPEN) {
            client.send(
              JSON.stringify({
                error: {
                  code: -32001,
                  message: `Too many in-flight CDP requests (limit ${maxInFlightReplies}).`,
                },
              }),
            )
          }
          return
        }
        inFlightReplies++
        let commandId: number | undefined
        void (async () => {
          const text = (
            Array.isArray(raw) ? Buffer.concat(raw) : Buffer.isBuffer(raw) ? raw : Buffer.from(raw)
          ).toString('utf8')
          const command = parseCdpCommand(text)
          commandId = command.id
          if (!stillServing()) {
            throw new Error('Automation consent revoked or target replaced')
          }
          // These domains can enumerate or attach unrelated Electron targets.
          if (/^(Browser|Target)\./.test(command.method))
            throw new Error('This endpoint supports page-scoped CDP only')
          let result: unknown
          if (command.method === 'Dovo.getPageCertificate') {
            if (!target.readCertificate || !target.tabId || command.sessionId)
              throw new Error('Certificate inspection is unavailable for this target.')
            const page = new URL(target.contents.getURL())
            if (page.protocol !== 'https:') throw new Error('This page has no TLS certificate.')
            result = await target.readCertificate(page.origin)
          } else if (command.method === 'Dovo.consoleDelta') {
            if (command.sessionId)
              throw new Error('Dovo.consoleDelta is only supported on the page target.')
            const params = command.params ? decode(consoleDeltaParamsSchema, command.params) : {}
            result = target.consoleRing.readDelta(params)
          } else if (command.method === 'Dovo.focusedFrameOrigin') {
            if (command.sessionId)
              throw new Error('Dovo.focusedFrameOrigin is only supported on the page target.')
            const params = command.params
              ? decode(focusedFrameOriginParamsSchema, command.params)
              : {}
            const focus = readFocusedFrameOrigin(
              target.contents,
              target.navGeneration,
              params.expectedOrigin,
            )
            if (params.requireMatch && params.expectedOrigin !== undefined && !focus.matched) {
              throw new Error(
                `Focused frame origin mismatch: expected ${params.expectedOrigin}, got ${focus.origin}.`,
              )
            }
            result = focus
          } else {
            result = await debuggerApi.sendCommand(
              command.method,
              command.params,
              command.sessionId,
            )
          }
          // Fence replies across await: drop late results after consent revocation or target churn.
          if (stillServing())
            client.send(
              JSON.stringify({
                id: commandId,
                result,
                ...(command.sessionId ? { sessionId: command.sessionId } : {}),
              }),
            )
        })()
          .catch((error: unknown) => {
            if (stillServing())
              client.send(
                JSON.stringify({
                  id: commandId,
                  error: {
                    code: -32000,
                    message: error instanceof Error ? error.message : String(error),
                  },
                }),
              )
          })
          .finally(() => {
            inFlightReplies = Math.max(0, inFlightReplies - 1)
          })
      })
      client.on('error', () => client.close())
      client.on('close', () => {
        const removed = target.clients.delete(client)
        if (removed && !target.clients.size) connectionChanged?.(id, false)
        debuggerApi.removeListener('message', event)
        debuggerApi.removeListener('detach', detached)
        release()
      })
    })
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing CDP listener')
  port = address.port

  const consoleText = (message: unknown) =>
    message == null
      ? ''
      : typeof message === 'string'
        ? message
        : message instanceof Error
          ? message.message
          : inspect(message, { depth: 3, customInspect: false })
  const attachTargetListeners = (target: Target) => {
    if (typeof target.contents.on !== 'function') return undefined
    const onConsole = (...args: unknown[]) => {
      // Electron supports both object-arg (Electron 35+) and legacy positional console-message events.
      const first = args[0]
      if (first && typeof first === 'object' && 'message' in (first as Record<string, unknown>)) {
        const event = first as {
          level?: unknown
          message?: unknown
          lineNumber?: unknown
          sourceId?: unknown
        }
        target.consoleRing.record({
          level: mapElectronConsoleLevel(event.level),
          text: consoleText(event.message),
          source: typeof event.sourceId === 'string' ? event.sourceId : undefined,
          line: typeof event.lineNumber === 'number' ? event.lineNumber : undefined,
        })
      } else {
        const [, level, message, line, sourceId] = args
        target.consoleRing.record({
          level: mapElectronConsoleLevel(level),
          text: consoleText(message),
          source: typeof sourceId === 'string' ? sourceId : undefined,
          line: typeof line === 'number' ? line : undefined,
        })
      }
    }
    const onNavigate = () => {
      target.navGeneration++
      target.consoleRing.reset()
    }
    const emitter = target.contents as unknown as {
      on: (event: string, listener: (...args: unknown[]) => void) => void
      removeListener?: (event: string, listener: (...args: unknown[]) => void) => void
    }
    emitter.on('console-message', onConsole)
    emitter.on('did-navigate', onNavigate)
    return () => {
      emitter.removeListener?.('console-message', onConsole)
      emitter.removeListener?.('did-navigate', onNavigate)
    }
  }

  const remove = (id: string) => {
    const target = targets.get(id)
    if (!target) return
    target.detachListeners?.()
    const connected = !!target.clients.size
    for (const client of target.clients) client.terminate()
    target.clients.clear()
    targets.delete(id)
    if (connected) connectionChanged?.(id, false)
    save()
  }

  const detachTargetDebugger = (target: Target) => {
    target.detachListeners?.()
    target.detachListeners = undefined
    try {
      if (!target.contents.isDestroyed() && target.contents.debugger.isAttached()) {
        target.contents.debugger.detach()
      }
    } catch {
      // Ignore debugger detach errors on already-closing targets.
    }
  }

  const closeClientOnRevoke = (client: WebSocket) => {
    try {
      client.close(4001, 'Consent revoked')
    } catch {
      client.terminate()
      return
    }
    const timer = setTimeout(() => {
      if (client.readyState !== WebSocket.CLOSED) client.terminate()
    }, 250)
    timer.unref?.()
  }

  /** Immediately revoke active automation sessions and fence any in-flight replies. */
  const revokeConsent = (targetId?: string) => {
    if (targetId !== undefined) {
      const target = targets.get(targetId)
      if (!target) return consentGeneration
      target.epoch = ++nextEpoch
      const hadClients = target.clients.size > 0
      for (const client of target.clients) closeClientOnRevoke(client)
      target.clients.clear()
      detachTargetDebugger(target)
      if (hadClients) connectionChanged?.(targetId, false)
      save()
      return consentGeneration
    }
    consentGeneration++
    for (const [id, target] of targets) {
      target.epoch = ++nextEpoch
      const hadClients = target.clients.size > 0
      for (const client of target.clients) closeClientOnRevoke(client)
      target.clients.clear()
      detachTargetDebugger(target)
      if (hadClients) connectionChanged?.(id, false)
    }
    save()
    return consentGeneration
  }

  return {
    connected: (id: string) => !!targets.get(id)?.clients.size,
    consentGeneration: () => consentGeneration,
    revokeConsent,
    register(
      id: string,
      taskId: string,
      profileId: string,
      contents: CdpTargetContents,
      tabId?: string,
      readCertificate?: Target['readCertificate'],
    ) {
      let target = targets.get(id)
      if (!target) {
        target = {
          pageId: String(++nextPageId),
          taskId,
          tabId,
          readCertificate:
            taskId === STUDIO_BROWSER_SCOPE && !isPrivateBrowserProfile(profileId)
              ? readCertificate
              : undefined,
          profileId,
          contents,
          token: randomBytes(32).toString('hex'),
          epoch: ++nextEpoch,
          navGeneration: 1,
          consoleRing: createBrowserConsoleRing(consoleCapacity),
          clients: new Set(),
        }
        // Validate and publish before making this capability available in memory.
        save([...targets.values(), target])
        target.detachListeners = attachTargetListeners(target)
        targets.set(id, target)
      } else if (target.tabId !== tabId) {
        const nextTargetEpoch = ++nextEpoch
        save(
          [...targets.values()].map((item) =>
            item === target ? { ...item, tabId, epoch: nextTargetEpoch } : item,
          ),
        )
        target.tabId = tabId
        target.epoch = nextTargetEpoch
      }
      return websocketUrl(target)
    },
    remove,
    async close() {
      for (const id of [...targets.keys()]) remove(id)
      sockets.close()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      rmSync(path, { force: true })
    },
  }
}
