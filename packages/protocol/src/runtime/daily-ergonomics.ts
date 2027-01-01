import { Schema } from 'effect'
import { mutableArray, mutableStruct, maxValue, minValue } from '../shared/schema.js'

// ---------------------------------------------------------------------------
// 1. Hunk-level Git staging & Commit Staged Only
// ---------------------------------------------------------------------------
export const hunkStageModeSchema = Schema.Literals(['stage', 'unstage'])
export type HunkStageMode = typeof hunkStageModeSchema.Type

export const hunkStageRequestSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 200),
  path: maxValue(minValue(Schema.String, 1), 4096),
  patch: maxValue(minValue(Schema.String, 1), 512_000),
  mode: hunkStageModeSchema,
  expectedHash: Schema.optional(maxValue(Schema.String, 128)),
})
export type HunkStageRequest = typeof hunkStageRequestSchema.Type

export const hunkStageResponseSchema = mutableStruct({
  ok: Schema.Boolean,
  mode: hunkStageModeSchema,
  path: Schema.String,
  stagedFiles: Schema.Number,
  unstagedFiles: Schema.Number,
  fileHash: Schema.optional(Schema.String),
})
export type HunkStageResponse = typeof hunkStageResponseSchema.Type

/** Build a valid single-hunk unified diff patch suitable for `git apply --cached --unidiff-zero`. */
export function buildSingleHunkPatch(input: {
  path: string
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  lines: readonly string[]
}): string {
  const cleanPath = input.path.replace(/^\/+/, '')
  const header = `diff --git a/${cleanPath} b/${cleanPath}\n--- a/${cleanPath}\n+++ b/${cleanPath}\n@@ -${input.oldStart},${input.oldLines} +${input.newStart},${input.newLines} @@`
  const body = input.lines.join('\n')
  return `${header}\n${body}\n`
}

// ---------------------------------------------------------------------------
// 2. 2-Click Pull Request Header Approval
// ---------------------------------------------------------------------------
export const prQuickApproveRequestSchema = mutableStruct({
  repositoryId: maxValue(minValue(Schema.String, 1), 200),
  number: Schema.Int.check(Schema.isGreaterThan(0)),
  expectedHeadSha: maxValue(minValue(Schema.String, 6), 128),
  body: Schema.optional(maxValue(Schema.String, 4000)),
})
export type PrQuickApproveRequest = typeof prQuickApproveRequestSchema.Type

export const prQuickApproveResponseSchema = mutableStruct({
  ok: Schema.Boolean,
  approved: Schema.Boolean,
  headSha: Schema.String,
  staleHead: Schema.optional(Schema.Boolean),
  currentHeadSha: Schema.optional(Schema.String),
})
export type PrQuickApproveResponse = typeof prQuickApproveResponseSchema.Type

export function canQuickApprovePull(input: {
  state?: string
  draft?: boolean
  viewerIsAuthor?: boolean
  alreadyApproved?: boolean
  headSha?: string
}): { allowed: boolean; reason?: string } {
  if (!input.headSha) return { allowed: false, reason: 'Missing head commit SHA' }
  if (input.state && input.state.toUpperCase() !== 'OPEN')
    return { allowed: false, reason: 'Pull request is not open' }
  if (input.draft) return { allowed: false, reason: 'Draft pull request cannot be quick-approved' }
  if (input.viewerIsAuthor)
    return { allowed: false, reason: 'You cannot approve your own pull request' }
  if (input.alreadyApproved) return { allowed: false, reason: 'Already approved on this revision' }
  return { allowed: true }
}

// ---------------------------------------------------------------------------
// 3. Active-Viewer Push Notification Suppression
// ---------------------------------------------------------------------------
export const viewerPresenceRequestSchema = mutableStruct({
  clientId: maxValue(minValue(Schema.String, 1), 200),
  taskId: Schema.NullOr(maxValue(minValue(Schema.String, 1), 200)),
  focused: Schema.Boolean,
  surface: Schema.optional(Schema.Literals(['desktop', 'web', 'mobile'])),
  ttlMs: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 5_000, maximum: 120_000 }))),
})
export type ViewerPresenceRequest = typeof viewerPresenceRequestSchema.Type

export const viewerPresenceLeaseSchema = mutableStruct({
  clientId: Schema.String,
  taskId: Schema.String,
  surface: Schema.Literals(['desktop', 'web', 'mobile']),
  expiresAtMs: Schema.Number,
})
export type ViewerPresenceLease = typeof viewerPresenceLeaseSchema.Type

