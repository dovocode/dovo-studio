import { execFile } from 'node:child_process'
import { win32 } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export type WindowAction = 'left' | 'right' | 'maximize' | 'restore' | 'next-display'

export type WindowManagementErrorCode =
  | 'unsupported'
  | 'permission-denied'
  | 'stale'
  | 'no-saved-geometry'
  | 'failed'

export class WindowManagementError extends Error {
  readonly code: WindowManagementErrorCode

  constructor(code: WindowManagementErrorCode, message: string) {
    super(message)
    this.name = 'WindowManagementError'
    this.code = code
  }
}

interface Rect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

interface FrameExtents {
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
}

interface DisplayArea {
  readonly id: string
  readonly workArea: Rect
  readonly primary: boolean
}

interface WindowSnapshot {
  readonly bounds: Rect
  readonly isMaximized: boolean
  readonly isFullscreen: boolean
  readonly displays: readonly DisplayArea[]
  readonly frameExtents?: FrameExtents
}

type ApplyCommand =
  | { readonly kind: 'bounds'; readonly bounds: Rect; readonly unmaximizeFirst: boolean }
  | { readonly kind: 'maximize'; readonly bounds: Rect; readonly moveFirst: boolean }
  | { readonly kind: 'unmaximize' }

interface SavedGeometryEntry {
  readonly original: { readonly bounds: Rect; readonly maximized: boolean }
  readonly lastApplied: { readonly bounds: Rect; readonly maximized: boolean }
}

export type LinuxWindowBackend = 'x11' | 'hyprland' | 'sway' | 'kwin'

interface LinuxWindowIdentity {
  readonly v: 1
  readonly platform: 'linux'
  readonly wid: string
  readonly pid: number | null
  readonly wmClass: string
  readonly backend?: LinuxWindowBackend
}

interface DarwinWindowIdentity {
  readonly v: 1
  readonly platform: 'darwin'
  readonly pid: number
  readonly bundleId: string
  readonly launchTimeMs: number
  readonly windowNumber: number
}

interface Win32WindowIdentity {
  readonly v: 1
  readonly platform: 'win32'
  readonly hwnd: string
  readonly pid: number
  readonly startTicks: string
  readonly className: string
}

type WindowIdentity = LinuxWindowIdentity | DarwinWindowIdentity | Win32WindowIdentity

const WINDOW_ACTIONS = new Set<WindowAction>([
  'left',
  'right',
  'maximize',
  'restore',
  'next-display',
])
const TOKEN_PREFIX = 'dovo-win:v1:'
const MAX_TOKEN_LENGTH = 2048
const MAX_SAVED_GEOMETRIES = 200
const BOUNDS_MATCH_TOLERANCE = 24
const X11_TIMEOUT_MS = 5000
const DARWIN_TIMEOUT_MS = 6000
const WIN32_TIMEOUT_MS = 10000
const ZERO_EXTENTS: FrameExtents = { left: 0, right: 0, top: 0, bottom: 0 }

const NON_MANAGEABLE_X11_TYPES = new Set([
  '_NET_WM_WINDOW_TYPE_DESKTOP',
  '_NET_WM_WINDOW_TYPE_DOCK',
  '_NET_WM_WINDOW_TYPE_SPLASH',
  '_NET_WM_WINDOW_TYPE_NOTIFICATION',
  '_NET_WM_WINDOW_TYPE_TOOLTIP',
  '_NET_WM_WINDOW_TYPE_MENU',
  '_NET_WM_WINDOW_TYPE_POPUP_MENU',
  '_NET_WM_WINDOW_TYPE_DROPDOWN_MENU',
  '_NET_WM_WINDOW_TYPE_COMBO',
  '_NET_WM_WINDOW_TYPE_DND',
])

const savedGeometries = new Map<string, SavedGeometryEntry>()

function rememberGeometry(key: string, entry: SavedGeometryEntry) {
  savedGeometries.delete(key)
  savedGeometries.set(key, entry)
  if (savedGeometries.size > MAX_SAVED_GEOMETRIES) {
    const oldest = savedGeometries.keys().next().value
    if (oldest !== undefined) savedGeometries.delete(oldest)
  }
}

function isPositiveSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function isNonNegativeSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function normalizeHexHandle(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const match = /^0x([0-9a-f]{1,16})$/i.exec(raw.trim())
  if (!match) return null
  const parsed = BigInt('0x' + match[1])
  if (parsed <= 0n) return null
  return '0x' + parsed.toString(16)
}

function encodeWindowIdentity(identity: WindowIdentity): string {
  return TOKEN_PREFIX + Buffer.from(JSON.stringify(identity), 'utf8').toString('base64url')
}

