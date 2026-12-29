import type { AcpInstallation, AcpRegistryResponse } from '@dovo/protocol'

export type ProviderUpdate = { id: string; name: string; from: string; to: string }
export type ProviderUpdateState =
  | { status: 'waiting' | 'updating' | 'updated' }
  | { status: 'failed'; error: string }

/** Installed agents whose registry entry offers another version for this computer. */
export function outdatedProviders(
  registry: Pick<AcpRegistryResponse, 'agents'> | null,
  installations: readonly AcpInstallation[],
): ProviderUpdate[] {
  return (registry?.agents ?? []).flatMap((entry) => {
    const installed = installations.find((item) => item.registryId === entry.id)
    return installed && entry.available && installed.version !== entry.version
      ? [{ id: entry.id, name: entry.name, from: installed.version, to: entry.version }]
      : []
  })
}

/** Runs a few updates at a time. A failed update leaves the others running. */
export async function updateProviders(
  updates: readonly ProviderUpdate[],
  install: (registryId: string) => Promise<unknown>,
  onChange: (id: string, state: ProviderUpdateState) => void,
  parallel = 2,
) {
  const queue = [...updates]
  for (const { id } of updates) onChange(id, { status: 'waiting' })
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { id } = next
      onChange(id, { status: 'updating' })
      try {
        await install(id)
        onChange(id, { status: 'updated' })
      } catch (cause) {
        onChange(id, {
          status: 'failed',
          error: cause instanceof Error ? cause.message : String(cause),
        })
      }
    }
  }
  await Promise.all(Array.from({ length: parallel }, worker))
}

/** Keeps the result of the last run visible after the refreshed list drops the updated agents. */
export function shownUpdates(
  outdated: readonly ProviderUpdate[],
  lastRun: { updates: readonly ProviderUpdate[]; busy: boolean } | undefined,
): readonly ProviderUpdate[] {
  if (!lastRun) return outdated
  if (lastRun.busy) return lastRun.updates
  return [
    ...outdated,
    ...lastRun.updates.filter((update) => !outdated.some((item) => item.id === update.id)),
  ]
}
