import type { EgressPolicy } from '@dovo/protocol'

export type EgressPolicyDraft = {
  mode: EgressPolicy['mode']
  allowedDomains: string
  blockedDomains: string
  allowLocalNetwork: boolean
}

export const egressPolicyDraft = (policy: EgressPolicy): EgressPolicyDraft => ({
  mode: policy.mode,
  allowedDomains: policy.allowedDomains.join('\n'),
  blockedDomains: policy.blockedDomains.join('\n'),
  allowLocalNetwork: policy.allowLocalNetwork,
})

export const domainLines = (value: string) => [
  ...new Set(
    value
      .split(/[\s,]+/)
      .map((line) => line.trim().toLowerCase())
      .filter(Boolean),
  ),
]

/** A rule is a host name, an IP address or `*.` with a host name. A scheme or path never matches. */
const hostRule =
  /^(?:\*\.)?(?:[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?\.)*[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?$/
const ipv6Rule = /^[a-f0-9]*:[a-f0-9:]+$/

export const domainLimit = 64

export function domainIssue(
  value: string,
): { kind: 'invalid'; entry: string } | { kind: 'too-many' } | undefined {
  const lines = domainLines(value)
  const entry = lines.find((line) => !hostRule.test(line) && !ipv6Rule.test(line))
  if (entry) return { kind: 'invalid', entry }
  return lines.length > domainLimit ? { kind: 'too-many' } : undefined
}

export const applyEgressDraft = (policy: EgressPolicy, draft: EgressPolicyDraft): EgressPolicy => ({
  ...policy,
  mode: draft.mode,
  allowLocalNetwork: draft.allowLocalNetwork,
  allowedDomains: domainLines(draft.allowedDomains),
  blockedDomains: domainLines(draft.blockedDomains),
})

const rules = ({ mode, allowedDomains, blockedDomains, allowLocalNetwork }: EgressPolicy) =>
  JSON.stringify({ mode, allowedDomains, blockedDomains, allowLocalNetwork })

export const egressDraftChanged = (policy: EgressPolicy, draft: EgressPolicyDraft) =>
  rules(applyEgressDraft(policy, draft)) !== rules(policy)
