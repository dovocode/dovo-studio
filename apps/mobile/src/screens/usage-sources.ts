import {
  customHttpQuotaSourceSchema,
  decodeResult,
  urlSchema,
  type CustomHttpQuotaSource,
} from '@dovo/protocol'

const maxSources = 16

/** HTTP stays allowed, because a quota page often runs on the local network or a VPN. */
export function addUsageSource(
  sources: readonly CustomHttpQuotaSource[],
  draft: { id: string; label: string; url: string; secretName: string },
): { sources: CustomHttpQuotaSource[] } | { problem: 'name' | 'address' | 'duplicate' | 'full' } {
  const label = draft.label.trim()
  const address = draft.url.trim()
  if (!label) return { problem: 'name' }
  if (!decodeResult(urlSchema({ protocol: /^https?$/ }), address).success)
    return { problem: 'address' }
  if (sources.some((source) => source.url === address)) return { problem: 'duplicate' }
  if (sources.length >= maxSources) return { problem: 'full' }
  const secretName = draft.secretName.trim()
  const source = decodeResult(customHttpQuotaSourceSchema, {
    id: draft.id,
    label,
    url: address,
    enabled: true,
    ...(secretName ? { authHeaderSecretRef: secretName } : {}),
  })
  return source.success ? { sources: [...sources, source.data] } : { problem: 'address' }
}
