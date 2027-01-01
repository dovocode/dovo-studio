import {
  evaluateEgressRequest,
  matchesDomainRule,
  type EgressAuditEntry,
  type EgressPolicy,
  type RuntimeSnapshot,
} from '@dovo/protocol'

/** The computer rejects a longer list. */
export const domainLimit = 64

const hostRule =
  /^(?:\*\.)?(?:[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?\.)*[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?$/

/** Accepts a pasted address and keeps only the host name that a rule can match. */
export function domainRule(input: string): string | undefined {
  const rule = input
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .replace(/[/?#].*$/, '')
    .replace(/:\d+$/, '')
    .replace(/\.$/, '')
  return hostRule.test(rule) ? rule : undefined
}

export type AllowDomain =
  | { kind: 'allowed' }
  | { kind: 'change'; allowedDomains: string[]; blockedDomains: string[] }
  | { kind: 'blocked-by'; rule: string }

/** A blocked rule wins over an allowed one, so allowing a host can also remove its own block. */
export function allowDomain(policy: EgressPolicy, input: string): AllowDomain {
  const host = input.trim().toLowerCase()
  if (evaluateEgressRequest(policy, { host, protocol: 'https' }).decision === 'allowed')
    return { kind: 'allowed' }
  const blockedDomains = policy.blockedDomains.filter((rule) => rule.trim().toLowerCase() !== host)
  const rule = blockedDomains.find((entry) => matchesDomainRule(entry, host))
  if (rule) return { kind: 'blocked-by', rule }
  return {
    kind: 'change',
    allowedDomains: [...new Set([...policy.allowedDomains, host])],
    blockedDomains,
  }
}

export type EgressDryRunResult =
  | { valid: false; reason: string }
  | {
      valid: true
      host: string
      protocol: 'http' | 'https'
      decision: 'allowed' | 'blocked'
      matchedRule?: string
      reason: string
    }

/** Evaluate a candidate URL or host against the active Bot egress rules without sending traffic. */
export function evaluateEgressDryRun(policy: EgressPolicy, rawInput: string): EgressDryRunResult {
  const trimmed = rawInput.trim()
  if (!trimmed) return { valid: false, reason: 'Enter a host or URL to test.' }
  let protocol: 'http' | 'https' = 'https'
  let host = ''
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      protocol = parsed.protocol === 'http:' ? 'http' : 'https'
      host = parsed.hostname.toLowerCase()
    } catch {
      return { valid: false, reason: 'Invalid URL syntax.' }
    }
  } else {
    const parsedHost = domainRule(trimmed)
    if (!parsedHost || parsedHost.startsWith('*.')) {
      return { valid: false, reason: 'Enter a concrete hostname or URL, such as api.github.com.' }
    }
    host = parsedHost
  }
  const evaluation = evaluateEgressRequest(policy, { host, protocol })
  const blockedRule = policy.blockedDomains.find((rule) => matchesDomainRule(rule, host))
  const allowedRule = policy.allowedDomains.find((rule) => matchesDomainRule(rule, host))
  const matchedRule = blockedRule ?? allowedRule
  return {
    valid: true,
    host,
    protocol,
    decision: evaluation.decision === 'allowed' ? 'allowed' : 'blocked',
    ...(matchedRule ? { matchedRule } : {}),
    reason: evaluation.reason,
  }
}

export function latestByHost(audit: readonly EgressAuditEntry[]): EgressAuditEntry[] {
  const newest = new Map<string, EgressAuditEntry>()
  for (const entry of [...audit].sort((a, b) => b.timestamp.localeCompare(a.timestamp)))
    if (!newest.has(entry.host.toLowerCase())) newest.set(entry.host.toLowerCase(), entry)
  return [...newest.values()]
}

/** The computer answers with these values both for saved rules and when no rules exist. */
export function mayBeUnsaved(policy: EgressPolicy, audit: readonly EgressAuditEntry[]): boolean {
  return (
    policy.mode === 'strict' &&
    policy.allowLocalNetwork &&
    !policy.allowedDomains.length &&
    !policy.blockedDomains.length &&
    !audit.length
  )
}

export type SavedRules = 'applied' | 'needs-restart'

/**
 * A Bot computer that started without rules has no proxy until it restarts. Computers that do not
 * count pending decisions also stop the proxy on every change.
 */
export function savedRules({
  previous,
  policy,
  audit,
  snapshot,
}: {
  previous?: SavedRules
  policy: EgressPolicy
  audit: readonly EgressAuditEntry[]
  snapshot: Pick<RuntimeSnapshot, 'pendingDecisionCount'> | null | undefined
}): SavedRules {
  const stopsProxy = snapshot?.pendingDecisionCount === undefined
  return previous === 'needs-restart' || stopsProxy || mayBeUnsaved(policy, audit)
    ? 'needs-restart'
    : 'applied'
}