export function isViewerPresenceSuppressingPush(
  leases: readonly ViewerPresenceLease[],
  taskId: string,
  nowMs: number,
  enabled: boolean,
): boolean {
  if (!enabled) return false
  return leases.some(
    (lease) => lease.taskId === taskId && lease.surface !== 'mobile' && lease.expiresAtMs > nowMs,
  )
}

// ---------------------------------------------------------------------------
// 4. Interactive MRU Thread Switcher & Drag-to-Mention
// ---------------------------------------------------------------------------
export const DOVO_THREAD_DRAG_MIME = 'application/x-dovo-thread'

export const threadDragPayloadSchema = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 200),
  runtimeId: Schema.optional(maxValue(Schema.String, 200)),
  title: maxValue(minValue(Schema.String, 1), 240),
})
export type ThreadDragPayload = typeof threadDragPayloadSchema.Type

export function pushMruThread(history: readonly string[], taskId: string, limit = 24): string[] {
  const trimmed = taskId.trim()
  if (!trimmed) return [...history]
  return [trimmed, ...history.filter((id) => id !== trimmed)].slice(0, Math.max(1, limit))
}

export function stepMruIndex(currentIndex: number, length: number, delta: number): number {
  if (length <= 0) return -1
  return (((currentIndex + delta) % length) + length) % length
}

export function formatDraggedThreadMention(payload: ThreadDragPayload): string {
  const safeTitle = payload.title.replace(/[\r\n\]]+/g, ' ').trim() || payload.taskId
  const ref = payload.runtimeId
    ? `studio:${payload.runtimeId}:thread:${payload.taskId}`
    : `thread:${payload.taskId}`
  return `[@${safeTitle}](${ref})`
}

export function formatDraggedLinkMention(rawUrl: string, title?: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return null
  }
  if (!/^https?:$/i.test(parsed.protocol)) return null
  const label = (
    title?.trim() || parsed.hostname + (parsed.pathname === '/' ? '' : parsed.pathname)
  )
    .replace(/[\r\n\]]+/g, ' ')
    .slice(0, 140)
  return `[${label}](${parsed.href})`
}

// ---------------------------------------------------------------------------
// 5. Cross-Thread `notifyOnCompletion` Wake-Ups
// ---------------------------------------------------------------------------
export const threadCompletionWatchSchema = mutableStruct({
  id: Schema.String,
  callerTaskId: Schema.String,
  targetTaskId: Schema.String,
  targetRuntimeId: Schema.optional(Schema.String),
  status: Schema.Literals(['watching', 'notified', 'cancelled']),
  createdAt: Schema.String,
  notifiedAt: Schema.optional(Schema.String),
  summary: Schema.optional(Schema.String),
})
export type ThreadCompletionWatch = typeof threadCompletionWatchSchema.Type

export const threadCompletionWatchRequestSchema = mutableStruct({
  callerTaskId: maxValue(minValue(Schema.String, 1), 200),
  targetTaskId: maxValue(minValue(Schema.String, 1), 200),
  targetRuntimeId: Schema.optional(maxValue(Schema.String, 200)),
})
export type ThreadCompletionWatchRequest = typeof threadCompletionWatchRequestSchema.Type

// ---------------------------------------------------------------------------
// 6. Reasoning-Budget Exhaustion Warning & ACP Mid-Turn Follow-Up
// ---------------------------------------------------------------------------
export const reasoningBudgetWarningSchema = mutableStruct({
  reasoningTokens: Schema.Number,
  outputTokens: Schema.Number,
  maxOutputTokens: Schema.Number,
  ratio: Schema.Number,
  truncated: Schema.Boolean,
  suggestedEffort: Schema.Literals(['medium', 'low']),
  message: Schema.String,
})
export type ReasoningBudgetWarning = typeof reasoningBudgetWarningSchema.Type

