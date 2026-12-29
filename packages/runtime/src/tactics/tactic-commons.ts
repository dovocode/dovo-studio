import { randomUUID } from 'node:crypto'
import { Schema } from 'effect'
import {
  behavioralForkSchema,
  blindProvingVerdictSchema,
  canAcceptTacticVerification,
  decode,
  isScopedProverTokenValid,
  mutableStruct,
  shouldAutoRetireFork,
  tacticCapsuleSchema,
  tacticVerificationResultSchema,
  validateTacticCapsule,
  type BehavioralFork,
  type BlindProvingVerdict,
  type ChangeCapsuleObligation,
  type TacticCapsule,
  type TacticCommonsToolInput,
  type TacticTypedHole,
  type TacticVerificationResult,
} from '@dovo/protocol'
import { runToolCode } from '../agent-tools/code-runtime.js'
import { HttpError } from '../errors.js'
import type { RuntimeSigner } from '../scm/proof-ledger.js'
import { now, required, sha256, type RuntimeRecordStore } from '../storage/runtime-records.js'

const proverTokenRecordSchema = mutableStruct({
  id: Schema.String,
  tokenHash: Schema.String,
  label: Schema.String,
  scope: Schema.Literal('blind_prover'),
  expiresAt: Schema.String,
  revokedAt: Schema.optional(Schema.String),
  createdAt: Schema.String,
})

