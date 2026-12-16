import { Schema } from 'effect'

// ============================================================================
// 1. Verified Paste Delivery Gating
// ============================================================================

export type PasteDeliveryReason =
  | 'verified-dovo'
  | 'verified-external'
  | 'best-effort-allowed'
  | 'target-verification-failed'
  | 'target-missing'
  | 'automation-unavailable'

export type PasteDeliveryResult = {
  status: 'pasted' | 'copied-only'
  reason: PasteDeliveryReason
  targetApp?: string
}

export type PasteDecisionInput = {
  hasVerifiedDovoWindow: boolean
  hasCapturedExternalTarget: boolean
  externalTargetVerified: boolean
  allowBestEffortFallback: boolean
}

export type PasteDispatchDecision =
  | { dispatch: 'dovo-webcontents'; reason: 'verified-dovo' }
  | { dispatch: 'os-paste-verified'; reason: 'verified-external' }
  | { dispatch: 'os-paste-best-effort'; reason: 'best-effort-allowed' }
  | { dispatch: 'copy-only'; reason: 'target-verification-failed' | 'target-missing' }

/** Pure decision gate for clipboard/dictation paste delivery.
 * Invariant: if a captured external target failed verification (disappeared, PID changed,
 * or activation failed), NEVER dispatch OS paste — always fall back to copy-only. */
export function evaluatePasteDelivery(input: PasteDecisionInput): PasteDispatchDecision {
  if (input.hasVerifiedDovoWindow) {
    return { dispatch: 'dovo-webcontents', reason: 'verified-dovo' }
  }
  if (input.hasCapturedExternalTarget) {
    if (input.externalTargetVerified) {
      return { dispatch: 'os-paste-verified', reason: 'verified-external' }
    }
    return { dispatch: 'copy-only', reason: 'target-verification-failed' }
  }
  if (input.allowBestEffortFallback) {
    return { dispatch: 'os-paste-best-effort', reason: 'best-effort-allowed' }
  }
  return { dispatch: 'copy-only', reason: 'target-missing' }
}

// ============================================================================
// 2. Quick Task Draft Prefill Conflict Guard
// ============================================================================

export type DraftPrefillExisting = {
  text: string
  runtimeId: string
  delegate: boolean
}

export type DraftPrefillIncoming = {
  prompt: string
  runtimeId?: string
  delegate?: boolean
}

export type DraftPrefillEvaluation =
  | { kind: 'noop' }
  | { kind: 'apply-direct'; next: DraftPrefillExisting }
  | { kind: 'conflict'; existing: DraftPrefillExisting; incoming: DraftPrefillIncoming }

/** Pure guard preventing an incoming delegation/Quick AI prefill for Computer B from silently
 * mutating or appending into an unfinished draft targeting Computer A. */
export function evaluateDraftPrefillConflict(
  existing: DraftPrefillExisting,
  incoming: DraftPrefillIncoming,
): DraftPrefillEvaluation {
  const prompt = incoming.prompt.trim()
  if (!prompt) return { kind: 'noop' }

  const hasExistingText = existing.text.trim().length > 0
  if (!hasExistingText) {
    return {
      kind: 'apply-direct',
      next: {
        text: incoming.prompt,
        runtimeId: incoming.runtimeId || existing.runtimeId,
        delegate: Boolean(incoming.delegate),
      },
    }
  }

  const runtimeDiffers =
    Boolean(incoming.runtimeId) &&
    Boolean(existing.runtimeId) &&
    incoming.runtimeId !== existing.runtimeId
  const delegateDiffers =
    incoming.delegate !== undefined && Boolean(incoming.delegate) !== existing.delegate

  if (runtimeDiffers || delegateDiffers) {
    return { kind: 'conflict', existing, incoming }
  }

  return {
    kind: 'apply-direct',
    next: {
      text: [existing.text, incoming.prompt].filter(Boolean).join('\n\n'),
      runtimeId: existing.runtimeId || incoming.runtimeId || '',
      delegate: existing.delegate || Boolean(incoming.delegate),
    },
  }
}

