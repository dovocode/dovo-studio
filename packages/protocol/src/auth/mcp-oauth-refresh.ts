import { Schema } from 'effect'
import { isoDateTime, mutableStruct } from '../shared/schema.js'

export const DEFAULT_MCP_OAUTH_REFRESH_LEAD_MS = 5 * 60_000
export const MIN_MCP_OAUTH_REFRESH_DELAY_MS = 5_000
export const MAX_MCP_OAUTH_REFRESH_BACKOFF_MS = 15 * 60_000
/** Cap individual setTimeout waits safely below Node's 32-bit signed int limit (~24.8 days). */
export const MAX_MCP_OAUTH_TIMER_DELAY_MS = 24 * 60 * 60_000

export const mcpOAuthRefreshStatusSchema = mutableStruct({
  scheduledAt: Schema.optional(isoDateTime(Schema.String)),
  lastRefreshedAt: Schema.optional(isoDateTime(Schema.String)),
  consecutiveFailures: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  inFlight: Schema.Boolean,
})
export type McpOAuthRefreshStatus = Schema.Schema.Type<typeof mcpOAuthRefreshStatusSchema>

export type McpOAuthRefreshAction =
  | { kind: 'none' }
  | { kind: 'refresh-now' }
  | { kind: 'schedule'; delayMs: number }

export interface McpOAuthRefreshPlanInput {
  connected: boolean
  revoked: boolean
  hasRefreshToken: boolean
  inFlight: boolean
  /** Remaining milliseconds until access token expiry (can be <= 0 when already expired). */
  remainingMs: number | null
  leadMs?: number
  minDelayMs?: number
  retryBackoffMs?: number
}

/**
 * Pure decision for proactive MCP OAuth token refresh scheduling.
 * Guarantees:
 * - Revoked, disconnected, or non-refreshable grants never schedule or trigger a refresh.
 * - While a refresh is already in-flight, no duplicate refresh or timer is started.
 * - Failed refreshes honor bounded retry backoff instead of tight-looping.
 */
export function planMcpOAuthRefresh(input: McpOAuthRefreshPlanInput): McpOAuthRefreshAction {
  if (!input.connected || input.revoked || !input.hasRefreshToken || input.inFlight) {
    return { kind: 'none' }
  }
  if (input.remainingMs === null || !Number.isFinite(input.remainingMs)) {
    return { kind: 'none' }
  }
  const leadMs = Math.max(0, input.leadMs ?? DEFAULT_MCP_OAUTH_REFRESH_LEAD_MS)
  const minDelayMs = Math.max(0, input.minDelayMs ?? MIN_MCP_OAUTH_REFRESH_DELAY_MS)
  const retryBackoffMs = Math.max(0, input.retryBackoffMs ?? 0)

  if (retryBackoffMs > 0) {
    return { kind: 'schedule', delayMs: Math.max(minDelayMs, retryBackoffMs) }
  }
  const targetDelay = input.remainingMs - leadMs
  if (targetDelay <= 0) {
    return { kind: 'refresh-now' }
  }
  return { kind: 'schedule', delayMs: Math.max(minDelayMs, Math.floor(targetDelay)) }
}

/** Bounded exponential backoff for failed background MCP OAuth refreshes. */
export function nextMcpOAuthRefreshBackoffMs(consecutiveFailures: number): number {
  if (consecutiveFailures <= 0) return 0
  const base = 15_000
  const exponent = Math.min(6, consecutiveFailures - 1)
  return Math.min(MAX_MCP_OAUTH_REFRESH_BACKOFF_MS, base * 2 ** exponent)
}