export function decodeWindowIdentity(token: string): WindowIdentity | null {
  if (
    typeof token !== 'string' ||
    !token.startsWith(TOKEN_PREFIX) ||
    token.length > MAX_TOKEN_LENGTH
  )
    return null
  const encoded = token.slice(TOKEN_PREFIX.length)
  if (!encoded || !/^[A-Za-z0-9_-]+$/.test(encoded)) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const raw = parsed as Record<string, unknown>
  if (raw.v !== 1) return null

  if (raw.platform === 'linux') {
    const backend =
      raw.backend === undefined
        ? undefined
        : raw.backend === 'x11' ||
            raw.backend === 'hyprland' ||
            raw.backend === 'sway' ||
            raw.backend === 'kwin'
          ? raw.backend
          : null
    if (backend === null) return null
    const wid =
      backend && backend !== 'x11'
        ? typeof raw.wid === 'string' && raw.wid.trim().length > 0 && raw.wid.length <= 128
          ? raw.wid.trim()
          : null
        : normalizeHexHandle(raw.wid)
    const pid = raw.pid === null ? null : isPositiveSafeInt(raw.pid) ? raw.pid : undefined
    if (!wid || pid === undefined || typeof raw.wmClass !== 'string' || raw.wmClass.length > 512)
      return null
    return backend
      ? { v: 1, platform: 'linux', wid, pid, wmClass: raw.wmClass, backend }
      : { v: 1, platform: 'linux', wid, pid, wmClass: raw.wmClass }
  }

  if (raw.platform === 'darwin') {
    if (
      !isPositiveSafeInt(raw.pid) ||
      typeof raw.bundleId !== 'string' ||
      raw.bundleId.length > 256 ||
      !isNonNegativeSafeInt(raw.launchTimeMs) ||
      !isPositiveSafeInt(raw.windowNumber)
    )
      return null
    return {
      v: 1,
      platform: 'darwin',
      pid: raw.pid,
      bundleId: raw.bundleId,
      launchTimeMs: raw.launchTimeMs,
      windowNumber: raw.windowNumber,
    }
  }

  if (raw.platform === 'win32') {
    const hwnd = normalizeHexHandle(raw.hwnd)
    if (
      !hwnd ||
      !isPositiveSafeInt(raw.pid) ||
      typeof raw.startTicks !== 'string' ||
      !/^\d{0,24}$/.test(raw.startTicks) ||
      typeof raw.className !== 'string' ||
      raw.className.length > 256
    )
      return null
    return {
      v: 1,
      platform: 'win32',
      hwnd,
      pid: raw.pid,
      startTicks: raw.startTicks,
      className: raw.className,
    }
  }

  return null
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function intersectionArea(a: Rect, b: Rect): number {
  const x = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  const y = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  return x * y
}

function intersectRect(a: Rect, b: Rect): Rect | null {
  const left = Math.max(a.x, b.x)
  const top = Math.max(a.y, b.y)
  const right = Math.min(a.x + a.width, b.x + b.width)
  const bottom = Math.min(a.y + a.height, b.y + b.height)
  if (right <= left || bottom <= top) return null
  return { x: left, y: top, width: right - left, height: bottom - top }
}

function boundsRoughlyMatch(a: Rect, b: Rect, tolerance = BOUNDS_MATCH_TOLERANCE): boolean {
  return (
    Math.abs(a.x - b.x) <= tolerance &&
    Math.abs(a.y - b.y) <= tolerance &&
    Math.abs(a.width - b.width) <= tolerance &&
    Math.abs(a.height - b.height) <= tolerance
  )
}

function sortDisplays(displays: readonly DisplayArea[]): DisplayArea[] {
  return [...displays].sort(
    (a, b) =>
      a.workArea.x - b.workArea.x || a.workArea.y - b.workArea.y || a.id.localeCompare(b.id),
  )
}

function findWindowDisplayIndex(bounds: Rect, displays: readonly DisplayArea[]): number {
  let bestIndex = -1
  let bestArea = 0
  for (let i = 0; i < displays.length; i++) {
    const area = intersectionArea(bounds, displays[i].workArea)
    if (area > bestArea) {
      bestArea = area
      bestIndex = i
    }
  }
  if (bestIndex >= 0) return bestIndex

  const cx = bounds.x + bounds.width / 2
  const cy = bounds.y + bounds.height / 2
  let closestIndex = 0
  let closestDist = Number.POSITIVE_INFINITY
  for (let i = 0; i < displays.length; i++) {
    const wa = displays[i].workArea
    const dx = cx - (wa.x + wa.width / 2)
    const dy = cy - (wa.y + wa.height / 2)
    const dist = dx * dx + dy * dy
    if (dist < closestDist) {
      closestDist = dist
      closestIndex = i
    }
  }
  return closestIndex
}

function mapRectToDisplay(rect: Rect, from: Rect, to: Rect): Rect {
  const width = Math.max(1, Math.min(rect.width, to.width))
  const height = Math.max(1, Math.min(rect.height, to.height))
  const availFromW = Math.max(0, from.width - rect.width)
  const availFromH = Math.max(0, from.height - rect.height)
  const availToW = Math.max(0, to.width - width)
  const availToH = Math.max(0, to.height - height)
  const rx = availFromW > 0 ? clamp((rect.x - from.x) / availFromW, 0, 1) : 0.5
  const ry = availFromH > 0 ? clamp((rect.y - from.y) / availFromH, 0, 1) : 0.5
  return {
    x: Math.round(to.x + rx * availToW),
    y: Math.round(to.y + ry * availToH),
    width: Math.round(width),
    height: Math.round(height),
  }
}

interface PlannedWindowChange {
  readonly command: ApplyCommand
  readonly nextSaved: SavedGeometryEntry | null
}

function planWindowChange(
  action: WindowAction,
  snapshot: WindowSnapshot,
  saved: SavedGeometryEntry | undefined,
): PlannedWindowChange {
  if (snapshot.isFullscreen) {
    throw new WindowManagementError(
      'unsupported',
      'Exit full-screen mode before moving or resizing this window.',
    )
  }

  if (action === 'restore') {
    if (saved) {
      if (saved.original.maximized) {
        return {
          command: { kind: 'maximize', bounds: saved.original.bounds, moveFirst: true },
          nextSaved: null,
        }
      }
      return {
        command: {
          kind: 'bounds',
          bounds: saved.original.bounds,
          unmaximizeFirst: snapshot.isMaximized,
        },
        nextSaved: null,
      }
    }
    if (snapshot.isMaximized) {
      return { command: { kind: 'unmaximize' }, nextSaved: null }
    }
    throw new WindowManagementError(
      'no-saved-geometry',
      'No previous window geometry is saved to restore.',
    )
  }

  if (snapshot.displays.length === 0) {
    throw new WindowManagementError('unsupported', 'No active display geometry is available.')
  }

  const ordered = sortDisplays(snapshot.displays)
  const currentIndex = findWindowDisplayIndex(snapshot.bounds, ordered)
  const currentDisplay = ordered[currentIndex]
  const wa = currentDisplay.workArea

  // Keep the original pre-management geometry across chained snaps unless the user moved the window manually.
  const keepOriginal =
    saved &&
    (saved.lastApplied.maximized
      ? snapshot.isMaximized || boundsRoughlyMatch(snapshot.bounds, saved.lastApplied.bounds)
      : !snapshot.isMaximized && boundsRoughlyMatch(snapshot.bounds, saved.lastApplied.bounds))
  const original = keepOriginal
    ? saved.original
    : { bounds: snapshot.bounds, maximized: snapshot.isMaximized }

  if (action === 'left') {
    const bounds: Rect = {
      x: wa.x,
      y: wa.y,
      width: Math.max(1, Math.floor(wa.width / 2)),
      height: Math.max(1, wa.height),
    }
    return {
      command: { kind: 'bounds', bounds, unmaximizeFirst: snapshot.isMaximized },
      nextSaved: { original, lastApplied: { bounds, maximized: false } },
    }
  }

  if (action === 'right') {
    const leftWidth = Math.floor(wa.width / 2)
    const bounds: Rect = {
      x: wa.x + leftWidth,
      y: wa.y,
      width: Math.max(1, wa.width - leftWidth),
      height: Math.max(1, wa.height),
    }
    return {
      command: { kind: 'bounds', bounds, unmaximizeFirst: snapshot.isMaximized },
      nextSaved: { original, lastApplied: { bounds, maximized: false } },
    }
  }

  if (action === 'maximize') {
    const bounds: Rect = {
      x: wa.x,
      y: wa.y,
      width: Math.max(1, wa.width),
      height: Math.max(1, wa.height),
    }
    return {
      command: { kind: 'maximize', bounds, moveFirst: false },
      nextSaved: { original, lastApplied: { bounds, maximized: true } },
    }
  }

  // action === 'next-display'
  if (ordered.length < 2) {
    throw new WindowManagementError('unsupported', 'No other display is available.')
  }
  const nextDisplay = ordered[(currentIndex + 1) % ordered.length]
  const fillsCurrent =
    snapshot.isMaximized || boundsRoughlyMatch(snapshot.bounds, currentDisplay.workArea, 8)
  if (snapshot.isMaximized) {
    return {
      command: { kind: 'maximize', bounds: nextDisplay.workArea, moveFirst: true },
      nextSaved: { original, lastApplied: { bounds: nextDisplay.workArea, maximized: true } },
    }
  }
  const bounds = fillsCurrent
    ? nextDisplay.workArea
    : mapRectToDisplay(snapshot.bounds, currentDisplay.workArea, nextDisplay.workArea)
  return {
    command: { kind: 'bounds', bounds, unmaximizeFirst: false },
    nextSaved: { original, lastApplied: { bounds, maximized: fillsCurrent } },
  }
}

function isErrnoCode(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === code
  )
}

function parseJsonResponse(stdout: string): Record<string, unknown> {
  const cleaned = stdout.replace(/^\uFEFF/, '').trim()
  let parsed: unknown
  try {
    parsed = JSON.parse(cleaned)
  } catch {
    throw new WindowManagementError(
      'failed',
      'Received an invalid response from the OS window API.',
    )
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new WindowManagementError(
      'failed',
      'Received an invalid response from the OS window API.',
    )
  }
  return parsed as Record<string, unknown>
}

function parseRect(value: unknown): Rect | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const r = value as Record<string, unknown>
  if (
    !isFiniteNumber(r.x) ||
    !isFiniteNumber(r.y) ||
    !isFiniteNumber(r.width) ||
    !isFiniteNumber(r.height) ||
    r.width <= 0 ||
    r.height <= 0
  )
    return null
  return {
    x: Math.round(r.x),
    y: Math.round(r.y),
    width: Math.round(r.width),
    height: Math.round(r.height),
  }
}

function parseDisplays(value: unknown): DisplayArea[] {
  if (!Array.isArray(value)) return []
  const displays: DisplayArea[] = []
  for (let i = 0; i < value.length; i++) {
    const item = value[i]
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const d = item as Record<string, unknown>
    const workArea = parseRect(d.workArea)
    if (!workArea) continue
    displays.push({
      id: typeof d.id === 'string' && d.id ? d.id : String(i),
      workArea,
      primary: Boolean(d.primary),
    })
  }
  return displays
}

function throwScriptError(response: Record<string, unknown>): never {
  const code = response.code
  const message =
    typeof response.message === 'string' && response.message.trim()
      ? response.message.trim()
      : 'Could not manage the target window.'
  if (
    code === 'unsupported' ||
    code === 'permission-denied' ||
    code === 'stale' ||
    code === 'no-saved-geometry'
  ) {
    throw new WindowManagementError(code, message)
  }
  throw new WindowManagementError('failed', message)
}

// --- Linux Wayland & X11 drivers ---

export function detectLinuxWaylandBackend(
  env: NodeJS.ProcessEnv = process.env,
): Exclude<LinuxWindowBackend, 'x11'> | null {
  if (env.HYPRLAND_INSTANCE_SIGNATURE) return 'hyprland'
  if (env.SWAYSOCK) return 'sway'
  const desktop = `${env.XDG_CURRENT_DESKTOP ?? ''} ${env.DESKTOP_SESSION ?? ''}`.toLowerCase()
  if (env.KDE_FULL_SESSION === 'true' || /\bkde\b|\bplasma\b/.test(desktop)) return 'kwin'
  return null
}

function isWaylandSession(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(
    env.WAYLAND_DISPLAY || (env.XDG_SESSION_TYPE?.toLowerCase() === 'wayland' && !env.DISPLAY),
  )
}

function assertLinuxX11Supported() {
  if (isWaylandSession()) {
    const waylandBackend = detectLinuxWaylandBackend()
    if (waylandBackend) return
    throw new WindowManagementError(
      'unsupported',
      'Window management is not supported on this Wayland compositor. Supported Linux sessions: X11, Hyprland, Sway, and KDE KWin.',
    )
  }
  if (!process.env.DISPLAY) {
    throw new WindowManagementError('unsupported', 'No X11 display is available.')
  }
}

