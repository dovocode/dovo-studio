import type { RuntimeSnapshot } from '@dovo/protocol'

export type TransportGenerationEntry = {
  readonly profileId: string
  readonly pairingId: string
  readonly connectionKey: string
  readonly generation: number
  readonly lastInstanceId?: string
  readonly lastRevision: number
}

/**
 * Tracks per-computer transport generations across Wi-Fi / cellular switches (#73).
 * Replaces only failed/superseded transports while keeping the same pairing and
 * rejecting late callbacks or snapshots from older generations.
 */
export class TransportGenerationTracker {
  private entries = new Map<string, TransportGenerationEntry>()
  private inFlightSends = new Map<string, Set<string>>()

  begin(profileId: string, connectionKey: string, pairingId = profileId): number {
    const previous = this.entries.get(profileId)
    const generation = (previous?.generation ?? 0) + 1
    this.entries.set(profileId, {
      profileId,
      pairingId: previous?.pairingId ?? pairingId,
      connectionKey,
      generation,
      lastInstanceId: previous?.lastInstanceId,
      lastRevision: previous?.lastRevision ?? -1,
    })
    return generation
  }

  currentGeneration(profileId: string): number {
    return this.entries.get(profileId)?.generation ?? 0
  }

  /**
   * Retires a computer's transport after a network switch ONLY when that transport failed
   * or must be replaced due to handover. Preserves pairing identity and monotonic revision floor.
   */
  retireOnNetworkSwitch(
    profileId: string,
    options: { readonly transportFailed: boolean; readonly connectionKey?: string },
  ): { readonly retired: boolean; readonly generation: number; readonly pairingId: string } {
    const previous = this.entries.get(profileId)
    if (!previous) {
      const generation = this.begin(profileId, options.connectionKey ?? '')
      return { retired: options.transportFailed, generation, pairingId: profileId }
    }
    if (!options.transportFailed) {
      return {
        retired: false,
        generation: previous.generation,
        pairingId: previous.pairingId,
      }
    }
    const nextGeneration = previous.generation + 1
    this.entries.set(profileId, {
      ...previous,
      connectionKey: options.connectionKey ?? previous.connectionKey,
      generation: nextGeneration,
    })
    return {
      retired: true,
      generation: nextGeneration,
      pairingId: previous.pairingId,
    }
  }

  /**
   * Validates whether a callback (status, error, or snapshot) belongs to the active
   * transport generation and does not regress the snapshot revision (#73).
   */
  acceptCallback(
    profileId: string,
    generation: number,
    snapshot?: Pick<RuntimeSnapshot, 'runtimeInstanceId' | 'revision'>,
  ): boolean {
    const current = this.entries.get(profileId)
    if (!current || current.generation !== generation) return false
    if (snapshot) {
      if (
        current.lastInstanceId !== undefined &&
        current.lastInstanceId === snapshot.runtimeInstanceId &&
        snapshot.revision < current.lastRevision
      ) {
        return false
      }
      this.entries.set(profileId, {
        ...current,
        lastInstanceId: snapshot.runtimeInstanceId,
        lastRevision: snapshot.revision,
      })
    }
    return true
  }

  /**
   * Ensures a prompt message ID is dispatched at most once across network switches (#73).
   * Returns true if the send should proceed, false if it was already dispatched.
   */
  claimSend(profileId: string, messageId: string): boolean {
    let set = this.inFlightSends.get(profileId)
    if (!set) {
      set = new Set()
      this.inFlightSends.set(profileId, set)
    }
    if (set.has(messageId)) return false
    set.add(messageId)
    return true
  }

  completeSend(profileId: string, messageId: string): void {
    this.inFlightSends.get(profileId)?.delete(messageId)
  }

  pairingIdFor(profileId: string): string | undefined {
    return this.entries.get(profileId)?.pairingId
  }

  remove(profileId: string): void {
    this.entries.delete(profileId)
    this.inFlightSends.delete(profileId)
  }
}