export function detectReasoningBudgetExhaustion(input: {
  reasoningTokens?: number
  outputTokens?: number
  maxOutputTokens?: number
  replyText?: string
}): ReasoningBudgetWarning | null {
  const reasoning = Math.max(0, input.reasoningTokens ?? 0)
  const output = Math.max(0, input.outputTokens ?? 0)
  const cap = Math.max(0, input.maxOutputTokens ?? 0)
  if (reasoning <= 0 || cap <= 0) return null
  const ratio = reasoning / cap
  const emptyReply = (input.replyText ?? '').trim().length === 0
  const truncated = emptyReply && reasoning >= cap * 0.5
  if (ratio < 0.8 && !truncated) return null
  const pct = Math.min(100, Math.round(ratio * 100))
  return {
    reasoningTokens: reasoning,
    outputTokens: output,
    maxOutputTokens: cap,
    ratio: Number(ratio.toFixed(3)),
    truncated,
    suggestedEffort: ratio >= 0.92 || truncated ? 'low' : 'medium',
    message: truncated
      ? `Reasoning used ${pct}% of the output budget (${reasoning.toLocaleString()} tokens) and left no final reply.`
      : `Reasoning consumed ${pct}% of the output token budget (${reasoning.toLocaleString()} / ${cap.toLocaleString()}).`,
  }
}

// ---------------------------------------------------------------------------
// 7. Terminal Command Blocks (OSC 133), Search & Split-Pane Zoom
// ---------------------------------------------------------------------------
export const terminalCommandBlockSchema = mutableStruct({
  id: Schema.String,
  terminalId: Schema.String,
  command: Schema.String,
  exitCode: Schema.optional(Schema.Number),
  startedAt: Schema.String,
  finishedAt: Schema.optional(Schema.String),
  startLine: Schema.Int,
  endLine: Schema.Int,
  outputPreview: Schema.String,
})
export type TerminalCommandBlock = typeof terminalCommandBlockSchema.Type

export type Osc133Marker =
  | { kind: 'prompt_start'; offset: number }
  | { kind: 'command_start'; offset: number }
  | { kind: 'command_executed'; offset: number }
  | { kind: 'command_finished'; offset: number; exitCode?: number }

const ESC = String.fromCharCode(0x1b)
const BEL = String.fromCharCode(0x07)
const OSC_133_PATTERN = new RegExp(
  `${ESC}\\]133;([ABCD])(?:;([^${BEL}${ESC}]*))?(?:${BEL}|${ESC}\\\\)`,
  'g',
)

/** Parse standard FinalTerm / Ghostty OSC 133 shell integration sequences from PTY output. */
export function parseOsc133Markers(chunk: string): Osc133Marker[] {
  const markers: Osc133Marker[] = []
  OSC_133_PATTERN.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = OSC_133_PATTERN.exec(chunk)) !== null) {
    const code = match[1]
    const param = match[2]?.trim()
    if (code === 'A') markers.push({ kind: 'prompt_start', offset: match.index })
    else if (code === 'B') markers.push({ kind: 'command_start', offset: match.index })
    else if (code === 'C') markers.push({ kind: 'command_executed', offset: match.index })
    else if (code === 'D') {
      const parsed = param !== undefined && param !== '' ? Number(param.split(';')[0]) : undefined
      markers.push({
        kind: 'command_finished',
        offset: match.index,
        exitCode: parsed !== undefined && Number.isFinite(parsed) ? parsed : undefined,
      })
    }
  }
  return markers
}

const ANSI_STRIP = new RegExp(
  `${ESC}(?:\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)|\\[[0-?]*[ -/]*[@-~])`,
  'g',
)

export function stripTerminalControlSequences(text: string): string {
  return text.replace(ANSI_STRIP, '')
}

export function extractOsc133CommandBlocks(
  rawStream: string,
  terminalId: string,
  nowIso = new Date().toISOString(),
): TerminalCommandBlock[] {
  const markers = parseOsc133Markers(rawStream)
  const blocks: TerminalCommandBlock[] = []
  let activeCommandStart: number | null = null
  let activeOutputStart: number | null = null
  let currentCommand = ''
  let blockIndex = 0

  const lineOf = (offset: number) => rawStream.slice(0, offset).split('\n').length - 1

  for (const marker of markers) {
    if (marker.kind === 'command_start') {
      activeCommandStart = marker.offset
      activeOutputStart = null
    } else if (marker.kind === 'command_executed' && activeCommandStart !== null) {
      currentCommand = stripTerminalControlSequences(
        rawStream.slice(activeCommandStart, marker.offset),
      )
        .replace(/\r/g, '')
        .trim()
      activeOutputStart = marker.offset
    } else if (marker.kind === 'command_finished' && activeOutputStart !== null) {
      const output = stripTerminalControlSequences(
        rawStream.slice(activeOutputStart, marker.offset),
      )
        .replace(/\r/g, '')
        .trim()
      blocks.push({
        id: `${terminalId}:cmd:${++blockIndex}`,
        terminalId,
        command: currentCommand || '(command)',
        exitCode: marker.exitCode,
        startedAt: nowIso,
        finishedAt: nowIso,
        startLine: lineOf(activeCommandStart ?? activeOutputStart),
        endLine: lineOf(marker.offset),
        outputPreview: output.slice(0, 8000),
      })
      activeCommandStart = null
      activeOutputStart = null
      currentCommand = ''
    }
  }
  return blocks
}