export function parseHyprlandActiveWindow(rawJson: string): {
  address: string
  pid: number | null
  wmClass: string
  bounds: Rect
  isMaximized: boolean
  isFullscreen: boolean
  floating: boolean
} | null {
  try {
    const data = JSON.parse(rawJson) as Record<string, unknown>
    if (!data || typeof data !== 'object' || typeof data.address !== 'string' || !data.address) {
      return null
    }
    const at = Array.isArray(data.at) ? data.at : [0, 0]
    const size = Array.isArray(data.size) ? data.size : [0, 0]
    const width = Number(size[0])
    const height = Number(size[1])
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      return null
    }
    return {
      address: data.address,
      pid: typeof data.pid === 'number' && data.pid > 0 ? data.pid : null,
      wmClass: typeof data.class === 'string' ? data.class : '',
      bounds: { x: Number(at[0]) || 0, y: Number(at[1]) || 0, width, height },
      isMaximized: data.fullscreen === 1,
      isFullscreen: data.fullscreen === 2 || data.fullscreen === true,
      floating: data.floating === true,
    }
  } catch {
    return null
  }
}

export function parseHyprlandMonitors(rawJson: string): DisplayArea[] {
  try {
    const list = JSON.parse(rawJson) as unknown
    if (!Array.isArray(list)) return []
    return list
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((mon, idx) => {
        const reserved = Array.isArray(mon.reserved) ? mon.reserved.map(Number) : [0, 0, 0, 0]
        const [left = 0, top = 0, right = 0, bottom = 0] = reserved
        const x = Number(mon.x) || 0
        const y = Number(mon.y) || 0
        const width = Math.max(1, (Number(mon.width) || 1920) - left - right)
        const height = Math.max(1, (Number(mon.height) || 1080) - top - bottom)
        return {
          id:
            typeof mon.name === 'string' && mon.name
              ? mon.name
              : typeof mon.id === 'string' || typeof mon.id === 'number'
                ? String(mon.id)
                : `hypr-${idx}`,
          workArea: { x: x + left, y: y + top, width, height },
          primary: mon.focused === true || idx === 0,
        }
      })
  } catch {
    return []
  }
}

type SwayTreeNode = {
  id?: number
  pid?: number
  app_id?: string | null
  window_properties?: { class?: string }
  focused?: boolean
  fullscreen_mode?: number
  rect?: { x: number; y: number; width: number; height: number }
  nodes?: SwayTreeNode[]
  floating_nodes?: SwayTreeNode[]
}

export function parseSwayFocusedNode(rawJson: string): {
  id: string
  pid: number | null
  wmClass: string
  bounds: Rect
  isFullscreen: boolean
} | null {
  try {
    const root = JSON.parse(rawJson) as SwayTreeNode
    const walk = (node: SwayTreeNode): SwayTreeNode | null => {
      if (
        node.focused &&
        node.id !== undefined &&
        (node.pid || node.app_id || node.window_properties)
      ) {
        return node
      }
      for (const child of [...(node.nodes ?? []), ...(node.floating_nodes ?? [])]) {
        const found = walk(child)
        if (found) return found
      }
      return null
    }
    const focused = walk(root)
    if (!focused?.rect || focused.id === undefined) return null
    return {
      id: String(focused.id),
      pid: typeof focused.pid === 'number' && focused.pid > 0 ? focused.pid : null,
      wmClass: focused.app_id || focused.window_properties?.class || '',
      bounds: {
        x: focused.rect.x,
        y: focused.rect.y,
        width: Math.max(1, focused.rect.width),
        height: Math.max(1, focused.rect.height),
      },
      isFullscreen: (focused.fullscreen_mode ?? 0) > 0,
    }
  } catch {
    return null
  }
}

export function parseSwayOutputs(rawJson: string): DisplayArea[] {
  try {
    const list = JSON.parse(rawJson) as unknown
    if (!Array.isArray(list)) return []
    return list
      .filter((item): item is Record<string, unknown> =>
        Boolean(
          item && typeof item === 'object' && (item as Record<string, unknown>).active !== false,
        ),
      )
      .map((out, idx) => {
        const rect = (out.rect ?? {}) as Record<string, unknown>
        return {
          id: typeof out.name === 'string' && out.name ? out.name : `sway-${idx}`,
          workArea: {
            x: Number(rect.x) || 0,
            y: Number(rect.y) || 0,
            width: Math.max(1, Number(rect.width) || 1920),
            height: Math.max(1, Number(rect.height) || 1080),
          },
          primary: out.focused === true || idx === 0,
        }
      })
  } catch {
    return []
  }
}

async function captureWaylandWindow(
  backend: Exclude<LinuxWindowBackend, 'x11'>,
): Promise<string | undefined> {
  try {
    if (backend === 'hyprland') {
      const out = await runX11('hyprctl', ['activewindow', '-j'])
      const active = parseHyprlandActiveWindow(out.stdout)
      if (!active) return undefined
      return encodeWindowIdentity({
        v: 1,
        platform: 'linux',
        backend: 'hyprland',
        wid: active.address,
        pid: active.pid,
        wmClass: active.wmClass,
      })
    }
    if (backend === 'sway') {
      const out = await runX11('swaymsg', ['-t', 'get_tree'])
      const focused = parseSwayFocusedNode(out.stdout)
      if (!focused) return undefined
      return encodeWindowIdentity({
        v: 1,
        platform: 'linux',
        backend: 'sway',
        wid: focused.id,
        pid: focused.pid,
        wmClass: focused.wmClass,
      })
    }
    // KDE KWin via kdotool
    const active = await runX11('kdotool', ['getactivewindow'])
    const wid = active.stdout.trim()
    if (!wid) return undefined
    let wmClass = ''
    let pid: number | null = null
    try {
      wmClass = (await runX11('kdotool', ['getwindowclassname', wid])).stdout.trim()
    } catch {
      // Optional metadata
    }
    try {
      const parsedPid = Number((await runX11('kdotool', ['getwindowpid', wid])).stdout.trim())
      if (isPositiveSafeInt(parsedPid)) pid = parsedPid
    } catch {
      // Optional metadata
    }
    return encodeWindowIdentity({
      v: 1,
      platform: 'linux',
      backend: 'kwin',
      wid,
      pid,
      wmClass,
    })
  } catch {
    return undefined
  }
}

async function inspectWaylandWindow(identity: LinuxWindowIdentity): Promise<WindowSnapshot> {
  const backend = identity.backend
  if (backend === 'hyprland') {
    const [winOut, monOut] = await Promise.all([
      runX11('hyprctl', ['activewindow', '-j']),
      runX11('hyprctl', ['monitors', '-j']),
    ])
    const active = parseHyprlandActiveWindow(winOut.stdout)
    if (!active || active.address !== identity.wid) {
      throw new WindowManagementError('stale', 'The target Hyprland window is no longer active.')
    }
    const displays = parseHyprlandMonitors(monOut.stdout)
    return {
      bounds: active.bounds,
      isMaximized: active.isMaximized,
      isFullscreen: active.isFullscreen,
      displays: displays.length
        ? displays
        : [{ id: 'hypr-0', workArea: { x: 0, y: 0, width: 1920, height: 1080 }, primary: true }],
    }
  }
  if (backend === 'sway') {
    const [treeOut, outputsOut] = await Promise.all([
      runX11('swaymsg', ['-t', 'get_tree']),
      runX11('swaymsg', ['-t', 'get_outputs']),
    ])
    const focused = parseSwayFocusedNode(treeOut.stdout)
    if (!focused || focused.id !== identity.wid) {
      throw new WindowManagementError('stale', 'The target Sway window is no longer focused.')
    }
    const displays = parseSwayOutputs(outputsOut.stdout)
    return {
      bounds: focused.bounds,
      isMaximized: false,
      isFullscreen: focused.isFullscreen,
      displays: displays.length
        ? displays
        : [{ id: 'sway-0', workArea: { x: 0, y: 0, width: 1920, height: 1080 }, primary: true }],
    }
  }
  // KDE KWin via kdotool
  const geom = await runX11('kdotool', ['getwindowgeometry', identity.wid])
  const posMatch = /Position:\s*(-?\d+),(-?\d+)/i.exec(geom.stdout)
  const sizeMatch = /Geometry:\s*(\d+)x(\d+)/i.exec(geom.stdout)
  if (!posMatch || !sizeMatch) {
    throw new WindowManagementError('stale', 'The target KWin window is no longer available.')
  }
  return {
    bounds: {
      x: Number(posMatch[1]),
      y: Number(posMatch[2]),
      width: Math.max(1, Number(sizeMatch[1])),
      height: Math.max(1, Number(sizeMatch[2])),
    },
    isMaximized: false,
    isFullscreen: false,
    displays: [
      { id: 'kwin-0', workArea: { x: 0, y: 0, width: 1920, height: 1080 }, primary: true },
    ],
  }
}

