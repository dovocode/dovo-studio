import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { RuntimeSnapshot } from '@dovo/protocol'
import type { FleetClient } from '@dovo/studio-core/fleet-client'
import { TurnProof, TurnProofStatus } from './turn-proof'
import { readTurnProof, signTurnProof } from './turn-proof-model'

vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('@dovo/studio-core/use-fleet', () => ({
  useFleetClient: () => ({
    connected: true,
    snapshot: { signedProofLedgerSupported: true },
    uiText: String,
  }),
}))

const commit = (sha: string) => ({
  sha,
  date: '2026-12-29T10:04:00Z',
  subject: sha,
  author: 'a',
  parents: [],
})
const newestFirst = ['after00', 'during0', 'before0']

type Command = { action: string; commitSha?: string; expectedTreeOid?: string }

/** A repository in which each commit has a tree, and some commits have a proof note. */
function repository(
  trees: Record<string, string>,
  {
    signed = [],
    valid = true,
    old = false,
  }: { signed?: string[]; valid?: boolean; old?: boolean } = {},
) {
  const notes = new Set(signed)
  const commands: Command[] = []
  const answer = (path: string, body: { command?: Command }) => {
    if (path === '/api/tasks/commits/read')
      return { commits: newestFirst.map(commit), hasMore: false }
    const command = body.command!
    commands.push(command)
    const { action, commitSha = '', expectedTreeOid } = command
    switch (action) {
      case 'list':
        return { commits: [...notes] }
      case 'inspect':
        return { identity: { commitSha, treeOid: trees[commitSha] } }
      case 'resolve': {
        const sha =
          commitSha ||
          (newestFirst.find((entry) => trees[entry] === expectedTreeOid) ?? newestFirst[0]!)
        return {
          commitSha: sha,
          treeOid: trees[sha],
          matchesExpectedTree: trees[sha] === expectedTreeOid,
          signed: notes.has(sha),
          valid: notes.has(sha) && valid,
        }
      }
      case 'verify':
        return valid
          ? { valid, commitSha, checks: 2, failed: 0 }
          : { valid, reason: 'Invalid Ed25519 signature' }
      default:
        notes.add(commitSha)
        return { entry: { algorithm: 'ed25519', publicKeyBase64: 'key', signatureBase64: 'sig' } }
    }
  }
  const client: FleetClient = {
    request: (async (path: string, body: unknown) =>
      answer(path, (body ?? {}) as { command?: Command })) as unknown as FleetClient['request'],
    snapshot: {
      signedProofLedgerSupported: true,
      ...(old ? {} : { proofIdentityResolutionSupported: true }),
    } as RuntimeSnapshot,
    uiText: (text) => text,
  }
  return {
    client,
    commands,
    notes,
    sent: (action: string) => commands.filter((command) => command.action === action),
  }
}

const trees = { before0: 'tree-old', during0: 'tree-turn', after00: 'tree-new' }

describe('proof for a turn', () => {
  it('verifies the signed commit that holds the files of the turn', async () => {
    const { client, sent } = repository(trees, { signed: ['after00', 'during0'] })
    expect(await readTurnProof(client, 'task-1', 'tree-turn')).toEqual({
      kind: 'signed',
      verification: { valid: true, commitSha: 'during0', checks: 2, failed: 0 },
    })
    expect(sent('resolve')).toEqual([{ action: 'resolve', expectedTreeOid: 'tree-turn' }])
    expect(sent('verify')).toEqual([
      { action: 'verify', commitSha: 'during0', expectedTreeOid: 'tree-turn' },
    ])
  })

  it('reports an invalid signature instead of calling the turn unsigned', async () => {
    const { client } = repository(trees, { signed: ['during0'], valid: false })
    expect(await readTurnProof(client, 'task-1', 'tree-turn')).toEqual({
      kind: 'signed',
      verification: { valid: false, reason: 'Invalid Ed25519 signature' },
    })
  })

  it('offers to sign only the commit that holds the files of the turn', async () => {
    const { client, commands } = repository(trees, { signed: ['after00'] })
    expect(await readTurnProof(client, 'task-1', 'tree-turn')).toEqual({
      kind: 'signable',
      commitSha: 'during0',
    })
    expect(await readTurnProof(client, 'task-1', 'tree-uncommitted')).toEqual({
      kind: 'uncommitted',
    })
    expect(commands.map(({ action }) => action)).toEqual(['resolve', 'resolve'])
  })

  it('signs a commit only for the tree that the computer confirmed', async () => {
    const { client, sent } = repository(trees)
    expect(await signTurnProof(client, 'task-1', 'tree-turn', 'during0')).toMatchObject({
      kind: 'signed',
      verification: { valid: true, commitSha: 'during0' },
    })
    expect(sent('sign')).toEqual([
      { action: 'sign', commitSha: 'during0', expectedTreeOid: 'tree-turn' },
    ])
  })

  it('never signs a commit that holds other files', async () => {
    const { client, sent, notes } = repository(trees)
    expect(await signTurnProof(client, 'task-1', 'tree-turn', 'after00')).toEqual({
      kind: 'uncommitted',
    })
    expect(sent('sign')).toEqual([])
    expect([...notes]).toEqual([])
  })
})

describe('proof for a turn on an older computer', () => {
  it('still verifies a signed commit with the same files', async () => {
    const { client, sent } = repository(trees, { signed: ['after00', 'during0'], old: true })
    expect(await readTurnProof(client, 'task-1', 'tree-turn')).toMatchObject({
      kind: 'signed',
      verification: { commitSha: 'during0' },
    })
    expect(sent('resolve')).toEqual([])
    // The older request schema refuses fields that it does not know.
    expect(sent('verify')).toEqual([{ action: 'verify', commitSha: 'during0' }])
  })

  it('never signs, also when a commit has the same files', async () => {
    const { client, sent } = repository(trees, { old: true })
    expect(await readTurnProof(client, 'task-1', 'tree-turn')).toEqual({ kind: 'read-only' })
    expect(await signTurnProof(client, 'task-1', 'tree-turn', 'during0')).toEqual({
      kind: 'read-only',
    })
    expect(sent('sign')).toEqual([])
  })
})

it('tells a person what to do about a turn without a proof', () => {
  const render = (proof: Parameters<typeof TurnProofStatus>[0]['proof']) =>
    renderToStaticMarkup(createElement(TurnProofStatus, { proof }))
  expect(render({ kind: 'uncommitted' })).toContain('Commit the changes before you sign them.')
  expect(render({ kind: 'read-only' })).toContain('Update this computer to sign it here.')
  expect(render({ kind: 'signable', commitSha: 'during0' })).not.toContain('Commit the changes')
})

it('names the check without its signature algorithm', () => {
  const html = renderToStaticMarkup(
    createElement(TurnProof, { taskId: 'task-1', treeOid: 'tree-turn' }),
  )
  expect(html).toContain('>Verify proof</button>')
  expect(html).not.toContain('Ed25519')
})
