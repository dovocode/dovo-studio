import type { CapabilityLease } from '@dovo/protocol'

export type LeaseState =
  | { kind: 'active'; remainingMs: number; endingSoon: boolean }
  | { kind: 'expired' }
  | { kind: 'revoked' }

const endingSoonMs = 5 * 60_000

/** An unreadable expiry counts as expired, so a broken lease never looks active. */
export function leaseState(
  lease: Pick<CapabilityLease, 'expiresAt' | 'revokedAt'>,
  now: number,
): LeaseState {
  if (lease.revokedAt) return { kind: 'revoked' }
  const remainingMs = Date.parse(lease.expiresAt) - now
  if (!(remainingMs > 0)) return { kind: 'expired' }
  return { kind: 'active', remainingMs, endingSoon: remainingMs <= endingSoonMs }
}

export function formatCountdown(remainingMs: number) {
  const total = Math.max(0, Math.ceil(remainingMs / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const pad = (value: number) => String(value).padStart(2, '0')
  return hours ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`
}

export const leaseScopeEntries = ({ scope }: Pick<CapabilityLease, 'scope'>) => [
  ...(scope.commandPrefixes ?? []),
  ...(scope.pathGlobs ?? []),
  ...(scope.domains ?? []),
  ...(scope.toolNames ?? []),
]
