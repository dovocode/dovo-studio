import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { promisify } from 'node:util'
import type { RevisionVerificationState } from '@dovo/protocol'
import { findRipgrepBinary } from './ripgrep.js'

const runExec = promisify(execFile)

// ---------------------------------------------------------------------------
// #5 Adversarial "Future-You" Code Review
// ---------------------------------------------------------------------------

export type AdversarialPersona = 'six_month_maintainer' | 'hostile_attacker' | 'outage_simulator'

export function buildAdversarialReviewPlan(input: {
  branch: string
  changedFiles: readonly string[]
}): Array<{
  persona: AdversarialPersona
  title: string
  prompt: string
  requiresExecutableRepro: true
}> {
  const scope = input.changedFiles.slice(0, 12).join(', ') || 'changed files'
  return [
    {
      persona: 'six_month_maintainer',
      title: '6-Month Maintainer Audit',
      prompt: `Try implementing a realistic follow-up feature on top of branch ${input.branch} touching ${scope}. Report only concrete API friction backed by a minimal repro.`,
      requiresExecutableRepro: true,
    },
    {
      persona: 'hostile_attacker',
      title: 'Hostile Security & Permission Audit',
      prompt: `Attempt to bypass permission checks, leak secrets, or trigger race conditions in ${scope} on ${input.branch}. Report only findings backed by a failing test.`,
      requiresExecutableRepro: true,
    },
    {
      persona: 'outage_simulator',
      title: 'Crash & Mixed-Version Outage Audit',
      prompt: `Simulate mid-write runtime crash, network drop, and older-client payload compatibility against ${scope} on ${input.branch}. Report only reproducible failures.`,
      requiresExecutableRepro: true,
    },
  ]
}

// ---------------------------------------------------------------------------
// #7 Phone-Controlled Physical-Device Release Gate
// ---------------------------------------------------------------------------

export type DeviceReleaseGateInput = {
  targetRevision: string
  linuxTestRevision?: string
  linuxPassed: boolean
  macSignedRevision?: string
  macSigned: boolean
  deviceVerifiedRevision?: string
  deviceVerified: boolean
  deviceLocked: boolean
}

export type DeviceReleaseGateDecision = {
  canAdvance: boolean
  phase: 'linux_fix' | 'mac_sign' | 'paused_device_locked' | 'iphone_verify' | 'ready_to_advance'
  reason: string
}

export function evaluateDeviceReleaseGate(
  input: DeviceReleaseGateInput,
): DeviceReleaseGateDecision {
  if (!input.linuxPassed || input.linuxTestRevision !== input.targetRevision) {
    return {
      canAdvance: false,
      phase: 'linux_fix',
      reason: 'Waiting for passing Linux checks on exact target revision.',
    }
  }
  if (!input.macSigned || input.macSignedRevision !== input.targetRevision) {
    return {
      canAdvance: false,
      phase: 'mac_sign',
      reason: 'Waiting for signed Mac build of exact target revision.',
    }
  }
  if (input.deviceLocked) {
    return {
      canAdvance: false,
      phase: 'paused_device_locked',
      reason: 'Paused: lab iPhone is locked. Unlock to resume verification with the same build.',
    }
  }
  if (!input.deviceVerified || input.deviceVerifiedRevision !== input.targetRevision) {
    return {
      canAdvance: false,
      phase: 'iphone_verify',
      reason: 'Waiting for physical iPhone interaction script verification.',
    }
  }
  return {
    canAdvance: true,
    phase: 'ready_to_advance',
    reason: `All gates verified for exact revision ${input.targetRevision.slice(0, 7)}.`,
  }
}

// ---------------------------------------------------------------------------
// #8 Fork a Failure Across Your Own Computers (Portable Reproduction)
// ---------------------------------------------------------------------------

export type PortableReproductionStep = {
  stepIndex: number
  action: string
  expectedObservation: string
}

export type PortableReproductionManifest = {
  manifestId: string
  sourceDigest: string
  buildDigest: string
  fixtureVersion: string
  deviceConfig: string
  steps: PortableReproductionStep[]
}

