import { Schema } from 'effect'
import { mutableStruct } from '@dovo/protocol'
import type { StudioCommand } from './frontend'

const binding = Schema.optional(Schema.NullOr(Schema.String))
export const shortcutOverridesSchema = mutableStruct({
  palette: binding,
  settings: binding,
  shortcuts: binding,
  toggleSidebar: binding,
  toggleTools: binding,
  newThread: binding,
  goToThread: binding,
  searchThread: binding,
  searchAll: binding,
  sideQuestion: binding,
  closeSplit: binding,
  changes: binding,
  toolActivity: binding,
  terminal: binding,
  needsYou: binding,
  nextWaiting: binding,
  spawnSubagent: binding,
  prevTurn: binding,
  nextTurn: binding,
  decreaseReasoning: binding,
  increaseReasoning: binding,
  toggleRead: binding,
  focusComposer: binding,
  stopActiveRun: binding,
  copyLastReply: binding,
  toggleDictation: binding,
  toggleReadAloud: binding,
})
export type ShortcutOverrides = typeof shortcutOverridesSchema.Type
export const applicationShortcuts = {
  palette: { label: 'Open the command palette', binding: 'Mod+k' },
  settings: { label: 'Open settings', binding: 'Mod+,' },
  shortcuts: { label: 'Show keyboard shortcuts', binding: 'Mod+/' },
  toggleSidebar: {
    label: 'Show or hide the sidebar',
    description: 'Collapse or expand the left sidebar in the current section.',
    binding: 'Mod+b',
  },
  toggleTools: {
    label: 'Show or hide the tools pane',
    description: 'Collapse or expand the tools on the right side of a thread or workspace.',
    binding: 'Mod+Shift+b',
  },
  newThread: { label: 'New thread', binding: 'Mod+n' },
  goToThread: { label: 'Go to a thread', binding: 'Mod+p' },
  searchThread: { label: 'Search this thread', binding: 'Mod+f' },
  searchAll: { label: 'Search all conversations', binding: 'Mod+Shift+f' },
  sideQuestion: { label: 'Ask a side question', binding: 'Mod+;' },
  closeSplit: { label: 'Close the side-by-side thread', binding: 'Mod+\\' },
  changes: { label: 'Show or hide changes', binding: 'Mod+Shift+d' },
  toolActivity: { label: 'Cycle tool activity views', binding: 'Control+o' },
  terminal: { label: 'Show or hide the terminal', binding: 'Control+`' },
  needsYou: { label: 'Open Needs you inbox', binding: 'Mod+Shift+a' },
  nextWaiting: { label: 'Jump to next waiting request', binding: 'Mod+Shift+y' },
  spawnSubagent: { label: 'Spawn subagent…', binding: 'Mod+Shift+g' },
  prevTurn: { label: 'Jump to previous turn', binding: 'Mod+Alt+ArrowUp' },
  nextTurn: { label: 'Jump to next turn', binding: 'Mod+Alt+ArrowDown' },
  decreaseReasoning: { label: 'Decrease reasoning effort', binding: 'Control+Shift+,' },
  increaseReasoning: { label: 'Increase reasoning effort', binding: 'Control+Shift+.' },
  toggleRead: { label: 'Toggle thread read status', binding: 'Mod+Shift+u' },
  focusComposer: { label: 'Focus composer', binding: 'Mod+j' },
  stopActiveRun: { label: 'Stop active run', binding: 'Mod+Shift+x' },
  copyLastReply: { label: 'Copy last reply', binding: 'Mod+Shift+c' },
  toggleDictation: { label: 'Toggle voice dictation', binding: 'Mod+Shift+m' },
  toggleReadAloud: { label: 'Toggle read-aloud', binding: 'Mod+Alt+s' },
} as const
export type ApplicationShortcut = keyof typeof applicationShortcuts
type KeyEvent = Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'> & {
  code?: string
}

const physicalCodeToKey: Readonly<Record<string, string>> = {
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
  Semicolon: ';',
  Quote: "'",
  Backslash: '\\',
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Equal: '=',
}

const shiftedPunctuationToBase: Readonly<Record<string, string>> = {
  '<': ',',
  '>': '.',
  '?': '/',
  '~': '`',
  ':': ';',
  '"': "'",
  '|': '\\',
  '{': '[',
  '}': ']',
  _: '-',
  '+': '=',
}

function keyFromPhysicalCode(code?: string): string | undefined {
  if (!code) return undefined
  if (code in physicalCodeToKey) return physicalCodeToKey[code]
  if (code.startsWith('Key') && code.length === 4) return code.slice(3).toLowerCase()
  if (code.startsWith('Digit') && code.length === 6) return code.slice(5)
  return undefined
}