export type DraftPrefillResolution = 'separate' | 'append' | 'keep'

/** Apply the user's explicit conflict resolution choice. */
export function resolveDraftPrefillConflict(
  existing: DraftPrefillExisting,
  incoming: DraftPrefillIncoming,
  choice: DraftPrefillResolution,
): DraftPrefillExisting {
  if (choice === 'keep') return existing
  if (choice === 'separate') {
    return {
      text: incoming.prompt,
      runtimeId: incoming.runtimeId || existing.runtimeId,
      delegate: Boolean(incoming.delegate),
    }
  }
  return {
    text: [existing.text, incoming.prompt].filter(Boolean).join('\n\n'),
    runtimeId: existing.runtimeId,
    delegate: existing.delegate,
  }
}

// ============================================================================
// 3. Launcher Navigation Stack & Deterministic Escape
// ============================================================================

export type LauncherNavFrame = {
  page: string
  query: string
  scope: string
  selectedId?: string
  scrollTop: number
  historyFilter: string
}

const MAX_NAV_STACK_DEPTH = 16

export function pushLauncherFrame(
  stack: readonly LauncherNavFrame[],
  frame: LauncherNavFrame,
): LauncherNavFrame[] {
  const next = [...stack, frame]
  return next.length > MAX_NAV_STACK_DEPTH ? next.slice(next.length - MAX_NAV_STACK_DEPTH) : next
}

export function popLauncherFrame(stack: readonly LauncherNavFrame[]): {
  frame: LauncherNavFrame | undefined
  rest: LauncherNavFrame[]
} {
  if (stack.length === 0) return { frame: undefined, rest: [] }
  return {
    frame: stack[stack.length - 1],
    rest: stack.slice(0, -1),
  }
}

export type LauncherEscapeInput = {
  actionPanelOpen: boolean
  dictationActive: boolean
  inlineOverlayOpen: boolean
  stackDepth: number
  atRootSearch: boolean
}

export type LauncherEscapeAction =
  | 'close-action-panel'
  | 'cancel-dictation'
  | 'close-inline-overlay'
  | 'pop-frame'
  | 'return-root'
  | 'dismiss-popup'

/** Deterministic Escape priority order for the desktop launcher popup. */
export function resolveLauncherEscape(input: LauncherEscapeInput): LauncherEscapeAction {
  if (input.actionPanelOpen) return 'close-action-panel'
  if (input.dictationActive) return 'cancel-dictation'
  if (input.inlineOverlayOpen) return 'close-inline-overlay'
  if (input.stackDepth > 0) return 'pop-frame'
  if (!input.atRootSearch) return 'return-root'
  return 'dismiss-popup'
}

// ============================================================================
// 4. Frozen Action Panel Target & Stable Selection
// ============================================================================

export type FrozenActionTargetResolution<T extends { id: string }> =
  | { status: 'resolved'; item: T }
  | { status: 'unavailable'; targetId: string }

/** Bind an open Action Panel strictly to its frozen target ID so live list arrivals or
 * removals never execute an action on a different row. */
export function resolveFrozenActionTarget<T extends { id: string }>(
  frozenTargetId: string,
  rows: readonly T[],
): FrozenActionTargetResolution<T> {
  const match = rows.find((row) => row.id === frozenTargetId)
  if (match) return { status: 'resolved', item: match }
  return { status: 'unavailable', targetId: frozenTargetId }
}

/** Keep a user-selected row identity pinned across live result arrivals until the user
 * changes query/selection or that row disappears. */
export function resolveStableSelection<T extends { id: string }>(
  selectedId: string | undefined,
  rows: readonly T[],
): { index: number; id: string | undefined } {
  if (rows.length === 0) return { index: -1, id: undefined }
  if (selectedId) {
    const idx = rows.findIndex((row) => row.id === selectedId)
    if (idx >= 0) return { index: idx, id: selectedId }
  }
  return { index: 0, id: rows[0]!.id }
}

