import { randomUUID } from '@dovo/protocol'

export type QuickClipTransformId =
  | 'trim-single-line'
  | 'strip-ansi'
  | 'pretty-json'
  | 'url-decode'
  | 'camel-case'
  | 'snake-case'

export const QUICK_CLIP_TRANSFORMS: ReadonlyArray<{
  id: QuickClipTransformId
  label: string
}> = [
  { id: 'trim-single-line', label: 'Trim & 1-line' },
  { id: 'strip-ansi', label: 'Strip ANSI' },
  { id: 'pretty-json', label: 'Pretty JSON' },
  { id: 'url-decode', label: 'URL decode' },
  { id: 'camel-case', label: 'camelCase' },
  { id: 'snake-case', label: 'snake_case' },
]

// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_RE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g

function splitWords(input: string): string[] {
  return input
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
}

export function applyQuickClipTransform(
  text: string,
  kind: QuickClipTransformId,
): { ok: true; value: string } | { ok: false; error: string } {
  switch (kind) {
    case 'trim-single-line':
      return { ok: true, value: text.trim().replace(/\s+/g, ' ') }
    case 'strip-ansi':
      return { ok: true, value: text.replace(ANSI_ESCAPE_RE, '') }
    case 'pretty-json':
      try {
        return { ok: true, value: JSON.stringify(JSON.parse(text), null, 2) }
      } catch (cause) {
        return {
          ok: false,
          error: cause instanceof Error ? cause.message : 'Invalid JSON',
        }
      }
    case 'url-decode':
      try {
        return { ok: true, value: decodeURIComponent(text) }
      } catch {
        return { ok: false, error: 'Malformed URL-encoded text' }
      }
    case 'camel-case': {
      const words = splitWords(text)
      if (!words.length) return { ok: true, value: '' }
      const out = words
        .map((word, index) => {
          const lower = word.toLowerCase()
          return index === 0 ? lower : lower.charAt(0).toUpperCase() + lower.slice(1)
        })
        .join('')
      return { ok: true, value: out }
    }
    case 'snake-case': {
      const words = splitWords(text)
      return { ok: true, value: words.map((word) => word.toLowerCase()).join('_') }
    }
  }
}

const DEFAULT_SYNCED_VAULT_TTL_MS = 24 * 60 * 60 * 1000

export function formatClipRemainingTtl(
  input: {
    created: number
    shared: boolean
    expires?: number
    autoExpireMinutes?: number | null
    pinned?: boolean
  },
  nowMs = Date.now(),
): string | null {
  let expiresAt: number | null = null
  if (typeof input.expires === 'number' && Number.isFinite(input.expires)) {
    expiresAt = input.expires
  } else if (input.shared) {
    expiresAt = input.created + DEFAULT_SYNCED_VAULT_TTL_MS
  } else if (
    !input.pinned &&
    typeof input.autoExpireMinutes === 'number' &&
    input.autoExpireMinutes > 0
  ) {
    expiresAt = input.created + input.autoExpireMinutes * 60_000
  }
  if (expiresAt === null) return null
  const remainingMs = expiresAt - nowMs
  if (remainingMs <= 0) return 'Expiring'
  const totalMinutes = Math.ceil(remainingMs / 60_000)
  if (totalMinutes < 60) return `${totalMinutes}m TTL`
  const hours = Math.floor(totalMinutes / 60)
  const mins = totalMinutes % 60
  if (hours < 48) return mins > 0 ? `${hours}h ${mins}m TTL` : `${hours}h TTL`
  return `${Math.ceil(hours / 24)}d TTL`
}

export type NoteStarterTemplate = {
  id: string
  label: string
  title: string
  text: string
}

