import { randomUUID } from 'node:crypto'

export type BrowserObservationSnapshot = {
  runId: string
  documentUrl: string
  viewportWidth: number
  viewportHeight: number
  targetFingerprint?: string
}

export type StoredObservation = BrowserObservationSnapshot & {
  observationId: string
  expiresAt: number
}

export type ObservationCheckResult =
  | { ok: true }
  | {
      ok: false
      reason:
        | 'unknown_observation'
        | 'expired'
        | 'run_mismatch'
        | 'url_changed'
        | 'viewport_changed'
        | 'target_shifted'
    }

/**
 * Observation-Bound Browser & Vision Guard: binds a vision-guided click or input action
 * to the exact `(run, documentUrl, viewport, targetFingerprint)` observed during capture.
 * Rejects stale actions when the page navigates, resizes, or shifts the hit target.
 */
export class ObservationGuard {
  private readonly records = new Map<string, StoredObservation>()

  record(
    snapshot: BrowserObservationSnapshot,
    ttlMs = 30_000,
    now = Date.now(),
  ): StoredObservation {
    // Prune expired entries opportunistically to stay bounded.
    if (this.records.size > 256) {
      for (const [id, entry] of this.records.entries()) {
        if (entry.expiresAt <= now) this.records.delete(id)
      }
    }
    const entry: StoredObservation = {
      ...snapshot,
      observationId: randomUUID(),
      expiresAt: now + ttlMs,
    }
    this.records.set(entry.observationId, entry)
    return entry
  }

  verifyBeforeAction(
    observationId: string,
    current: BrowserObservationSnapshot,
    now = Date.now(),
  ): ObservationCheckResult {
    const saved = this.records.get(observationId)
    if (!saved) return { ok: false, reason: 'unknown_observation' }
    if (saved.expiresAt <= now) {
      this.records.delete(observationId)
      return { ok: false, reason: 'expired' }
    }
    if (saved.runId !== current.runId) return { ok: false, reason: 'run_mismatch' }
    if (saved.documentUrl !== current.documentUrl) return { ok: false, reason: 'url_changed' }
    if (
      saved.viewportWidth !== current.viewportWidth ||
      saved.viewportHeight !== current.viewportHeight
    ) {
      return { ok: false, reason: 'viewport_changed' }
    }
    if (saved.targetFingerprint && saved.targetFingerprint !== current.targetFingerprint) {
      return { ok: false, reason: 'target_shifted' }
    }
    return { ok: true }
  }
}
