import type { KeyboardClipboardEntry, KeyboardSnippet } from '../keyboard/keyboard-store'
import {
  KEYBOARD_SNIPPET_MAX_ITEMS,
  isSavedPromptSnippet,
  upsertSnippet,
} from '../keyboard/keyboard-store'
import type { RemoteInputMode } from './remote-desktop-controls'

// #91 Car composer speech & hands-free auto-send helpers
export const CAR_AUTO_SEND_DELAY_SECONDS = 3

export function latestAssistantReplyText(
  messages: readonly { role: string; text: string }[],
): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role === 'assistant') {
      const trimmed = message.text.trim()
      if (trimmed) return trimmed
    }
  }
  return ''
}

export function toSpokenReplyText(markdown: string, maxChars = 2500): string {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, ' Code block. ')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/[`*_#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (plain.length <= maxChars) return plain
  return plain.slice(0, maxChars).trimEnd()
}

// #92 Approval queue stepper & urgent deadline haptic helpers
export const APPROVAL_URGENT_HAPTIC_MS = 30_000

export function clampApprovalStepperIndex(index: number, count: number): number {
  if (count <= 0) return 0
  return Math.max(0, Math.min(count - 1, Math.floor(index)))
}

export function shouldTriggerUrgentApprovalHaptic(
  approvalId: string,
  remainingMs: number | undefined,
  alreadyWarned: ReadonlySet<string>,
): boolean {
  if (!approvalId || remainingMs === undefined) return false
  if (alreadyWarned.has(approvalId)) return false
  return remainingMs > 0 && remainingMs <= APPROVAL_URGENT_HAPTIC_MS
}

// #93 Message queue draft-preserving bulk clear helpers
export type ClearableQueueMessage = {
  readonly id: string
  readonly text?: string
  readonly steering?: boolean
}

export function extractClearableQueueTexts(
  messages: readonly ClearableQueueMessage[],
): readonly { id: string; text: string }[] {
  const result: { id: string; text: string }[] = []
  for (const message of messages) {
    if (message.steering) continue
    const trimmed = message.text?.trim() ?? ''
    if (!trimmed) continue
    result.push({ id: message.id, text: trimmed })
  }
  return result
}

export async function stashClearedQueuePrompts(
  messages: readonly ClearableQueueMessage[],
  savePrompt: (text: string) => Promise<void>,
): Promise<{ savedCount: number; failedCount: number }> {
  const texts = extractClearableQueueTexts(messages)
  let savedCount = 0
  let failedCount = 0
  for (const entry of texts) {
    try {
      await savePrompt(entry.text)
      savedCount += 1
    } catch {
      failedCount += 1
    }
  }
  return { savedCount, failedCount }
}

// #94 File review progress & mark-viewed-and-next helpers
export function computeFileReviewProgress(files: readonly { viewed: boolean }[]): {
  viewedCount: number
  totalCount: number
  percent: number
} {
  const totalCount = files.length
  if (totalCount === 0) return { viewedCount: 0, totalCount: 0, percent: 0 }
  let viewedCount = 0
  for (const file of files) {
    if (file.viewed) viewedCount += 1
  }
  return {
    viewedCount,
    totalCount,
    percent: Math.round((viewedCount / totalCount) * 100),
  }
}

export function nextReviewTargetAfterViewed(
  files: readonly { path: string; viewed: boolean }[],
  currentPath: string,
): string | null {
  const index = files.findIndex((file) => file.path === currentPath)
  const ordered = index >= 0 ? [...files.slice(index + 1), ...files.slice(0, index)] : [...files]
  const nextUnviewed = ordered.find((file) => file.path !== currentPath && !file.viewed)
  return nextUnviewed?.path ?? null
}

// #95 Remote desktop per-computer preference persistence & transport badge
export type RemoteDesktopPrefs = {
  readonly inputMode: RemoteInputMode
  readonly preferHttpFallback: boolean
}

export const DEFAULT_REMOTE_DESKTOP_PREFS: RemoteDesktopPrefs = {
  inputMode: 'direct-tap',
  preferHttpFallback: false,
}

export function remoteDesktopPrefsKey(profileId: string): string {
  return `dovo:remote-desktop-prefs.v1:${profileId}`
}

export function parseRemoteDesktopPrefs(raw: string | null | undefined): RemoteDesktopPrefs {
  if (!raw) return DEFAULT_REMOTE_DESKTOP_PREFS
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | null
    if (!parsed || typeof parsed !== 'object') return DEFAULT_REMOTE_DESKTOP_PREFS
    return {
      inputMode: parsed.inputMode === 'trackpad' ? 'trackpad' : 'direct-tap',
      preferHttpFallback: parsed.preferHttpFallback === true,
    }
  } catch {
    return DEFAULT_REMOTE_DESKTOP_PREFS
  }
}

export function serializeRemoteDesktopPrefs(prefs: RemoteDesktopPrefs): string {
  return JSON.stringify({
    inputMode: prefs.inputMode === 'trackpad' ? 'trackpad' : 'direct-tap',
    preferHttpFallback: prefs.preferHttpFallback === true,
  })
}

export function formatRemoteTransportBadge(
  transport: 'webrtc' | 'http-fallback',
  streamSupported: boolean,
): 'WebRTC' | 'WS' | 'HTTP' {
  if (transport === 'webrtc') return 'WebRTC'
  return streamSupported ? 'WS' : 'HTTP'
}

// #96 Devices offline reconnect & latency measurement helpers
export function countOfflineComputers(entries: readonly { connected: boolean }[]): number {
  let count = 0
  for (const entry of entries) {
    if (!entry.connected) count += 1
  }
  return count
}

export function formatLatencyMs(ms: number | null | undefined): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return null
  return `${Math.max(1, Math.round(ms))} ms`
}

export async function measureComputerLatency(
  probe: () => Promise<unknown>,
  now: () => number = () => Date.now(),
): Promise<number | null> {
  const startedAt = now()
  try {
    await probe()
    const elapsed = now() - startedAt
    if (!Number.isFinite(elapsed) || elapsed < 0) return null
    return Math.max(1, Math.round(elapsed))
  } catch {
    return null
  }
}

// #97 Mobile automations status & computer filter + quick-run guard
export type MobileAutomationStatusFilter = 'all' | 'attention' | 'failed' | 'running' | 'paused'

export function matchesMobileAutomationStatus(
  filter: MobileAutomationStatusFilter,
  item: {
    readonly needsAttention: boolean
    readonly latestStatus?: string | null
    readonly isPaused: boolean
  },
): boolean {
  switch (filter) {
    case 'all':
      return true
    case 'attention':
      return item.needsAttention
    case 'failed':
      return item.latestStatus === 'failed'
    case 'running':
      return item.latestStatus === 'running' || item.latestStatus === 'waiting'
    case 'paused':
      return item.isPaused
  }
}

export function canQuickRunAutomation(input: {
  readonly reachability: 'online' | 'connecting' | 'offline'
  readonly isRunning: boolean
  readonly disabled: boolean
}): boolean {
  return input.reachability === 'online' && !input.isRunning && !input.disabled
}

// #98 Mobile artifacts persisted filters & share formatting
export const MOBILE_ARTIFACTS_PREFS_KEY = 'dovo:mobile:artifacts-prefs.v1'

export type MobileArtifactFormatFilter = 'all' | 'markdown' | 'mdx' | 'html' | 'svg' | 'code'
export type MobileArtifactStateFilter = 'all' | 'active' | 'settled' | 'archived'
export type MobileArtifactSort = 'updated' | 'oldest' | 'title'
export type MobileArtifactLayout = 'preview' | 'list'

export type MobileArtifactsPrefs = {
  readonly format: MobileArtifactFormatFilter
  readonly state: MobileArtifactStateFilter
  readonly sort: MobileArtifactSort
  readonly layout: MobileArtifactLayout
}

export const DEFAULT_MOBILE_ARTIFACTS_PREFS: MobileArtifactsPrefs = {
  format: 'all',
  state: 'all',
  sort: 'updated',
  layout: 'preview',
}

const ARTIFACT_FORMATS = new Set<MobileArtifactFormatFilter>([
  'all',
  'markdown',
  'mdx',
  'html',
  'svg',
  'code',
])
const ARTIFACT_STATES = new Set<MobileArtifactStateFilter>(['all', 'active', 'settled', 'archived'])
const ARTIFACT_SORTS = new Set<MobileArtifactSort>(['updated', 'oldest', 'title'])

export function parseMobileArtifactsPrefs(raw: string | null | undefined): MobileArtifactsPrefs {
  if (!raw) return DEFAULT_MOBILE_ARTIFACTS_PREFS
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | null
    if (!parsed || typeof parsed !== 'object') return DEFAULT_MOBILE_ARTIFACTS_PREFS
    const format =
      typeof parsed.format === 'string' &&
      ARTIFACT_FORMATS.has(parsed.format as MobileArtifactFormatFilter)
        ? (parsed.format as MobileArtifactFormatFilter)
        : 'all'
    const state =
      typeof parsed.state === 'string' &&
      ARTIFACT_STATES.has(parsed.state as MobileArtifactStateFilter)
        ? (parsed.state as MobileArtifactStateFilter)
        : 'all'
    const sort =
      typeof parsed.sort === 'string' && ARTIFACT_SORTS.has(parsed.sort as MobileArtifactSort)
        ? (parsed.sort as MobileArtifactSort)
        : 'updated'
    const layout: MobileArtifactLayout = parsed.layout === 'list' ? 'list' : 'preview'
    return { format, state, sort, layout }
  } catch {
    return DEFAULT_MOBILE_ARTIFACTS_PREFS
  }
}

export function serializeMobileArtifactsPrefs(prefs: MobileArtifactsPrefs): string {
  return JSON.stringify(prefs)
}

export function buildArtifactShareMessage(
  artifact: {
    readonly title: string
    readonly threadTitle?: string
    readonly format: string
    readonly revision: number
  },
  computerName?: string,
): string {
  const meta = [
    `${artifact.format} v${artifact.revision}`,
    artifact.threadTitle?.trim() || '',
    computerName?.trim() || '',
  ]
    .filter(Boolean)
    .join(' · ')
  return meta ? `${artifact.title}\n${meta}` : artifact.title
}

// #99 Keyboard snippets search, categories & JSON backup/import
export type KeyboardSnippetCategory = 'prompt' | 'code' | 'review' | 'reply' | 'general'
export type KeyboardSnippetCategoryFilter = 'all' | KeyboardSnippetCategory

const VALID_SNIPPET_CATEGORIES = new Set<KeyboardSnippetCategory>([
  'prompt',
  'code',
  'review',
  'reply',
  'general',
])

export function isValidSnippetCategory(value: unknown): value is KeyboardSnippetCategory {
  return typeof value === 'string' && VALID_SNIPPET_CATEGORIES.has(value as KeyboardSnippetCategory)
}

export function inferSnippetCategory(
  snippet: Pick<KeyboardSnippet, 'title' | 'text' | 'shortcut' | 'category'>,
): KeyboardSnippetCategory {
  if (isValidSnippetCategory(snippet.category)) return snippet.category
  const haystack = `${snippet.title} ${snippet.shortcut ?? ''} ${snippet.text}`.toLowerCase()
  if (/\b(review|pr|diff|git|branch|commit|merge)\b/.test(haystack)) return 'review'
  if (/\b(ci|test|tests|fix|bug|code|lint|typecheck|build)\b/.test(haystack)) return 'code'
  if (/\b(reply|thanks|lgtm|approved|follow up|update)\b/.test(haystack)) return 'reply'
  if (haystack.includes('#') || /\b(prompt|summarize|explain|plan)\b/.test(haystack)) {
    return 'prompt'
  }
  return 'general'
}

export function filterKeyboardClipboard(
  entries: readonly KeyboardClipboardEntry[],
  query: string,
): readonly KeyboardClipboardEntry[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return entries
  return entries.filter((entry) =>
    `${entry.text} ${entry.sourceLabel ?? ''}`.toLowerCase().includes(needle),
  )
}

export function filterKeyboardSnippets(
  snippets: readonly KeyboardSnippet[],
  query: string,
  category: KeyboardSnippetCategoryFilter,
): readonly KeyboardSnippet[] {
  const needle = query.trim().toLowerCase()
  return snippets.filter((snippet) => {
    if (category !== 'all' && inferSnippetCategory(snippet) !== category) return false
    if (!needle) return true
    return `${snippet.title} ${snippet.shortcut ?? ''} ${snippet.text}`
      .toLowerCase()
      .includes(needle)
  })
}

export type ImportedSnippetDraft = {
  readonly title: string
  readonly text: string
  readonly shortcut?: string
  readonly category?: KeyboardSnippetCategory
}

export function exportSnippetsToJson(snippets: readonly KeyboardSnippet[]): string {
  const manual = snippets
    .filter((snippet) => !isSavedPromptSnippet(snippet))
    .map((snippet) => ({
      title: snippet.title,
      text: snippet.text,
      ...(snippet.shortcut ? { shortcut: snippet.shortcut } : {}),
      category: inferSnippetCategory(snippet),
    }))
  return JSON.stringify({ version: 1, snippets: manual }, null, 2)
}

export function parseImportedSnippetsJson(raw: string): {
  readonly snippets: readonly ImportedSnippetDraft[]
  readonly error?: string
} {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { snippets: [], error: 'Paste JSON snippet data to import.' }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return { snippets: [], error: 'Could not parse JSON snippet backup.' }
  }
  const rows = Array.isArray(parsed)
    ? parsed
    : parsed &&
        typeof parsed === 'object' &&
        Array.isArray((parsed as { snippets?: unknown }).snippets)
      ? (parsed as { snippets: unknown[] }).snippets
      : null
  if (!rows) {
    return { snippets: [], error: 'Expected a JSON array or an object with a snippets array.' }
  }
  const valid: ImportedSnippetDraft[] = []
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const item = row as Record<string, unknown>
    const title = typeof item.title === 'string' ? item.title.trim().slice(0, 80) : ''
    const text = typeof item.text === 'string' ? item.text.trim().slice(0, 8000) : ''
    if (!title || !text) continue
    const shortcut =
      typeof item.shortcut === 'string' && item.shortcut.trim()
        ? item.shortcut.trim().slice(0, 32)
        : undefined
    const category = isValidSnippetCategory(item.category) ? item.category : undefined
    valid.push({
      title,
      text,
      ...(shortcut ? { shortcut } : {}),
      ...(category ? { category } : {}),
    })
  }
  if (valid.length === 0) {
    return { snippets: [], error: 'No valid snippets found in JSON backup.' }
  }
  return { snippets: valid }
}

export function mergeImportedSnippets(
  existing: readonly KeyboardSnippet[],
  imported: readonly ImportedSnippetDraft[],
  makeId: () => string,
  now = new Date().toISOString(),
): {
  readonly next: KeyboardSnippet[]
  readonly addedCount: number
  readonly skippedCount: number
} {
  const seen = new Set(
    existing.map((snippet) => `${snippet.title.trim().toLowerCase()}\0${snippet.text.trim()}`),
  )
  let next: KeyboardSnippet[] = [...existing]
  let addedCount = 0
  let skippedCount = 0
  for (const draft of imported) {
    const key = `${draft.title.trim().toLowerCase()}\0${draft.text.trim()}`
    if (seen.has(key) || next.length >= KEYBOARD_SNIPPET_MAX_ITEMS) {
      skippedCount += 1
      continue
    }
    seen.add(key)
    next = upsertSnippet(next, {
      id: makeId(),
      title: draft.title,
      text: draft.text,
      shortcut: draft.shortcut,
      category: draft.category,
      now,
    })
    addedCount += 1
  }
  return { next, addedCount, skippedCount }
}
