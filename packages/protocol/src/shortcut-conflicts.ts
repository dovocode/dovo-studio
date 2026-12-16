import type { DesktopPaletteSettings, PaletteState } from './desktop-palette.js'

export type GlobalShortcutScope = 'launcher' | 'palette' | 'command' | 'app'

export type GlobalShortcutBinding = {
  id: string
  scope: GlobalShortcutScope
  label: string
  raw: string
}

export type GlobalShortcutConflict = {
  canonical: string
  bindings: readonly GlobalShortcutBinding[]
}

const MODIFIER_ORDER = ['meta', 'ctrl', 'alt', 'shift'] as const
type Modifier = (typeof MODIFIER_ORDER)[number]

/** Normalize an Electron/system global shortcut accelerator into a canonical comparable signature
 * so equivalent chords (e.g. `CommandOrControl+Shift+K` vs `Cmd+Shift+k` on macOS, or
 * `Ctrl+Shift+K` on Linux/Windows) are recognized as identical. Empty strings normalize to `""`. */
export function normalizeGlobalShortcut(raw: string, mac: boolean): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const parts = trimmed
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean)
  if (parts.length === 0) return ''

  const modifiers = new Set<Modifier>()
  const keys: string[] = []
  for (const part of parts) {
    const lower = part.toLowerCase()
    if (lower === 'commandorcontrol' || lower === 'cmdorctrl' || lower === 'mod') {
      modifiers.add(mac ? 'meta' : 'ctrl')
    } else if (lower === 'command' || lower === 'cmd' || lower === 'meta' || lower === 'super') {
      modifiers.add('meta')
    } else if (lower === 'control' || lower === 'ctrl') {
      modifiers.add('ctrl')
    } else if (lower === 'alt' || lower === 'option' || lower === 'opt') {
      modifiers.add('alt')
    } else if (lower === 'shift') {
      modifiers.add('shift')
    } else if (lower === 'spacebar') {
      keys.push('space')
    } else if (lower === 'return') {
      keys.push('enter')
    } else if (lower === 'esc') {
      keys.push('escape')
    } else {
      keys.push(lower)
    }
  }
  if (keys.length === 0) return ''
  const orderedMods = MODIFIER_ORDER.filter((mod) => modifiers.has(mod))
  return [...orderedMods, ...keys].join('+')
}

/** Detect every shortcut collision across global bindings (two or more distinct non-empty
 * bindings that normalize to the same canonical signature). */
export function detectGlobalShortcutConflicts(
  bindings: readonly GlobalShortcutBinding[],
  mac: boolean,
): GlobalShortcutConflict[] {
  const groups = new Map<string, GlobalShortcutBinding[]>()
  for (const binding of bindings) {
    const canonical = normalizeGlobalShortcut(binding.raw, mac)
    if (!canonical) continue
    const list = groups.get(canonical)
    if (list) list.push(binding)
    else groups.set(canonical, [binding])
  }
  const conflicts: GlobalShortcutConflict[] = []
  for (const [canonical, list] of groups) {
    if (list.length >= 2) {
      conflicts.push({ canonical, bindings: list })
    }
  }
  return conflicts
}

/** Look up conflicting peer bindings for one binding id. */
export function conflictsForGlobalShortcut(
  id: string,
  conflicts: readonly GlobalShortcutConflict[],
): readonly GlobalShortcutBinding[] {
  for (const conflict of conflicts) {
    if (conflict.bindings.some((entry) => entry.id === id)) {
      return conflict.bindings.filter((entry) => entry.id !== id)
    }
  }
  return []
}

/** Collect all configured global shortcuts across the Thread Launcher, Palette hotkeys,
 * custom commands, and desktop app launch hotkeys. */
export function collectGlobalShortcutBindings(input: {
  taskLauncherShortcut?: string
  paletteSettings?: DesktopPaletteSettings | null
  apps?: PaletteState['apps']
}): GlobalShortcutBinding[] {
  const result: GlobalShortcutBinding[] = []
  if (input.taskLauncherShortcut) {
    result.push({
      id: 'launcher:new-thread',
      scope: 'launcher',
      label: 'Global new thread shortcut',
      raw: input.taskLauncherShortcut,
    })
  }
  const settings = input.paletteSettings
  if (settings) {
    const paletteFields: readonly [
      'shortcut' | 'historyShortcut' | 'aiShortcut' | 'selectionShortcut' | 'dictationShortcut',
      string,
    ][] = [
      ['shortcut', 'Command palette'],
      ['historyShortcut', 'Clipboard history'],
      ['aiShortcut', 'Quick AI'],
      ['selectionShortcut', 'Quick AI with selection'],
      ['dictationShortcut', 'System-wide dictation'],
    ]
    for (const [field, label] of paletteFields) {
      const value = settings[field]
      if (value) {
        result.push({
          id: `palette:${field}`,
          scope: 'palette',
          label,
          raw: value,
        })
      }
    }
    for (const command of settings.commands) {
      if (command.shortcut) {
        result.push({
          id: `command:${command.id}`,
          scope: 'command',
          label: `Command: ${command.name}`,
          raw: command.shortcut,
        })
      }
    }
    for (const appKey of settings.appKeys) {
      if (appKey.shortcut) {
        const appName = input.apps?.find((app) => app.id === appKey.id)?.name ?? appKey.id
        result.push({
          id: `app:${appKey.id}`,
          scope: 'app',
          label: `App: ${appName}`,
          raw: appKey.shortcut,
        })
      }
    }
  }
  return result
}