export function buildPortableReproduction(input: {
  sourceDigest: string
  buildDigest: string
  fixtureVersion: string
  deviceConfig: string
  steps: PortableReproductionStep[]
}): PortableReproductionManifest {
  const manifestId = createHash('sha256').update(JSON.stringify(input)).digest('hex').slice(0, 16)
  return { manifestId, ...input }
}

export function findFirstDivergingStep(
  baseObservations: readonly string[],
  fixObservations: readonly string[],
): { diverged: boolean; stepIndex: number; base?: string; fix?: string } {
  const max = Math.max(baseObservations.length, fixObservations.length)
  for (let i = 0; i < max; i++) {
    if (baseObservations[i] !== fixObservations[i]) {
      return { diverged: true, stepIndex: i, base: baseObservations[i], fix: fixObservations[i] }
    }
  }
  return { diverged: false, stepIndex: -1 }
}

// ---------------------------------------------------------------------------
// #9 Physical-World Camera-to-PR (Vision OCR -> Component Locator)
// ---------------------------------------------------------------------------

export async function locateComponentsFromVisionOcr(
  repoCwd: string,
  ocrLines: readonly string[],
): Promise<Array<{ file: string; line: number; matchedText: string }>> {
  const needles = ocrLines
    .map((line) => line.trim())
    .filter((line) => line.length >= 4 && line.length <= 80)
    .slice(0, 6)
  const hits: Array<{ file: string; line: number; matchedText: string }> = []
  const seen = new Set<string>()

  for (const needle of needles) {
    try {
      const rg = findRipgrepBinary(repoCwd)
      if (!rg) throw new Error('ripgrep unavailable')
      const { stdout } = await runExec(
        rg.binary,
        ['-n', '--fixed-strings', '--max-count', '3', '--glob', '*.{ts,tsx,js,jsx}', needle, '.'],
        { cwd: repoCwd, timeout: 8000, maxBuffer: 256 * 1024 },
      )
      for (const row of stdout.split('\n')) {
        const match = row.match(/^([^:]+):(\d+):(.*)$/)
        if (!match) continue
        const key = `${match[1]}:${match[2]}`
        if (seen.has(key)) continue
        seen.add(key)
        hits.push({ file: match[1]!, line: Number(match[2]), matchedText: needle })
      }
    } catch {
      // Fallback when ripgrep is not installed on the host.
      const walk = (dir: string) => {
        if (hits.length >= 10) return
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          if (hits.length >= 10) return
          if (entry.name === 'node_modules' || entry.name === '.git') continue
          const full = join(dir, entry.name)
          if (entry.isDirectory()) walk(full)
          else if (/\.(?:ts|tsx|js|jsx)$/.test(entry.name)) {
            const rel = relative(repoCwd, full)
            const lines = readFileSync(full, 'utf8').split('\n')
            for (let i = 0; i < lines.length && hits.length < 10; i++) {
              if (!lines[i]!.includes(needle)) continue
              const key = `${rel}:${i + 1}`
              if (seen.has(key)) continue
              seen.add(key)
              hits.push({ file: rel, line: i + 1, matchedText: needle })
            }
          }
        }
      }
      try {
        walk(repoCwd)
      } catch {
        // Directory unreadable
      }
    }
  }
  return hits.slice(0, 10)
}

// ---------------------------------------------------------------------------
// #10 Port an App Just by Using It (Active Boundary State-Machine Inference)
// ---------------------------------------------------------------------------

export type ObservedThresholdSample = {
  input: number
  output: number
  valid: boolean
}