function extractTypedHoles(pattern: string, rewrite: string): TacticTypedHole[] {
  const names = new Set<string>()
  const re = /\$[A-Z][A-Z0-9_]{0,23}/g
  for (const text of [pattern, rewrite]) {
    let match: RegExpExecArray | null
    while ((match = re.exec(text)) !== null) {
      names.add(match[0])
    }
  }
  return [...names].sort().map((name) => ({ name, kind: 'expr' as const }))
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Match an alpha-renamed pattern containing $A/$B holes against a source snippet and rewrite it. */
export function applyStructuralTactic(
  source: string,
  astPattern: string,
  astRewrite: string,
  typedHoles: readonly TacticTypedHole[],
): { matched: boolean; rewritten: string } {
  if (!typedHoles.length) {
    if (!source.includes(astPattern)) return { matched: false, rewritten: source }
    return { matched: true, rewritten: source.replace(astPattern, astRewrite) }
  }
  const holeNames = new Set(typedHoles.map((hole) => hole.name))
  const holeOrder: string[] = []
  let regexSource = ''
  let lastIndex = 0
  const holeTokenRegex = /\$[A-Z][A-Z0-9_]{0,23}/g
  let tokenMatch: RegExpExecArray | null
  while ((tokenMatch = holeTokenRegex.exec(astPattern)) !== null) {
    const token = tokenMatch[0]
    regexSource += escapeRegExp(astPattern.slice(lastIndex, tokenMatch.index))
    if (holeNames.has(token)) {
      holeOrder.push(token)
      const nextChar = astPattern[tokenMatch.index + token.length]
      regexSource += nextChar === '.' ? '([A-Za-z_$][A-Za-z0-9_.$\\[\\]]*)' : '([^;\\n]+?)'
    } else {
      regexSource += escapeRegExp(token)
    }
    lastIndex = tokenMatch.index + token.length
  }
  regexSource += escapeRegExp(astPattern.slice(lastIndex))
  const matcher = new RegExp(regexSource)
  const match = matcher.exec(source)
  if (!match) return { matched: false, rewritten: source }
  const bindings = new Map<string, string>()
  for (let i = 0; i < holeOrder.length; i++) {
    const holeName = holeOrder[i]!
    const captured = match[i + 1] ?? ''
    const existing = bindings.get(holeName)
    if (existing !== undefined && existing !== captured) {
      return { matched: false, rewritten: source }
    }
    bindings.set(holeName, captured)
  }
  let replacement = astRewrite
  for (const [holeName, value] of bindings) {
    replacement = replacement.replaceAll(holeName, value)
  }
  const rewritten =
    source.slice(0, match.index) + replacement + source.slice(match.index + match[0].length)
  return { matched: true, rewritten }
}

async function runQuickJsCheck(snippet: string, checkExpression: string): Promise<boolean> {
  const code = `
    try {
      const __fn = (function() {
        ${snippet}
        return Boolean(${checkExpression});
      });
      return Boolean(__fn());
    } catch (_err) {
      return false;
    }
  `
  const controller = new AbortController()
  try {
    const res = await runToolCode({
      code,
      call: async () => {
        throw new Error('Zero external calls allowed inside local tactic verifier')
      },
      signal: controller.signal,
      timeoutMs: 3000,
    })
    return res.result === true
  } catch {
    return false
  }
}

export class TacticCommons {
  private readonly capsules
  private readonly verifications
  private readonly forks
  private readonly verdicts
  private readonly proverTokens

  constructor(
    records: RuntimeRecordStore,
    private readonly signer: RuntimeSigner,
    private readonly peerId: string,
  ) {
    this.capsules = records.collection('tactic_capsule', tacticCapsuleSchema)
    this.verifications = records.collection('tactic_verification', tacticVerificationResultSchema)
    this.forks = records.collection('behavioral_fork', behavioralForkSchema)
    this.verdicts = records.collection('blind_proving_verdict', blindProvingVerdictSchema)
    this.proverTokens = records.collection('blind_prover_token', proverTokenRecordSchema)
  }

  listCapsules(): TacticCapsule[] {
    return this.capsules.list()
  }

  listForks(): BehavioralFork[] {
    return this.forks.list()
  }

  listVerdicts(): BlindProvingVerdict[] {
    return this.verdicts.list()
  }

  distill(input: {
    language: TacticCapsule['language']
    errorClass: string
    preconditionKind: TacticCapsule['preconditionKind']
    astPattern: string
    astRewrite: string
    typedHoles?: TacticTypedHole[]
  }): TacticCapsule {
    const typedHoles =
      input.typedHoles && input.typedHoles.length > 0
        ? input.typedHoles
        : extractTypedHoles(input.astPattern, input.astRewrite)
    const validation = validateTacticCapsule({
      errorClass: input.errorClass,
      astPattern: input.astPattern,
      astRewrite: input.astRewrite,
      typedHoles,
    })
    if (!validation.valid) {
      throw new HttpError(400, validation.reason)
    }
    const canonical = JSON.stringify({
      language: input.language,
      errorClass: input.errorClass.trim(),
      preconditionKind: input.preconditionKind,
      astPattern: input.astPattern.trim(),
      astRewrite: input.astRewrite.trim(),
      typedHoles,
    })
    const contentHash = sha256(canonical)
    const signed = this.signer.sign(contentHash)
    const id = `tactic-${contentHash.slice(0, 16)}`
    return this.capsules.put(id, {
      id,
      contentHash,
      language: input.language,
      errorClass: input.errorClass.trim(),
      preconditionKind: input.preconditionKind,
      astPattern: input.astPattern.trim(),
      astRewrite: input.astRewrite.trim(),
      typedHoles,
      byteSize: validation.byteSize,
      verifiedRedOnBase: false,
      verifiedGreenCount: 0,
      privateSuitePassed: false,
      signedByPeerId: this.peerId,
      signature: signed.signatureBase64,
      createdAt: now(),
    })
  }

  exportCapsule(capsuleId: string): TacticCapsule {
    return this.capsules.require(capsuleId)
  }

  importCapsule(raw: unknown): TacticCapsule {
    const incoming = decode(tacticCapsuleSchema, raw)
    const validation = validateTacticCapsule({
      errorClass: incoming.errorClass,
      astPattern: incoming.astPattern,
      astRewrite: incoming.astRewrite,
      typedHoles: incoming.typedHoles,
    })
    if (!validation.valid) {
      throw new HttpError(400, validation.reason)
    }
    const expectedHash = sha256(
      JSON.stringify({
        language: incoming.language,
        errorClass: incoming.errorClass.trim(),
        preconditionKind: incoming.preconditionKind,
        astPattern: incoming.astPattern.trim(),
        astRewrite: incoming.astRewrite.trim(),
        typedHoles: incoming.typedHoles,
      }),
    )
    if (incoming.contentHash !== expectedHash) {
      throw new HttpError(400, 'Tactic capsule content hash mismatch.')
    }
    // Never trust remote verification claims. Local QuickJS verification must prove the rewrite.
    return this.capsules.put(incoming.id, {
      ...incoming,
      byteSize: validation.byteSize,
      verifiedRedOnBase: false,
      verifiedGreenCount: 0,
      privateSuitePassed: false,
    })
  }

  /** Verify a capsule locally inside QuickJS-WASM with zero LLM tokens: red on base, green twice. */
  async verifyCapsule(input: {
    capsuleId: string
    baseSample: string
    checkExpression: string
    privateAssertion?: string
  }): Promise<{ verification: TacticVerificationResult; rewrittenSample: string }> {
    const capsule = this.capsules.require(input.capsuleId)
    const validation = validateTacticCapsule({
      errorClass: capsule.errorClass,
      astPattern: capsule.astPattern,
      astRewrite: capsule.astRewrite,
      typedHoles: capsule.typedHoles,
    })
    const basePassed = await runQuickJsCheck(input.baseSample, input.checkExpression)
    const redOnBase = !basePassed
    const applied = applyStructuralTactic(
      input.baseSample,
      capsule.astPattern,
      capsule.astRewrite,
      capsule.typedHoles,
    )
    const greenFirst =
      applied.matched && (await runQuickJsCheck(applied.rewritten, input.checkExpression))
    const greenSecond =
      applied.matched && (await runQuickJsCheck(applied.rewritten, input.checkExpression))
    const privateSuitePassed = input.privateAssertion
      ? applied.matched && (await runQuickJsCheck(applied.rewritten, input.privateAssertion))
      : true

    const gate = canAcceptTacticVerification({
      validCapsule: validation.valid,
      redOnBase,
      greenFirst,
      greenSecond,
      privateSuitePassed,
    })
    const verification = this.verifications.put(`${capsule.id}:${randomUUID().slice(0, 8)}`, {
      capsuleId: capsule.id,
      accepted: gate.accepted,
      redOnBase,
      greenFirst,
      greenSecond,
      privateSuitePassed,
      zeroLlmTokens: true,
      reason: gate.reason,
      verifiedAt: now(),
    })
    if (gate.accepted) {
      this.capsules.put(capsule.id, {
        ...capsule,
        verifiedRedOnBase: true,
        verifiedGreenCount: capsule.verifiedGreenCount + 2,
        privateSuitePassed: true,
      })
    }
    return { verification, rewrittenSample: applied.rewritten }
  }

  registerFork(input: {
    name: string
    upstreamRef: string
    obligations: ChangeCapsuleObligation[]
  }): BehavioralFork {
    const id = `fork-${randomUUID().slice(0, 12)}`
    const retired = shouldAutoRetireFork(input.obligations)
    const timestamp = now()
    return this.forks.put(id, {
      id,
      name: input.name,
      upstreamRef: input.upstreamRef,
      status: retired ? 'auto_retired' : 'active',
      obligations: input.obligations,
      ...(retired ? { retiredAt: timestamp } : {}),
      updatedAt: timestamp,
    })
  }

  checkFork(forkId: string, passedObligationIds?: readonly string[]): BehavioralFork {
    const fork = this.forks.require(forkId)
    const passedSet = passedObligationIds ? new Set(passedObligationIds) : undefined
    const obligations = passedSet
      ? fork.obligations.map((ob) => ({
          ...ob,
          passedOnUpstream: passedSet.has(ob.id) ? true : ob.passedOnUpstream,
        }))
      : fork.obligations
    const retired = shouldAutoRetireFork(obligations)
    const timestamp = now()
    return this.forks.put(fork.id, {
      ...fork,
      obligations,
      status: retired ? 'auto_retired' : fork.status,
      ...(retired && !fork.retiredAt ? { retiredAt: timestamp } : {}),
      updatedAt: timestamp,
    })
  }

  retireFork(forkId: string): BehavioralFork {
    const fork = this.forks.require(forkId)
    const timestamp = now()
    return this.forks.put(fork.id, {
      ...fork,
      status: 'archived',
      retiredAt: fork.retiredAt ?? timestamp,
      updatedAt: timestamp,
    })
  }

  issueProverToken(
    label: string,
    durationMinutes = 60,
  ): { tokenId: string; secretToken: string; expiresAt: string } {
    const tokenId = `prover-${randomUUID().slice(0, 12)}`
    const secretToken = `dovo_prover_${randomUUID().replaceAll('-', '')}`
    const createdAt = now()
    const expiresAt = new Date(
      Date.now() + Math.max(1, Math.min(1440, durationMinutes)) * 60_000,
    ).toISOString()
    this.proverTokens.put(tokenId, {
      id: tokenId,
      tokenHash: sha256(secretToken),
      label,
      scope: 'blind_prover',
      expiresAt,
      createdAt,
    })
    return { tokenId, secretToken, expiresAt }
  }

  async blindProve(input: {
    capsuleId: string
    proverToken: string
    baseSample: string
    checkExpression: string
    privateAssertion?: string
  }): Promise<BlindProvingVerdict> {
    const hash = sha256(input.proverToken)
    const tokenRecord = this.proverTokens.list().find((entry) => entry.tokenHash === hash)
    if (!tokenRecord || !isScopedProverTokenValid(tokenRecord, Date.now())) {
      throw new HttpError(403, 'Valid scoped blind prover token required.')
    }
    const { verification } = await this.verifyCapsule({
      capsuleId: input.capsuleId,
      baseSample: input.baseSample,
      checkExpression: input.checkExpression,
      privateAssertion: input.privateAssertion,
    })
    const verdictPayload = JSON.stringify({
      capsuleId: verification.capsuleId,
      proverTokenId: tokenRecord.id,
      passed: verification.accepted,
      redOnBase: verification.redOnBase,
      greenTwice: verification.greenFirst && verification.greenSecond,
    })
    const id = `verdict-${randomUUID().slice(0, 12)}`
    return this.verdicts.put(id, {
      id,
      capsuleId: verification.capsuleId,
      proverTokenId: tokenRecord.id,
      passed: verification.accepted,
      redOnBase: verification.redOnBase,
      greenTwice: verification.greenFirst && verification.greenSecond,
      verdictHash: sha256(verdictPayload),
      createdAt: now(),
    })
  }

  async run(
    cmd: TacticCommonsToolInput,
    details: Record<string, unknown> | undefined,
    requireHuman: () => string,
  ) {
    switch (cmd.action) {
      case 'list':
        return {
          capsules: this.listCapsules(),
          forks: this.listForks(),
          verdicts: this.listVerdicts(),
        }
      case 'distill': {
        requireHuman()
        const typedHoles = Array.isArray(details?.typedHoles)
          ? (details.typedHoles as TacticTypedHole[])
          : undefined
        return {
          capsule: this.distill({
            language: cmd.language ?? 'typescript',
            errorClass: required(cmd.errorClass, 'errorClass'),
            preconditionKind: cmd.preconditionKind ?? 'null_guard',
            astPattern: required(cmd.astPattern, 'astPattern'),
            astRewrite: required(cmd.astRewrite, 'astRewrite'),
            typedHoles,
          }),
        }
      }
      case 'verify':
        return this.verifyCapsule({
          capsuleId: required(cmd.capsuleId, 'capsuleId'),
          baseSample: required(cmd.baseSample, 'baseSample'),
          checkExpression: required(cmd.checkExpression, 'checkExpression'),
          privateAssertion: cmd.privateAssertion,
        })
      case 'export_capsule':
        return { capsule: this.exportCapsule(required(cmd.capsuleId, 'capsuleId')) }
      case 'import_capsule': {
        requireHuman()
        return { capsule: this.importCapsule(required(details?.capsule, 'capsule')) }
      }
      case 'list_forks':
        return { forks: this.listForks() }
      case 'register_fork': {
        requireHuman()
        const rawObligations = Array.isArray(details?.obligations)
          ? (details.obligations as ChangeCapsuleObligation[])
          : [
              {
                id: 'ob-1',
                label: 'Primary behavioral obligation',
                predicateCode: 'true',
                passedOnUpstream: false,
              },
            ]
        return {
          fork: this.registerFork({
            name: required(cmd.name, 'name'),
            upstreamRef: required(cmd.upstreamRef, 'upstreamRef'),
            obligations: rawObligations,
          }),
        }
      }
      case 'check_fork': {
        const passedIds = Array.isArray(details?.passedObligationIds)
          ? (details.passedObligationIds as string[])
          : undefined
        return { fork: this.checkFork(required(cmd.forkId, 'forkId'), passedIds) }
      }
      case 'retire_fork': {
        requireHuman()
        return { fork: this.retireFork(required(cmd.forkId, 'forkId')) }
      }
      case 'blind_prove':
        return {
          verdict: await this.blindProve({
            capsuleId: required(cmd.capsuleId, 'capsuleId'),
            proverToken: required(cmd.proverToken, 'proverToken'),
            baseSample: required(cmd.baseSample, 'baseSample'),
            checkExpression: required(cmd.checkExpression, 'checkExpression'),
            privateAssertion: cmd.privateAssertion,
          }),
        }
    }
  }
}
