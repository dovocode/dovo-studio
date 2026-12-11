import {
  normalizeCustomHttpQuotaPayload,
  type CustomHttpQuotaSnapshot,
  type CustomHttpQuotaSource,
} from '@dovo/protocol'

/** Poll user-hosted HTTP or HTTPS quota endpoints (HTTP intentionally preserved for LAN/VPN/Tailscale/NetBird). */
export async function fetchCustomHttpQuotas(
  sources: readonly CustomHttpQuotaSource[],
  options?: {
    resolveAuthHeader?: (secretRef: string) => Promise<string | undefined>
    fetchImpl?: typeof fetch
  },
): Promise<CustomHttpQuotaSnapshot[]> {
  const fetchFn = options?.fetchImpl ?? fetch
  const enabled = sources.filter((source) => source.enabled)
  const results: CustomHttpQuotaSnapshot[] = []

  for (const source of enabled) {
    const fetchedAt = new Date().toISOString()
    let parsedUrl: URL
    try {
      parsedUrl = new URL(source.url)
    } catch {
      results.push({
        sourceId: source.id,
        label: source.label,
        ok: false,
        error: 'Invalid quota URL.',
        fetchedAt,
      })
      continue
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      results.push({
        sourceId: source.id,
        label: source.label,
        ok: false,
        error: 'Only http:// and https:// quota endpoints are supported.',
        fetchedAt,
      })
      continue
    }
    try {
      const headers: Record<string, string> = { accept: 'application/json' }
      if (source.authHeaderSecretRef && options?.resolveAuthHeader) {
        const token = await options.resolveAuthHeader(source.authHeaderSecretRef)
        if (token) headers.authorization = token.startsWith('Bearer ') ? token : `Bearer ${token}`
      }
      const res = await fetchFn(parsedUrl.toString(), {
        headers,
        signal: AbortSignal.timeout(8_000),
      })
      if (!res.ok) {
        results.push({
          sourceId: source.id,
          label: source.label,
          ok: false,
          error: `Quota endpoint returned HTTP ${res.status}.`,
          fetchedAt,
        })
        continue
      }
      const payload: unknown = await res.json()
      results.push(normalizeCustomHttpQuotaPayload(source, payload, fetchedAt))
    } catch (error) {
      results.push({
        sourceId: source.id,
        label: source.label,
        ok: false,
        error: error instanceof Error ? error.message.slice(0, 280) : 'Could not fetch quota.',
        fetchedAt,
      })
    }
  }
  return results
}
