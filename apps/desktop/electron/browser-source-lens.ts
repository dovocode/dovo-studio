import { SourceMap } from 'node:module'
import { Schema } from 'effect'
import { isPrivateBrowserProfile } from '@dovo/protocol'
import type { WebContents } from 'electron'
import { retainBrowserDebugger } from './browser-cdp.js'

export type SourceLens = {
  kind: 'console' | 'network'
  file: string
  line: number
  column: number
  status?: number
}

export type SourceLensOptions = {
  /** Opt-in LAN/VPN HTTP or HTTPS dev origins (e.g. http://100.64.0.12:5173) allowed alongside loopback. */
  allowedOrigins?: ReadonlySet<string>
}

export function formatSourceLensJumpTarget(
  lens: Pick<SourceLens, 'file' | 'line' | 'column'>,
): string {
  return `${lens.file}:${lens.line}:${lens.column}`
}

function localUrl(value: string, base?: URL, allowedOrigins?: ReadonlySet<string>) {
  const url = URL.parse(value, base)
  if (
    !url ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    (base && url.origin !== base.origin)
  ) {
    return undefined
  }
  const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (isLoopback || (allowedOrigins && allowedOrigins.has(url.origin))) {
    return url
  }
  return undefined
}

export function isSourceLensAllowedOrigin(
  value: string,
  allowedOrigins?: ReadonlySet<string>,
): boolean {
  return localUrl(value, undefined, allowedOrigins) !== undefined
}

const index = Schema.Number.pipe(
  Schema.check(Schema.isInt()),
  Schema.check(Schema.isGreaterThanOrEqualTo(0)),
)
const frame = Schema.Struct({
  url: Schema.String,
  scriptId: Schema.String,
  lineNumber: index,
  columnNumber: index,
})
const stackTrace = Schema.Struct({ callFrames: Schema.Array(frame) })
const consoleError = Schema.Struct({
  type: Schema.Literal('error'),
  executionContextId: index,
  stackTrace,
})
const exception = Schema.Struct({
  exceptionDetails: Schema.Union([
    Schema.Struct({ executionContextId: index, stackTrace }),
    Schema.Struct({ executionContextId: index, ...frame.fields }),
  ]),
})
const contextCreated = Schema.Struct({
  context: Schema.Struct({
    id: index,
    origin: Schema.String,
    auxData: Schema.Struct({ frameId: Schema.String, isDefault: Schema.Boolean }),
  }),
})
const parsedScript = Schema.Struct({
  scriptId: Schema.String,
  url: Schema.String,
  executionContextId: index,
  sourceMapURL: Schema.String,
})
const request = Schema.Struct({
  requestId: Schema.String,
  frameId: Schema.String,
  documentURL: Schema.String,
  request: Schema.Struct({ url: Schema.String }),
  initiator: Schema.Struct({ stack: Schema.optional(stackTrace) }),
})
const response = Schema.Struct({
  requestId: Schema.String,
  response: Schema.Struct({ status: index, url: Schema.String }),
})
const requestId = Schema.Struct({ requestId: Schema.String })
const sourceMap = Schema.Struct({
  version: Schema.Literal(3),
  sources: Schema.Array(Schema.String),
  sourceRoot: Schema.optional(Schema.String),
  mappings: Schema.String,
})

function location(
  point: typeof frame.Type,
  script: URL,
  inline?: string,
  allowedOrigins?: ReadonlySet<string>,
) {
  const generated = {
    file: script.pathname,
    line: point.lineNumber + 1,
    column: point.columnNumber + 1,
  }
  if (!inline) return generated
  // Only decode maps already delivered by Chromium. A map must never initiate a file read or fetch.
  try {
    const data: unknown = JSON.parse(Buffer.from(inline, 'base64').toString('utf8'))
    if (!Schema.is(sourceMap)(data)) return generated
    const map = new SourceMap({
      version: 3,
      file: script.pathname,
      names: [],
      sourcesContent: [],
      sources: [...data.sources],
      sourceRoot: '',
      mappings: data.mappings,
    })
    const entry = map.findEntry(point.lineNumber, point.columnNumber)
    if (!('originalSource' in entry) || entry.generatedLine !== point.lineNumber) return generated
    const root = data.sourceRoot
      ? localUrl(data.sourceRoot.replace(/\/?$/, '/'), script, allowedOrigins)
      : script
    const source = root && localUrl(entry.originalSource, root, allowedOrigins)
    if (source && entry.originalLine >= 0 && entry.originalColumn >= 0)
      return {
        file: source.pathname,
        line: entry.originalLine + 1,
        column: entry.originalColumn + 1,
      }
  } catch {
    // Invalid source maps still have a useful generated location.
  }
  return generated
}

