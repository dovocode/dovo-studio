import { describe, expect, it } from 'vite-plus/test'
import { ObservationGuard } from './observation-guard'

describe('ObservationGuard', () => {
  it('accepts unchanged target and rejects navigation, resize, target shift, or expiry', () => {
    const guard = new ObservationGuard()
    const t0 = 1_000_000
    const base = {
      runId: 'run-1',
      documentUrl: 'http://localhost:3000/settings',
      viewportWidth: 1280,
      viewportHeight: 800,
      targetFingerprint: 'btn-save@120,400',
    }
    const obs = guard.record(base, 5_000, t0)

    expect(guard.verifyBeforeAction(obs.observationId, base, t0 + 1_000)).toEqual({ ok: true })
    expect(
      guard.verifyBeforeAction(
        obs.observationId,
        { ...base, documentUrl: 'http://localhost:3000/billing' },
        t0 + 1_000,
      ),
    ).toEqual({ ok: false, reason: 'url_changed' })
    expect(
      guard.verifyBeforeAction(obs.observationId, { ...base, viewportWidth: 800 }, t0 + 1_000),
    ).toEqual({ ok: false, reason: 'viewport_changed' })
    expect(
      guard.verifyBeforeAction(
        obs.observationId,
        { ...base, targetFingerprint: 'btn-delete@120,400' },
        t0 + 1_000,
      ),
    ).toEqual({ ok: false, reason: 'target_shifted' })
    expect(guard.verifyBeforeAction(obs.observationId, base, t0 + 6_000)).toEqual({
      ok: false,
      reason: 'expired',
    })
  })
})
