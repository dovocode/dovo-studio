import { Schema } from 'effect'
import { mutableStruct, responses } from '@dovo/protocol'
import {
  fleetRoutes,
  listSignedCommits,
  resolveProofIdentity,
  signProof,
  verifyProof,
  type FleetClient,
  type ProofVerification,
} from '@dovo/studio-core/fleet-client'
import { fleetData } from '../../review/tools/fleet-data'

export type TurnProof =
  | { kind: 'signed'; verification: ProofVerification }
  /** The computer confirmed that this commit holds exactly the files of the turn. */
  | { kind: 'signable'; commitSha: string }
  /** No commit that the computer checked holds the files of the turn. */
  | { kind: 'uncommitted' }
  /** An older computer cannot match a commit to a turn, so it only checks existing proofs. */
  | { kind: 'read-only' }

const INSPECTED = 20
const inspection = mutableStruct({
  identity: mutableStruct({ commitSha: Schema.String, treeOid: Schema.String }),
})

const canResolve = (client: FleetClient) =>
  client.snapshot?.proofIdentityResolutionSupported === true

async function verify(
  client: FleetClient,
  taskId: string,
  commitSha: string,
  expectedTreeOid?: string,
): Promise<TurnProof> {
  return {
    kind: 'signed',
    verification: fleetData(await verifyProof(client, taskId, commitSha, { expectedTreeOid })),
  }
}

/** Older computers cannot match files to a commit. This reads notes and never writes one. */
async function findSignedCommit(client: FleetClient, taskId: string, treeOid: string) {
  const [signed, { commits }] = await Promise.all([
    listSignedCommits(client, taskId).then(fleetData),
    client.request('/api/tasks/commits/read', { id: taskId }, responses.localCommits),
  ])
  const signedShas = new Set(signed.commits)
  for (const { sha } of commits.filter(({ sha }) => signedShas.has(sha)).slice(0, INSPECTED)) {
    const tree = await client
      .request(
        fleetRoutes['proof-ledger'],
        { taskId, command: { action: 'inspect', commitSha: sha } },
        inspection,
      )
      // A malformed note names no tree, so it cannot belong to this turn.
      .then(({ identity }) => identity.treeOid)
      .catch(() => undefined)
    if (tree === treeOid) return sha
  }
  return undefined
}

/** Proofs belong to commits, and a turn records a Git tree. A proof counts when both match. */
export async function readTurnProof(
  client: FleetClient,
  taskId: string,
  treeOid: string,
): Promise<TurnProof> {
  if (canResolve(client)) {
    const identity = fleetData(
      await resolveProofIdentity(client, taskId, { expectedTreeOid: treeOid }),
    )
    if (!identity.matchesExpectedTree) return { kind: 'uncommitted' }
    return identity.signed
      ? verify(client, taskId, identity.commitSha, treeOid)
      : { kind: 'signable', commitSha: identity.commitSha }
  }
  const signedSha = await findSignedCommit(client, taskId, treeOid)
  return signedSha ? verify(client, taskId, signedSha) : { kind: 'read-only' }
}

/** Signing writes a Git note, so the computer must confirm the files of the commit first. */
export async function signTurnProof(
  client: FleetClient,
  taskId: string,
  treeOid: string,
  commitSha: string,
): Promise<TurnProof> {
  if (!canResolve(client)) return { kind: 'read-only' }
  const identity = fleetData(
    await resolveProofIdentity(client, taskId, { commitSha, expectedTreeOid: treeOid }),
  )
  if (!identity.matchesExpectedTree) return { kind: 'uncommitted' }
  fleetData(await signProof(client, taskId, identity.commitSha, { expectedTreeOid: treeOid }))
  return verify(client, taskId, identity.commitSha, treeOid)
}