export const NOTE_STARTER_TEMPLATES: readonly NoteStarterTemplate[] = [
  {
    id: 'standup',
    label: 'Standup',
    title: 'Daily Standup',
    text: '## Yesterday\n- \n\n## Today\n- \n\n## Blockers\n- None\n',
  },
  {
    id: 'bug-repro',
    label: 'Bug repro',
    title: 'Bug Repro',
    text: '## Summary\n\n## Steps to reproduce\n1. \n2. \n\n## Expected\n\n## Actual\n',
  },
  {
    id: 'pr-checklist',
    label: 'PR checklist',
    title: 'PR Review Checklist',
    text: '- [ ] Scope matches issue / request\n- [ ] Edge cases & error handling covered\n- [ ] Tests added and passing\n- [ ] No stray debug logs or secrets\n',
  },
  {
    id: 'meeting-notes',
    label: 'Meeting notes',
    title: 'Meeting Notes',
    text: '## Attendees\n- \n\n## Decisions\n- \n\n## Action items\n- [ ] \n',
  },
]

export function sortLauncherNotes<T extends { pinned?: boolean; updatedAt: number }>(
  notes: readonly T[],
): T[] {
  return [...notes].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)))
}

export type LauncherNoteBackupItem = {
  id: string
  title: string
  text: string
  updatedAt: number
  pinned?: boolean
}

export function serializeNotesBackupJson(notes: readonly LauncherNoteBackupItem[]): string {
  return (
    JSON.stringify(
      {
        version: 1,
        exportedAt: new Date().toISOString(),
        notes,
      },
      null,
      2,
    ) + '\n'
  )
}

export function serializeNotesBackupMarkdown(notes: readonly LauncherNoteBackupItem[]): string {
  return notes
    .map(
      (note) =>
        `# ${note.title || 'Untitled'}${note.pinned ? ' (Pinned)' : ''}\n\n${note.text.trim()}\n`,
    )
    .join('\n---\n\n')
}

export function parseNotesBackup(
  raw: string,
  createId: () => string,
  fallbackTitle = 'Imported Note',
): LauncherNoteBackupItem[] {
  const trimmed = raw.trim()
  if (!trimmed) return []
  try {
    const parsed = JSON.parse(trimmed) as unknown
    const rows = Array.isArray(parsed)
      ? parsed
      : parsed &&
          typeof parsed === 'object' &&
          Array.isArray((parsed as { notes?: unknown[] }).notes)
        ? (parsed as { notes: unknown[] }).notes
        : null
    if (rows) {
      return rows
        .filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === 'object')
        .map((row) => ({
          id: typeof row.id === 'string' && row.id ? row.id : createId(),
          title:
            typeof row.title === 'string' && row.title.trim() ? row.title.trim() : fallbackTitle,
          text: typeof row.text === 'string' ? row.text : '',
          updatedAt:
            typeof row.updatedAt === 'number' && Number.isFinite(row.updatedAt)
              ? row.updatedAt
              : Date.now(),
          ...(row.pinned === true ? { pinned: true } : {}),
        }))
    }
  } catch {
    // Fall back to Markdown import.
  }
  const headingMatch = /^#\s+(.+?)\r?\n([\s\S]*)$/.exec(trimmed)
  return [
    {
      id: createId(),
      title: headingMatch ? headingMatch[1]!.trim() : fallbackTitle,
      text: headingMatch ? headingMatch[2]!.trim() : trimmed,
      updatedAt: Date.now(),
    },
  ]
}

export type PomodoroPhase = 'focus' | 'short-break' | 'long-break'

export function nextPomodoroStage(
  currentPhase: PomodoroPhase,
  completedFocusRounds: number,
): {
  phase: PomodoroPhase
  minutes: number
  label: string
  completedFocusRounds: number
} {
  if (currentPhase === 'focus') {
    const nextRounds = completedFocusRounds + 1
    if (nextRounds % 4 === 0) {
      return {
        phase: 'long-break',
        minutes: 15,
        label: `Long Break (Round ${nextRounds})`,
        completedFocusRounds: nextRounds,
      }
    }
    return {
      phase: 'short-break',
      minutes: 5,
      label: `Short Break (Round ${nextRounds})`,
      completedFocusRounds: nextRounds,
    }
  }
  return {
    phase: 'focus',
    minutes: 25,
    label: `Focus · Round ${completedFocusRounds + 1}`,
    completedFocusRounds,
  }
}

