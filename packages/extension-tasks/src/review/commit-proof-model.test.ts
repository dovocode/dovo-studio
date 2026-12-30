import type { RuntimeSnapshot } from '@dovo/protocol'
import type { FleetClient } from '@dovo/studio-core/fleet-client'
import { expect, it, vi } from 'vite-plus/test'
import {
  proofOfIdentity,
  readCommitProof,
  signCommitProof,
  type CommitProof,
} from './commit-proof-model'

const identity = {
  commitSha: 'a'.repeat(40),
  treeOid: 'b'.repeat(40),
  matchesExpectedTree: true,
  signed: false,
  valid: false,
}

function computer() {
  let signed = false
  const request = vi.fn(async (_path: string, body: { command: { action: string } }) => {
    if (body.command.action === 'resolve') return { ...identity, signed, valid: signed }
    signed = true
    return { entry: { algorithm: 'ed25519', publicKeyBase64: 'key', signatureBase64: 'sig' } }
  })
  const client: FleetClient = {
    request: request as unknown as FleetClient['request'],
    snapshot: {
      signedProofLedgerSupported: true,
      proofIdentityResolutionSupported: true,
    } as RuntimeSnapshot,
    uiText: (text) => text,
  }
  return { client, commands: () => request.mock.calls.map(([, body]) => body.command) }
}

it('signs the commit and the files that the computer named', async () => {
  const { client, commands } = computer()
  expect(await readCommitProof(client, 'task-1')).toMatchObject({ status: 'not_run' })
  expect(await signCommitProof(client, 'task-1')).toEqual({
    status: 'verified',
    commitSha: identity.commitSha,
  })
  expect(commands()[2]).toEqual({
    action: 'sign',
    commitSha: identity.commitSha,
    expectedTreeOid: identity.treeOid,
  })
})

it('keeps an invalid signature, failed checks and newer edits apart', () => {
  const status = (changes: object, previous?: CommitProof) =>
    proofOfIdentity({ ...identity, ...changes }, previous).status
  expect(status({ signed: true, valid: true, failed: 0 })).toBe('verified')
  expect(status({ signed: true, valid: true, failed: 1 })).toBe('failed')
  expect(status({ signed: true, valid: false })).toBe('failed')
  const stale = { status: 'stale', commitSha: identity.commitSha } as const
  expect(status({ signed: true, valid: true }, stale)).toBe('stale')
  expect(status({ signed: true, valid: false }, stale)).toBe('failed')
  expect(status({ signed: true, valid: true, commitSha: 'c'.repeat(40) }, stale)).toBe('verified')
  expect(status({ commitSha: 'c'.repeat(40) }, stale)).toBe('not_run')
  expect(status({})).toBe('not_run')
})
