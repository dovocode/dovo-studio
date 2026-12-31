import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { type CallToolResult, CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { createHash, randomUUID } from 'node:crypto'
import { userInfo } from 'node:os'
import { performance } from 'node:perf_hooks'
import sharp from 'sharp'
import {
  decode,
  decodeResult,
  mutableArray,
  mutableStruct,
  type RemoteDesktopApp,
  type RemoteDesktopCapabilities,
  type RemoteDesktopDisplay,
  type RemoteDesktopFrame,
  type RemoteDesktopInput,
  type RemoteDesktopQuality,
  type RemoteDesktopRequest,
  type RemoteDesktopWindow,
} from '@dovo/protocol'
import { Schema } from 'effect'
import { resolveCuaMcpLaunch } from './cua.js'
import { desktopLocked } from './desktop-lock.js'
import { processEnvironment } from '../process.js'
import { HttpError } from '../errors.js'

type Tool =
  | 'get_desktop_state'
  | 'click'
  | 'press_key'
  | 'hotkey'
  | 'type_text'
  | 'scroll'
  | 'end_session'
  | 'start_session'
  | 'set_agent_cursor_enabled'
  | 'move_cursor'
  | 'drag'
  | 'clipboard_read'
  | 'clipboard_write'
  | 'list_windows'
  | 'bring_to_front'
  | 'list_apps'
  | 'launch_app'

export interface DesktopDriver {
  call(name: Tool, args: Record<string, unknown>): Promise<CallToolResult>
  close(): Promise<void>
  tools?: ReadonlySet<string>
  setHumanControl?(enabled: boolean): void
}

const OPTIONAL_TOOL_ARGS = new Set([
  'delivery_mode',
  'modifier',
  'button',
  'duration_ms',
  'include_text',
  'on_screen_only',
  'window_id',
  'bundle_id',
  'launch_path',
  'cursor_motion',
  'display_id',
])

async function connectDesktopDriver(command: string): Promise<DesktopDriver> {
  const launch = await resolveCuaMcpLaunch(command)
  if (!launch)
    throw new HttpError(409, 'Set up Cua Driver in Computer use settings on this computer first.')
  return openDesktopDriver(launch)
}

export async function openDesktopDriver(launch: {
  command: string
  args: string[]
  env?: Record<string, string>
}): Promise<DesktopDriver> {
  const client = new Client({ name: 'dovo-remote-desktop', version: '1' })
  const transport = new StdioClientTransport({
    command: launch.command,
    args: launch.args,
    env: Object.fromEntries(
      Object.entries({ ...processEnvironment(), ...launch.env }).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    ),
    stderr: 'pipe',
  })
  transport.stderr?.on('data', () => {})
  try {
    await client.connect(transport, { timeout: 15000 })
    const tools = await client.listTools({}, { timeout: 15000 })
    const toolMap = new Map(tools.tools.map((tool) => [tool.name, tool]))
    const toolNames = new Set(toolMap.keys())
    return {
      tools: toolNames,
      call: async (name, args) => {
        const schemaProps = toolMap.get(name)?.inputSchema.properties ?? {}
        return CallToolResultSchema.parse(
          await client.callTool(
            {
              name,
              arguments: Object.fromEntries(
                Object.entries(args).filter(
                  ([key]) => !OPTIONAL_TOOL_ARGS.has(key) || Object.hasOwn(schemaProps, key),
                ),
              ),
            },
            undefined,
            { timeout: 15000 },
          ),
        )
      },
      close: () => client.close(),
    }
  } catch (error) {
    await transport.close()
    throw error
  }
}

const captureSchema = mutableStruct({ capture_id: Schema.String })

export type EncodedDesktopFrame = {
  id: string
  width: number
  height: number
  mimeType: 'image/webp' | 'image/jpeg'
  data: Buffer
  detail: boolean
  encodeMs: number
  maxDimension: number
}

export type StreamFrameOptions = {
  quality?: RemoteDesktopQuality
  format?: 'webp' | 'jpeg'
  transportMs?: number
  detail?: boolean
  skipIfUnchanged?: boolean
}

type StoredFrame = {
  value: RemoteDesktopFrame
  captureId: string
  pngHash: string
  encodeKey: string
  binary: Buffer
  mimeType: 'image/webp' | 'image/jpeg'
  time: number
}

type Session = {
  id: string
  botId?: string
  taskId?: string
  isolation?: 'isolated' | 'shared' | 'unavailable'
  deviceId: string
  viewer: string
  control: boolean
  locked: boolean
  seen: number
  quality: RemoteDesktopQuality
  displayId?: string
  displays: RemoteDesktopDisplay[]
  capabilities?: RemoteDesktopCapabilities
  driver?: Promise<DesktopDriver>
  sessionPrepared: boolean
  busy: boolean
  pending: Promise<void>
  frame?: StoredFrame
  inputs: Set<string>
  unlock?: () => void
  stream?: () => void
}

function resolveEncoding(
  quality: RemoteDesktopQuality,
  transportMs?: number,
  detail?: boolean,
): { maxDimension: number; webpQuality: number; jpegQuality: number; detail: boolean } {
  if (quality === 'sharp')
    return { maxDimension: 1600, webpQuality: 80, jpegQuality: 80, detail: true }
  if (quality === 'balanced')
    return { maxDimension: 1280, webpQuality: 68, jpegQuality: 70, detail: false }
  if (quality === 'low')
    return { maxDimension: 960, webpQuality: 54, jpegQuality: 58, detail: false }
  if (detail) return { maxDimension: 1600, webpQuality: 82, jpegQuality: 82, detail: true }
  if (transportMs !== undefined && transportMs > 120)
    return { maxDimension: 960, webpQuality: 56, jpegQuality: 60, detail: false }
  if (transportMs !== undefined && transportMs > 45)
    return { maxDimension: 1280, webpQuality: 66, jpegQuality: 68, detail: false }
  return { maxDimension: 1600, webpQuality: 76, jpegQuality: 75, detail: false }
}

function extractStructuredOrText(result: CallToolResult): unknown {
  if (result.structuredContent !== undefined) return result.structuredContent
  const text = result.content
    .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
    .map((part) => part.text)
    .join('\n')
    .trim()
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function pickString(...values: unknown[]) {
  for (const value of values) if (typeof value === 'string' && value.length > 0) return value
  return ''
}

function parseWindowsPayload(raw: unknown): RemoteDesktopWindow[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && 'windows' in raw && Array.isArray(raw.windows)
      ? raw.windows
      : []
  const windows: RemoteDesktopWindow[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const pid =
      typeof record.pid === 'number' && Number.isInteger(record.pid) && record.pid >= 0
        ? record.pid
        : undefined
    if (pid === undefined) continue
    const windowIdRaw = record.window_id ?? record.windowId ?? record.id
    const windowId =
      typeof windowIdRaw === 'number' && Number.isInteger(windowIdRaw) && windowIdRaw >= 0
        ? windowIdRaw
        : undefined
    const title = pickString(record.title, record.name).slice(0, 300)
    const app = pickString(record.app, record.owner_name, record.owner, record.process_name).slice(
      0,
      200,
    )
    if (!title && !app) continue
    const zRaw = record.z_index ?? record.zIndex
    const zIndex = typeof zRaw === 'number' && Number.isFinite(zRaw) ? zRaw : null
    const b =
      record.bounds && typeof record.bounds === 'object'
        ? (record.bounds as Record<string, unknown>)
        : undefined
    const bounds =
      b &&
      typeof b.x === 'number' &&
      typeof b.y === 'number' &&
      typeof b.width === 'number' &&
      typeof b.height === 'number'
        ? { x: b.x, y: b.y, width: b.width, height: b.height }
        : undefined
    windows.push({
      pid,
      ...(windowId !== undefined ? { windowId } : {}),
      title: title || app,
      app: app || title,
      zIndex,
      ...(bounds ? { bounds } : {}),
    })
  }
  windows.sort((a, b) => {
    const za = typeof a.zIndex === 'number' ? a.zIndex : -Infinity
    const zb = typeof b.zIndex === 'number' ? b.zIndex : -Infinity
    if (za !== zb) return zb - za
    return a.app.localeCompare(b.app)
  })
  return windows.slice(0, 100)
}

function parseAppsPayload(raw: unknown): RemoteDesktopApp[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && 'apps' in raw && Array.isArray(raw.apps)
      ? raw.apps
      : []
  const apps: RemoteDesktopApp[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const name = pickString(record.name, record.app, record.title).trim().slice(0, 200)
    if (!name) continue
    const running = record.running === true
    const pidRaw = record.pid
    const pid =
      typeof pidRaw === 'number' && Number.isInteger(pidRaw) && pidRaw > 0 ? pidRaw : undefined
    const bundleRaw = record.bundle_id ?? record.bundleId
    const bundleId =
      typeof bundleRaw === 'string' && bundleRaw.trim() ? bundleRaw.trim().slice(0, 300) : undefined
    const launchRaw = record.launch_path ?? record.launchPath
    const launchPath =
      typeof launchRaw === 'string' && launchRaw.trim()
        ? launchRaw.trim().slice(0, 1000)
        : undefined
    apps.push({
      name,
      running,
      ...(pid !== undefined ? { pid } : {}),
      ...(bundleId ? { bundleId } : {}),
      ...(launchPath ? { launchPath } : {}),
    })
  }
  apps.sort((a, b) => Number(b.running) - Number(a.running) || a.name.localeCompare(b.name))
  return apps.slice(0, 150)
}

function parseClipboardPayload(raw: unknown): { text: string | null; types: string[] } {
  if (typeof raw === 'string') return { text: raw, types: ['text/plain'] }
  if (!raw || typeof raw !== 'object') return { text: null, types: [] }
  const record = raw as Record<string, unknown>
  const text = typeof record.text === 'string' ? record.text : null
  const typesResult = decodeResult(mutableArray(Schema.String), record.types)
  return {
    text,
    types: typesResult.success ? typesResult.data : text !== null ? ['text/plain'] : [],
  }
}

/** One human viewer per runtime; no agent credentials or arbitrary driver calls. */
export class RemoteDesktop {
  private session?: Session
  private disposed = false
  private closing: Promise<void> = Promise.resolve()
  private readonly expiry = setInterval(() => {
    if (
      this.session &&
      (!this.allowed(this.session.botId, this.session.taskId) ||
        Date.now() - this.session.seen > 30000)
    )
      void this.stop().catch((error) => this.report(error))
  }, 1000).unref()
  constructor(
    private enabled: () => boolean,
    private command: () => string,
    private changed: () => void,
    private report: (error: unknown) => void,
    private connect: (command: string) => Promise<DesktopDriver> = connectDesktopDriver,
    private isLocked: () => Promise<boolean> = desktopLocked,
    private isLockedUseActive: () => boolean = () => false,
    private agentWaitingForUnlock: () => boolean = () => false,
    private bots?: {
      enabled(botId: string): boolean
      connect(botId: string): Promise<DesktopDriver>
    },
    private sessionDesktops?: {
      available(taskId: string): boolean
      isolation(taskId: string): 'isolated' | 'shared' | 'unavailable'
      connect(taskId: string): Promise<DesktopDriver>
    },
  ) {}
  private allowed(botId?: string, taskId?: string) {
    if (botId !== undefined) return this.bots?.enabled(botId) === true
    if (taskId !== undefined) return this.sessionDesktops?.available(taskId) === true
    return this.enabled()
  }
  async releaseAgentSession(taskId?: string) {
    const device = this.session?.deviceId
    if (!device?.startsWith('agent:') || (taskId !== undefined && device !== 'agent:' + taskId))
      return false
    await this.stop()
    return true
  }
  status() {
    const session = this.session
    const isolatedSession = Boolean(session?.botId) || session?.isolation === 'isolated'
    const reserved = !isolatedSession && this.isLockedUseActive()
    return session && this.allowed(session.botId, session.taskId)
      ? {
          id: session.id,
          ...(session.botId ? { botId: session.botId } : {}),
          ...(session.taskId ? { taskId: session.taskId } : {}),
          ...(session.isolation ? { isolation: session.isolation } : {}),
          viewer: session.viewer,
          controlOwner: session.deviceId.startsWith('agent:')
            ? ('agent' as const)
            : ('human' as const),
          ...(!isolatedSession && this.agentWaitingForUnlock()
            ? { agentWaitingForUnlock: true }
            : {}),
          ...(reserved ? { lockedUseActive: true, locked: true, unlockSupported: false } : {}),
          control: !reserved && session.control,
          ...(session.locked
            ? {
                locked: true,
                unlockSupported: !reserved && process.platform === 'darwin',
              }
            : {}),
          ...(!reserved && session.locked && process.platform === 'darwin'
            ? { unlockUsername: userInfo().username }
            : {}),
          ...(session.unlock ? { unlocking: true } : {}),
          ...(session.capabilities ? { capabilities: session.capabilities } : {}),
          quality: session.quality,
          ...(session.displayId ? { displayId: session.displayId } : {}),
          ...(session.displays.length ? { displays: session.displays } : {}),
        }
      : null
  }
  private assert(session: Session, authorize: () => void) {
    authorize()
    if (this.disposed || !this.allowed(session.botId, session.taskId))
      throw new HttpError(403, 'Experimental remote desktop is disabled on this computer.')
    if (this.session !== session)
      throw new HttpError(410, 'Desktop session ended. Start a new session.')
  }
  private async refreshLockState(session: Session, authorize: () => void) {
    const isolatedSession = Boolean(session.botId) || session.isolation === 'isolated'
    const locked = !isolatedSession && ((await this.isLocked()) || this.isLockedUseActive())
    this.assert(session, authorize)
    if (locked !== session.locked) {
      session.locked = locked
      if (locked) {
        session.control = false
        session.frame = undefined
      }
      this.changed()
    }
    return locked
  }
  authorizeUnlock(id: string, deviceId: string, authorize: () => void) {
    const session = this.session
    if (!session || session.id !== id)
      throw new HttpError(410, 'Desktop session ended. Start a new session.')
    this.assert(session, authorize)
    if (session.botId) throw new HttpError(403, 'A Bot computer cannot unlock this host.')
    if (session.deviceId !== deviceId)
      throw new HttpError(403, 'This desktop session belongs to another device.')
    if (this.isLockedUseActive()) throw new HttpError(409, 'Locked computer use is active.')
    if (!session.locked && !session.unlock)
      throw new HttpError(409, 'The desktop is no longer locked.')
    return session
  }
  attachUnlock(id: string, deviceId: string, authorize: () => void, close: () => void) {
    const session = this.authorizeUnlock(id, deviceId, authorize)
    if (session.unlock) throw new HttpError(409, 'An unlock connection is already active.')
    session.unlock = close
    this.changed()
    return () => {
      if (session.unlock !== close) return
      session.unlock = undefined
      this.changed()
    }
  }
  authorizeStream(id: string, deviceId: string, authorize: () => void) {
    const session = this.session
    if (!session || session.id !== id)
      throw new HttpError(410, 'Desktop session ended. Start a new session.')
    this.assert(session, authorize)
    if (session.deviceId !== deviceId)
      throw new HttpError(403, 'This desktop session belongs to another device.')
    return session
  }
  attachStream(id: string, deviceId: string, authorize: () => void, close: () => void) {
    const session = this.authorizeStream(id, deviceId, authorize)
    session.stream?.()
    session.stream = close
    session.seen = Date.now()
    return () => {
      if (session.stream !== close) return
      session.stream = undefined
    }
  }
  touch(id: string, deviceId: string, authorize: () => void) {
    const session = this.authorizeStream(id, deviceId, authorize)
    session.seen = Date.now()
  }
  setQuality(id: string, deviceId: string, quality: RemoteDesktopQuality, authorize: () => void) {
    const session = this.authorizeStream(id, deviceId, authorize)
    session.quality = quality
    session.seen = Date.now()
    return this.status()
  }
  private async ensureDriver(session: Session, authorize: () => void): Promise<DesktopDriver> {
    if (session.driver) return session.driver
    const connect = () => {
      this.assert(session, authorize)
      if (session.botId) {
        if (!this.bots) throw new HttpError(409, 'Bot computer unavailable.')
        return this.bots.connect(session.botId)
      }
      if (session.taskId) {
        if (!this.sessionDesktops) throw new HttpError(409, 'Session desktop unavailable.')
        return this.sessionDesktops.connect(session.taskId)
      }
      return this.connect(this.command())
    }
    session.driver = this.closing.then(connect, connect)
    let driver: DesktopDriver
    try {
      driver = await session.driver
    } catch (error) {
      session.driver = undefined
      throw error
    }
    const tools = driver.tools
    session.capabilities = {
      clipboard: tools ? tools.has('clipboard_read') && tools.has('clipboard_write') : false,
      windows: tools ? tools.has('list_windows') && tools.has('bring_to_front') : false,
      apps: tools ? tools.has('list_apps') && tools.has('launch_app') : false,
      hotkey: tools ? tools.has('hotkey') : false,
      platform: session.botId ? 'linux' : process.platform,
    }
    if (!session.sessionPrepared && tools) {
      session.sessionPrepared = true
      // Human remote desktop wants instant pointer motion, not the 600ms+ animated agent glide.
      if (tools.has('start_session')) {
        await driver
          .call('start_session', {
            session: session.id,
            cursor_motion: { timing: 'fixed', glide_duration_ms: 0, dwell_after_click_ms: 0 },
          })
          .catch(() => {})
      }
      if (tools.has('set_agent_cursor_enabled')) {
        await driver
          .call('set_agent_cursor_enabled', { session: session.id, enabled: false })
          .catch(() => {})
      }
    }
    return driver
  }
  private async withSessionLock<T>(
    session: Session,
    authorize: () => void,
    waitIfBusy: boolean,
    fn: () => Promise<T>,
  ): Promise<T> {
    if (session.busy) {
      if (!waitIfBusy)
        throw new HttpError(409, 'Desktop is busy. Wait for the current frame or action.')
      await session.pending
      this.assert(session, authorize)
    }
    session.busy = true
    let finish = () => {}
    session.pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    try {
      return await fn()
    } finally {
      session.busy = false
      finish()
    }
  }
  private async dispatchInput(
    session: Session,
    driver: DesktopDriver,
    requestId: string,
    frameId: string,
    action: RemoteDesktopInput,
    authorize: () => void,
  ) {
    if (!session.control) throw new HttpError(403, 'Enable control before sending desktop input.')
    if (session.inputs.has(requestId))
      throw new HttpError(
        409,
        'This input was already attempted. Refresh the desktop before trying again.',
      )
    const frame = session.frame
    if (!frame || frame.value.id !== frameId || Date.now() - frame.time > 10000)
      throw new HttpError(409, 'Desktop image is stale. Refresh before sending input.')
    session.inputs.add(requestId)
    if (session.inputs.size > 4096)
      throw new HttpError(409, 'Start a new desktop session to continue.')
    const target = { kind: 'desktop', display_id: session.displayId ?? 'primary' }
    const args: Record<string, unknown> = { session: session.id, target }
    let tool: Tool
    if (action.type === 'click') {
      if (action.x >= frame.value.width || action.y >= frame.value.height)
        throw new HttpError(400, 'Click is outside the desktop image.')
      tool = 'click'
      Object.assign(args, {
        x: action.x,
        y: action.y,
        button: action.button,
        count: action.count,
        capture_id: frame.captureId,
        ...(action.modifiers?.length ? { modifier: action.modifiers } : {}),
      })
    } else if (action.type === 'move' || action.type === 'drag') {
      const points =
        action.type === 'drag'
          ? [
              [action.x, action.y],
              [action.toX, action.toY],
            ]
          : [[action.x, action.y]]
      if (points.some(([x, y]) => x >= frame.value.width || y >= frame.value.height))
        throw new HttpError(400, 'Pointer is outside the desktop image.')
      if (action.type === 'move') {
        tool = 'move_cursor'
        Object.assign(args, { x: action.x, y: action.y, delivery_mode: 'foreground' })
      } else {
        tool = 'drag'
        Object.assign(args, {
          from_x: action.x,
          from_y: action.y,
          to_x: action.toX,
          to_y: action.toY,
          duration_ms: action.durationMs ?? 200,
          ...(action.button ? { button: action.button } : {}),
          delivery_mode: 'foreground',
        })
      }
    } else if (action.type === 'key') {
      tool = 'press_key'
      args.key = action.key
      args.modifiers = action.modifiers ?? []
    } else if (action.type === 'hotkey') {
      if (driver.tools?.has('hotkey')) {
        tool = 'hotkey'
        args.keys = action.keys
      } else {
        tool = 'press_key'
        args.key = action.keys[action.keys.length - 1]
        args.modifiers = action.keys.slice(0, -1)
      }
    } else if (action.type === 'text') {
      tool = 'type_text'
      args.text = action.text
    } else {
      tool = 'scroll'
      args.direction = action.direction
      args.amount = action.amount
      args.x = action.x ?? frame.value.width / 2
      args.y = action.y ?? frame.value.height / 2
      if (Number(args.x) >= frame.value.width || Number(args.y) >= frame.value.height)
        throw new HttpError(400, 'Scroll is outside the desktop image.')
      // Two-axis scroll (#77): when both deltaX and deltaY are supplied, issue secondary axis too.
      if (
        action.deltaX !== undefined &&
        action.deltaY !== undefined &&
        Math.abs(action.deltaX) >= 1 &&
        Math.abs(action.deltaY) >= 1
      ) {
        const secondaryDirection =
          action.direction === 'up' || action.direction === 'down'
            ? action.deltaX > 0
              ? 'right'
              : 'left'
            : action.deltaY > 0
              ? 'down'
              : 'up'
        const secondaryAmount = Math.min(
          20,
          Math.max(
            1,
            Math.round(
              Math.abs(
                action.direction === 'up' || action.direction === 'down'
                  ? action.deltaX
                  : action.deltaY,
              ) / 40,
            ),
          ),
        )
        session.frame = undefined
        this.assert(session, authorize)
        await this.call(driver, tool, args)
        this.assert(session, authorize)
        await this.call(driver, 'scroll', {
          session: session.id,
          direction: secondaryDirection,
          amount: secondaryAmount,
          x: args.x,
          y: args.y,
        })
        this.assert(session, authorize)
        return
      }
    }
    session.frame = undefined
    this.assert(session, authorize)
    await this.call(driver, tool, args)
    this.assert(session, authorize)
  }
  private async captureFrame(
    session: Session,
    driver: DesktopDriver,
    authorize: () => void,
    options: StreamFrameOptions = {},
  ): Promise<
    | { locked: true }
    | { locked: false; unchanged: true; frame: StoredFrame }
    | { locked: false; unchanged: false; frame: StoredFrame; encoded: EncodedDesktopFrame }
  > {
    const quality = options.quality ?? session.quality
    const format = options.format ?? 'jpeg'
    const enc = resolveEncoding(quality, options.transportMs, options.detail)
    const result = await this.call(driver, 'get_desktop_state', {
      session: session.id,
      max_image_dimension: enc.maxDimension,
      ...(session.displayId ? { display_id: session.displayId } : {}),
    })
    this.assert(session, authorize)
    const image = result.content.find(
      (part) => part.type === 'image' && part.mimeType === 'image/png',
    )
    if (!image || image.type !== 'image' || image.data.length > 24 * 1024 * 1024)
      throw new Error(
        'Cua Driver returned no usable desktop screenshot. Check host permissions and driver version.',
      )
    const capture = decode(captureSchema, result.structuredContent)
    const rawDisplays =
      result.structuredContent &&
      typeof result.structuredContent === 'object' &&
      'displays' in result.structuredContent &&
      Array.isArray((result.structuredContent as { displays?: unknown }).displays)
        ? ((result.structuredContent as { displays: unknown[] }).displays as Array<
            Record<string, unknown>
          >)
        : undefined
    if (rawDisplays?.length) {
      const parsed: RemoteDesktopDisplay[] = []
      for (const item of rawDisplays) {
        if (!item || typeof item !== 'object') continue
        const id = String(item.id ?? item.display_id ?? '').trim()
        if (!id) continue
        parsed.push({
          id: id.slice(0, 120),
          name: String(item.name ?? `Display ${parsed.length + 1}`).slice(0, 200),
          width: Math.max(1, Math.round(Number(item.width) || 1)),
          height: Math.max(1, Math.round(Number(item.height) || 1)),
          primary: item.primary === true || parsed.length === 0,
        })
      }
      if (parsed.length) session.displays = parsed
    }
    const source = Buffer.from(image.data, 'base64')
    const pngHash = createHash('sha256').update(source).digest('hex')
    const encodeKey = `${format}:${enc.maxDimension}:${format === 'webp' ? enc.webpQuality : enc.jpegQuality}`
    if (
      session.frame &&
      session.frame.pngHash === pngHash &&
      session.frame.encodeKey === encodeKey
    ) {
      if (await this.refreshLockState(session, authorize)) return { locked: true }
      session.frame.captureId = capture.capture_id
      session.frame.time = Date.now()
      session.unlock?.()
      return { locked: false, unchanged: true, frame: session.frame }
    }
    const encodeStart = performance.now()
    const pipeline = sharp(source, { limitInputPixels: 4096 * 4096 })
    const metadata = await pipeline.metadata()
    if (!metadata.width || !metadata.height)
      throw new Error('Desktop screenshot dimensions are unavailable.')
    const mimeType = format === 'webp' ? ('image/webp' as const) : ('image/jpeg' as const)
    const binary =
      format === 'webp'
        ? await pipeline.webp({ quality: enc.webpQuality, effort: 2 }).toBuffer()
        : await pipeline.jpeg({ quality: enc.jpegQuality }).toBuffer()
    const encodeMs = performance.now() - encodeStart
    // A lock while capture was in flight must also discard the image and pending control.
    if (await this.refreshLockState(session, authorize)) return { locked: true }
    const id = randomUUID()
    const value: RemoteDesktopFrame = {
      id,
      image: `data:${mimeType};base64,${binary.toString('base64')}`,
      width: metadata.width,
      height: metadata.height,
    }
    if (!session.displays.length) {
      session.displays = [
        {
          id: session.displayId ?? 'primary',
          name: 'Primary display',
          width: metadata.width,
          height: metadata.height,
          primary: true,
        },
      ]
    }
    const stored: StoredFrame = {
      value,
      captureId: capture.capture_id,
      pngHash,
      encodeKey,
      binary,
      mimeType,
      time: Date.now(),
    }
    session.frame = stored
    // WindowServer may report unlocked before capture is available. Keep the
    // authenticated OS screen alive until its replacement is actually ready.
    session.unlock?.()
    return {
      locked: false,
      unchanged: false,
      frame: stored,
      encoded: {
        id,
        width: metadata.width,
        height: metadata.height,
        mimeType,
        data: binary,
        detail: enc.detail,
        encodeMs,
        maxDimension: enc.maxDimension,
      },
    }
  }

  /** Stream capture used by /ws/remote-desktop/stream. Returns null when unchanged and skipIfUnchanged is set. */
  async streamFrame(
    id: string,
    deviceId: string,
    authorize: () => void,
    options: StreamFrameOptions,
  ): Promise<
    | { kind: 'locked'; session: ReturnType<RemoteDesktop['status']> }
    | { kind: 'unchanged'; frameId: string }
    | { kind: 'frame'; session: ReturnType<RemoteDesktop['status']>; frame: EncodedDesktopFrame }
  > {
    const session = this.authorizeStream(id, deviceId, authorize)
    session.seen = Date.now()
    return this.withSessionLock(session, authorize, true, async () => {
      if (await this.refreshLockState(session, authorize))
        return { kind: 'locked' as const, session: this.status() }
      const driver = await this.ensureDriver(session, authorize)
      if (await this.refreshLockState(session, authorize))
        return { kind: 'locked' as const, session: this.status() }
      this.assert(session, authorize)
      const captured = await this.captureFrame(session, driver, authorize, {
        ...options,
        format: options.format ?? 'webp',
      })
      if (captured.locked) return { kind: 'locked' as const, session: this.status() }
      if (captured.unchanged && options.skipIfUnchanged)
        return { kind: 'unchanged' as const, frameId: captured.frame.value.id }
      if (captured.unchanged) {
        return {
          kind: 'frame' as const,
          session: this.status(),
          frame: {
            id: captured.frame.value.id,
            width: captured.frame.value.width,
            height: captured.frame.value.height,
            mimeType: captured.frame.mimeType,
            data: captured.frame.binary,
            detail: Boolean(options.detail),
            encodeMs: 0,
            maxDimension: Math.max(captured.frame.value.width, captured.frame.value.height),
          },
        }
      }
      return {
        kind: 'frame' as const,
        session: this.status(),
        frame: captured.encoded,
      }
    })
  }

  /** Execute one control, input, clipboard, window, or app command over a live stream. */
  async streamCommand(
    id: string,
    deviceId: string,
    authorize: () => void,
    command:
      | { type: 'control'; enabled: boolean }
      | { type: 'input'; requestId: string; frameId: string; input: RemoteDesktopInput }
      | { type: 'clipboard-read' }
      | { type: 'clipboard-write'; text: string }
      | { type: 'windows' }
      | { type: 'focus-window'; pid: number; windowId?: number }
      | { type: 'apps' }
      | { type: 'launch-app'; name?: string; bundleId?: string; launchPath?: string },
  ) {
    const session = this.authorizeStream(id, deviceId, authorize)
    session.seen = Date.now()
    return this.withSessionLock(session, authorize, true, async () => {
      if (await this.refreshLockState(session, authorize))
        return { locked: true as const, session: this.status() }
      const driver = await this.ensureDriver(session, authorize)
      this.assert(session, authorize)
      if (command.type === 'control') {
        driver.setHumanControl?.(command.enabled)
        session.control = command.enabled
        this.changed()
        return { locked: false as const, session: this.status() }
      }
      if (command.type === 'input') {
        await this.dispatchInput(
          session,
          driver,
          command.requestId,
          command.frameId,
          command.input,
          authorize,
        )
        return { locked: false as const, session: this.status() }
      }
      if (command.type === 'clipboard-read') {
        const raw = await this.call(driver, 'clipboard_read', {
          session: session.id,
          include_text: true,
        })
        return {
          locked: false as const,
          session: this.status(),
          clipboard: parseClipboardPayload(extractStructuredOrText(raw)),
        }
      }
      if (command.type === 'clipboard-write') {
        if (!session.control)
          throw new HttpError(403, 'Enable control before writing to the host clipboard.')
        await this.call(driver, 'clipboard_write', { session: session.id, text: command.text })
        return { locked: false as const, session: this.status() }
      }
      if (command.type === 'windows') {
        const raw = await this.call(driver, 'list_windows', {
          session: session.id,
          on_screen_only: true,
        })
        return {
          locked: false as const,
          session: this.status(),
          windows: parseWindowsPayload(extractStructuredOrText(raw)),
        }
      }
      if (command.type === 'focus-window') {
        if (!session.control)
          throw new HttpError(403, 'Enable control before switching host windows.')
        await this.call(driver, 'bring_to_front', {
          session: session.id,
          pid: command.pid,
          ...(command.windowId !== undefined ? { window_id: command.windowId } : {}),
        })
        session.frame = undefined
        return { locked: false as const, session: this.status() }
      }
      if (command.type === 'apps') {
        const raw = await this.call(driver, 'list_apps', { session: session.id })
        return {
          locked: false as const,
          session: this.status(),
          apps: parseAppsPayload(extractStructuredOrText(raw)),
        }
      }
      if (!session.control)
        throw new HttpError(403, 'Enable control before launching apps on the host.')
      if (!command.name && !command.bundleId && !command.launchPath)
        throw new HttpError(400, 'Specify an application name, bundle ID, or launch path.')
      await this.call(driver, 'launch_app', {
        session: session.id,
        ...(command.launchPath ? { launch_path: command.launchPath } : {}),
        ...(command.bundleId ? { bundle_id: command.bundleId } : {}),
        ...(command.name ? { name: command.name } : {}),
      })
      session.frame = undefined
      return { locked: false as const, session: this.status() }
    })
  }

  async request(
    input: RemoteDesktopRequest,
    deviceId: string,
    viewer: string,
    authorize: () => void,
  ) {
    authorize()
    if (input.action === 'stop') {
      if (this.session?.id === input.id) {
        await this.stop()
      }
      return { session: null }
    }
    const start =
      input.action === 'start' || input.action === 'start-bot' || input.action === 'start-session'
    const botId = input.action === 'start-bot' ? input.botId : undefined
    const taskId = input.action === 'start-session' ? input.taskId : undefined
    if (botId && deviceId.startsWith('agent:'))
      throw new HttpError(403, 'Only paired human clients can view a Bot computer.')
    if (taskId && deviceId.startsWith('agent:') && deviceId !== `agent:${taskId}`)
      throw new HttpError(403, 'An agent can only access its own thread desktop.')
    if (
      !this.allowed(start ? botId : this.session?.botId, start ? taskId : this.session?.taskId) ||
      this.disposed
    )
      throw new HttpError(403, 'Experimental remote desktop is disabled on this computer.')
    if (start && !this.session) {
      // Reserve synchronously before connecting. Concurrent starts cannot create two drivers.
      const session: Session = {
        id: input.id,
        botId,
        taskId,
        ...(taskId && this.sessionDesktops
          ? { isolation: this.sessionDesktops.isolation(taskId) }
          : {}),
        deviceId,
        viewer,
        control: false,
        locked: false,
        seen: Date.now(),
        quality: input.quality ?? 'auto',
        displayId: input.displayId,
        displays: [],
        sessionPrepared: false,
        busy: false,
        pending: Promise.resolve(),
        inputs: new Set(),
      }
      this.session = session
      this.changed()
    }
    const session = this.session
    if (
      !session ||
      session.id !== input.id ||
      (start && (botId !== session.botId || taskId !== session.taskId))
    )
      throw new HttpError(409, 'Another desktop session is active, or this session has ended.')
    if (session.deviceId !== deviceId)
      throw new HttpError(403, 'This desktop session belongs to another device.')
    this.assert(session, authorize)
    session.seen = Date.now()
    if ('quality' in input && input.quality) session.quality = input.quality
    if ('displayId' in input && input.displayId && input.displayId !== session.displayId) {
      session.displayId = input.displayId
      session.frame = undefined
    }
    let failedStart = false
    try {
      return await this.withSessionLock(session, authorize, false, async () => {
        if (await this.refreshLockState(session, authorize)) return { session: this.status() }
        const driver = await this.ensureDriver(session, authorize)
        if (await this.refreshLockState(session, authorize)) return { session: this.status() }
        this.assert(session, authorize)
        if (input.action === 'control') {
          driver.setHumanControl?.(input.enabled)
          session.control = input.enabled
          this.changed()
          return { session: this.status() }
        }
        if (input.action === 'clipboard-read') {
          const raw = await this.call(driver, 'clipboard_read', {
            session: session.id,
            include_text: true,
          })
          const clipboard = parseClipboardPayload(extractStructuredOrText(raw))
          return {
            session: this.status(),
            clipboardText: clipboard.text,
            clipboardTypes: clipboard.types,
          }
        }
        if (input.action === 'clipboard-write') {
          if (!session.control)
            throw new HttpError(403, 'Enable control before writing to the host clipboard.')
          await this.call(driver, 'clipboard_write', { session: session.id, text: input.text })
          return { session: this.status() }
        }
        if (input.action === 'windows') {
          const raw = await this.call(driver, 'list_windows', {
            session: session.id,
            on_screen_only: true,
          })
          return {
            session: this.status(),
            windows: parseWindowsPayload(extractStructuredOrText(raw)),
          }
        }
        if (input.action === 'apps') {
          const raw = await this.call(driver, 'list_apps', { session: session.id })
          return { session: this.status(), apps: parseAppsPayload(extractStructuredOrText(raw)) }
        }
        if (input.action === 'focus-window') {
          if (!session.control)
            throw new HttpError(403, 'Enable control before switching host windows.')
          await this.call(driver, 'bring_to_front', {
            session: session.id,
            pid: input.pid,
            ...(input.windowId !== undefined ? { window_id: input.windowId } : {}),
          })
          session.frame = undefined
        } else if (input.action === 'launch-app') {
          if (!session.control)
            throw new HttpError(403, 'Enable control before launching apps on the host.')
          if (!input.name && !input.bundleId && !input.launchPath)
            throw new HttpError(400, 'Specify an application name, bundle ID, or launch path.')
          await this.call(driver, 'launch_app', {
            session: session.id,
            ...(input.launchPath ? { launch_path: input.launchPath } : {}),
            ...(input.bundleId ? { bundle_id: input.bundleId } : {}),
            ...(input.name ? { name: input.name } : {}),
          })
          session.frame = undefined
        } else if (input.action === 'input') {
          await this.dispatchInput(
            session,
            driver,
            input.requestId,
            input.frameId,
            input.input,
            authorize,
          )
        }
        const captured = await this.captureFrame(session, driver, authorize, {
          quality: 'quality' in input ? input.quality : undefined,
          format: 'format' in input ? input.format : 'jpeg',
        })
        if (captured.locked) return { session: this.status() }
        if (
          input.action === 'frame' &&
          captured.unchanged &&
          input.knownFrameId &&
          input.knownFrameId === captured.frame.value.id
        )
          return { session: this.status(), unchanged: true }
        if (captured.unchanged) {
          const fresh: RemoteDesktopFrame = { ...captured.frame.value, id: randomUUID() }
          captured.frame.value = fresh
          return { session: this.status(), frame: fresh }
        }
        return { session: this.status(), frame: captured.frame.value }
      })
    } catch (error) {
      failedStart = start
      throw error
    } finally {
      if (failedStart && this.session === session) await this.stop()
    }
  }
  private async call(driver: DesktopDriver, name: Tool, args: Record<string, unknown>) {
    const result = await driver.call(name, args)
    if (result.isError)
      throw new Error(
        result.content
          .filter((part) => part.type === 'text')
          .map((part) => part.text)
          .join('\n')
          .slice(0, 2000) || 'Desktop action failed. Refresh before retrying.',
      )
    return result
  }
  async stop() {
    const session = this.session
    if (!session) return this.closing
    this.session = undefined
    session.unlock?.()
    session.stream?.()
    this.changed()
    this.closing = (async () => {
      let driver: DesktopDriver
      try {
        if (!session.driver) return
        driver = await session.driver
      } catch {
        return
      } // The request that started the driver reports connection failures.
      await session.pending
      try {
        await this.call(driver, 'end_session', { session: session.id })
      } finally {
        await driver.close()
      }
    })()
    return this.closing
  }
  async dispose() {
    this.disposed = true
    clearInterval(this.expiry)
    await this.stop()
  }
}