async function applyWaylandCommand(
  identity: LinuxWindowIdentity,
  command: ApplyCommand,
): Promise<void> {
  const backend = identity.backend
  if (backend === 'hyprland') {
    if (command.kind === 'maximize') {
      await runX11('hyprctl', ['dispatch', 'fullscreen', '1'])
      return
    }
    if (command.kind === 'unmaximize') {
      await runX11('hyprctl', ['dispatch', 'fullscreen', '1'])
      return
    }
    const { x, y, width, height } = command.bounds
    await runX11('hyprctl', [
      '--batch',
      `dispatch setfloating address:${identity.wid} ; dispatch resizewindowpixel exact ${Math.round(width)} ${Math.round(height)},address:${identity.wid} ; dispatch movewindowpixel exact ${Math.round(x)} ${Math.round(y)},address:${identity.wid}`,
    ])
    return
  }
  if (backend === 'sway') {
    const sel = `[con_id=${identity.wid}]`
    if (command.kind === 'maximize' || command.kind === 'unmaximize') {
      await runX11('swaymsg', [`${sel} fullscreen toggle`])
      return
    }
    const { x, y, width, height } = command.bounds
    await runX11('swaymsg', [
      `${sel} floating enable, resize set ${Math.round(width)} px ${Math.round(height)} px, move position ${Math.round(x)} px ${Math.round(y)} px`,
    ])
    return
  }
  // KDE KWin via kdotool
  if (command.kind === 'bounds' || command.kind === 'maximize') {
    const { x, y, width, height } = command.bounds
    await runX11('kdotool', [
      'windowmove',
      identity.wid,
      String(Math.round(x)),
      String(Math.round(y)),
    ])
    await runX11('kdotool', [
      'windowsize',
      identity.wid,
      String(Math.round(width)),
      String(Math.round(height)),
    ])
  }
}

async function runX11(command: string, args: string[]) {
  return execFileAsync(command, args, {
    timeout: X11_TIMEOUT_MS,
    windowsHide: true,
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
  })
}

function decodeXpropQuotedString(raw: string): string {
  const bytes: number[] = []
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '\\' && i + 1 < raw.length) {
      const next = raw[i + 1]
      if (/^[0-7]$/.test(next)) {
        const octal = raw.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)?.[0] ?? next
        bytes.push(Number.parseInt(octal, 8) & 0xff)
        i += octal.length
        continue
      }
      if (next === 'n') bytes.push(0x0a)
      else if (next === 'r') bytes.push(0x0d)
      else if (next === 't') bytes.push(0x09)
      else bytes.push(...Buffer.from(next, 'utf8'))
      i++
      continue
    }
    bytes.push(...Buffer.from(raw[i], 'utf8'))
  }
  return Buffer.from(bytes).toString('utf8')
}

export function parseXpropQuotedValues(lineValue: string): string[] {
  return [...lineValue.matchAll(/"((?:\\.|[^"\\])*)"/g)].map((match) =>
    decodeXpropQuotedString(match[1]),
  )
}

function parseX11WindowProps(stdout: string) {
  const pidMatch = /^_NET_WM_PID\([^)]*\)\s*=\s*(\d+)/m.exec(stdout)
  const pidNum = pidMatch ? Number(pidMatch[1]) : null
  const pid = pidNum !== null && isPositiveSafeInt(pidNum) ? pidNum : null

  let wmClass = ''
  const classMatch = /^WM_CLASS\([^)]*\)\s*=\s*(.+)$/m.exec(stdout)
  if (classMatch) {
    const parts = parseXpropQuotedValues(classMatch[1])
    wmClass = parts.join(' ').slice(0, 512)
  }

  const states = new Set<string>()
  const stateMatch = /^_NET_WM_STATE\([^)]*\)\s*=\s*(.+)$/m.exec(stdout)
  if (stateMatch) {
    for (const token of stateMatch[1].split(',')) {
      const trimmed = token.trim()
      if (trimmed) states.add(trimmed)
    }
  }

  const windowTypes = new Set<string>()
  const typeMatch = /^_NET_WM_WINDOW_TYPE\([^)]*\)\s*=\s*(.+)$/m.exec(stdout)
  if (typeMatch) {
    for (const token of typeMatch[1].split(',')) {
      const trimmed = token.trim()
      if (trimmed) windowTypes.add(trimmed)
    }
  }

  let frameExtents: FrameExtents = ZERO_EXTENTS
  const extentsMatch =
    /^_NET_FRAME_EXTENTS\([^)]*\)\s*=\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)/m.exec(
      stdout,
    )
  if (extentsMatch) {
    frameExtents = {
      left: Math.max(0, Number(extentsMatch[1])),
      right: Math.max(0, Number(extentsMatch[2])),
      top: Math.max(0, Number(extentsMatch[3])),
      bottom: Math.max(0, Number(extentsMatch[4])),
    }
  }

  return { pid, wmClass, states, windowTypes, frameExtents }
}

function parseXwininfo(stdout: string): { clientBounds: Rect; viewable: boolean } | null {
  const x = /Absolute upper-left X:\s*(-?\d+)/.exec(stdout)
  const y = /Absolute upper-left Y:\s*(-?\d+)/.exec(stdout)
  const w = /Width:\s*(\d+)/.exec(stdout)
  const h = /Height:\s*(\d+)/.exec(stdout)
  if (!x || !y || !w || !h) return null
  const width = Number(w[1])
  const height = Number(h[1])
  if (!isPositiveSafeInt(width) || !isPositiveSafeInt(height)) return null
  const viewable = /Map State:\s*IsViewable/.test(stdout)
  return {
    clientBounds: { x: Number(x[1]), y: Number(y[1]), width, height },
    viewable,
  }
}

function parseXrandrDisplays(stdout: string): DisplayArea[] {
  const displays: DisplayArea[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const match =
      /^(\S+)\s+connected\b(.*?)\b(\d+)x(\d+)(?:\+(-?\d+)|(-\d+))(?:\+(-?\d+)|(-\d+))/.exec(line)
    if (!match) continue
    const width = Number(match[3])
    const height = Number(match[4])
    const x = Number(match[5] ?? match[6])
    const y = Number(match[7] ?? match[8])
    if (width <= 0 || height <= 0) continue
    displays.push({
      id: match[1],
      primary: /\bprimary\b/.test(match[2]),
      workArea: { x, y, width, height },
    })
  }
  return displays
}

function parseNetWorkarea(stdout: string): Rect | null {
  const desktopMatch = /^_NET_CURRENT_DESKTOP\([^)]*\)\s*=\s*(\d+)/m.exec(stdout)
  const desktop = desktopMatch ? Number(desktopMatch[1]) : 0
  const areaMatch = /^_NET_WORKAREA\([^)]*\)\s*=\s*(.+)$/m.exec(stdout)
  if (!areaMatch) return null
  const nums = areaMatch[1]
    .split(',')
    .map((part) => Number(part.trim()))
    .filter((n) => Number.isFinite(n))
  if (nums.length < 4) return null
  const offset = desktop * 4 + 3 < nums.length ? desktop * 4 : 0
  const width = nums[offset + 2]
  const height = nums[offset + 3]
  if (width <= 0 || height <= 0) return null
  return { x: nums[offset], y: nums[offset + 1], width, height }
}

async function queryX11Displays(): Promise<DisplayArea[]> {
  let xrandrDisplays: DisplayArea[] = []
  try {
    const { stdout } = await runX11('xrandr', ['--query'])
    xrandrDisplays = parseXrandrDisplays(stdout)
  } catch {
    xrandrDisplays = []
  }

  let workarea: Rect | null = null
  try {
    const { stdout } = await runX11('xprop', ['-root', '_NET_WORKAREA', '_NET_CURRENT_DESKTOP'])
    workarea = parseNetWorkarea(stdout)
  } catch {
    workarea = null
  }

  if (xrandrDisplays.length === 0) {
    return workarea ? [{ id: 'default', workArea: workarea, primary: true }] : []
  }
  if (!workarea) return xrandrDisplays
  return xrandrDisplays.map((display) => ({
    ...display,
    workArea: intersectRect(display.workArea, workarea) ?? display.workArea,
  }))
}

async function captureLinuxWindow(): Promise<string | undefined> {
  if (isWaylandSession()) {
    const waylandBackend = detectLinuxWaylandBackend()
    return waylandBackend ? captureWaylandWindow(waylandBackend) : undefined
  }
  if (!process.env.DISPLAY) {
    return undefined
  }
  try {
    const active = await runX11('xprop', ['-root', '_NET_ACTIVE_WINDOW'])
    const wid = normalizeHexHandle(/0x[0-9a-f]+/i.exec(active.stdout)?.[0])
    if (!wid) return undefined

    const propsOut = await runX11('xprop', [
      '-id',
      wid,
      '_NET_WM_PID',
      'WM_CLASS',
      '_NET_WM_WINDOW_TYPE',
      '_NET_WM_STATE',
    ])
    const props = parseX11WindowProps(propsOut.stdout)
    for (const type of props.windowTypes) {
      if (NON_MANAGEABLE_X11_TYPES.has(type)) return undefined
    }
    if (props.states.has('_NET_WM_STATE_HIDDEN')) return undefined

    const infoOut = await runX11('xwininfo', ['-id', wid])
    const info = parseXwininfo(infoOut.stdout)
    if (!info || !info.viewable) return undefined

    return encodeWindowIdentity({
      v: 1,
      platform: 'linux',
      wid,
      pid: props.pid,
      wmClass: props.wmClass,
    })
  } catch {
    return undefined
  }
}

