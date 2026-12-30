import { randomUUID } from 'node:crypto'
import { Schema } from 'effect'
import {
  behavioralForkSchema,
  blindProvingVerdictSchema,
  canAcceptTacticVerification,
  decode,
  evaluateTacticImportPolicy,
  isScopedProverTokenValid,
  mutableStruct,
  shouldAutoRetireFork,
  tacticCapsuleSchema,
  tacticCommonsBundleSchema,
  tacticPeerTrustSchema,
  tacticVerificationResultSchema,
  validateTacticCapsule,
  type BehavioralFork,
  type BlindProvingVerdict,
  type ChangeCapsuleObligation,
  type TacticCapsule,
  type TacticCommonsBundle,
  type TacticCommonsToolInput,
  type TacticPeerTrust,
  type TacticTypedHole,
  type TacticVerificationResult,
} from '@dovo/protocol'
import { runToolCode } from '../agent-tools/code-runtime.js'
import { HttpError } from '../errors.js'
import { verifyEd25519Signature, type RuntimeSigner } from '../scm/proof-ledger.js'
import { now, required, sha256, type RuntimeRecordStore } from '../storage/runtime-records.js'

function locallyVerified(capsule: TacticCapsule) {
  return capsule.verifiedRedOnBase && capsule.verifiedGreenCount >= 2 && capsule.privateSuitePassed
}

