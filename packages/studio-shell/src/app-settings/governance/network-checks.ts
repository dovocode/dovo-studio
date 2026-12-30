import {
  evaluateEgressRequest,
  matchesDomainRule,
  type EgressAuditEntry,
  type EgressPolicy,
} from '@dovo/protocol'

export const latestChecks = (audit: readonly EgressAuditEntry[], limit = 10) =>
  [...audit].sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, limit)

export type AllowHost =
  | { kind: 'allowed' }
  | { kind: 'change'; allowedDomains: string[]; blockedDomains: string[] }
  | { kind: 'blocked-by'; rule: string }

/** A blocked rule wins over an allowed one, so allowing a host also removes its own block. */
export function allowHost(policy: EgressPolicy, input: string): AllowHost {
  const host = input.trim().toLowerCase()
  if (evaluateEgressRequest(policy, { host, protocol: 'https' }).decision === 'allowed')
    return { kind: 'allowed' }
  const blockedDomains = policy.blockedDomains.filter((rule) => rule.trim().toLowerCase() !== host)
  const rule = blockedDomains.find((entry) => matchesDomainRule(entry, host))
  if (rule) return { kind: 'blocked-by', rule }
  return { kind: 'change', allowedDomains: [...policy.allowedDomains, host], blockedDomains }
}
