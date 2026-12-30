import type { TaskReviewSummary } from '@dovo/protocol'
import {
  resolveProofIdentity,
  signProof,
  type FleetClient,
  type ProofIdentity,
} from '@dovo/studio-core/fleet-client'
import { fleetData } from './tools/fleet-data'

export type CommitProof = {
  status: TaskReviewSummary['proofStatus']
  commitSha?: string
  reason?: string
}

/** What the review report already knows, before a person asks the computer to check again. */
export const summaryProof = (summary: TaskReviewSummary): CommitProof => ({
  status: summary.proofStatus,
  commitSha: summary.proofCommitSha,
})

export function proofOfIdentity(
  { commitSha, signed, valid, failed, reason }: ProofIdentity,
  previous?: CommitProof,
): CommitProof {
  if (!signed) return { status: 'not_run', commitSha }
  if (!valid || failed) return { status: 'failed', commitSha, reason }
  // The signature covers the commit. Only the review report knows about newer edits in the checkout.
  const edited = previous?.status === 'stale' && previous.commitSha === commitSha
  return { status: edited ? 'stale' : 'verified', commitSha }
}

export async function readCommitProof(
  client: FleetClient,
  taskId: string,
  { commitSha, previous }: { commitSha?: string; previous?: CommitProof } = {},
): Promise<CommitProof> {
  const identity = fleetData(await resolveProofIdentity(client, taskId, { commitSha }))
  return proofOfIdentity(identity, previous)
}

/** The computer names the commit and its files, and refuses to sign when either one changed. */
export async function signCommitProof(
  client: FleetClient,
  taskId: string,
  shownCommit?: string,
): Promise<CommitProof> {
  const { commitSha, treeOid } = fleetData(
    await resolveProofIdentity(client, taskId, { commitSha: shownCommit }),
  )
  fleetData(await signProof(client, taskId, commitSha, { expectedTreeOid: treeOid }))
  return readCommitProof(client, taskId, { commitSha })
}