export async function verifyLinuxIdentity(identity: LinuxWindowIdentity) {
  let propsOut: { stdout: string; stderr: string }
  try {
    propsOut = await runX11('xprop', [
      '-id',
      identity.wid,
      '_NET_WM_PID',
      'WM_CLASS',
      '_NET_WM_STATE',
      '_NET_FRAME_EXTENTS',
      '_NET_WM_WINDOW_TYPE',
    ])
  } catch (error) {
    if (isErrnoCode(error, 'ENOENT')) {
      throw new WindowManagementError(
        'unsupported',
        'Linux X11 window management requires xprop to be installed.',
      )
    }
    throw new WindowManagementError('stale', 'The target window is no longer available.')
  }

  const props = parseX11WindowProps(propsOut.stdout)
  for (const type of props.windowTypes) {
    if (NON_MANAGEABLE_X11_TYPES.has(type)) {
      throw new WindowManagementError('stale', 'The target window is no longer available.')
    }
  }
  if (props.states.has('_NET_WM_STATE_HIDDEN')) {
    throw new WindowManagementError('stale', 'The target window is no longer available.')
  }
  if (identity.pid !== null && props.pid !== identity.pid) {
    throw new WindowManagementError('stale', 'The target window is no longer available.')
  }
  if (identity.wmClass !== '' && props.wmClass !== identity.wmClass) {
    throw new WindowManagementError('stale', 'The target window is no longer available.')
  }
  return props
}

async function inspectLinuxWindow(identity: LinuxWindowIdentity): Promise<WindowSnapshot> {
  if (identity.backend && identity.backend !== 'x11') {
    return inspectWaylandWindow(identity)
  }
  const props = await verifyLinuxIdentity(identity)

  let infoOut: { stdout: string; stderr: string }
  try {
    infoOut = await runX11('xwininfo', ['-id', identity.wid])
  } catch (error) {
    if (isErrnoCode(error, 'ENOENT')) {
      throw new WindowManagementError(
        'unsupported',
        'Linux X11 window management requires xwininfo to be installed.',
      )
    }
    throw new WindowManagementError('stale', 'The target window is no longer available.')
  }

  const info = parseXwininfo(infoOut.stdout)
  if (!info || !info.viewable) {
    throw new WindowManagementError('stale', 'The target window is no longer available.')
  }

  const extents = props.frameExtents
  const outerBounds: Rect = {
    x: info.clientBounds.x - extents.left,
    y: info.clientBounds.y - extents.top,
    width: info.clientBounds.width + extents.left + extents.right,
    height: info.clientBounds.height + extents.top + extents.bottom,
  }

  const isMaximized =
    props.states.has('_NET_WM_STATE_MAXIMIZED_VERT') ||
    props.states.has('_NET_WM_STATE_MAXIMIZED_HORZ')
  const isFullscreen = props.states.has('_NET_WM_STATE_FULLSCREEN')
  const displays = await queryX11Displays()

  return {
    bounds: outerBounds,
    isMaximized,
    isFullscreen,
    displays,
    frameExtents: extents,
  }
}

async function unmaximizeLinuxWindow(wid: string): Promise<void> {
  try {
    await runX11('wmctrl', ['-i', '-r', wid, '-b', 'remove,maximized_vert,maximized_horz'])
    return
  } catch (error) {
    if (!isErrnoCode(error, 'ENOENT')) {
      throw new WindowManagementError('failed', 'Could not unmaximize the X11 window.')
    }
  }
  try {
    await runX11('xdotool', [
      'windowstate',
      '--remove',
      'MAXIMIZED_VERT',
      '--remove',
      'MAXIMIZED_HORZ',
      wid,
    ])
    return
  } catch {
    throw new WindowManagementError(
      'unsupported',
      'Unmaximizing an X11 window requires wmctrl or xdotool 3.2021+.',
    )
  }
}

async function setLinuxBounds(
  wid: string,
  target: Rect,
  current: Rect,
  extents: FrameExtents,
): Promise<void> {
  const clientW = Math.max(1, Math.round(target.width - extents.left - extents.right))
  const clientH = Math.max(1, Math.round(target.height - extents.top - extents.bottom))
  const x = Math.round(target.x)
  const y = Math.round(target.y)

  try {
    // Shrink before moving or move before growing so the WM does not clamp across displays.
    const growing = target.width > current.width || target.height > current.height
    if (growing) {
      await runX11('xdotool', ['windowmove', '--sync', '--', wid, String(x), String(y)])
      await runX11('xdotool', ['windowsize', '--sync', '--', wid, String(clientW), String(clientH)])
    } else {
      await runX11('xdotool', ['windowsize', '--sync', '--', wid, String(clientW), String(clientH)])
      await runX11('xdotool', ['windowmove', '--sync', '--', wid, String(x), String(y)])
    }
    return
  } catch (error) {
    if (!isErrnoCode(error, 'ENOENT')) {
      throw new WindowManagementError('failed', 'Could not move or resize the X11 window.')
    }
  }

  try {
    await runX11('wmctrl', ['-i', '-r', wid, '-e', `0,${x},${y},${clientW},${clientH}`])
  } catch (error) {
    if (isErrnoCode(error, 'ENOENT')) {
      throw new WindowManagementError(
        'unsupported',
        'Linux X11 window management requires xdotool or wmctrl to be installed.',
      )
    }
    throw new WindowManagementError('failed', 'Could not move or resize the X11 window.')
  }
}

async function applyLinuxCommand(
  identity: LinuxWindowIdentity,
  snapshot: WindowSnapshot,
  command: ApplyCommand,
): Promise<void> {
  if (identity.backend && identity.backend !== 'x11') {
    await applyWaylandCommand(identity, command)
    return
  }
  await verifyLinuxIdentity(identity)
  const extents = snapshot.frameExtents ?? ZERO_EXTENTS

  if (command.kind === 'unmaximize') {
    await unmaximizeLinuxWindow(identity.wid)
    return
  }

  if (command.kind === 'bounds') {
    if (command.unmaximizeFirst) await unmaximizeLinuxWindow(identity.wid)
    await setLinuxBounds(identity.wid, command.bounds, snapshot.bounds, extents)
    return
  }

  // command.kind === 'maximize'
  if (command.moveFirst) {
    if (snapshot.isMaximized) await unmaximizeLinuxWindow(identity.wid)
    await setLinuxBounds(identity.wid, command.bounds, snapshot.bounds, extents)
  }
  try {
    await runX11('wmctrl', ['-i', '-r', identity.wid, '-b', 'add,maximized_vert,maximized_horz'])
    return
  } catch (error) {
    if (!isErrnoCode(error, 'ENOENT')) {
      throw new WindowManagementError('failed', 'Could not maximize the X11 window.')
    }
  }
  if (!command.moveFirst) {
    await setLinuxBounds(identity.wid, command.bounds, snapshot.bounds, extents)
  }
}

// --- macOS JXA driver ---