const tacticTokens = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu))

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
  private readonly peerTrusts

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
    this.peerTrusts = records.collection('tactic_peer_trust', tacticPeerTrustSchema)
  }

  listCapsules(): TacticCapsule[] {
    return this.capsules.list()
  }

  suggestForFailure(query: string, limit = 3) {
    const terms = tacticTokens(query)
    if (!terms.size) return []
    return this.listCapsules()
      .filter(locallyVerified)
      .map((capsule) => {
        const tokens = tacticTokens(capsule.errorClass + ' ' + capsule.preconditionKind)
        const score = [...tokens].filter((token) => terms.has(token)).length
        return { capsule, score }
      })
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, Math.max(0, Math.min(3, limit)))
      .map(({ capsule }) => ({
        id: capsule.id,
        errorClass: capsule.errorClass,
        language: capsule.language,
        summary: capsule.astPattern.slice(0, 100) + ' -> ' + capsule.astRewrite.slice(0, 140),
      }))
  }

  listForks(): BehavioralFork[] {
    return this.forks.list()
  }

  listVerdicts(): BlindProvingVerdict[] {
    return this.verdicts.list()
  }

  listTrustedPeers(): TacticPeerTrust[] {
    return this.peerTrusts.list()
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
      signerPublicKeyBase64: signed.publicKeyBase64,
      signature: signed.signatureBase64,
      createdAt: now(),
    })
  }

  trustPeer(input: {
    peerId: string
    label?: string
    publicKeyBase64: string
    maxImportsPerHour?: number
  }): TacticPeerTrust {
    const peerId = input.peerId.trim()
    const existing = this.peerTrusts.get(peerId)
    const timestamp = now()
    return this.peerTrusts.put(peerId, {
      peerId,
      label: input.label?.trim() || existing?.label || peerId,
      publicKeyBase64: input.publicKeyBase64.trim(),
      trusted: true,
      maxImportsPerHour: Math.max(
        1,
        Math.min(500, Math.trunc(input.maxImportsPerHour ?? existing?.maxImportsPerHour ?? 60)),
      ),
      importedInWindow: existing?.importedInWindow ?? 0,
      windowStartedAt: existing?.windowStartedAt ?? timestamp,
      createdAt: existing?.createdAt ?? timestamp,
    })
  }

  revokePeerTrust(peerId: string): TacticPeerTrust {
    const existing = this.peerTrusts.require(peerId.trim())
    return this.peerTrusts.put(existing.peerId, {
      ...existing,
      trusted: false,
      revokedAt: now(),
    })
  }

  /** Export an Ed25519-signed zero-IP capsule bundle for peer or static-mirror distribution. */
  exportBundle(options?: { verifiedOnly?: boolean }): TacticCommonsBundle {
    const all = this.listCapsules()
    const selected = (options?.verifiedOnly ? all.filter(locallyVerified) : all).slice(0, 100)
    const publisherPublicKeyBase64 = this.signer.publicKeyBase64()
    const capsules = selected.map((capsule) => {
      if (capsule.signerPublicKeyBase64 && capsule.signature) return capsule
      const signed = this.signer.sign(capsule.contentHash)
      return {
        ...capsule,
        signedByPeerId: capsule.signedByPeerId ?? this.peerId,
        signerPublicKeyBase64: signed.publicKeyBase64,
        signature: signed.signatureBase64,
      }
    })
    const bundleHash = sha256(
      JSON.stringify({
        version: 1,
        publisherPeerId: this.peerId,
        capsules,
      }),
    )
    const signedBundle = this.signer.sign(bundleHash)
    return decode(tacticCommonsBundleSchema, {
      version: 1,
      bundleId: `bundle-${bundleHash.slice(0, 16)}`,
      publisherPeerId: this.peerId,
      publisherPublicKeyBase64,
      bundleHash,
      signature: signedBundle.signatureBase64,
      publishedAt: now(),
      capsules,
    })
  }

  /** Verify Ed25519 provenance, peer trust, zero-IP limits, and hourly rate limits on an incoming bundle. */
  importBundle(
    rawBundle: unknown,
    options?: { nowMs?: number },
  ): {
    bundleId: string
    publisherPeerId: string
    admitted: TacticCapsule[]
    rejected: Array<{ capsuleId: string; code: string; reason: string }>
  } {
    const bundle = decode(tacticCommonsBundleSchema, rawBundle)
    const nowMs = options?.nowMs ?? Date.now()
    const peer = this.peerTrusts.get(bundle.publisherPeerId)
    const trustedPeer = Boolean(
      peer &&
      peer.trusted &&
      !peer.revokedAt &&
      peer.publicKeyBase64 === bundle.publisherPublicKeyBase64,
    )
    if (!trustedPeer || !peer) {
      throw new HttpError(403, 'Publisher peer public key is not trusted on this runtime.')
    }
    const expectedBundleHash = sha256(
      JSON.stringify({
        version: 1,
        publisherPeerId: bundle.publisherPeerId,
        capsules: bundle.capsules,
      }),
    )
    if (
      bundle.bundleHash !== expectedBundleHash ||
      !verifyEd25519Signature(bundle.publisherPublicKeyBase64, bundle.bundleHash, bundle.signature)
    ) {
      throw new HttpError(403, 'Tactic Commons bundle Ed25519 signature or hash check failed.')
    }

    const windowMs = Date.parse(peer.windowStartedAt)
    const windowExpired = !Number.isFinite(windowMs) || nowMs - windowMs >= 3_600_000
    let importedInWindow = windowExpired ? 0 : peer.importedInWindow
    const windowStartedAt = windowExpired ? new Date(nowMs).toISOString() : peer.windowStartedAt

    const admitted: TacticCapsule[] = []
    const rejected: Array<{ capsuleId: string; code: string; reason: string }> = []

    for (const incoming of bundle.capsules) {
      const validation = validateTacticCapsule({
        errorClass: incoming.errorClass,
        astPattern: incoming.astPattern,
        astRewrite: incoming.astRewrite,
        typedHoles: incoming.typedHoles,
      })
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
      const contentHashValid = incoming.contentHash === expectedHash
      const capsulePubKey = incoming.signerPublicKeyBase64 ?? bundle.publisherPublicKeyBase64
      const signatureValid = Boolean(
        incoming.signature &&
        verifyEd25519Signature(capsulePubKey, incoming.contentHash, incoming.signature),
      )
      const policy = evaluateTacticImportPolicy({
        signatureValid,
        contentHashValid,
        zeroIpValid: validation.valid,
        trustedPeer,
        importedInWindow,
        maxImportsPerHour: peer.maxImportsPerHour,
      })
      if (!policy.admitted) {
        rejected.push({ capsuleId: incoming.id, code: policy.code, reason: policy.reason })
        continue
      }
      // Always reset remote verification counts so local QuickJS-WASM must prove the rewrite.
      const saved = this.capsules.put(incoming.id, {
        ...incoming,
        byteSize: validation.valid ? validation.byteSize : incoming.byteSize,
        signerPublicKeyBase64: capsulePubKey,
        verifiedRedOnBase: false,
        verifiedGreenCount: 0,
        privateSuitePassed: false,
      })
      importedInWindow += 1
      admitted.push(saved)
    }

    this.peerTrusts.put(peer.peerId, {
      ...peer,
      importedInWindow,
      windowStartedAt,
    })

    if (
      bundle.capsules.length > 0 &&
      admitted.length === 0 &&
      rejected.every((entry) => entry.code === 'rate_limited')
    ) {
      throw new HttpError(429, 'Hourly capsule import rate limit exceeded for this peer.')
    }

    return {
      bundleId: bundle.bundleId,
      publisherPeerId: bundle.publisherPeerId,
      admitted,
      rejected,
    }
  }

  /** Pull and verify a signed capsule bundle over HTTP (LAN/VPN) or HTTPS from a peer or static mirror. */
  async syncPeerBundle(mirrorUrl: string, options?: { bearerToken?: string; nowMs?: number }) {
    let parsedUrl: URL
    try {
      parsedUrl = new URL(mirrorUrl.trim())
      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        throw new Error('Unsupported URL protocol')
      }
    } catch {
      throw new HttpError(400, 'Mirror URL must be a valid http:// or https:// address.')
    }
    const headers: Record<string, string> = { accept: 'application/json' }
    if (options?.bearerToken?.trim()) {
      headers.authorization = `Bearer ${options.bearerToken.trim()}`
    }
    const response = await fetch(parsedUrl.toString(), { method: 'GET', headers })
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new HttpError(
        response.status,
        `Peer Tactic Commons sync failed (${response.status}): ${detail.slice(0, 240)}`,
      )
    }
    const raw = (await response.json()) as unknown
    const bundle =
      raw && typeof raw === 'object' && 'bundle' in raw ? (raw as { bundle: unknown }).bundle : raw
    return this.importBundle(bundle, { nowMs: options?.nowMs })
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
          trustedPeers: this.listTrustedPeers(),
          publicKeyBase64: this.signer.publicKeyBase64(),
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
      case 'export_bundle':
        return {
          bundle: this.exportBundle({
            verifiedOnly: details?.verifiedOnly === true,
          }),
        }
      case 'import_bundle': {
        requireHuman()
        return this.importBundle(required(details?.bundle, 'bundle'))
      }
      case 'sync_peer_bundle': {
        requireHuman()
        return this.syncPeerBundle(required(cmd.mirrorUrl, 'mirrorUrl'), {
          bearerToken: typeof details?.bearerToken === 'string' ? details.bearerToken : undefined,
        })
      }
      case 'trust_peer': {
        requireHuman()
        return {
          peer: this.trustPeer({
            peerId: required(cmd.peerId, 'peerId'),
            label: cmd.name,
            publicKeyBase64: required(cmd.publicKeyBase64, 'publicKeyBase64'),
            maxImportsPerHour: cmd.maxImportsPerHour,
          }),
        }
      }
      case 'revoke_peer_trust': {
        requireHuman()
        return { peer: this.revokePeerTrust(required(cmd.peerId, 'peerId')) }
      }
      case 'list_trusted_peers':
        return {
          trustedPeers: this.listTrustedPeers(),
          publicKeyBase64: this.signer.publicKeyBase64(),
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