export function playFocusTimerChime(): void {
  if (typeof window === 'undefined') return
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioCtx) return
  try {
    const ctx = new AudioCtx()
    const now = ctx.currentTime
    const notes = [523.25, 659.25, 783.99]
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, now + idx * 0.14)
      gain.gain.setValueAtTime(0.0001, now + idx * 0.14)
      gain.gain.exponentialRampToValueAtTime(0.12, now + idx * 0.14 + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.35)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now + idx * 0.14)
      osc.stop(now + idx * 0.14 + 0.36)
    })
    setTimeout(() => {
      void ctx.close().catch(() => {})
    }, 1200)
  } catch {
    // Ignore autoplay or audio context errors.
  }
}

const CLOCK_HOUR12_KEY = 'dovo:launcher:world-clocks:hour12'

export function readWorldClockHour12(
  storage: Pick<Storage, 'getItem'> | null | undefined,
): boolean {
  if (!storage) return false
  try {
    return storage.getItem(CLOCK_HOUR12_KEY) === 'true'
  } catch {
    return false
  }
}

export function writeWorldClockHour12(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  hour12: boolean,
): void {
  if (!storage) return
  try {
    storage.setItem(CLOCK_HOUR12_KEY, hour12 ? 'true' : 'false')
  } catch {
    // Ignore storage errors.
  }
}

export function listAllIanaTimeZones(fallback: readonly string[]): string[] {
  try {
    const supported = (
      Intl as unknown as { supportedValuesOf?: (key: string) => string[] }
    ).supportedValuesOf?.('timeZone')
    if (Array.isArray(supported) && supported.length > 0) {
      return [...new Set(['UTC', ...supported])]
    }
  } catch {
    // Fall back to curated zones.
  }
  return [...new Set(['UTC', ...fallback])]
}

export function defaultLabelForTimeZone(timeZone: string): string {
  if (timeZone === 'UTC') return 'UTC'
  const segment = timeZone.split('/').pop() ?? timeZone
  return segment.replace(/_/g, ' ')
}

export function formatAllWorldClocksSummary(
  zones: ReadonlyArray<{ label: string; timeZone: string }>,
  date: Date,
  hour12: boolean,
  offsetLabel: string,
): string {
  const header = offsetLabel === 'Now' ? 'World Clocks (Now)' : `World Clocks (${offsetLabel})`
  const lines = zones.map((zone) => {
    const time = new Intl.DateTimeFormat(undefined, {
      timeZone: zone.timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12,
    }).format(date)
    const day = new Intl.DateTimeFormat(undefined, {
      timeZone: zone.timeZone,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }).format(date)
    return `${zone.label}: ${time} (${day})`
  })
  return `${header}\n${lines.join('\n')}`
}

export type ParsedTimestampResult = {
  epochSeconds: number
  epochMs: number
  isoUtc: string
  localString: string
  relative: string
  detectedKind: 'unix-seconds' | 'unix-ms' | 'iso'
}

export function formatRelativeTimestamp(targetMs: number, nowMs = Date.now()): string {
  const diffSec = Math.round((targetMs - nowMs) / 1000)
  const abs = Math.abs(diffSec)
  const suffix = diffSec >= 0 ? 'from now' : 'ago'
  if (abs < 5) return 'just now'
  if (abs < 60) return `${abs}s ${suffix}`
  const mins = Math.round(abs / 60)
  if (mins < 60) return `${mins}m ${suffix}`
  const hours = Math.round(mins / 60)
  if (hours < 48) return `${hours}h ${suffix}`
  const days = Math.round(hours / 24)
  return `${days}d ${suffix}`
}

export function parseEpochOrIsoInput(
  raw: string,
  nowMs = Date.now(),
): ParsedTimestampResult | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed)
    if (!Number.isFinite(num)) return null
    const abs = Math.abs(num)
    const isMs = abs >= 1e11
    const epochMs = Math.round(isMs ? num : num * 1000)
    const date = new Date(epochMs)
    if (!Number.isFinite(date.getTime())) return null
    return {
      epochSeconds: Math.floor(epochMs / 1000),
      epochMs,
      isoUtc: date.toISOString(),
      localString: date.toLocaleString(),
      relative: formatRelativeTimestamp(epochMs, nowMs),
      detectedKind: isMs ? 'unix-ms' : 'unix-seconds',
    }
  }
  const parsedMs = Date.parse(trimmed)
  if (!Number.isFinite(parsedMs)) return null
  const date = new Date(parsedMs)
  return {
    epochSeconds: Math.floor(parsedMs / 1000),
    epochMs: parsedMs,
    isoUtc: date.toISOString(),
    localString: date.toLocaleString(),
    relative: formatRelativeTimestamp(parsedMs, nowMs),
    detectedKind: 'iso',
  }
}