const DARWIN_WINDOW_SCRIPT = `
ObjC.import('AppKit')
ObjC.import('ApplicationServices')
ObjC.import('CoreGraphics')

function unwrapStr(value) {
  if (!value || (typeof value.isNil === 'function' && value.isNil())) return ''
  return String(ObjC.unwrap(value) || '')
}

function listOnScreenWindows() {
  const raw = $.CGWindowListCopyWindowInfo(
    $.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements,
    $.kCGNullWindowID
  )
  if (!raw || raw.isNil()) return []
  return ObjC.deepUnwrap(raw) || []
}

function listDisplays() {
  const screens = $.NSScreen.screens
  const count = screens.count
  if (!count) return []
  const primaryHeight = screens.objectAtIndex(0).frame.size.height
  const result = []
  for (let i = 0; i < count; i++) {
    const s = screens.objectAtIndex(i)
    const vf = s.visibleFrame
    const idVal = s.deviceDescription.objectForKey('NSScreenNumber')
    const id = idVal && !idVal.isNil() ? String(ObjC.unwrap(idVal)) : String(i)
    result.push({
      id: id,
      primary: i === 0,
      workArea: {
        x: Math.round(vf.origin.x),
        y: Math.round(primaryHeight - (vf.origin.y + vf.size.height)),
        width: Math.round(vf.size.width),
        height: Math.round(vf.size.height),
      },
    })
  }
  return result
}

function verifyTarget(req) {
  const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(req.pid)
  if (!app || app.isNil() || app.terminated) return null
  const bundleId = unwrapStr(app.bundleIdentifier)
  if (bundleId !== req.bundleId) return null
  const launchDate = app.launchDate
  const launchTimeMs =
    launchDate && !launchDate.isNil() ? Math.round(launchDate.timeIntervalSince1970 * 1000) : 0
  if (req.launchTimeMs && launchTimeMs && Math.abs(launchTimeMs - req.launchTimeMs) > 2000) {
    return null
  }
  const windows = listOnScreenWindows()
  for (let i = 0; i < windows.length; i++) {
    const w = windows[i]
    if (
      w.kCGWindowOwnerPID === req.pid &&
      w.kCGWindowNumber === req.windowNumber &&
      w.kCGWindowLayer === 0 &&
      w.kCGWindowBounds
    ) {
      const b = w.kCGWindowBounds
      if (b.Width > 0 && b.Height > 0) {
        return {
          x: Math.round(b.X),
          y: Math.round(b.Y),
          width: Math.round(b.Width),
          height: Math.round(b.Height),
        }
      }
    }
  }
  return null
}

function findAccessibilityWindow(pid, cgBounds) {
  const se = Application('System Events')
  const procs = se.processes.whose({ unixId: pid })()
  if (!procs || !procs.length) return null
  const wins = procs[0].windows()
  let best = null
  let bestDist = Infinity
  for (let i = 0; i < wins.length; i++) {
    try {
      const pos = wins[i].position()
      const sz = wins[i].size()
      const dist =
        Math.abs(pos[0] - cgBounds.x) +
        Math.abs(pos[1] - cgBounds.y) +
        Math.abs(sz[0] - cgBounds.width) +
        Math.abs(sz[1] - cgBounds.height)
      if (dist < bestDist) {
        bestDist = dist
        best = wins[i]
      }
    } catch (e) {}
  }
  return bestDist <= 12 ? best : null
}

function run(argv) {
  const req = JSON.parse(argv[0])

  if (req.op === 'capture') {
    const app = $.NSWorkspace.sharedWorkspace.frontmostApplication
    if (!app || app.isNil() || app.terminated) return JSON.stringify({ ok: true, window: null })
    const pid = Number(app.processIdentifier)
    const bundleId = unwrapStr(app.bundleIdentifier)
    const launchDate = app.launchDate
    const launchTimeMs =
      launchDate && !launchDate.isNil() ? Math.round(launchDate.timeIntervalSince1970 * 1000) : 0
    const windows = listOnScreenWindows()
    for (let i = 0; i < windows.length; i++) {
      const w = windows[i]
      if (
        w.kCGWindowOwnerPID === pid &&
        w.kCGWindowLayer === 0 &&
        (w.kCGWindowAlpha === undefined || w.kCGWindowAlpha > 0) &&
        w.kCGWindowBounds &&
        w.kCGWindowBounds.Width > 0 &&
        w.kCGWindowBounds.Height > 0
      ) {
        return JSON.stringify({
          ok: true,
          window: {
            pid: pid,
            bundleId: bundleId,
            launchTimeMs: launchTimeMs,
            windowNumber: Number(w.kCGWindowNumber),
          },
        })
      }
    }
    return JSON.stringify({ ok: true, window: null })
  }

  if (!$.AXIsProcessTrusted()) {
    return JSON.stringify({
      ok: false,
      code: 'permission-denied',
      message:
        'Accessibility permission is required to move or resize windows on macOS. Enable it in System Settings > Privacy & Security > Accessibility.',
    })
  }

  const cgBounds = verifyTarget(req)
  if (!cgBounds) {
    return JSON.stringify({
      ok: false,
      code: 'stale',
      message: 'The target window is no longer available.',
    })
  }

  try {
    const axWin = findAccessibilityWindow(req.pid, cgBounds)
    if (!axWin) {
      return JSON.stringify({
        ok: false,
        code: 'stale',
        message: 'The target window is no longer available.',
      })
    }

    let isFullscreen = false
    try {
      isFullscreen = Boolean(axWin.attributes.byName('AXFullScreen').value())
    } catch (e) {}

    if (req.op === 'inspect') {
      return JSON.stringify({
        ok: true,
        bounds: cgBounds,
        isMaximized: false,
        isFullscreen: isFullscreen,
        displays: listDisplays(),
      })
    }

    if (req.op === 'apply') {
      if (isFullscreen) {
        return JSON.stringify({
          ok: false,
          code: 'unsupported',
          message: 'Exit full-screen mode before moving or resizing this window.',
        })
      }
      if (req.bounds) {
        const pos = [req.bounds.x, req.bounds.y]
        const sz = [req.bounds.width, req.bounds.height]
        axWin.position = pos
        axWin.size = sz
        axWin.position = pos
        axWin.size = sz
      }
      return JSON.stringify({ ok: true })
    }

    return JSON.stringify({ ok: false, code: 'unsupported', message: 'Unsupported operation.' })
  } catch (e) {
    const msg = String(e && e.message ? e.message : e)
    if (/-1743|-25211|not authorized|assistive/i.test(msg)) {
      return JSON.stringify({
        ok: false,
        code: 'permission-denied',
        message:
          'Accessibility and System Events Automation permissions are required to manage windows on macOS.',
      })
    }
    return JSON.stringify({ ok: false, code: 'failed', message: msg })
  }
}
`

async function runDarwinScript(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  let stdout: string
  try {
    const result = await execFileAsync(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', DARWIN_WINDOW_SCRIPT, '--', JSON.stringify(payload)],
      { timeout: DARWIN_TIMEOUT_MS, windowsHide: true, encoding: 'utf8', maxBuffer: 1024 * 1024 },
    )
    stdout = result.stdout
  } catch (error) {
    if (isErrnoCode(error, 'ENOENT')) {
      throw new WindowManagementError(
        'unsupported',
        'macOS window management requires /usr/bin/osascript.',
      )
    }
    throw new WindowManagementError('failed', 'Failed to run macOS window management script.')
  }
  return parseJsonResponse(stdout)
}

async function captureDarwinWindow(): Promise<string | undefined> {
  try {
    const response = await runDarwinScript({ op: 'capture' })
    if (!response.ok || !response.window || typeof response.window !== 'object') return undefined
    const w = response.window as Record<string, unknown>
    if (
      !isPositiveSafeInt(w.pid) ||
      typeof w.bundleId !== 'string' ||
      !isNonNegativeSafeInt(w.launchTimeMs) ||
      !isPositiveSafeInt(w.windowNumber)
    )
      return undefined
    return encodeWindowIdentity({
      v: 1,
      platform: 'darwin',
      pid: w.pid,
      bundleId: w.bundleId.slice(0, 256),
      launchTimeMs: w.launchTimeMs,
      windowNumber: w.windowNumber,
    })
  } catch {
    return undefined
  }
}

async function inspectDarwinWindow(identity: DarwinWindowIdentity): Promise<WindowSnapshot> {
  const response = await runDarwinScript({
    op: 'inspect',
    pid: identity.pid,
    bundleId: identity.bundleId,
    launchTimeMs: identity.launchTimeMs,
    windowNumber: identity.windowNumber,
  })
  if (!response.ok) throwScriptError(response)
  const bounds = parseRect(response.bounds)
  if (!bounds) {
    throw new WindowManagementError('failed', 'Could not read macOS window bounds.')
  }
  return {
    bounds,
    isMaximized: Boolean(response.isMaximized),
    isFullscreen: Boolean(response.isFullscreen),
    displays: parseDisplays(response.displays),
  }
}

async function applyDarwinCommand(
  identity: DarwinWindowIdentity,
  command: ApplyCommand,
): Promise<void> {
  if (command.kind === 'unmaximize') {
    throw new WindowManagementError(
      'no-saved-geometry',
      'No previous window geometry is saved to restore.',
    )
  }
  const response = await runDarwinScript({
    op: 'apply',
    pid: identity.pid,
    bundleId: identity.bundleId,
    launchTimeMs: identity.launchTimeMs,
    windowNumber: identity.windowNumber,
    bounds: command.bounds,
  })
  if (!response.ok) throwScriptError(response)
}

// --- Windows PowerShell + Win32 P/Invoke driver ---

const WIN32_WINDOW_SCRIPT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

namespace DovoLauncherWindows {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct MONITORINFOEX {
    public int cbSize;
    public RECT rcMonitor;
    public RECT rcWork;
    public uint dwFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
    public string szDevice;
  }

  public class DisplayInfo {
    public string Id;
    public bool Primary;
    public int X;
    public int Y;
    public int Width;
    public int Height;
  }

  public static class Native {
    public const uint GA_ROOT = 2;
    public const int SW_MAXIMIZE = 3;
    public const int SW_RESTORE = 9;
    public const uint SWP_NOSIZE = 0x0001;
    public const uint SWP_NOMOVE = 0x0002;
    public const uint SWP_NOZORDER = 0x0004;
    public const uint SWP_NOACTIVATE = 0x0010;
    public const uint SWP_FRAMECHANGED = 0x0020;
    public const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
    public const int DWMWA_CLOAKED = 14;
    public const uint MONITORINFOF_PRIMARY = 1;

