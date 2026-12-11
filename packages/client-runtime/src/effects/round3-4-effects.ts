export type DirectEndpointPathKind = 'lan' | 'tailscale' | 'netbird' | 'custom'

export interface DirectEndpointCandidate {
  address: string
  kind: DirectEndpointPathKind
  lastHealthyAt?: number
}

export interface CrossPathProbeResult {
  upgraded: boolean
  selected?: DirectEndpointCandidate
  attempted: string[]
}

export interface VoicePillState {
  phase: 'idle' | 'listening' | 'transcribing' | 'error'
  level: number
  elapsedMs: number
  preservesDraft: boolean
  advancedExpanded: boolean
  error?: string
}

export interface DailyApiSpendSummary {
  dateIso: string
  totalTokens: number
  estimatedUsd: number
  label: string
}

export interface SpeculativePrewarmPolicy {
  enabled: boolean
  cooldownMs: number
  triggerOnFocus: boolean
  triggerOnDraftChange: boolean
}

const DIRECT_PATH_PRIORITY: Record<DirectEndpointPathKind, number> = {
  lan: 0,
  tailscale: 1,
  netbird: 2,
  custom: 3,
}

/**
 * #5: Probe direct LAN / Tailscale / NetBird endpoints while on relay or after a network switch.
 * Preserves the exact URL scheme (never silently upgrades http:// to https://).
 */
export async function probeCrossPathDirectEndpoint(input: {
  activePath: 'direct' | 'relay' | 'offline'
  candidates: readonly DirectEndpointCandidate[]
  probe: (candidate: DirectEndpointCandidate, signal: AbortSignal) => Promise<boolean>
  timeoutMs?: number
}): Promise<CrossPathProbeResult> {
  const attempted: string[] = []
  if (input.activePath === 'direct' || input.candidates.length === 0) {
    return { upgraded: false, attempted }
  }

  const seen = new Set<string>()
  const ordered = [
    ...input.candidates.filter((candidate) => {
      const normalized = candidate.address.trim()
      if (!/^https?:\/\//i.test(normalized) || seen.has(normalized)) return false
      seen.add(normalized)
      return true
    }),
  ].sort((a, b) => {
    const prio = DIRECT_PATH_PRIORITY[a.kind] - DIRECT_PATH_PRIORITY[b.kind]
    if (prio !== 0) return prio
    return (b.lastHealthyAt ?? 0) - (a.lastHealthyAt ?? 0)
  })

  const timeoutMs = Math.max(250, Math.min(10_000, input.timeoutMs ?? 2_000))
  for (const candidate of ordered) {
    attempted.push(candidate.address)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const ok = await input.probe(candidate, controller.signal)
      if (ok) {
        return { upgraded: true, selected: candidate, attempted }
      }
    } catch {
      // Try the next candidate in priority order.
    } finally {
      clearTimeout(timer)
    }
  }
  return { upgraded: false, attempted }
}

/**
 * #7: Unified one-tap voice dictation pill controller.
 * Keeps the existing composer draft readable while dictating and merges transcribed text cleanly.
 */
export class VoicePillController {
  private state: VoicePillState = {
    phase: 'idle',
    level: 0,
    elapsedMs: 0,
    preservesDraft: true,
    advancedExpanded: false,
  }
  private startedAtMs: number | undefined
  private readonly listeners = new Set<(next: VoicePillState) => void>()

  snapshot(): VoicePillState {
    return { ...this.state }
  }

  subscribe(listener: (next: VoicePillState) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit(): void {
    const snap = this.snapshot()
    for (const listener of this.listeners) listener(snap)
  }

  tap(nowMs = Date.now()): VoicePillState {
    if (this.state.phase === 'idle' || this.state.phase === 'error') {
      this.startedAtMs = nowMs
      this.state = {
        ...this.state,
        phase: 'listening',
        level: 0.15,
        elapsedMs: 0,
        error: undefined,
      }
      this.emit()
      return this.snapshot()
    }
    if (this.state.phase === 'listening') {
      this.state = {
        ...this.state,
        phase: 'transcribing',
        level: 0,
        elapsedMs: this.startedAtMs ? Math.max(0, nowMs - this.startedAtMs) : this.state.elapsedMs,
      }
      this.emit()
      return this.snapshot()
    }
    return this.snapshot()
  }

  updateLevel(rawLevel: number, nowMs = Date.now()): VoicePillState {
    if (this.state.phase !== 'listening') return this.snapshot()
    const clamped = Math.max(0, Math.min(1, Number.isFinite(rawLevel) ? rawLevel : 0))
    const smoothed = Number((this.state.level * 0.4 + clamped * 0.6).toFixed(3))
    this.state = {
      ...this.state,
      level: smoothed,
      elapsedMs: this.startedAtMs ? Math.max(0, nowMs - this.startedAtMs) : 0,
    }
    this.emit()
    return this.snapshot()
  }

  completeTranscript(
    existingDraft: string,
    transcript: string,
  ): { nextDraft: string; state: VoicePillState } {
    const cleanTranscript = transcript.trim()
    const trimmedDraft = existingDraft.trimEnd()
    const nextDraft =
      cleanTranscript.length === 0
        ? existingDraft
        : trimmedDraft.length === 0
          ? cleanTranscript
          : `${trimmedDraft}${/[ \n\t]$/.test(existingDraft) ? '' : ' '}${cleanTranscript}`
    this.startedAtMs = undefined
    this.state = {
      ...this.state,
      phase: 'idle',
      level: 0,
      elapsedMs: 0,
      error: undefined,
    }
    this.emit()
    return { nextDraft, state: this.snapshot() }
  }

  fail(message: string): VoicePillState {
    this.startedAtMs = undefined
    this.state = {
      ...this.state,
      phase: 'error',
      level: 0,
      error: message,
    }
    this.emit()
    return this.snapshot()
  }

  cancel(): VoicePillState {
    this.startedAtMs = undefined
    this.state = {
      ...this.state,
      phase: 'idle',
      level: 0,
      elapsedMs: 0,
      error: undefined,
    }
    this.emit()
    return this.snapshot()
  }

  toggleAdvanced(): VoicePillState {
    this.state = {
      ...this.state,
      advancedExpanded: !this.state.advancedExpanded,
    }
    this.emit()
    return this.snapshot()
  }
}

export interface ApiUsageTurnEntry {
  inputTokens: number
  outputTokens: number
  usdPerMillionInput?: number
  usdPerMillionOutput?: number
}

function formatCompactTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M tok today`
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k tok today`
  return `${tokens} tok today`
}

