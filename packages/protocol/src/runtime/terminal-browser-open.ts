import { Schema } from 'effect'
import { isoDateTime, maxValue, minValue, mutableStruct } from '../shared/schema.js'

export const terminalBrowserOpenEventSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 200),
  terminalId: maxValue(minValue(Schema.String, 1), 200),
  taskId: maxValue(minValue(Schema.String, 1), 200),
  url: maxValue(minValue(Schema.String, 1), 4096),
  openedAt: isoDateTime(Schema.String),
})
export type TerminalBrowserOpenEvent = Schema.Schema.Type<typeof terminalBrowserOpenEventSchema>

export type TerminalBrowserRoute = 'thread-browser' | 'external-link' | 'reject'

export interface TerminalBrowserRouteInput {
  rawUrl: string
  hasBrowserWorkspace: boolean
}

export interface TerminalBrowserRouteResult {
  route: TerminalBrowserRoute
  /** Preserved exact URL (never upgrades http:// to https:// for LAN/VPN/localhost). */
  url?: string
  reason?: string
}

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/

/**
 * Pure URL validation & routing for terminal-invoked browser opens (`BROWSER` shim).
 * Accepts `http:` and `https:` only, preserves HTTP as-is for localhost/LAN/VPN, and rejects
 * unsafe schemes (`javascript:`, `file:`, `data:`, etc.) or control characters.
 */
export function resolveTerminalBrowserOpen(
  input: TerminalBrowserRouteInput,
): TerminalBrowserRouteResult {
  const trimmed = input.rawUrl.trim()
  if (!trimmed || trimmed.length > 4096 || CONTROL_CHARS.test(trimmed)) {
    return { route: 'reject', reason: 'invalid-url' }
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { route: 'reject', reason: 'malformed-url' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { route: 'reject', reason: 'unsupported-scheme' }
  }
  return {
    route: input.hasBrowserWorkspace ? 'thread-browser' : 'external-link',
    url: parsed.href,
  }
}

function normalizePosixPath(value: string): string {
  const forward = value.replace(/\\/g, '/').replace(/\/+$/, '')
  return forward === '' ? '/' : forward
}

/**
 * Pure guard for General ("No project") threads: never bind to a Git repository whose root
 * is the user's home directory or an ancestor of the user's home directory.
 */
export function shouldUseGitRepoForThread(input: {
  hasProject: boolean
  repoRoot: string | null | undefined
  homeDir: string | null | undefined
}): boolean {
  if (!input.repoRoot) return false
  if (input.hasProject) return true
  if (!input.homeDir) return false
  const repo = normalizePosixPath(input.repoRoot)
  const home = normalizePosixPath(input.homeDir)
  if (repo === home) return false
  if (repo === '/') return false
  // Reject any ancestor directory of `homeDir` (e.g. `/Users` or `/home`).
  if (home.startsWith(`${repo}/`)) return false
  return true
}