    private delegate bool MonitorEnumProc(IntPtr hMonitor, IntPtr hdcMonitor, ref RECT lprcMonitor, IntPtr dwData);

    [DllImport("user32.dll")] public static extern IntPtr SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint gaFlags);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassNameW(IntPtr hwnd, StringBuilder lpClassName, int nMaxCount);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hwnd, int nCmdShow);
    [DllImport("user32.dll", SetLastError = true)] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    [DllImport("user32.dll")] private static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr lprcClip, MonitorEnumProc lpfnEnum, IntPtr dwData);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern bool GetMonitorInfoW(IntPtr hMonitor, ref MONITORINFOEX lpmi);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);

    public static void EnableDpiAwareness() {
      try { SetProcessDpiAwarenessContext(new IntPtr(-4)); }
      catch { try { SetProcessDPIAware(); } catch {} }
    }

    public static string GetClassName(IntPtr hwnd) {
      StringBuilder sb = new StringBuilder(256);
      int len = GetClassNameW(hwnd, sb, sb.Capacity);
      return len > 0 ? sb.ToString(0, len) : "";
    }

    public static bool IsCloaked(IntPtr hwnd) {
      int cloaked = 0;
      int hr = DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, out cloaked, Marshal.SizeOf(typeof(int)));
      return hr == 0 && cloaked != 0;
    }

    public static int ClampInset(int value) {
      if (value < 0) return 0;
      if (value > 32) return 32;
      return value;
    }

    public static RECT GetVisibleRect(IntPtr hwnd, out int insetLeft, out int insetTop, out int insetRight, out int insetBottom) {
      RECT winRect;
      GetWindowRect(hwnd, out winRect);
      RECT extRect;
      int hr = DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, out extRect, Marshal.SizeOf(typeof(RECT)));
      if (hr == 0 && extRect.Right > extRect.Left && extRect.Bottom > extRect.Top) {
        insetLeft = ClampInset(extRect.Left - winRect.Left);
        insetTop = ClampInset(extRect.Top - winRect.Top);
        insetRight = ClampInset(winRect.Right - extRect.Right);
        insetBottom = ClampInset(winRect.Bottom - extRect.Bottom);
        return extRect;
      }
      insetLeft = 0; insetTop = 0; insetRight = 0; insetBottom = 0;
      return winRect;
    }

    public static List<DisplayInfo> ListDisplays() {
      List<DisplayInfo> list = new List<DisplayInfo>();
      EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate(IntPtr hMon, IntPtr hdc, ref RECT r, IntPtr data) {
        MONITORINFOEX mi = new MONITORINFOEX();
        mi.cbSize = Marshal.SizeOf(typeof(MONITORINFOEX));
        if (GetMonitorInfoW(hMon, ref mi)) {
          DisplayInfo info = new DisplayInfo();
          info.Id = string.IsNullOrEmpty(mi.szDevice) ? list.Count.ToString() : mi.szDevice;
          info.Primary = (mi.dwFlags & MONITORINFOF_PRIMARY) != 0;
          info.X = mi.rcWork.Left;
          info.Y = mi.rcWork.Top;
          info.Width = mi.rcWork.Right - mi.rcWork.Left;
          info.Height = mi.rcWork.Bottom - mi.rcWork.Top;
          if (info.Width > 0 && info.Height > 0) list.Add(info);
        }
        return true;
      }, IntPtr.Zero);
      return list;
    }
  }
}
"@

