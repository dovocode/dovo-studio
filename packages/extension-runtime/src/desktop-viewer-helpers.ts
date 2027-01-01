import type { RemoteDesktopQuality } from '@dovo/protocol'

export type DesktopViewerTouchMode = 'direct' | 'trackpad'

export type DesktopViewerPrefs = {
  quality: RemoteDesktopQuality
  displayId?: string
  zoom: number
  actualSize: boolean
  touchMode: DesktopViewerTouchMode
}

export const DEFAULT_DESKTOP_VIEWER_PREFS: DesktopViewerPrefs = {
  quality: 'auto',
  zoom: 1,
  actualSize: false,
  touchMode: 'direct',
}

const VALID_QUALITIES = new Set<RemoteDesktopQuality>(['auto', 'sharp', 'balanced', 'low'])

export function desktopViewerPrefsKey(scope: {
  hostKey?: string
  botId?: string
  taskId?: string
}): string {
  if (scope.hostKey) return `dovo.desktop-viewer.prefs.v1:host:${scope.hostKey}`
  if (scope.botId) return `dovo.desktop-viewer.prefs.v1:bot:${scope.botId}`
  if (scope.taskId) return `dovo.desktop-viewer.prefs.v1:session:${scope.taskId}`
  return 'dovo.desktop-viewer.prefs.v1:default'
}

export function readDesktopViewerPrefs(
  storage: Pick<Storage, 'getItem'> | null | undefined,
  key: string,
): DesktopViewerPrefs {
  if (!storage) return { ...DEFAULT_DESKTOP_VIEWER_PREFS }
  try {
    const raw = storage.getItem(key)
    if (!raw) return { ...DEFAULT_DESKTOP_VIEWER_PREFS }
    const parsed = JSON.parse(raw) as Partial<DesktopViewerPrefs>
    const quality =
      typeof parsed.quality === 'string' &&
      VALID_QUALITIES.has(parsed.quality as RemoteDesktopQuality)
        ? (parsed.quality as RemoteDesktopQuality)
        : DEFAULT_DESKTOP_VIEWER_PREFS.quality
    const zoom =
      typeof parsed.zoom === 'number' && Number.isFinite(parsed.zoom)
        ? Math.max(1, Math.min(3.5, parsed.zoom))
        : DEFAULT_DESKTOP_VIEWER_PREFS.zoom
    const actualSize = parsed.actualSize === true
    const touchMode: DesktopViewerTouchMode =
      parsed.touchMode === 'trackpad' ? 'trackpad' : 'direct'
    const displayId =
      typeof parsed.displayId === 'string' && parsed.displayId.trim()
        ? parsed.displayId.trim()
        : undefined
    return {
      quality,
      ...(displayId ? { displayId } : {}),
      zoom,
      actualSize,
      touchMode,
    }
  } catch {
    return { ...DEFAULT_DESKTOP_VIEWER_PREFS }
  }
}