const CROCKFORD_BASE32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

function fillRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < length; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  return bytes
}

export function generateUuidV4(): string {
  return randomUUID()
}

export function generateUlid(nowMs = Date.now()): string {
  let time = Math.max(0, Math.floor(nowMs))
  let timeChars = ''
  for (let i = 0; i < 10; i++) {
    timeChars = CROCKFORD_BASE32[time % 32]! + timeChars
    time = Math.floor(time / 32)
  }
  const randBytes = fillRandomBytes(16)
  let randChars = ''
  for (let i = 0; i < 16; i++) {
    randChars += CROCKFORD_BASE32[randBytes[i]! % 32]!
  }
  return timeChars + randChars
}

export function generateRandomHex(byteLength = 16): string {
  const bytes = fillRandomBytes(Math.max(4, Math.min(64, byteLength)))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function generateRandomBase64Url(byteLength = 24): string {
  const bytes = fillRandomBytes(Math.max(4, Math.min(64, byteLength)))
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export type LocalIdKind = 'uuid' | 'ulid' | 'hex' | 'base64url'

export function generateBulkIds(kind: LocalIdKind, count: number): string[] {
  const safeCount = Math.max(1, Math.min(50, Math.floor(count)))
  const out: string[] = []
  for (let i = 0; i < safeCount; i++) {
    if (kind === 'uuid') out.push(generateUuidV4())
    else if (kind === 'ulid') out.push(generateUlid())
    else if (kind === 'hex') out.push(generateRandomHex(16))
    else out.push(generateRandomBase64Url(24))
  }
  return out
}

export function sortJsonKeysRecursive(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sortJsonKeysRecursive(item))
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(record).sort((a, b) => a.localeCompare(b))) {
      sorted[key] = sortJsonKeysRecursive(record[key])
    }
    return sorted
  }
  return value
}

export type JsonToolAction = 'pretty2' | 'pretty4' | 'minify' | 'escape' | 'unescape'

export function formatJsonTool(
  raw: string,
  options: { action: JsonToolAction; sortKeys?: boolean },
): { ok: true; output: string } | { ok: false; error: string } {
  if (options.action === 'escape') {
    return { ok: true, output: JSON.stringify(raw) }
  }
  if (options.action === 'unescape') {
    try {
      const trimmed = raw.trim()
      const parsed = JSON.parse(
        trimmed.startsWith('"') && trimmed.endsWith('"') ? trimmed : `"${trimmed}"`,
      ) as unknown
      if (typeof parsed !== 'string') {
        return { ok: false, error: 'Input did not decode to a string.' }
      }
      return { ok: true, output: parsed }
    } catch (cause) {
      return {
        ok: false,
        error: cause instanceof Error ? cause.message : 'Invalid escaped string.',
      }
    }
  }
  try {
    const parsed = JSON.parse(raw) as unknown
    const prepared = options.sortKeys ? sortJsonKeysRecursive(parsed) : parsed
    const indent = options.action === 'pretty2' ? 2 : options.action === 'pretty4' ? 4 : undefined
    return { ok: true, output: JSON.stringify(prepared, null, indent) }
  } catch (cause) {
    return {
      ok: false,
      error: cause instanceof Error ? cause.message : 'Invalid JSON',
    }
  }
}

export function computeCropPixelDimensions(
  region: { w: number; h: number } | undefined,
  naturalWidth: number,
  naturalHeight: number,
): { width: number; height: number } | null {
  if (!region || naturalWidth <= 0 || naturalHeight <= 0) return null
  return {
    width: Math.max(1, Math.round(region.w * naturalWidth)),
    height: Math.max(1, Math.round(region.h * naturalHeight)),
  }
}