[DovoLauncherWindows.Native]::EnableDpiAwareness()
$req = $env:DOVO_WINDOW_INPUT | ConvertFrom-Json
$ignoredClasses = @('Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'Progman', 'WorkerW', 'TaskListThumbnailWnd')

function Get-StartTicks([uint32]$procId) {
  try { return [System.Diagnostics.Process]::GetProcessById([int]$procId).StartTime.ToUniversalTime().Ticks.ToString() }
  catch { return '' }
}

function Verify-Window($req) {
  $hwnd = [IntPtr][Convert]::ToInt64($req.hwnd, 16)
  if ($hwnd -eq [IntPtr]::Zero) { return $null }
  if (-not [DovoLauncherWindows.Native]::IsWindow($hwnd)) { return $null }
  if (-not [DovoLauncherWindows.Native]::IsWindowVisible($hwnd)) { return $null }
  if ([DovoLauncherWindows.Native]::IsIconic($hwnd)) { return $null }
  if ([DovoLauncherWindows.Native]::IsCloaked($hwnd)) { return $null }
  $root = [DovoLauncherWindows.Native]::GetAncestor($hwnd, [DovoLauncherWindows.Native]::GA_ROOT)
  if ($root -ne [IntPtr]::Zero -and $root -ne $hwnd) { return $null }
  [uint32]$currentPid = 0
  [void][DovoLauncherWindows.Native]::GetWindowThreadProcessId($hwnd, [ref]$currentPid)
  if ($currentPid -ne [uint32]$req.pid) { return $null }
  if ($req.startTicks) {
    $currentTicks = Get-StartTicks $currentPid
    if ($currentTicks -and $currentTicks -ne $req.startTicks) { return $null }
  }
  $cls = [DovoLauncherWindows.Native]::GetClassName($hwnd)
  if ($req.className -and $cls -ne $req.className) { return $null }
  return $hwnd
}

if ($req.op -eq 'capture') {
  $fg = [DovoLauncherWindows.Native]::GetForegroundWindow()
  if ($fg -eq [IntPtr]::Zero) {
    @{ ok = $true; window = $null } | ConvertTo-Json -Compress
    exit 0
  }
  $root = [DovoLauncherWindows.Native]::GetAncestor($fg, [DovoLauncherWindows.Native]::GA_ROOT)
  if ($root -ne [IntPtr]::Zero) { $fg = $root }
  if (
    (-not [DovoLauncherWindows.Native]::IsWindow($fg)) -or
    (-not [DovoLauncherWindows.Native]::IsWindowVisible($fg)) -or
    [DovoLauncherWindows.Native]::IsIconic($fg) -or
    [DovoLauncherWindows.Native]::IsCloaked($fg)
  ) {
    @{ ok = $true; window = $null } | ConvertTo-Json -Compress
    exit 0
  }
  $cls = [DovoLauncherWindows.Native]::GetClassName($fg)
  if ($ignoredClasses -contains $cls) {
    @{ ok = $true; window = $null } | ConvertTo-Json -Compress
    exit 0
  }
  [uint32]$procId = 0
  [void][DovoLauncherWindows.Native]::GetWindowThreadProcessId($fg, [ref]$procId)
  if ($procId -eq 0) {
    @{ ok = $true; window = $null } | ConvertTo-Json -Compress
    exit 0
  }
  @{
    ok = $true
    window = @{
      hwnd = '0x' + $fg.ToInt64().ToString('x')
      pid = [int]$procId
      startTicks = Get-StartTicks $procId
      className = $cls
    }
  } | ConvertTo-Json -Compress -Depth 4
  exit 0
}

$hwnd = Verify-Window $req
if ($null -eq $hwnd) {
  @{ ok = $false; code = 'stale'; message = 'The target window is no longer available.' } | ConvertTo-Json -Compress
  exit 0
}

if ($req.op -eq 'inspect') {
  $il = 0; $it = 0; $ir = 0; $ib = 0
  $rect = [DovoLauncherWindows.Native]::GetVisibleRect($hwnd, [ref]$il, [ref]$it, [ref]$ir, [ref]$ib)
  $displays = @()
  foreach ($d in [DovoLauncherWindows.Native]::ListDisplays()) {
    $displays += @{
      id = $d.Id
      primary = $d.Primary
      workArea = @{ x = $d.X; y = $d.Y; width = $d.Width; height = $d.Height }
    }
  }
  @{
    ok = $true
    bounds = @{
      x = $rect.Left
      y = $rect.Top
      width = $rect.Right - $rect.Left
      height = $rect.Bottom - $rect.Top
    }
    isMaximized = [DovoLauncherWindows.Native]::IsZoomed($hwnd)
    isFullscreen = $false
    displays = [object[]]$displays
  } | ConvertTo-Json -Compress -Depth 5
  exit 0
}

if ($req.op -eq 'apply') {
  $flags = [DovoLauncherWindows.Native]::SWP_NOZORDER -bor [DovoLauncherWindows.Native]::SWP_NOACTIVATE -bor [DovoLauncherWindows.Native]::SWP_FRAMECHANGED
  $probeFlags = [DovoLauncherWindows.Native]::SWP_NOMOVE -bor [DovoLauncherWindows.Native]::SWP_NOSIZE -bor [DovoLauncherWindows.Native]::SWP_NOZORDER -bor [DovoLauncherWindows.Native]::SWP_NOACTIVATE
  if (-not [DovoLauncherWindows.Native]::SetWindowPos($hwnd, [IntPtr]::Zero, 0, 0, 0, 0, $probeFlags)) {
    $probeErr = [System.Runtime.InteropServices.Marshal]::GetLastWin32Error()
    if ($probeErr -eq 5) {
      @{ ok = $false; code = 'permission-denied'; message = 'Cannot move or resize an elevated window.' } | ConvertTo-Json -Compress
      exit 0
    }
  }
  if ($req.kind -eq 'unmaximize') {
    [void][DovoLauncherWindows.Native]::ShowWindow($hwnd, [DovoLauncherWindows.Native]::SW_RESTORE)
    @{ ok = $true } | ConvertTo-Json -Compress
    exit 0
  }
  if ($req.kind -eq 'maximize') {
    if ($req.moveFirst -and $req.bounds) {
      if ([DovoLauncherWindows.Native]::IsZoomed($hwnd)) {
        [void][DovoLauncherWindows.Native]::ShowWindow($hwnd, [DovoLauncherWindows.Native]::SW_RESTORE)
      }
      $il = 0; $it = 0; $ir = 0; $ib = 0
      [void][DovoLauncherWindows.Native]::GetVisibleRect($hwnd, [ref]$il, [ref]$it, [ref]$ir, [ref]$ib)
      $moved = [DovoLauncherWindows.Native]::SetWindowPos(
        $hwnd, [IntPtr]::Zero,
        [int]$req.bounds.x - $il, [int]$req.bounds.y - $it,
        [int]$req.bounds.width + $il + $ir, [int]$req.bounds.height + $it + $ib,
        $flags
      )
      if (-not $moved) {
        $err = [System.Runtime.InteropServices.Marshal]::GetLastWin32Error()
        if ($err -eq 5) {
          @{ ok = $false; code = 'permission-denied'; message = 'Cannot move or resize an elevated window.' } | ConvertTo-Json -Compress
          exit 0
        }
        @{ ok = $false; code = 'failed'; message = 'Could not move the target window to the next display.' } | ConvertTo-Json -Compress
        exit 0
      }
    }
    [void][DovoLauncherWindows.Native]::ShowWindow($hwnd, [DovoLauncherWindows.Native]::SW_MAXIMIZE)
    @{ ok = $true } | ConvertTo-Json -Compress
    exit 0
  }
  if ($req.kind -eq 'bounds' -and $req.bounds) {
    if ($req.unmaximizeFirst -or [DovoLauncherWindows.Native]::IsZoomed($hwnd)) {
      [void][DovoLauncherWindows.Native]::ShowWindow($hwnd, [DovoLauncherWindows.Native]::SW_RESTORE)
    }
    $il = 0; $it = 0; $ir = 0; $ib = 0
    [void][DovoLauncherWindows.Native]::GetVisibleRect($hwnd, [ref]$il, [ref]$it, [ref]$ir, [ref]$ib)
    $ok = [DovoLauncherWindows.Native]::SetWindowPos(
      $hwnd, [IntPtr]::Zero,
      [int]$req.bounds.x - $il, [int]$req.bounds.y - $it,
      [int]$req.bounds.width + $il + $ir, [int]$req.bounds.height + $it + $ib,
      $flags
    )
    if (-not $ok) {
      $err = [System.Runtime.InteropServices.Marshal]::GetLastWin32Error()
      if ($err -eq 5) {
        @{ ok = $false; code = 'permission-denied'; message = 'Cannot move or resize an elevated window.' } | ConvertTo-Json -Compress
        exit 0
      }
      @{ ok = $false; code = 'failed'; message = 'Could not move or resize the target window.' } | ConvertTo-Json -Compress
      exit 0
    }
    @{ ok = $true } | ConvertTo-Json -Compress
    exit 0
  }
}

@{ ok = $false; code = 'unsupported'; message = 'Unsupported operation.' } | ConvertTo-Json -Compress
`

function windowsPowerShellPath(): string {
  return win32.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )
}

async function runWin32Script(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  let stdout: string
  try {
    const result = await execFileAsync(
      windowsPowerShellPath(),
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WIN32_WINDOW_SCRIPT],
      {
        timeout: WIN32_TIMEOUT_MS,
        windowsHide: true,
        encoding: 'utf8',
        maxBuffer: 1024 * 1024,
        env: { ...process.env, DOVO_WINDOW_INPUT: JSON.stringify(payload) },
      },
    )
    stdout = result.stdout
  } catch (error) {
    if (isErrnoCode(error, 'ENOENT')) {
      throw new WindowManagementError(
        'unsupported',
        'Windows window management requires Windows PowerShell.',
      )
    }
    throw new WindowManagementError('failed', 'Failed to run Windows window management script.')
  }
  return parseJsonResponse(stdout)
}

async function captureWin32Window(): Promise<string | undefined> {
  try {
    const response = await runWin32Script({ op: 'capture' })
    if (!response.ok || !response.window || typeof response.window !== 'object') return undefined
    const w = response.window as Record<string, unknown>
    const hwnd = normalizeHexHandle(w.hwnd)
    if (
      !hwnd ||
      !isPositiveSafeInt(w.pid) ||
      typeof w.startTicks !== 'string' ||
      !/^\d{0,24}$/.test(w.startTicks) ||
      typeof w.className !== 'string'
    )
      return undefined
    return encodeWindowIdentity({
      v: 1,
      platform: 'win32',
      hwnd,
      pid: w.pid,
      startTicks: w.startTicks,
      className: w.className.slice(0, 256),
    })
  } catch {
    return undefined
  }
}

async function inspectWin32Window(identity: Win32WindowIdentity): Promise<WindowSnapshot> {
  const response = await runWin32Script({
    op: 'inspect',
    hwnd: identity.hwnd,
    pid: identity.pid,
    startTicks: identity.startTicks,
    className: identity.className,
  })
  if (!response.ok) throwScriptError(response)
  const bounds = parseRect(response.bounds)
  if (!bounds) {
    throw new WindowManagementError('failed', 'Could not read Windows window bounds.')
  }
  return {
    bounds,
    isMaximized: Boolean(response.isMaximized),
    isFullscreen: Boolean(response.isFullscreen),
    displays: parseDisplays(response.displays),
  }
}

async function applyWin32Command(
  identity: Win32WindowIdentity,
  command: ApplyCommand,
): Promise<void> {
  const response = await runWin32Script({
    op: 'apply',
    hwnd: identity.hwnd,
    pid: identity.pid,
    startTicks: identity.startTicks,
    className: identity.className,
    kind: command.kind,
    bounds: command.kind === 'unmaximize' ? undefined : command.bounds,
    unmaximizeFirst: command.kind === 'bounds' ? command.unmaximizeFirst : false,
    moveFirst: command.kind === 'maximize' ? command.moveFirst : false,
  })
  if (!response.ok) throwScriptError(response)
}

// --- Public API ---

export async function captureWindow(): Promise<string | undefined> {
  switch (process.platform) {
    case 'linux':
      return captureLinuxWindow()
    case 'darwin':
      return captureDarwinWindow()
    case 'win32':
      return captureWin32Window()
    default:
      return undefined
  }
}

export async function manageWindow(id: string, action: WindowAction): Promise<void> {
  if (!WINDOW_ACTIONS.has(action)) {
    throw new WindowManagementError('unsupported', `Unsupported window action: ${String(action)}.`)
  }

  const platform = process.platform
  if (platform === 'linux') {
    assertLinuxX11Supported()
  } else if (platform !== 'darwin' && platform !== 'win32') {
    throw new WindowManagementError(
      'unsupported',
      `Window management is not supported on ${platform}.`,
    )
  }

  const identity = decodeWindowIdentity(id)
  if (!identity || identity.platform !== platform) {
    throw new WindowManagementError('stale', 'The target window is no longer available.')
  }

  const key = encodeWindowIdentity(identity)
  try {
    let snapshot: WindowSnapshot
    if (identity.platform === 'linux') {
      snapshot = await inspectLinuxWindow(identity)
    } else if (identity.platform === 'darwin') {
      snapshot = await inspectDarwinWindow(identity)
    } else {
      snapshot = await inspectWin32Window(identity)
    }

    const plan = planWindowChange(action, snapshot, savedGeometries.get(key))

    if (identity.platform === 'linux') {
      await applyLinuxCommand(identity, snapshot, plan.command)
    } else if (identity.platform === 'darwin') {
      await applyDarwinCommand(identity, plan.command)
    } else {
      await applyWin32Command(identity, plan.command)
    }

    if (plan.nextSaved) rememberGeometry(key, plan.nextSaved)
    else savedGeometries.delete(key)
  } catch (error) {
    if (error instanceof WindowManagementError && error.code === 'stale') {
      savedGeometries.delete(key)
    }
    throw error
  }
}