export interface TerminalScrollbackSearchOptions {
  caseSensitive?: boolean
  regex?: boolean
  wholeWord?: boolean
}

const isWordChar = (ch: string | undefined) => (ch !== undefined ? /[A-Za-z0-9_]/.test(ch) : false)

export function searchTerminalScrollback(
  text: string,
  query: string,
  caseSensitiveOrOptions: boolean | TerminalScrollbackSearchOptions = false,
): Array<{ line: number; start: number; end: number; preview: string }> {
  const options: TerminalScrollbackSearchOptions =
    typeof caseSensitiveOrOptions === 'boolean'
      ? { caseSensitive: caseSensitiveOrOptions }
      : caseSensitiveOrOptions
  const caseSensitive = Boolean(options.caseSensitive)
  const useRegex = Boolean(options.regex)
  const wholeWord = Boolean(options.wholeWord)
  const needle = query.trim()
  if (!needle) return []
  const lines = text.split('\n')
  const hits: Array<{ line: number; start: number; end: number; preview: string }> = []

  if (useRegex) {
    if (needle.length > 256) return []
    let pattern: RegExp
    try {
      const source = wholeWord ? `\\b(?:${needle})\\b` : needle
      pattern = new RegExp(source, caseSensitive ? 'g' : 'gi')
    } catch {
      return []
    }
    for (let i = 0; i < lines.length; i++) {
      const rawLine = lines[i] ?? ''
      pattern.lastIndex = 0
      let match: RegExpExecArray | null
      let guard = 0
      while ((match = pattern.exec(rawLine)) !== null && guard++ < 200) {
        const len = match[0].length
        if (len === 0) {
          pattern.lastIndex++
          continue
        }
        const idx = match.index
        hits.push({
          line: i,
          start: idx,
          end: idx + len,
          preview: rawLine.slice(Math.max(0, idx - 32), idx + len + 48),
        })
        if (hits.length >= 500) return hits
      }
    }
    return hits
  }

  const normalizedNeedle = caseSensitive ? needle : needle.toLowerCase()
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i] ?? ''
    const hay = caseSensitive ? rawLine : rawLine.toLowerCase()
    let pos = 0
    while (pos <= hay.length - normalizedNeedle.length) {
      const idx = hay.indexOf(normalizedNeedle, pos)
      if (idx === -1) break
      const end = idx + needle.length
      if (!wholeWord || (!isWordChar(rawLine[idx - 1]) && !isWordChar(rawLine[end]))) {
        hits.push({
          line: i,
          start: idx,
          end,
          preview: rawLine.slice(Math.max(0, idx - 32), end + 48),
        })
        if (hits.length >= 500) return hits
      }
      pos = idx + Math.max(1, normalizedNeedle.length)
    }
  }
  return hits
}

// ---------------------------------------------------------------------------
// 8. ACP Rewind, Delete, Logout, Quota URLs & MCP Apps `_meta` / `ui://`
// ---------------------------------------------------------------------------
export const acpQuotaPoolSchema = mutableStruct({
  id: Schema.String,
  label: Schema.String,
  remainingRatio: Schema.optional(Schema.Number),
  resetsAt: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
})
export type AcpQuotaPool = typeof acpQuotaPoolSchema.Type

export const acpRewindRequestSchema = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 200),
  cursorId: maxValue(minValue(Schema.String, 1), 256),
  rewindGit: Schema.optional(Schema.Boolean),
})
export type AcpRewindRequest = typeof acpRewindRequestSchema.Type

export const acpRewindResultSchema = mutableStruct({
  ok: Schema.Boolean,
  mode: Schema.Literals(['native_acp', 'checkpoint_fallback']),
  cursorId: Schema.String,
  rewoundGit: Schema.Boolean,
})
export type AcpRewindResult = typeof acpRewindResultSchema.Type

