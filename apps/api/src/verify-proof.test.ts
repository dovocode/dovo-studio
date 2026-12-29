import { generateKeyPairSync, sign } from 'node:crypto'
import { spawnSync, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vite-plus/test'
import {
  canonicalProofLedgerPayload,
  PROOFS_GIT_NOTES_REF,
  type SignedProofLedgerPayload,
} from '@dovo/protocol'

it('verifies a Git note without a runtime and rejects missing, tampered and mismatched proofs', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'dovo-cli-proof-'))
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Proof Test', '-c', 'user.email=test@example.invalid', ...args],
      { cwd, encoding: 'utf8' },
    ).trim()
  try {
    git('init', '-q')
    writeFileSync(join(cwd, 'test.txt'), 'initial')
    git('add', 'test.txt')
    git('commit', '-qm', 'Initial')
    const commitSha = git('rev-parse', 'HEAD')
    const invoke = () =>
      spawnSync(
        process.execPath,
        [
          fileURLToPath(new URL('../dist/cli.js', import.meta.url)),
          'verify-proof',
          commitSha.slice(0, 12),
          '--json',
        ],
        { cwd, encoding: 'utf8' },
      )
    expect(invoke().status).toBe(1)
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const payload: SignedProofLedgerPayload = {
      version: 1,
      commitSha,
      treeOid: git('rev-parse', 'HEAD^{tree}'),
      runtimeId: 'fixture',
      sandboxMode: 'host',
      checks: [],
      formalModelsPassed: 0,
      redTeamFindingsCount: 0,
      visualCaptureDigests: [],
      issuedAt: '2026-12-29T00:00:00.000Z',
    }
    const note = (data: SignedProofLedgerPayload, signed = data) =>
      git(
        'notes',
        '--ref=' + PROOFS_GIT_NOTES_REF,
        'add',
        '-f',
        '-m',
        JSON.stringify({
          payload: data,
          algorithm: 'ed25519',
          publicKeyBase64: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
          signatureBase64: sign(
            null,
            Buffer.from(canonicalProofLedgerPayload(signed)),
            privateKey,
          ).toString('base64'),
        }),
        commitSha,
      )
    note(payload)
    const valid = invoke()
    expect(valid.status).toBe(0)
    expect(JSON.parse(valid.stdout)).toMatchObject({ valid: true, treeOid: payload.treeOid })
    note({ ...payload, formalModelsPassed: 1 }, payload)
    expect(invoke().status).toBe(1)
    note({ ...payload, treeOid: 'a'.repeat(40) })
    expect(invoke().status).toBe(1)
    note({ ...payload, commitSha: 'b'.repeat(40) })
    expect(invoke().status).toBe(1)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}, 30000)
