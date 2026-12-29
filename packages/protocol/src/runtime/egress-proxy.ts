import { Schema } from 'effect'
import {
  isoDateTime,
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
  strictStruct,
} from '../shared/schema.js'

const id = maxValue(minValue(Schema.String, 1), 200)
const shortText = maxValue(minValue(Schema.String, 1), 300)

export const egressPolicyModeSchema = Schema.Literals(['off', 'allowlisted', 'strict'])
export type EgressPolicyMode = Schema.Schema.Type<typeof egressPolicyModeSchema>

export const egressCredentialInjectionSchema = mutableStruct({
  id,
  hostPattern: shortText,
  headerName: maxValue(minValue(Schema.String, 1), 100),
  /** Reference key only; raw secret material never enters container env or policy payloads. */
  secretRef: shortText,
  scheme: Schema.optional(Schema.Literals(['Bearer', 'Basic', 'Raw'])),
})
export type EgressCredentialInjection = Schema.Schema.Type<typeof egressCredentialInjectionSchema>

export const egressPolicySchema = mutableStruct({
  scopeId: id,
  scopeKind: Schema.Literals(['repository', 'bot', 'sandbox']),
  mode: egressPolicyModeSchema,
  allowedDomains: maxValue(mutableArray(shortText), 128),
  blockedDomains: maxValue(mutableArray(shortText), 128),
  /** Preserves LAN and VPN HTTP connections (Tailscale, NetBird, RFC1918, loopback) without forcing HTTPS. */
  allowLocalNetwork: Schema.Boolean,
  credentialInjections: maxValue(mutableArray(egressCredentialInjectionSchema), 32),
  updatedAt: isoDateTime(Schema.String),
})
export type EgressPolicy = Schema.Schema.Type<typeof egressPolicySchema>

export const egressAuditEntrySchema = mutableStruct({
  id,
  timestamp: isoDateTime(Schema.String),
  scopeId: id,
  method: maxValue(minValue(Schema.String, 1), 16),
  host: shortText,
  port: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
  ),
  protocol: Schema.Literals(['http', 'https']),
  decision: Schema.Literals(['allowed', 'blocked', 'prompted']),
  reason: shortText,
  injectedCredentialId: Schema.optional(id),
})
export type EgressAuditEntry = Schema.Schema.Type<typeof egressAuditEntrySchema>

export type EgressEvaluationResult = {
  decision: 'allowed' | 'blocked' | 'prompted'
  reason: string
  protocol: 'http' | 'https'
  injectedCredential?: EgressCredentialInjection
}

export function isLocalOrVpnHost(host: string): boolean {
  const h = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
  if (!h) return false
  if (
    h === 'localhost' ||
    h === '::1' ||
    h.endsWith('.local') ||
    h.endsWith('.ts.net') ||
    h.endsWith('.netbird.cloud')
  ) {
    return true
  }
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h)
  if (!m) return false
  const [a, b] = [Number(m[1]), Number(m[2])]
  if (a === 127 || a === 10) return true
  if (a === 192 && b === 168) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  // Tailscale & NetBird CGNAT range 100.64.0.0/10
  if (a === 100 && b >= 64 && b <= 127) return true
  return false
}

export function matchesDomainRule(rule: string, host: string): boolean {
  const normRule = rule.trim().toLowerCase()
  const normHost = host.trim().toLowerCase()
  if (!normRule || !normHost || normRule === '*') return false
  if (normRule.startsWith('*.')) {
    const suffix = normRule.slice(2)
    return Boolean(suffix) && (normHost === suffix || normHost.endsWith(`.${suffix}`))
  }
  return normHost === normRule || normHost.endsWith(`.${normRule}`)
}

/** Pure egress policy decision matching Lean 4 EgressProxy model. Preserves HTTP on LAN/VPN. */
export function evaluateEgressRequest(
  policy: EgressPolicy,
  target: { host: string; protocol: 'http' | 'https'; port?: number },
): EgressEvaluationResult {
  const host = target.host.trim().toLowerCase()
  if (!host) {
    return { decision: 'blocked', reason: 'Empty host is rejected.', protocol: target.protocol }
  }
  if (policy.blockedDomains.some((rule) => matchesDomainRule(rule, host))) {
    return {
      decision: 'blocked',
      reason: `Host ${host} is explicitly blocked.`,
      protocol: target.protocol,
    }
  }

  const matchedInjection = policy.credentialInjections.find((entry) => {
    const pattern = entry.hostPattern.trim().toLowerCase()
    // Never inject credentials on wildcard or mismatched hosts.
    if (!pattern || pattern.includes('*')) return false
    return host === pattern
  })

  if (policy.mode === 'off') {
    return {
      decision: 'allowed',
      reason: 'Egress proxy filtering is off.',
      protocol: target.protocol,
      injectedCredential: matchedInjection,
    }
  }

  if (policy.allowLocalNetwork && isLocalOrVpnHost(host)) {
    return {
      decision: 'allowed',
      reason: 'Allowed local LAN or VPN address (HTTP preserved).',
      protocol: target.protocol,
      injectedCredential: matchedInjection,
    }
  }

  if (policy.allowedDomains.some((rule) => matchesDomainRule(rule, host))) {
    return {
      decision: 'allowed',
      reason: `Host ${host} matched allowlist.`,
      protocol: target.protocol,
      injectedCredential: matchedInjection,
    }
  }

  if (policy.mode === 'strict') {
    return {
      decision: 'blocked',
      reason: `Host ${host} is not in the strict allowlist.`,
      protocol: target.protocol,
    }
  }

  return {
    decision: 'prompted',
    reason: `Host ${host} requires human approval before outbound access.`,
    protocol: target.protocol,
  }
}

const toolShortText = maxValue(minValue(Schema.String, 1), 400)

export const egressProxyToolInputSchema = strictStruct({
  action: Schema.Literals(['get_policy', 'set_policy', 'evaluate', 'audit_log']),
  scopeId: Schema.optional(id),
  scopeKind: Schema.optional(Schema.Literals(['repository', 'bot', 'sandbox'])),
  mode: Schema.optional(Schema.Literals(['off', 'allowlisted', 'strict'])),
  allowedDomains: Schema.optional(maxValue(mutableArray(toolShortText), 64)),
  blockedDomains: Schema.optional(maxValue(mutableArray(toolShortText), 64)),
  allowLocalNetwork: Schema.optional(Schema.Boolean),
  host: Schema.optional(toolShortText),
  protocol: Schema.optional(Schema.Literals(['http', 'https'])),
  limit: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
    ),
  ),
})
export type EgressProxyToolInput = Schema.Schema.Type<typeof egressProxyToolInputSchema>