// ============================================================================
// 5. Named Launcher Window Presets & Top-Anchored Display Clamping
// ============================================================================

export const launcherWindowPresetSchema = Schema.Literals([
  'search',
  'split',
  'task',
  'dictation-compact',
  'dictation-review',
])
export type LauncherWindowPreset = Schema.Schema.Type<typeof launcherWindowPresetSchema>

export const launcherBlurPolicySchema = Schema.Literals(['dismiss', 'keep'])
export type LauncherBlurPolicy = Schema.Schema.Type<typeof launcherBlurPolicySchema>

export const LAUNCHER_WINDOW_PRESETS: Readonly<
  Record<
    LauncherWindowPreset,
    { width: number; height: number; minWidth: number; minHeight: number }
  >
> = {
  search: { width: 720, height: 540, minWidth: 520, minHeight: 400 },
  split: { width: 880, height: 620, minWidth: 640, minHeight: 460 },
  task: { width: 720, height: 580, minWidth: 520, minHeight: 420 },
  'dictation-compact': { width: 500, height: 196, minWidth: 420, minHeight: 168 },
  'dictation-review': { width: 640, height: 390, minWidth: 480, minHeight: 300 },
}

export type LauncherWorkArea = { x: number; y: number; width: number; height: number }

/** Compute display-clamped bounds for a named launcher preset while anchoring the top edge
 * near the existing window top (or 1/4 down the display on initial open) so the search bar
 * never jumps vertically when expanding into split view. */
export function launcherWindowPresetBounds(
  preset: LauncherWindowPreset,
  display: LauncherWorkArea,
  currentBounds?: LauncherWorkArea,
): LauncherWorkArea {
  const spec = LAUNCHER_WINDOW_PRESETS[preset]
  const width = Math.min(
    display.width,
    Math.max(Math.min(spec.minWidth, display.width), spec.width),
  )
  const height = Math.min(
    display.height,
    Math.max(Math.min(spec.minHeight, display.height), spec.height),
  )
  const idealX = currentBounds
    ? Math.round(currentBounds.x + (currentBounds.width - width) / 2)
    : display.x + Math.round((display.width - width) / 2)
  const idealY = currentBounds
    ? currentBounds.y
    : display.y + Math.round(Math.max(24, (display.height - height) / 4))
  const maxX = display.x + Math.max(0, display.width - width)
  const maxY = display.y + Math.max(0, display.height - height)
  return {
    x: Math.min(maxX, Math.max(display.x, idealX)),
    y: Math.min(maxY, Math.max(display.y, idealY)),
    width,
    height,
  }
}

// ============================================================================
// 6. Shared Composable Query Parser (Desktop Launcher + In-App Command Palette)
// ============================================================================

export type LauncherQueryChip =
  | { kind: 'computer'; value: string; raw: string }
  | { kind: 'pr'; number: number; raw: string }
  | { kind: 'status'; value: 'needs-me' | 'failed' | 'running'; raw: string }
  | { kind: 'mode'; value: 'file' | 'clip' | 'thread' | 'commands'; raw: string }

export type ParsedLauncherQuery = {
  raw: string
  text: string
  chips: readonly LauncherQueryChip[]
  computer?: string
  prNumber?: number
  status?: 'needs-me' | 'failed' | 'running'
  mode?: 'file' | 'clip' | 'thread' | 'commands'
}

/** Parse composable prefixes (`@computer`, `#482`, `needs:me`, `is:failed`, `is:running`,
 * `file:`, `clip:`, `thread:`, `>`) cleanly without clobbering ordinary text or URLs. */
