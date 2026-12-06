import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import {
  buildAdversarialReviewPlan,
  buildOvernightChaosSuite,
  buildPortableReproduction,
  compileTactileRemote,
  createRunnableReviewSlice,
  evaluateDeviceReleaseGate,
  findFirstDivergingStep,
  inferThresholdStateMachine,
  locateComponentsFromVisionOcr,
} from './moonshot-labs'

describe('Moonshot Labs Engines (#5, #7, #8, #9, #10, #15, #17, #21)', () => {
  it('generates 3 executable-repro adversarial review personas (#5)', () => {
    const plan = buildAdversarialReviewPlan({
      branch: 'feat/auth',
      changedFiles: ['packages/runtime/src/auth/tokens.ts'],
    })
    expect(plan).toHaveLength(3)
    expect(plan.every((p) => p.requiresExecutableRepro)).toBe(true)
  })

  it('pauses physical-device release gate when iPhone is locked and advances only on exact rev (#7)', () => {
    const locked = evaluateDeviceReleaseGate({
      targetRevision: 'abc1234',
      linuxTestRevision: 'abc1234',
      linuxPassed: true,
      macSignedRevision: 'abc1234',
      macSigned: true,
      deviceVerified: false,
      deviceLocked: true,
    })
    expect(locked.canAdvance).toBe(false)
    expect(locked.phase).toBe('paused_device_locked')

    const ready = evaluateDeviceReleaseGate({
      targetRevision: 'abc1234',
      linuxTestRevision: 'abc1234',
      linuxPassed: true,
      macSignedRevision: 'abc1234',
      macSigned: true,
      deviceVerifiedRevision: 'abc1234',
      deviceVerified: true,
      deviceLocked: false,
    })
    expect(ready.canAdvance).toBe(true)
    expect(ready.phase).toBe('ready_to_advance')
  })

  it('packages portable reproduction and finds the first diverging UI step (#8)', () => {
    const manifest = buildPortableReproduction({
      sourceDigest: 'sha-src',
      buildDigest: 'sha-bin',
      fixtureVersion: 'v1',
      deviceConfig: 'iPhone-16-Pro',
      steps: [{ stepIndex: 0, action: 'tap:login', expectedObservation: 'home' }],
    })
    expect(manifest.manifestId).toHaveLength(16)
    expect(findFirstDivergingStep(['login', 'error'], ['login', 'home'])).toEqual({
      diverged: true,
      stepIndex: 1,
      base: 'error',
      fix: 'home',
    })
  })

  it('locates React components from local Mirage OCR text lines (#9)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dovo-ocr-loc-'))
    try {
      await writeFile(
        join(dir, 'Header.tsx'),
        'export const Header = () => <button>Claim last seat</button>\n',
        'utf8',
      )
      const hits = await locateComponentsFromVisionOcr(dir, ['Claim last seat'])
      expect(hits[0]?.file).toContain('Header.tsx')
      expect(hits[0]?.line).toBe(1)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('infers pricing threshold and generates distinguishing boundary probes (#10)', () => {
    const inferred = inferThresholdStateMachine([
      { input: 50, output: 50, valid: true },
      { input: 150, output: 120, valid: true },
    ])
    expect(inferred.inferredThreshold).toBe(150)
    expect(inferred.nextBoundaryProbes).toEqual([100])
  })

  it('produces overnight chaos suite (#15), runnable review slice (#17), and proof-gated tactile controls (#21)', () => {
    expect(buildOvernightChaosSuite().length).toBeGreaterThanOrEqual(3)
    const slice = createRunnableReviewSlice({
      imageDigest: 'sha256:abc',
      sqliteSnapshotSha256: 'sha256:def',
      allowedMcpActions: ['run_import', 'stop_worker', 'resume'],
    })
    expect(slice.requiresLocalApproval).toBe(true)

    const lockedRemote = compileTactileRemote({
      revision: 'abc1234',
      proofState: 'failed',
      exactRevisionMatch: true,
      canRollback: true,
    })
    expect(lockedRemote.find((c) => c.id === 'promote')?.enabled).toBe(false)
    expect(lockedRemote.find((c) => c.id === 'rollback')?.enabled).toBe(true)

    const unlockedRemote = compileTactileRemote({
      revision: 'abc1234',
      proofState: 'passed',
      exactRevisionMatch: true,
      canRollback: true,
    })
    expect(unlockedRemote.find((c) => c.id === 'promote')?.enabled).toBe(true)
  })
})