/** Filter out MCP Apps `ui://` resources so they are never leaked into raw model resource lists (OpenCode #69443). */
export function filterUiResourcesForModel<T extends { uri: string }>(resources: readonly T[]): T[] {
  return resources.filter((resource) => !resource.uri.toLowerCase().startsWith('ui://'))
}

/** Extract preserved `_meta` payload from ACP / MCP CallToolResult objects (Goose #14150). */
export function extractMcpAppMetaFromToolResult(
  result: unknown,
): Record<string, unknown> | undefined {
  if (!result || typeof result !== 'object') return undefined
  const meta = (result as { _meta?: unknown })._meta
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return undefined
  return meta as Record<string, unknown>
}

// ---------------------------------------------------------------------------
// 9. Glided, Dead-Time-Trimmed Agent Browser Clips
// ---------------------------------------------------------------------------
export const browserClipFrameSchema = mutableStruct({
  timestampMs: Schema.Number,
  changedPixelsRatio: Schema.Number,
  hasDomMutation: Schema.Boolean,
  click: Schema.optional(mutableStruct({ x: Schema.Number, y: Schema.Number })),
})
export type BrowserClipFrame = typeof browserClipFrameSchema.Type

export interface CursorWaypoint {
  tMs: number
  x: number
  y: number
  clickRingProgress?: number
}

/** Generate smooth 300ms cubic ease-out cursor glide waypoints for agent browser clips (T3 Code #52993). */
export function computeCursorGlideWaypoints(
  from: { x: number; y: number },
  to: { x: number; y: number },
  durationMs = 300,
  fps = 30,
): CursorWaypoint[] {
  const steps = Math.max(2, Math.round((Math.max(16, durationMs) / 1000) * Math.max(10, fps)))
  const points: CursorWaypoint[] = []
  for (let i = 0; i <= steps; i++) {
    const progress = i / steps
    const eased = 1 - Math.pow(1 - progress, 3)
    points.push({
      tMs: Math.round(progress * durationMs),
      x: Math.round((from.x + (to.x - from.x) * eased) * 10) / 10,
      y: Math.round((from.y + (to.y - from.y) * eased) * 10) / 10,
      ...(i === steps ? { clickRingProgress: 0 } : {}),
    })
  }
  return points
}

/** Trim static model-thinking dead stretches (> maxIdleMs) down to compact pacing while keeping active animations. */
export function trimDeadTimeSegments(
  frames: readonly BrowserClipFrame[],
  options: { maxIdleMs?: number; compressedIdleMs?: number; minPixelDelta?: number } = {},
): {
  keptFrames: Array<BrowserClipFrame & { outputTimestampMs: number }>
  originalDurationMs: number
  trimmedDurationMs: number
  savedMs: number
} {
  if (frames.length === 0)
    return { keptFrames: [], originalDurationMs: 0, trimmedDurationMs: 0, savedMs: 0 }
  const maxIdleMs = options.maxIdleMs ?? 1200
  const compressedIdleMs = options.compressedIdleMs ?? 400
  const minPixelDelta = options.minPixelDelta ?? 0.002

  const sorted = [...frames].sort((a, b) => a.timestampMs - b.timestampMs)
  const startMs = sorted[0]!.timestampMs
  const endMs = sorted.at(-1)!.timestampMs
  let timeShift = 0
  let idleRunStart: number | null = null
  const kept: Array<BrowserClipFrame & { outputTimestampMs: number }> = []

  for (let i = 0; i < sorted.length; i++) {
    const frame = sorted[i]!
    const isActive =
      i === 0 ||
      i === sorted.length - 1 ||
      Boolean(frame.click) ||
      frame.hasDomMutation ||
      frame.changedPixelsRatio >= minPixelDelta

    if (!isActive) {
      if (idleRunStart === null) idleRunStart = frame.timestampMs
      continue
    }

    if (idleRunStart !== null) {
      const idleDuration = frame.timestampMs - idleRunStart
      if (idleDuration > maxIdleMs) {
        timeShift += idleDuration - compressedIdleMs
      }
      idleRunStart = null
    }
    kept.push({
      ...frame,
      outputTimestampMs: Math.max(0, frame.timestampMs - startMs - timeShift),
    })
  }

  const originalDurationMs = Math.max(0, endMs - startMs)
  const trimmedDurationMs = kept.at(-1)?.outputTimestampMs ?? 0
  return {
    keptFrames: kept,
    originalDurationMs,
    trimmedDurationMs,
    savedMs: Math.max(0, originalDurationMs - trimmedDurationMs),
  }
}