function resolveEventKey(event: KeyEvent): string {
  const lower = event.key.toLowerCase()
  if (event.shiftKey && event.key in shiftedPunctuationToBase) {
    return shiftedPunctuationToBase[event.key]!
  }
  const fromCode = keyFromPhysicalCode(event.code)
  // On macOS, Option/Alt rewrites event.key to symbols (e.g. Option+s -> "ß");
  // fall back to the physical key code when Alt is held or punctuation is shifted.
  if (fromCode && (event.altKey || (event.shiftKey && fromCode in shiftedPunctuationToBase))) {
    return fromCode
  }
  return lower
}

export const shortcutBinding = (id: ApplicationShortcut, overrides?: ShortcutOverrides) =>
  overrides?.[id] === undefined ? applicationShortcuts[id].binding : overrides[id]
export const shortcutMac = () =>
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
const normalized = (binding: string, mac: boolean) =>
  binding.replace('Mod', mac ? 'Meta' : 'Control').toLowerCase()
export function matchesApplicationShortcut(
  event: KeyEvent,
  id: ApplicationShortcut,
  overrides?: ShortcutOverrides,
  mac = shortcutMac(),
) {
  const binding = shortcutBinding(id, overrides)
  if (!binding) return false
  const parts = normalized(binding, mac).split('+')
  const key = parts.pop()
  if (!key) return false
  const modifiersMatch =
    event.metaKey === parts.includes('meta') &&
    event.ctrlKey === parts.includes('control') &&
    event.altKey === parts.includes('alt') &&
    event.shiftKey === parts.includes('shift')
  if (!modifiersMatch) return false
  const direct = event.key.toLowerCase()
  if (key === direct) return true
  if (key === resolveEventKey(event)) return true
  const fromCode = keyFromPhysicalCode(event.code)
  return fromCode !== undefined && key === fromCode
}

/** Returns 0-based tab index (0..8) when pressing Mod+1..9 without Shift/Alt, else null. */
export function workspaceTabShortcutIndex(event: KeyEvent, mac = shortcutMac()): number | null {
  const modPressed = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  if (!modPressed || event.altKey || event.shiftKey) return null
  const digit = /^[1-9]$/.test(event.key)
    ? event.key
    : event.code && /^Digit[1-9]$/.test(event.code)
      ? event.code.slice(5)
      : undefined
  return digit ? Number.parseInt(digit, 10) - 1 : null
}

export function captureApplicationShortcut(event: KeyEvent, mac = shortcutMac()) {
  if (
    ['Control', 'Meta', 'Alt', 'Shift', 'Dead', 'Unidentified', '+'].includes(event.key) ||
    !(event.ctrlKey || event.metaKey || event.altKey)
  )
    return undefined
  const resolvedKey =
    event.key.length === 1
      ? resolveEventKey(event)
      : /^(?:F[1-9]|F1[0-2]|Enter|Arrow(?:Left|Right|Up|Down))$/.test(event.key)
        ? event.key.toLowerCase()
        : undefined
  if (!resolvedKey) return undefined
  return [
    event.ctrlKey ? (mac ? 'Control' : 'Mod') : '',
    event.metaKey ? (mac ? 'Mod' : 'Meta') : '',
    event.altKey ? 'Alt' : '',
    event.shiftKey ? 'Shift' : '',
    resolvedKey,
  ]
    .filter(Boolean)
    .join('+')
}
export function shortcutConflict(
  id: ApplicationShortcut,
  binding: string,
  overrides: ShortcutOverrides,
  mac = shortcutMac(),
) {
  const canonical = normalized(binding, mac)
  const conflict = (Object.keys(applicationShortcuts) as ApplicationShortcut[]).find(
    (other) =>
      other !== id && normalized(shortcutBinding(other, overrides) ?? '', mac) === canonical,
  )
  if (conflict)
    return `Already used for: ${applicationShortcuts[conflict].label}. Unassign it first.`
  if (
    ['control+tab', 'control+shift+tab', 'meta+q', 'control+w', 'meta+w', 'alt+f4'].includes(
      canonical,
    )
  )
    return 'This shortcut belongs to the browser or operating system.'
  return undefined
}
export function applicationShortcutLabel(id: ApplicationShortcut, overrides: ShortcutOverrides) {
  return (
    shortcutBinding(id, overrides)
      ?.replace('Mod', shortcutMac() ? '⌘' : 'Ctrl')
      .replace('Control', 'Ctrl') ?? 'Unassigned'
  )
}
/** Thread actions the command palette offers in every view. The Threads view registers them with
 * these IDs; in other views the shell opens Threads first, then runs the registered command. */
export const threadCommands = {
  newThread: {
    id: 'tasks.new',
    title: 'New thread',
    aliases: ['new thread', 'new chat', 'start conversation'],
  },
  goToThread: {
    id: 'tasks.switch',
    title: 'Go to thread…',
    aliases: ['go to thread', 'find thread', 'switch thread'],
  },
  searchConversations: {
    id: 'tasks.search',
    title: 'Search conversations…',
    aliases: ['search messages', 'find message', 'search thread', 'find in conversation'],
  },
} as const satisfies Record<string, Omit<StudioCommand, 'run'>>