export function inferThresholdStateMachine(samples: readonly ObservedThresholdSample[]): {
  inferredThreshold: number | null
  substantiatedMin: number | null
  substantiatedMax: number | null
  nextBoundaryProbes: number[]
} {
  const valid = [...samples].filter((s) => s.valid).sort((a, b) => a.input - b.input)
  if (valid.length < 2) {
    return {
      inferredThreshold: null,
      substantiatedMin: valid[0]?.input ?? null,
      substantiatedMax: valid[0]?.input ?? null,
      nextBoundaryProbes: [0, 10, 100],
    }
  }
  let inferredThreshold: number | null = null
  const nextBoundaryProbes: number[] = []
  for (let i = 1; i < valid.length; i++) {
    const prev = valid[i - 1]!
    const curr = valid[i]!
    const prevRate = prev.input === 0 ? 0 : prev.output / prev.input
    const currRate = curr.input === 0 ? 0 : curr.output / curr.input
    if (Math.abs(currRate - prevRate) > 0.05) {
      const mid = Math.floor((prev.input + curr.input) / 2)
      inferredThreshold = curr.input
      if (mid !== prev.input && mid !== curr.input) nextBoundaryProbes.push(mid)
    }
  }
  return {
    inferredThreshold,
    substantiatedMin: valid[0]!.input,
    substantiatedMax: valid[valid.length - 1]!.input,
    nextBoundaryProbes: nextBoundaryProbes.length
      ? nextBoundaryProbes
      : [valid[0]!.input - 1, valid[valid.length - 1]!.input + 1],
  }
}

// ---------------------------------------------------------------------------
// #15 Adversarial Red-Team Twin (Overnight Chaos Scenarios)
// ---------------------------------------------------------------------------

export type ChaosScenario = {
  id: string
  name: string
  surface: 'mobile' | 'desktop' | 'runtime'
  steps: string[]
  expectedInvariant: string
}

export function buildOvernightChaosSuite(): ChaosScenario[] {
  return [
    {
      id: 'chaos-offline-send',
      name: 'Drop network mid-message send and reconnect',
      surface: 'runtime',
      steps: ['queue_message', 'drop_network', 'restore_network', 'assert_single_delivery'],
      expectedInvariant: 'Zero duplicate sends and draft preserved',
    },
    {
      id: 'chaos-background-approval',
      name: 'Background iOS app while approval modal is open',
      surface: 'mobile',
      steps: ['trigger_approval', 'background_app', 'foreground_app', 'resolve_once'],
      expectedInvariant: 'Approval resolves cleanly with no stale prompt',
    },
    {
      id: 'chaos-stale-commit-proof',
      name: 'Push new commit after passing checks',
      surface: 'desktop',
      steps: ['record_passing_check', 'push_commit', 'inspect_claims_court'],
      expectedInvariant: 'All prior claims flip to stale immediately',
    },
  ]
}

// ---------------------------------------------------------------------------
// #17 Send a Running System as the Review Artifact
// ---------------------------------------------------------------------------

export type RunnableReviewSlice = {
  sliceId: string
  imageDigest: string
  sqliteSnapshotSha256: string
  allowedMcpActions: string[]
  requiresLocalApproval: true
}

export function createRunnableReviewSlice(input: {
  imageDigest: string
  sqliteSnapshotSha256: string
  allowedMcpActions: readonly string[]
}): RunnableReviewSlice {
  const sliceId = createHash('sha256').update(JSON.stringify(input)).digest('hex').slice(0, 16)
  return {
    sliceId,
    imageDigest: input.imageDigest,
    sqliteSnapshotSha256: input.sqliteSnapshotSha256,
    allowedMcpActions: [...input.allowedMcpActions],
    requiresLocalApproval: true,
  }
}

// ---------------------------------------------------------------------------
// #21 Intent-Compiled Tactile Remote Controls (Proof-Gated Mobile Haptics)
// ---------------------------------------------------------------------------

export type TactileControl = {
  id: string
  label: string
  haptic: 'success' | 'warning' | 'light'
  enabled: boolean
  reason?: string
}

export function compileTactileRemote(input: {
  revision: string
  proofState: RevisionVerificationState
  exactRevisionMatch: boolean
  canRollback: boolean
}): TactileControl[] {
  const canPromote = input.proofState === 'passed' && input.exactRevisionMatch
  const controls: TactileControl[] = [
    {
      id: 'promote',
      label: `Promote ${input.revision.slice(0, 7)}`,
      haptic: 'success',
      enabled: canPromote,
      ...(canPromote
        ? {}
        : { reason: `Locked until exact revision proof passes (${input.proofState})` }),
    },
  ]
  if (input.proofState === 'failed' && input.canRollback) {
    controls.push({
      id: 'rollback',
      label: 'Rollback immediately',
      haptic: 'warning',
      enabled: true,
    })
  }
  return controls
}
