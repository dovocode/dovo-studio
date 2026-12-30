import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
  type KeyObject,
} from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import {
  canonicalProofLedgerPayload,
  detectSecretLeak,
  PROOFS_GIT_NOTES_REF,
  type ProofLedgerToolInput,
  type SignedProofLedgerEntry,
  type SignedProofLedgerPayload,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'
import type { RuntimeRecordStore } from '../storage/runtime-records.js'

const exec = promisify(execFile)
export async function localGit(cwd: string, ...args: string[]) {
  const { stdout } = await exec(
    'git',
    ['--no-replace-objects', '-c', 'core.hooksPath=/dev/null', ...args],
    {
      cwd,
      timeout: 10000,
      maxBuffer: 2 * 1024 * 1024,
      env: {
        ...process.env,
        GIT_NO_LAZY_FETCH: '1',
        GIT_ALLOW_PROTOCOL: '',
        GIT_TERMINAL_PROMPT: '0',
      },
    },
  )
  return stdout.trimEnd()
}

export class RuntimeSigner {
  private key?: KeyObject
  constructor(private store: RuntimeRecordStore) {}
  private load() {
    if (this.key) return this.key
    const path = join(this.store.directory, 'runtime.ed25519')
    try {
      this.key = createPrivateKey(readFileSync(path))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      const { privateKey } = generateKeyPairSync('ed25519')
      writeFileSync(path, privateKey.export({ type: 'pkcs8', format: 'pem' }), {
        mode: 0o600,
        flag: 'wx',
      })
      this.key = privateKey
    }
    if (this.key.asymmetricKeyType !== 'ed25519') throw new Error('Invalid runtime signing key')
    return this.key
  }
  publicKeyBase64() {
    return createPublicKey(this.load()).export({ format: 'der', type: 'spki' }).toString('base64')
  }
  sign(content: string) {
    const key = this.load()
    return {
      algorithm: 'ed25519' as const,
      publicKeyBase64: createPublicKey(key)
        .export({ format: 'der', type: 'spki' })
        .toString('base64'),
      signatureBase64: sign(null, Buffer.from(content), key).toString('base64'),
    }
  }
  verify(content: string, signature: string) {
    return verify(
      null,
      Buffer.from(content),
      createPublicKey(this.load()),
      Buffer.from(signature, 'base64'),
    )
  }
}

export function verifyEd25519Signature(
  publicKeyBase64: string,
  content: string,
  signatureBase64: string,
): boolean {
  try {
    const key = createPublicKey({
      key: Buffer.from(publicKeyBase64, 'base64'),
      format: 'der',
      type: 'spki',
    })
    if (key.asymmetricKeyType !== 'ed25519') return false
    return verify(null, Buffer.from(content), key, Buffer.from(signatureBase64, 'base64'))
  } catch {
    return false
  }
}

const oid = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const count = z.int().nonnegative()
const ledgerSchema = z.strictObject({
  algorithm: z.literal('ed25519'),
  publicKeyBase64: z.base64().length(60),
  signatureBase64: z.base64().length(88),
  deviceApprovalSignatureBase64: z.base64().optional(),
  payload: z.strictObject({
    version: z.literal(1),
    commitSha: oid,
    treeOid: oid,
    runtimeId: z.string().min(1),
    deviceId: z.string().optional(),
    sandboxMode: z.enum(['host', 'container-none', 'container-allowlisted']),
    egressAllowlistHash: digest.optional(),
    checks: z.array(
      z.strictObject({
        command: z.string().min(1),
        status: z.enum(['passed', 'failed']),
        exitCode: z.int(),
        outputSha256: digest,
        verifiedAt: z.iso.datetime(),
      }),
    ),
    formalModelsPassed: count,
    visualCaptureDigests: z.array(digest),
    redTeamFindingsCount: count,
    issuedAt: z.iso.datetime(),
  }),
})
async function commitTrees(cwd: string, ...args: string[]) {
  const log = await localGit(cwd, 'log', '--no-show-signature', '--format=%H %T', ...args, '--')
  return log
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [commitSha, treeOid] = line.split(' ')
      return { commitSha: oid.parse(commitSha), treeOid: oid.parse(treeOid) }
    })
}
export async function commitIdentity(cwd: string, sha: string) {
  if (!/^[a-f0-9]{7,64}$/i.test(sha)) throw new HttpError(400, 'Expected a commit SHA')
  const [identity] = await commitTrees(cwd, '-1', sha + '^{commit}')
  if (!identity) throw new HttpError(404, 'Commit not found')
  return identity
}
const notes = ['notes', '--ref=' + PROOFS_GIT_NOTES_REF]
export function listProofs(cwd: string) {
  return localGit(cwd, ...notes, 'list').then((value) =>
    value
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split(' ')[1]),
  )
}
type ProofTarget = Pick<ProofLedgerToolInput, 'commitSha' | 'expectedTreeOid'>