// ---------------------------------------------------------------------------
// 10. Inline-Waveform Voice Composer & Mobile Space-Accept
// ---------------------------------------------------------------------------
export function appendWaveformSample(
  levels: readonly number[],
  rms: number,
  maxBars = 36,
): number[] {
  const clamped = Math.max(0.05, Math.min(1, Number.isFinite(rms) ? rms : 0.05))
  const next = [...levels, Number(clamped.toFixed(3))]
  return next.length > maxBars ? next.slice(next.length - maxBars) : next
}

export function shouldAcceptSuggestedPromptOnSpace(input: {
  draft: string
  suggestion?: string
  enabled: boolean
}): boolean {
  return input.enabled && input.draft.length === 0 && Boolean(input.suggestion?.trim())
}

// ---------------------------------------------------------------------------
// 11. Full-Session Thread Media Filmstrip
// ---------------------------------------------------------------------------
export const threadMediaItemSchema = mutableStruct({
  id: Schema.String,
  taskId: Schema.String,
  messageId: Schema.String,
  turnId: Schema.optional(Schema.String),
  attachmentId: Schema.String,
  name: Schema.String,
  mimeType: Schema.String,
  kind: Schema.Literals(['image', 'video', 'clip']),
  caption: Schema.optional(Schema.String),
  createdAt: Schema.String,
})
export type ThreadMediaItem = typeof threadMediaItemSchema.Type

export const threadMediaListResponseSchema = mutableStruct({
  items: mutableArray(threadMediaItemSchema),
  total: Schema.Int,
  nextCursor: Schema.optional(Schema.String),
})
export type ThreadMediaListResponse = typeof threadMediaListResponseSchema.Type

// ---------------------------------------------------------------------------
// 13. Side-by-Side Worktree Compare & Per-File / Per-Hunk Cherry-Pick
// ---------------------------------------------------------------------------
export const worktreeCompareFileSchema = mutableStruct({
  path: Schema.String,
  status: Schema.Literals(['only-left', 'only-right', 'both-same', 'both-different']),
  leftSummary: Schema.optional(Schema.String),
  rightSummary: Schema.optional(Schema.String),
  leftPatch: Schema.optional(Schema.String),
  rightPatch: Schema.optional(Schema.String),
  overlapLines: Schema.Int,
})
export type WorktreeCompareFile = typeof worktreeCompareFileSchema.Type

export const worktreeCompareResponseSchema = mutableStruct({
  leftTaskId: Schema.String,
  rightTaskId: Schema.String,
  leftBranch: Schema.String,
  rightBranch: Schema.String,
  files: mutableArray(worktreeCompareFileSchema),
})
export type WorktreeCompareResponse = typeof worktreeCompareResponseSchema.Type

export const worktreeCherryPickRequestSchema = mutableStruct({
  targetTaskId: maxValue(minValue(Schema.String, 1), 200),
  sourceTaskId: maxValue(minValue(Schema.String, 1), 200),
  paths: mutableArray(maxValue(minValue(Schema.String, 1), 4096)),
  hunkPatches: Schema.optional(Schema.Record(Schema.String, mutableArray(Schema.String))),
  createCheckpoint: Schema.optional(Schema.Boolean),
})
export type WorktreeCherryPickRequest = typeof worktreeCherryPickRequestSchema.Type

export const worktreeCherryPickResponseSchema = mutableStruct({
  ok: Schema.Boolean,
  appliedPaths: mutableArray(Schema.String),
  conflictedPaths: mutableArray(Schema.String),
  checkpointId: Schema.optional(Schema.String),
})
export type WorktreeCherryPickResponse = typeof worktreeCherryPickResponseSchema.Type

// ---------------------------------------------------------------------------
// 14. Same-Worktree Clean Thread Spawning & Command Center Split Mode
// ---------------------------------------------------------------------------
export const sharedWorktreeThreadRequestSchema = mutableStruct({
  sourceTaskId: maxValue(minValue(Schema.String, 1), 200),
  title: Schema.optional(maxValue(Schema.String, 200)),
  prompt: Schema.optional(maxValue(Schema.String, 64_000)),
  allowWhileSiblingRunning: Schema.optional(Schema.Boolean),
})
export type SharedWorktreeThreadRequest = typeof sharedWorktreeThreadRequestSchema.Type