/** #12: Tracks daily API-key / OpenCode spend and formats the compact header chip. */
export class DailySpendTracker {
  private dateIso: string
  private entries: ApiUsageTurnEntry[] = []

  constructor(dateIso = new Date().toISOString().slice(0, 10)) {
    this.dateIso = dateIso
  }

  record(entry: ApiUsageTurnEntry, dateIso = this.dateIso): DailyApiSpendSummary {
    if (dateIso !== this.dateIso) {
      this.dateIso = dateIso
      this.entries = []
    }
    this.entries.push(entry)
    return this.summary()
  }

  summary(): DailyApiSpendSummary {
    let totalTokens = 0
    let estimatedUsd = 0
    for (const entry of this.entries) {
      const inp = Math.max(0, entry.inputTokens)
      const out = Math.max(0, entry.outputTokens)
      totalTokens += inp + out
      if (entry.usdPerMillionInput !== undefined || entry.usdPerMillionOutput !== undefined) {
        estimatedUsd +=
          (inp / 1_000_000) * Math.max(0, entry.usdPerMillionInput ?? 0) +
          (out / 1_000_000) * Math.max(0, entry.usdPerMillionOutput ?? 0)
      }
    }
    const roundedUsd = Number(estimatedUsd.toFixed(2))
    const label =
      roundedUsd > 0 ? `~$${roundedUsd.toFixed(2)} today` : formatCompactTokens(totalTokens)
    return {
      dateIso: this.dateIso,
      totalTokens,
      estimatedUsd: roundedUsd,
      label,
    }
  }
}

/** #14: Formats live elapsed duration for an active tool header badge. */
export function formatLiveToolElapsed(startedAtMs: number, nowMs: number): string {
  const elapsedMs = Math.max(0, nowMs - startedAtMs)
  if (elapsedMs < 10_000) return `${(elapsedMs / 1000).toFixed(1)}s`
  const totalSeconds = Math.floor(elapsedMs / 1000)
  if (totalSeconds < 60) return `${totalSeconds}s`
  const mins = Math.floor(totalSeconds / 60)
  const secs = totalSeconds % 60
  return `${mins}m ${String(secs).padStart(2, '0')}s`
}

/**
 * #14: Determines whether pressing Tab in the composer should hop focus directly into the docked terminal.
 * Only hops when no autocomplete menu is open and the composer has no pending draft/selection to indent.
 */
export function shouldHopComposerTabToTerminal(input: {
  key: string
  shiftKey?: boolean
  altKey?: boolean
  ctrlKey?: boolean
  metaKey?: boolean
  autocompleteOpen: boolean
  terminalOpen: boolean
  draftText: string
  suggestedPromptAvailable?: boolean
}): boolean {
  if (input.key !== 'Tab' || input.shiftKey || input.altKey || input.ctrlKey || input.metaKey) {
    return false
  }
  if (!input.terminalOpen || input.autocompleteOpen) return false
  if (input.suggestedPromptAvailable && input.draftText.trim().length === 0) return false
  return input.draftText.trim().length === 0
}

/** #24: Deduplicated speculative transport pre-warm coordinator with cooldown. */
export class SpeculativePrewarmCoordinator {
  private inFlight = false
  private lastSuccessAtMs = 0

  async maybePrewarm(input: {
    policy: SpeculativePrewarmPolicy
    nowMs: number
    hasDraftText: boolean
    composerFocused: boolean
    warm: () => Promise<void>
  }): Promise<boolean> {
    if (this.inFlight || !input.policy.enabled) return false
    const triggered =
      (input.policy.triggerOnFocus && input.composerFocused) ||
      (input.policy.triggerOnDraftChange && input.hasDraftText)
    if (!triggered) return false
    if (
      this.lastSuccessAtMs > 0 &&
      input.nowMs - this.lastSuccessAtMs < Math.max(0, input.policy.cooldownMs)
    ) {
      return false
    }
    this.inFlight = true
    try {
      await input.warm()
      this.lastSuccessAtMs = input.nowMs
      return true
    } catch {
      return false
    } finally {
      this.inFlight = false
    }
  }
}
