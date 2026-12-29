import type {
  BehavioralFork,
  BlindProvingVerdict,
  TacticCapsule,
  TacticPeerTrust,
} from '@dovo/protocol'

export interface TacticCommonsSummary {
  capsuleCount: number
  verifiedCapsuleCount: number
  activeForkCount: number
  retiredForkCount: number
  passedVerdictCount: number
  trustedPeerCount: number
}

export function summarizeTacticCommons(input: {
  capsules: readonly TacticCapsule[]
  forks: readonly BehavioralFork[]
  verdicts: readonly BlindProvingVerdict[]
  trustedPeers?: readonly TacticPeerTrust[]
}): TacticCommonsSummary {
  const verifiedCapsuleCount = input.capsules.filter(
    (c) => c.verifiedRedOnBase && c.verifiedGreenCount >= 2 && c.privateSuitePassed,
  ).length
  const activeForkCount = input.forks.filter((f) => f.status === 'active').length
  const retiredForkCount = input.forks.filter((f) => f.status === 'auto_retired').length
  const passedVerdictCount = input.verdicts.filter((v) => v.passed).length
  const trustedPeerCount = (input.trustedPeers ?? []).filter(
    (peer) => peer.trusted && !peer.revokedAt,
  ).length
  return {
    capsuleCount: input.capsules.length,
    verifiedCapsuleCount,
    activeForkCount,
    retiredForkCount,
    passedVerdictCount,
    trustedPeerCount,
  }
}