// ---------------------------------------------------------------------------
// Section 2 Upgrades: MCP server.json, Automation Starters, Bot Wake Guard,
// Thread-Only Modifier Override, Right-Panel Link & Diff Comment Restore
// ---------------------------------------------------------------------------
export interface ParsedMcpServerJsonEntry {
  name: string
  description?: string
  transport: 'stdio' | 'http'
  command?: string
  args?: string[]
  url?: string
  envKeys: string[]
}

/** Parse standard MCP Registry `server.json` into Dovo MCP server configs without retaining secret values (Goose #11934). */
export function parseMcpServerJson(raw: unknown): ParsedMcpServerJsonEntry[] {
  if (!raw || typeof raw !== 'object') return []
  const obj = raw as Record<string, unknown>
  const list: Record<string, unknown>[] = Array.isArray(obj.servers)
    ? (obj.servers.filter((s) => s && typeof s === 'object') as Record<string, unknown>[])
    : [obj]
  const parsed: ParsedMcpServerJsonEntry[] = []

  for (const entry of list) {
    const name = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : ''
    if (!name) continue
    const description = typeof entry.description === 'string' ? entry.description.trim() : undefined

    const remotes = Array.isArray(entry.remotes) ? entry.remotes : []
    const httpRemote = remotes.find((r): r is Record<string, unknown> =>
      Boolean(r && typeof r === 'object' && typeof (r as { url?: unknown }).url === 'string'),
    )
    if (httpRemote && typeof httpRemote.url === 'string') {
      const headers = Array.isArray(httpRemote.headers) ? httpRemote.headers : []
      const envKeys = headers
        .map((h) => (h && typeof h === 'object' ? (h as { name?: unknown }).name : undefined))
        .filter((k): k is string => typeof k === 'string' && k.length > 0)
      parsed.push({ name, description, transport: 'http', url: httpRemote.url, envKeys })
      continue
    }

    const packages = Array.isArray(entry.packages) ? entry.packages : []
    const pkg = packages.find((p): p is Record<string, unknown> =>
      Boolean(p && typeof p === 'object'),
    )
    if (pkg) {
      const registry = typeof pkg.registryType === 'string' ? pkg.registryType : ''
      const id = typeof pkg.identifier === 'string' ? pkg.identifier : ''
      const command =
        registry === 'npm'
          ? 'npx'
          : registry === 'pypi'
            ? 'uvx'
            : typeof pkg.runtimeHint === 'string'
              ? pkg.runtimeHint
              : 'npx'
      const args = registry === 'npm' && id ? ['-y', id] : id ? [id] : []
      const envVars = Array.isArray(pkg.environmentVariables) ? pkg.environmentVariables : []
      const envKeys = envVars
        .map((v) => (v && typeof v === 'object' ? (v as { name?: unknown }).name : undefined))
        .filter((k): k is string => typeof k === 'string' && k.length > 0)
      parsed.push({ name, description, transport: 'stdio', command, args, envKeys })
    }
  }
  return parsed
}

export interface AutomationStarterExample {
  id: string
  name: string
  summary: string
  schedule: string
  prompt: string
}