async function resolveCommit(cwd: string, { commitSha, expectedTreeOid }: ProofTarget) {
  if (commitSha) return commitIdentity(cwd, commitSha)
  const [head] = await commitTrees(cwd, '-1', 'HEAD')
  if (!head) throw new HttpError(404, 'Commit not found')
  if (!expectedTreeOid || head.treeOid === expectedTreeOid) return head
  const recent = await commitTrees(cwd, '-n', '30', head.commitSha)
  const match = recent.find((commit) => commit.treeOid === expectedTreeOid)
  if (match) return match

  // Notes can outlive a rebase. Read the actual commit trees in bounded batches.
  const signed = await listProofs(cwd)
  for (let i = 0; i < signed.length; i += 200) {
    const commits = await commitTrees(
      cwd,
      '--no-walk=unsorted',
      '--ignore-missing',
      ...signed.slice(i, i + 200).map((sha) => sha + '^{commit}'),
    )
    const found = commits.find((commit) => commit.treeOid === expectedTreeOid)
    if (found) return found
  }
  return head
}
export async function resolveProofIdentity(cwd: string, options: ProofTarget = {}) {
  const identity = await resolveCommit(cwd, options)
  const matchesExpectedTree =
    !options.expectedTreeOid || identity.treeOid === options.expectedTreeOid
  const signed = await localGit(cwd, ...notes, 'list', identity.commitSha).then(
    () => true,
    () => false,
  )
  const result = { ...identity, matchesExpectedTree, signed }
  if (!signed) return { ...result, valid: false as const }
  const proof = await verifyProof(cwd, identity.commitSha)
  return proof.valid
    ? { ...result, valid: true as const, checks: proof.checks, failed: proof.failed }
    : { ...result, valid: false as const, reason: proof.reason }
}
async function readEntry(cwd: string, commitSha: string): Promise<SignedProofLedgerEntry> {
  const raw = await localGit(cwd, ...notes, 'show', commitSha)
  return ledgerSchema.parse(JSON.parse(raw))
}
export async function readProof(cwd: string, sha: string) {
  const identity = await commitIdentity(cwd, sha)
  return { identity, entry: await readEntry(cwd, identity.commitSha) }
}
export async function verifyProof(cwd: string, sha: string, expectedTreeOid?: string) {
  try {
    const identity = await commitIdentity(cwd, sha)
    if (expectedTreeOid && identity.treeOid !== expectedTreeOid)
      return {
        valid: false as const,
        reason: 'Proof commit tree does not match the expected revision.',
      }
    const entry = await readEntry(cwd, identity.commitSha)
    if (
      entry.payload.commitSha !== identity.commitSha ||
      entry.payload.treeOid !== identity.treeOid
    )
      return { valid: false as const, reason: 'Proof does not match the commit and tree' }
    const key = createPublicKey({
      key: Buffer.from(entry.publicKeyBase64, 'base64'),
      type: 'spki',
      format: 'der',
    })
    const signature = Buffer.from(entry.signatureBase64, 'base64')
    if (
      key.asymmetricKeyType !== 'ed25519' ||
      signature.toString('base64') !== entry.signatureBase64 ||
      !verify(null, Buffer.from(canonicalProofLedgerPayload(entry.payload)), key, signature)
    )
      return { valid: false as const, reason: 'Invalid Ed25519 signature' }
    return {
      valid: true as const,
      ...identity,
      publicKeyBase64: entry.publicKeyBase64,
      checks: entry.payload.checks.length,
      failed: entry.payload.checks.filter((c) => c.status === 'failed').length,
    }
  } catch {
    return { valid: false as const, reason: 'Missing or malformed proof note or commit' }
  }
}
export async function writeProof(
  cwd: string,
  payload: SignedProofLedgerPayload,
  signer: RuntimeSigner,
) {
  for (const check of payload.checks) {
    const leak = detectSecretLeak(check.command)
    if (leak) {
      throw new HttpError(400, `Proof check command contains sensitive material (${leak}).`)
    }
  }
  const identity = await commitIdentity(cwd, payload.commitSha)
  if (identity.commitSha !== payload.commitSha || identity.treeOid !== payload.treeOid)
    throw new HttpError(409, 'Proof does not match Git tree')
  const entry = ledgerSchema.parse({
    payload,
    ...signer.sign(canonicalProofLedgerPayload(payload)),
  })
  const existing = await readProof(cwd, payload.commitSha).catch(() => undefined)
  if (existing) {
    const previous = existing.entry
    const signed = canonicalProofLedgerPayload(previous.payload)
    if (
      previous.publicKeyBase64 === entry.publicKeyBase64 &&
      signer.verify(signed, previous.signatureBase64) &&
      signed === canonicalProofLedgerPayload({ ...payload, issuedAt: previous.payload.issuedAt })
    )
      return previous
    throw new HttpError(409, 'This commit already has a different proof')
  }
  await localGit(
    cwd,
    '-c',
    'user.name=Dovo Runtime',
    '-c',
    'user.email=runtime@dovo.local',
    ...notes,
    'add',
    '-m',
    JSON.stringify(entry),
    identity.commitSha,
  )
  return entry
}