export function parseLauncherQuery(raw: string): ParsedLauncherQuery {
  const trimmed = raw.trim()
  if (!trimmed) return { raw, text: '', chips: [] }

  // Leading ">" enters commands-only mode (VS Code / Linear convention).
  if (trimmed.startsWith('>')) {
    const rest = trimmed.slice(1).trim()
    const chip: LauncherQueryChip = { kind: 'mode', value: 'commands', raw: '>' }
    return { raw, text: rest, chips: [chip], mode: 'commands' }
  }

  // GitHub/GitLab PR URL or PR number token: extract PR number without breaking search text.
  const prUrlMatch = trimmed.match(/\/(?:pull|merge_requests)\/(\d+)(?:[/?#]|$)/i)
  if (prUrlMatch) {
    const num = Number(prUrlMatch[1])
    if (Number.isInteger(num) && num > 0) {
      const chip: LauncherQueryChip = { kind: 'pr', number: num, raw: `#${num}` }
      return { raw, text: `#${num}`, chips: [chip], prNumber: num }
    }
  }

  const chips: LauncherQueryChip[] = []
  const remaining: string[] = []
  let computer: string | undefined
  let prNumber: number | undefined
  let status: 'needs-me' | 'failed' | 'running' | undefined
  let mode: 'file' | 'clip' | 'thread' | 'commands' | undefined

  const tokens = trimmed.split(/\s+/)
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!
    const lower = token.toLowerCase()

    if (lower === 'needs:me' || lower === 'is:attention') {
      status = 'needs-me'
      chips.push({ kind: 'status', value: 'needs-me', raw: token })
      continue
    }
    if (lower === 'is:failed' || lower === 'status:failed') {
      status = 'failed'
      chips.push({ kind: 'status', value: 'failed', raw: token })
      continue
    }
    if (lower === 'is:running' || lower === 'status:running') {
      status = 'running'
      chips.push({ kind: 'status', value: 'running', raw: token })
      continue
    }
    if (/^@[a-z0-9._-]{2,}$/i.test(token)) {
      computer = token.slice(1).toLowerCase()
      chips.push({ kind: 'computer', value: computer, raw: token })
      continue
    }
    if (/^#(\d{1,7})$/.test(token)) {
      const num = Number(token.slice(1))
      if (num > 0) {
        prNumber = num
        chips.push({ kind: 'pr', number: num, raw: token })
        continue
      }
    }
    if (i === 0 && (lower === 'file:' || lower.startsWith('file:'))) {
      mode = 'file'
      chips.push({ kind: 'mode', value: 'file', raw: 'file:' })
      const tail = token.slice(5)
      if (tail) remaining.push(tail)
      continue
    }
    if (i === 0 && (lower === 'clip:' || lower.startsWith('clip:'))) {
      mode = 'clip'
      chips.push({ kind: 'mode', value: 'clip', raw: 'clip:' })
      const tail = token.slice(5)
      if (tail) remaining.push(tail)
      continue
    }
    if (i === 0 && (lower === 'thread:' || lower.startsWith('thread:'))) {
      mode = 'thread'
      chips.push({ kind: 'mode', value: 'thread', raw: 'thread:' })
      const tail = token.slice(7)
      if (tail) remaining.push(tail)
      continue
    }
    remaining.push(token)
  }

  return {
    raw,
    text: remaining.join(' '),
    chips,
    ...(computer ? { computer } : {}),
    ...(prNumber ? { prNumber } : {}),
    ...(status ? { status } : {}),
    ...(mode ? { mode } : {}),
  }
}

/** Remove one parsed chip cleanly from the raw query string. */
export function removeLauncherQueryChip(raw: string, chipRaw: string): string {
  const trimmed = raw.trim()
  if (chipRaw === '>' && trimmed.startsWith('>')) return trimmed.slice(1).trim()
  const tokens = trimmed.split(/\s+/)
  const out: string[] = []
  let removed = false
  for (const token of tokens) {
    if (!removed && token.toLowerCase() === chipRaw.toLowerCase()) {
      removed = true
      continue
    }
    if (
      !removed &&
      (chipRaw === 'file:' || chipRaw === 'clip:' || chipRaw === 'thread:') &&
      token.toLowerCase().startsWith(chipRaw)
    ) {
      removed = true
      const rest = token.slice(chipRaw.length)
      if (rest) out.push(rest)
      continue
    }
    out.push(token)
  }
  return out.join(' ')
}
