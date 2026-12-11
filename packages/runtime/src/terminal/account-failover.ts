import type { ProviderAccountProfile } from '@dovo/protocol'

type FailoverProvider = ProviderAccountProfile['provider']

export interface TerminalQuotaSignal {
  provider: FailoverProvider
  matchedPattern: string
}

const CLAUDE_QUOTA_PATTERNS: readonly RegExp[] = [
  /hit your limit/i,
  /usage limit reached/i,
  /claude\.ai\/upgrade/i,
  /rate_limit_error/i,
  /5-hour limit reached/i,
]

const CODEX_QUOTA_PATTERNS: readonly RegExp[] = [
  /usage limit reached/i,
  /quota exceeded/i,
  /rate limit exceeded/i,
  /too many requests/i,
  /chatgpt\.com\/codex\/settings\/usage/i,
]

const ANTIGRAVITY_QUOTA_PATTERNS: readonly RegExp[] = [
  /resource_exhausted/i,
  /quota exhausted/i,
  /usage limit reached/i,
  /daily limit reached/i,
]

// Strip ANSI escape codes before inspecting PTY output text.
function stripAnsi(input: string): string {
  // eslint-disable-next-line no-control-regex
  return input.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
}

/** Detect provider usage-limit output in interactive PTY terminals (Claude, Codex, Antigravity). */
export function detectTerminalUsageLimit(
  rawOutput: string,
  program?: string,
): TerminalQuotaSignal | undefined {
  if (!rawOutput) return undefined
  const clean = stripAnsi(rawOutput)
  const prog = program?.toLowerCase()

  if (!prog || prog === 'claude') {
    for (const re of CLAUDE_QUOTA_PATTERNS) {
      if (re.test(clean)) return { provider: 'claude', matchedPattern: re.source }
    }
  }
  if (!prog || prog === 'codex') {
    for (const re of CODEX_QUOTA_PATTERNS) {
      if (re.test(clean)) return { provider: 'codex', matchedPattern: re.source }
    }
  }
  if (prog === 'agy' || prog === 'antigravity') {
    for (const re of ANTIGRAVITY_QUOTA_PATTERNS) {
      if (re.test(clean)) return { provider: 'claude', matchedPattern: re.source }
    }
  }
  return undefined
}

export interface TerminalFailoverAccount {
  id: string
  label: string
  active: boolean
  env: Record<string, string>
}

export interface TerminalFailoverState {
  terminalId: string
  provider: FailoverProvider
  fromAccountId: string
  toAccountId: string
  toAccountLabel: string
  deferredUntilIdle: boolean
  switchedAt: string
}

/** Coordinates automatic account rotation for interactive PTY terminals without interrupting active output. */
export class TerminalAccountFailoverCoordinator {
  private readonly exhaustedByTerminal = new Map<string, Set<string>>()
  private readonly pendingSwitch = new Map<string, TerminalFailoverState>()
  private readonly lastSwitchAt = new Map<string, number>()

  /** Evaluate terminal output and either rotate immediately (if idle) or schedule switch when turn settles. */
  evaluate(input: {
    terminalId: string
    program?: string
    output: string
    busy: boolean
    enabled: boolean
    accounts: readonly TerminalFailoverAccount[]
    nowMs?: number
  }): {
    action: 'none' | 'switch-now' | 'defer-until-idle'
    nextAccount?: TerminalFailoverAccount
    state?: TerminalFailoverState
  } {
    if (!input.enabled || input.accounts.length < 2) return { action: 'none' }
    const nowMs = input.nowMs ?? Date.now()
    // Cooldown of 15s prevents flapping on repeated chunks from the same banner.
    const last = this.lastSwitchAt.get(input.terminalId) ?? 0
    if (nowMs - last < 15_000) return { action: 'none' }

    const signal = detectTerminalUsageLimit(input.output, input.program)
    if (!signal) return { action: 'none' }

    const current = input.accounts.find((a) => a.active) ?? input.accounts[0]!
    let exhausted = this.exhaustedByTerminal.get(input.terminalId)
    if (!exhausted) {
      exhausted = new Set<string>()
      this.exhaustedByTerminal.set(input.terminalId, exhausted)
    }
    exhausted.add(current.id)

    const next = input.accounts.find((a) => !exhausted!.has(a.id))
    if (!next) return { action: 'none' }

    const state: TerminalFailoverState = {
      terminalId: input.terminalId,
      provider: signal.provider,
      fromAccountId: current.id,
      toAccountId: next.id,
      toAccountLabel: next.label,
      deferredUntilIdle: input.busy,
      switchedAt: new Date(nowMs).toISOString(),
    }

    if (input.busy) {
      this.pendingSwitch.set(input.terminalId, state)
      return { action: 'defer-until-idle', nextAccount: next, state }
    }

    this.lastSwitchAt.set(input.terminalId, nowMs)
    this.pendingSwitch.delete(input.terminalId)
    return { action: 'switch-now', nextAccount: next, state }
  }

  /** Called when a busy terminal transitions to idle; drains any deferred account switch. */
  consumeDeferred(terminalId: string, nowMs = Date.now()): TerminalFailoverState | undefined {
    const pending = this.pendingSwitch.get(terminalId)
    if (!pending) return undefined
    this.pendingSwitch.delete(terminalId)
    this.lastSwitchAt.set(terminalId, nowMs)
    return { ...pending, deferredUntilIdle: false, switchedAt: new Date(nowMs).toISOString() }
  }

  clear(terminalId: string): void {
    this.exhaustedByTerminal.delete(terminalId)
    this.pendingSwitch.delete(terminalId)
    this.lastSwitchAt.delete(terminalId)
  }
}