function documentErrors(
  page: URL,
  frameId: string,
  publish: (lens: SourceLens) => void,
  allowedOrigins?: ReadonlySet<string>,
) {
  const maps = new Map<string, { script: string; data: string }>()
  const pending = new Map<string, typeof frame.Type>()
  let context: number | undefined
  function report(kind: SourceLens['kind'], point?: typeof frame.Type, status?: number) {
    if (!point) return
    const script = localUrl(point.url, undefined, allowedOrigins)
    if (!script || script.origin !== page.origin) return
    const map = maps.get(point.scriptId)
    const source = location(
      point,
      script,
      map?.script === script.href ? map.data : undefined,
      allowedOrigins,
    )
    if (source.file.length <= 512) publish({ kind, ...source, ...(status ? { status } : {}) })
  }
  return (method: string, data: unknown) => {
    switch (method) {
      case 'Runtime.executionContextCreated':
        if (
          Schema.is(contextCreated)(data) &&
          data.context.auxData.frameId === frameId &&
          data.context.auxData.isDefault &&
          data.context.origin === page.origin
        )
          context = data.context.id
        break
      case 'Debugger.scriptParsed': {
        if (!Schema.is(parsedScript)(data) || data.executionContextId !== context) return
        const url = localUrl(data.url, undefined, allowedOrigins)
        if (url?.origin !== page.origin || data.sourceMapURL.length > 512_000) return
        const inline = /^data:application\/json(?:;charset=utf-8)?;base64,([\w+/=]+)$/i.exec(
          data.sourceMapURL,
        )
        if (!inline) return
        if (maps.size >= 24) maps.delete(maps.keys().next().value!)
        maps.set(data.scriptId, { script: url.href, data: inline[1] })
        break
      }
      case 'Runtime.consoleAPICalled':
        if (Schema.is(consoleError)(data) && data.executionContextId === context)
          report('console', data.stackTrace.callFrames[0])
        break
      case 'Runtime.exceptionThrown':
        if (Schema.is(exception)(data) && data.exceptionDetails.executionContextId === context) {
          const details = data.exceptionDetails
          report('console', 'stackTrace' in details ? details.stackTrace.callFrames[0] : details)
        }
        break
      case 'Network.requestWillBeSent': {
        if (!Schema.is(requestId)(data)) return
        pending.delete(data.requestId)
        if (
          !Schema.is(request)(data) ||
          data.frameId !== frameId ||
          localUrl(data.documentURL, undefined, allowedOrigins)?.origin !== page.origin ||
          localUrl(data.request.url, undefined, allowedOrigins)?.origin !== page.origin
        )
          return
        const point = data.initiator.stack?.callFrames[0]
        if (!point || localUrl(point.url, undefined, allowedOrigins)?.origin !== page.origin) return
        if (pending.size >= 128) pending.delete(pending.keys().next().value!)
        pending.set(data.requestId, point)
        break
      }
      case 'Network.responseReceived':
      case 'Network.loadingFailed':
      case 'Network.loadingFinished': {
        if (!Schema.is(requestId)(data)) return
        const point = pending.get(data.requestId)
        pending.delete(data.requestId)
        if (method === 'Network.loadingFailed') report('network', point)
        if (
          method === 'Network.responseReceived' &&
          Schema.is(response)(data) &&
          data.response.status >= 400 &&
          localUrl(data.response.url, undefined, allowedOrigins)?.origin === page.origin
        )
          report('network', point, data.response.status)
      }
    }
  }
}

const target = Schema.Struct({ targetInfo: Schema.Struct({ targetId: Schema.String }) })
const session = Schema.Struct({ sessionId: Schema.String })
const tree = Schema.Struct({
  frameTree: Schema.Struct({ frame: Schema.Struct({ id: Schema.String, url: Schema.String }) }),
})

/** Own a CDP session only for the lifetime of the opener document and its trusted PiP header. */
export function observeSourceLens(
  contents: WebContents,
  profileId: string,
  publish: (lens: SourceLens) => void,
  options?: SourceLensOptions,
) {
  const allowedOrigins = options?.allowedOrigins
  const page = localUrl(contents.getURL(), undefined, allowedOrigins)
  if (!page || isPrivateBrowserProfile(profileId)) return
  const api = contents.debugger
  let release: () => void
  try {
    release = retainBrowserDebugger(api)
  } catch {
    return
  }
  let stopped = false
  let sessionId: string | undefined
  let consume: ReturnType<typeof documentErrors> | undefined
  const current = () =>
    !stopped &&
    !contents.isDestroyed() &&
    localUrl(contents.getURL(), undefined, allowedOrigins)?.origin === page.origin
  const receive = (_event: Electron.Event, method: string, params: unknown, id?: string) => {
    if (id && id === sessionId && current()) consume?.(method, params)
  }
  const navigation = (e: Electron.WebContentsDidStartNavigationEventParams) => {
    if (e.isMainFrame && !e.isSameDocument) stop()
  }
  const detach = (id: string) =>
    api.sendCommand('Target.detachFromTarget', { sessionId: id }).catch(() => {})
  function stop() {
    if (stopped) return
    stopped = true
    contents.removeListener('did-start-navigation', navigation)
    contents.removeListener('destroyed', stop)
    api.removeListener('message', receive)
    api.removeListener('detach', stop)
    if (sessionId && api.isAttached()) void detach(sessionId).finally(release)
    else release()
  }
  const enable = async () => {
    const info: unknown = await api.sendCommand('Target.getTargetInfo')
    if (!current() || !Schema.is(target)(info)) return stop()
    const result: unknown = await api.sendCommand('Target.attachToTarget', {
      targetId: info.targetInfo.targetId,
      flatten: true,
    })
    if (!Schema.is(session)(result)) return stop()
    if (stopped) return detach(result.sessionId)
    sessionId = result.sessionId
    const root: unknown = await api.sendCommand('Page.getFrameTree', {}, sessionId)
    if (
      !current() ||
      !Schema.is(tree)(root) ||
      localUrl(root.frameTree.frame.url, undefined, allowedOrigins)?.origin !== page.origin
    )
      return stop()
    consume = documentErrors(page, root.frameTree.frame.id, publish, allowedOrigins)
    for (const method of ['Runtime.enable', 'Network.enable', 'Debugger.enable']) {
      if (!current()) return stop()
      await api.sendCommand(method, {}, sessionId)
    }
    if (current()) await api.sendCommand('Debugger.setSkipAllPauses', { skip: true }, sessionId)
  }
  api.on('message', receive)
  api.once('detach', stop)
  contents.on('did-start-navigation', navigation)
  contents.once('destroyed', stop)
  void enable().catch(stop)
  return stop
}