/** Curated starter routines for Automations (T3 Code #53221). */
export const AUTOMATION_STARTER_EXAMPLES: readonly AutomationStarterExample[] = [
  {
    id: 'overnight-investigation',
    name: 'Overnight regression investigation',
    summary: 'At 02:00, reproduce a failing local check and prepare one tested fix for review.',
    schedule: '0 2 * * *',
    prompt:
      'Run the documented local regression checks. If one fails, reproduce the failure, fix one cause, rerun the failing check twice and run the surrounding tests. If checks pass or the problem cannot be reproduced, leave files unchanged.',
  },
  {
    id: 'dependency-update',
    name: 'Weekly dependency update',
    summary: 'On Monday at 06:00, prepare one compatible patch update and test its consumers.',
    schedule: '0 6 * * 1',
    prompt:
      'Inspect manifests and lockfiles. Prepare one compatible patch version update in this isolated worktree using the existing package manager. Use only approved package sources. Skip lifecycle scripts during installation. Test direct consumers, report before and after versions, verification and rollback. If no safe patch is available, leave files unchanged.',
  },
  {
    id: 'maintenance-round',
    name: 'Continuous code maintenance',
    summary: 'On weekdays at 03:00, check recent changes and fix one reproducible regression.',
    schedule: '0 3 * * 1-5',
    prompt:
      'Inspect the last day of local commits. Trace affected consumers and test the highest-risk path. Fix at most one reproducible regression. Keep the failing example and report before and after results. Leave files unchanged when no regression reproduces.',
  },
  {
    id: 'product-discovery',
    name: 'Product discovery review',
    summary: 'Each Friday, look for a repeated customer obstacle and propose a local experiment.',
    schedule: '0 13 * * 5',
    prompt:
      'Use only local project documentation, issue fixtures and tests. Find an obstacle supported by at least two independent examples. Cite the sources and affected workflow. Propose a small reversible experiment with a success measure and a counterexample. Report insufficient evidence when appropriate. Do not edit files or contact customers.',
  },
  {
    id: 'morning-pr-triage',
    name: 'Morning PR & CI triage',
    summary:
      'Summarize open PRs, failing checks, and review comments waiting on you every weekday at 9:00.',
    schedule: '0 9 * * 1-5',
    prompt:
      'Review open pull requests across my pinned repositories, list any failing CI checks or unanswered review comments, and highlight what needs my input first.',
  },
  {
    id: 'dependency-health-check',
    name: 'Weekly dependency & security check',
    summary:
      'Inspect outdated packages and advisories read-only every Monday without modifying files.',
    schedule: '0 10 * * 1',
    prompt:
      'Run read-only outdated and audit checks in the project checkout, group high-severity advisories first, and propose a small upgrade plan.',
  },
  {
    id: 'nightly-branch-hygiene',
    name: 'Daily stale branch & worktree check',
    summary:
      'Report merged branches and idle worktrees ready to archive at the end of the workday.',
    schedule: '30 17 * * 1-5',
    prompt:
      'List local branches and worktrees whose pull requests are already merged or closed, and confirm which ones are clean and safe to archive.',
  },
] as const

/** Hold scheduled Bot wake-ups while a human question or approval box is open on screen (Orca #64379). */
export function shouldHoldBotWakeup(input: {
  enabled: boolean
  pendingQuestionsCount: number
  pendingApprovalsCount: number
}): boolean {
  if (!input.enabled) return false
  return input.pendingQuestionsCount > 0 || input.pendingApprovalsCount > 0
}

/** Detect Cmd+Click / Ctrl+Click for thread-only model/effort overrides without mutating global defaults (Zed #66869). */
export function isThreadOnlyModifier(event: { metaKey?: boolean; ctrlKey?: boolean }): boolean {
  return Boolean(event.metaKey || event.ctrlKey)
}

/** Format a copyable reference link for whichever right-panel surface is currently focused (T3 Code nightly .6042). */
export function formatRightPanelReference(surface: {
  kind: 'diff' | 'pull' | 'browser' | 'terminal' | 'artifact'
  taskId: string
  runtimeId?: string
  path?: string
  line?: number
  url?: string
  terminalId?: string
  pullNumber?: number
  artifactId?: string
}): string {
  const prefix = surface.runtimeId ? `studio:${surface.runtimeId}:` : 'dovo://'
  if (surface.kind === 'diff' && surface.path) {
    return `${surface.path}${surface.line ? `:${surface.line}` : ''}`
  }
  if (surface.kind === 'pull' && surface.pullNumber) {
    return surface.url ?? `${prefix}pull/${surface.pullNumber}`
  }
  if (surface.kind === 'browser' && surface.url) {
    return surface.url
  }
  if (surface.kind === 'terminal' && surface.terminalId) {
    return `${prefix}terminal/${surface.terminalId}`
  }
  if (surface.kind === 'artifact' && surface.artifactId) {
    return `${prefix}artifact/${surface.artifactId}`
  }
  return `${prefix}thread/${surface.taskId}`
}

/** Restore attached diff review comments that were sent with a message when using "Edit from here" (T3 Code nightly .6042). */
export function restoreDiffCommentsForMessage<
  T extends { id: string; messageId?: string; path: string; body: string },
>(comments: readonly T[], targetMessageId: string): T[] {
  return comments.filter((c) => c.messageId === targetMessageId)
}