export function writeDesktopViewerPrefs(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  key: string,
  prefs: DesktopViewerPrefs,
): void {
  if (!storage) return
  try {
    storage.setItem(key, JSON.stringify(prefs))
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export type DesktopZoomPreset = {
  id: 'fit' | '100' | '150' | '200'
  label: string
  zoom: number
  actualSize: boolean
}

export const DESKTOP_ZOOM_PRESETS: readonly DesktopZoomPreset[] = [
  { id: 'fit', label: 'Fit', zoom: 1, actualSize: false },
  { id: '100', label: '100%', zoom: 1, actualSize: true },
  { id: '150', label: '150%', zoom: 1.5, actualSize: false },
  { id: '200', label: '200%', zoom: 2, actualSize: false },
]

export type DesktopHotkeyMacro = {
  id: string
  label: string
  keys: string[]
}

export function desktopHotkeyMacros(hostIsMac: boolean): DesktopHotkeyMacro[] {
  const mod = hostIsMac ? 'cmd' : 'ctrl'
  const sym = hostIsMac ? '⌘' : 'Ctrl+'
  return [
    { id: 'copy', label: `${sym}C`, keys: [mod, 'c'] },
    { id: 'paste', label: `${sym}V`, keys: [mod, 'v'] },
    { id: 'cut', label: `${sym}X`, keys: [mod, 'x'] },
    { id: 'undo', label: `${sym}Z`, keys: [mod, 'z'] },
    { id: 'select-all', label: `${sym}A`, keys: [mod, 'a'] },
    { id: 'address', label: `${sym}L`, keys: [mod, 'l'] },
    { id: 'new-tab', label: `${sym}T`, keys: [mod, 't'] },
    { id: 'close-tab', label: `${sym}W`, keys: [mod, 'w'] },
    {
      id: 'launcher',
      label: hostIsMac ? 'Spotlight' : 'Launcher',
      keys: hostIsMac ? ['cmd', 'space'] : ['ctrl', 'escape'],
    },
    {
      id: 'switch-app',
      label: 'Switch app',
      keys: [hostIsMac ? 'cmd' : 'alt', 'tab'],
    },
  ]
}

export function formatRecordingElapsed(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds))
  const minutes = Math.floor(clamped / 60)
  const seconds = clamped % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export type PinnedRemoteWindow = {
  key: string
  app: string
  title: string
}

export function pinnedRemoteWindowKey(win: { app: string; title: string }): string {
  return `${win.app}::${win.title}`
}

export function readPinnedRemoteWindows(
  storage: Pick<Storage, 'getItem'> | null | undefined,
  scopeKey: string,
): PinnedRemoteWindow[] {
  if (!storage) return []
  try {
    const raw = storage.getItem(`dovo.desktop-viewer.pinned-windows.v1:${scopeKey}`)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (item): item is PinnedRemoteWindow =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as PinnedRemoteWindow).key === 'string' &&
          typeof (item as PinnedRemoteWindow).app === 'string' &&
          typeof (item as PinnedRemoteWindow).title === 'string',
      )
      .slice(0, 12)
  } catch {
    return []
  }
}

export function writePinnedRemoteWindows(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  scopeKey: string,
  items: readonly PinnedRemoteWindow[],
): void {
  if (!storage) return
  try {
    storage.setItem(
      `dovo.desktop-viewer.pinned-windows.v1:${scopeKey}`,
      JSON.stringify(items.slice(0, 12)),
    )
  } catch {
    // Ignore storage quota errors.
  }
}

export function parseCustomHotkeyKeys(raw: string): string[] {
  const alias: Record<string, string> = {
    command: 'cmd',
    meta: 'cmd',
    '⌘': 'cmd',
    control: 'ctrl',
    option: 'alt',
    opt: 'alt',
    esc: 'escape',
    enter: 'return',
  }
  return raw
    .split(/[+,\s]+/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
    .map((part) => alias[part] ?? part)
}

export function readCustomHotkeyMacros(
  storage: Pick<Storage, 'getItem'> | null | undefined,
  scopeKey: string,
): DesktopHotkeyMacro[] {
  if (!storage) return []
  try {
    const raw = storage.getItem(`dovo.desktop-viewer.custom-macros.v1:${scopeKey}`)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (item): item is DesktopHotkeyMacro =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as DesktopHotkeyMacro).id === 'string' &&
          typeof (item as DesktopHotkeyMacro).label === 'string' &&
          Array.isArray((item as DesktopHotkeyMacro).keys) &&
          (item as DesktopHotkeyMacro).keys.length > 0,
      )
      .slice(0, 12)
  } catch {
    return []
  }
}

export function writeCustomHotkeyMacros(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  scopeKey: string,
  macros: readonly DesktopHotkeyMacro[],
): void {
  if (!storage) return
  try {
    storage.setItem(
      `dovo.desktop-viewer.custom-macros.v1:${scopeKey}`,
      JSON.stringify(macros.slice(0, 12)),
    )
  } catch {
    // Ignore storage quota errors.
  }
}
