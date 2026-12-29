import type { BehavioralFork, BlindProvingVerdict, TacticCapsule } from '@dovo/protocol'

export interface TacticCommonsSummary {
  capsuleCount: number
  verifiedCapsuleCount: number
  activeForkCount: number
  retiredForkCount: number
  passedVerdictCount: number
}

export function summarizeTacticCommons(input: {
  capsules: readonly TacticCapsule[]
  forks: readonly BehavioralFork[]
  verdicts: readonly BlindProvingVerdict[]
}): TacticCommonsSummary {
  const verifiedCapsuleCount = input.capsules.filter(
    (c) => c.verifiedRedOnBase && c.verifiedGreenCount >= 2 && c.privateSuitePassed,
  ).length
  const activeForkCount = input.forks.filter((f) => f.status === 'active').length
  const retiredForkCount = input.forks.filter((f) => f.status === 'auto_retired').length
  const passedVerdictCount = input.verdicts.filter((v) => v.passed).length
  return {
    capsuleCount: input.capsules.length,
    verifiedCapsuleCount,
    activeForkCount,
    retiredForkCount,
    passedVerdictCount,
  }
}
