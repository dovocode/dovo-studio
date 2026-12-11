import { planCrossPathDirectCandidates, type EndpointPathKind } from '@dovo/protocol'

export interface MobileDirectUpgradeResult {
  upgraded: boolean
  address?: string
  kind?: EndpointPathKind
  attempted: string[]
}

/**
 * #5: Mobile cross-path direct endpoint auto-upgrade (LAN <-> Tailscale/NetBird while on relay or after network switch).
 * Preserves the exact URL scheme so HTTP LAN/VPN runtimes are never upgraded to HTTPS.
 */
export async function attemptMobileCrossPathUpgrade(input: {
  savedAddress: string
  advertisedAddresses: readonly string[]
  currentlyOnRelay: boolean
  networkChanged?: boolean
  probe: (address: string, signal: AbortSignal) => Promise<boolean>
  timeoutMs?: number
}): Promise<MobileDirectUpgradeResult> {
  const ordered = planCrossPathDirectCandidates({
    savedAddress: input.savedAddress,
    advertisedAddresses: input.advertisedAddresses,
    currentlyOnRelay: input.currentlyOnRelay,
    networkChanged: input.networkChanged,
  })
  const attempted: string[] = []
  if (ordered.length === 0) return { upgraded: false, attempted }

  const timeoutMs = Math.max(300, Math.min(8_000, input.timeoutMs ?? 1_800))
  for (const candidate of ordered) {
    attempted.push(candidate.address)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const ok = await input.probe(candidate.address, controller.signal)
      if (ok) {
        return {
          upgraded: true,
          address: candidate.address,
          kind: candidate.kind,
          attempted,
        }
      }
    } catch {
      // Fall through to the next direct candidate.
    } finally {
      clearTimeout(timer)
    }
  }
  return { upgraded: false, attempted }
}
