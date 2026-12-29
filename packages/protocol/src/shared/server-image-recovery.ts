/**
 * Shared reconnect-recovery classification and one-shot retry tracking for server-hosted images.
 * Keyed strictly to (computer, thread, attachment, revision) so permanent errors never retry
 * and transient errors auto-retry at most once after reconnect.
 */

const PERMANENT_IMAGE_ERROR_PATTERN =
  /\b(400|401|403|404|410|413|415|422)\b|unauthorized|forbidden|permission|access denied|not allowed|revoked|invalid token|not found|no such file|does not exist|unsupported (?:image|media|format)|invalid image|too large/i

export type ImageErrorKind = 'transient' | 'permanent'

export function classifyImageReadError(message: string): ImageErrorKind {
  return PERMANENT_IMAGE_ERROR_PATTERN.test(message) ? 'permanent' : 'transient'
}

export function imageReadRetryKey(identity: string, revision: number): string {
  return `${identity}#rev:${revision}`
}

export interface ImageRetryPlan {
  shouldFetch: boolean
  isAutoReconnectRetry: boolean
}

/**
 * Decide whether an image read effect should issue a request for a given (identity, revision).
 * - First load while connected -> fetch.
 * - After a permanent error (e.g. 403 Permission denied) -> never auto-retry on reconnect.
 * - After a transient error + reconnect -> retry at most ONCE per (identity, revision).
 * - Manual Retry increments revision, producing a fresh key that always fetches once.
 */
export function planImageRead({
  connected,
  hasLoadedUri,
  lastAttempt,
  autoRetriedKeys,
  reconnected,
  identity,
  revision,
}: {
  connected: boolean
  hasLoadedUri: boolean
  lastAttempt?: {
    retryKey: string
    errorKind?: ImageErrorKind
    offlineOnly?: boolean
  }
  autoRetriedKeys: ReadonlySet<string>
  reconnected: boolean
  identity: string
  revision: number
}): ImageRetryPlan {
  if (hasLoadedUri || !connected) {
    return { shouldFetch: false, isAutoReconnectRetry: false }
  }
  const retryKey = imageReadRetryKey(identity, revision)
  if (!lastAttempt || lastAttempt.retryKey !== retryKey || lastAttempt.offlineOnly) {
    return { shouldFetch: true, isAutoReconnectRetry: false }
  }
  if (lastAttempt.errorKind === 'permanent') {
    return { shouldFetch: false, isAutoReconnectRetry: false }
  }
  if (lastAttempt.errorKind === 'transient' && reconnected && !autoRetriedKeys.has(retryKey)) {
    return { shouldFetch: true, isAutoReconnectRetry: true }
  }
  return { shouldFetch: false, isAutoReconnectRetry: false }
}
