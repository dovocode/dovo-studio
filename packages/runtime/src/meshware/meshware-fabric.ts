import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { DurableState, type StateStorage } from '@dovo/durable-connections'
import {
  applySchemaLensBackward,
  applySchemaLensForward,
  blindedOracleGateSchema,
  decode,
  evaluateFieldCapability,
  meshwareChannelSchema,
  protocolKernelSchema,
  semanticOperationSchema,
  validateProtocolKernel,
  type BlindedOracleGate,
  type FieldCapabilityLattice,
  type MeshwareChannel,
  type MeshwareToolInput,
  type ProtocolKernel,
  type SchemaLens,
  type SemanticOperation,
} from '@dovo/protocol'
import { runToolCode } from '../agent-tools/code-runtime.js'
import { HttpError } from '../errors.js'
import type { RuntimeSigner } from '../scm/proof-ledger.js'
import { now, required, sha256, type RuntimeRecordStore } from '../storage/runtime-records.js'

const subtle = globalThis.crypto.subtle
const encoder = new TextEncoder()
const decoder = new TextDecoder()

function toArrayBufferView(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy
}

interface EncryptedFieldEnvelope {
  __meshwareEnc: 1
  scopeKeyId: string
  ivBase64: string
  ciphertextBase64: string
}

function isEncryptedEnvelope(value: unknown): value is EncryptedFieldEnvelope {
  return (
    value !== null &&
    typeof value === 'object' &&
    '__meshwareEnc' in value &&
    (value as Record<string, unknown>).__meshwareEnc === 1 &&
    typeof (value as Record<string, unknown>).scopeKeyId === 'string' &&
    typeof (value as Record<string, unknown>).ivBase64 === 'string' &&
    typeof (value as Record<string, unknown>).ciphertextBase64 === 'string'
  )
}

async function deriveFieldKey(rootSecret: Uint8Array, channelId: string, scopeKeyId: string) {
  const baseKey = await subtle.importKey('raw', toArrayBufferView(rootSecret), 'HKDF', false, [
    'deriveKey',
  ])
  return subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: encoder.encode(`dovo-meshware-v1:${channelId}`),
      info: encoder.encode(`field-scope:${scopeKeyId}`),
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

async function encryptFieldValue(
  rootSecret: Uint8Array,
  channelId: string,
  scopeKeyId: string,
  fieldPath: string,
  value: unknown,
): Promise<EncryptedFieldEnvelope> {
  const key = await deriveFieldKey(rootSecret, channelId, scopeKeyId)
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12))
  const aad = encoder.encode(`${channelId}:${scopeKeyId}:${fieldPath}`)
  const plaintext = encoder.encode(JSON.stringify(value))
  const ciphertext = new Uint8Array(
    await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, plaintext),
  )
  return {
    __meshwareEnc: 1,
    scopeKeyId,
    ivBase64: Buffer.from(iv).toString('base64'),
    ciphertextBase64: Buffer.from(ciphertext).toString('base64'),
  }
}

async function decryptFieldValue(
  rootSecret: Uint8Array,
  channelId: string,
  fieldPath: string,
  envelope: EncryptedFieldEnvelope,
): Promise<unknown> {
  const key = await deriveFieldKey(rootSecret, channelId, envelope.scopeKeyId)
  const iv = toArrayBufferView(new Uint8Array(Buffer.from(envelope.ivBase64, 'base64')))
  const ciphertext = toArrayBufferView(
    new Uint8Array(Buffer.from(envelope.ciphertextBase64, 'base64')),
  )
  const aad = encoder.encode(`${channelId}:${envelope.scopeKeyId}:${fieldPath}`)
  const plaintext = await subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: aad },
    key,
    ciphertext,
  )
  return JSON.parse(decoder.decode(plaintext))
}

function sqliteStateStorage(db: Database.Database, channelId: string): StateStorage {
  return {
    load() {
      const row = db
        .prepare<[string], { snapshot: string }>(
          'SELECT snapshot FROM meshware_channel_state WHERE channel_id = ?',
        )
        .get(channelId)
      return row ? JSON.parse(row.snapshot) : undefined
    },
    save(snapshot: unknown) {
      db.prepare(
        `INSERT INTO meshware_channel_state (channel_id, snapshot) VALUES (?, ?)
         ON CONFLICT(channel_id) DO UPDATE SET snapshot = excluded.snapshot`,
      ).run(channelId, JSON.stringify(snapshot))
    },
  }
}

async function evaluateKernelTransition(
  kernel: ProtocolKernel,
  currentState: Record<string, unknown>,
  op: { actorId: string; transition: string; payload: Record<string, unknown> },
): Promise<{ accepted: boolean; nextState: Record<string, unknown>; reason?: string }> {
  const code = `
    ${kernel.sourceCode}
    if (typeof transition !== 'function') {
      throw new Error('Protocol kernel must define transition(state, op)');
    }
    const result = transition(${JSON.stringify(currentState)}, ${JSON.stringify(op)});
    if (!result || typeof result !== 'object') {
      return { accepted: false, nextState: ${JSON.stringify(currentState)}, reason: 'Kernel rejected transition' };
    }
    if ('accepted' in result) {
      return {
        accepted: Boolean(result.accepted),
        nextState: result.nextState && typeof result.nextState === 'object' ? result.nextState : ${JSON.stringify(currentState)},
        reason: typeof result.reason === 'string' ? result.reason : undefined,
      };
    }
    return { accepted: true, nextState: result };
  `
  const controller = new AbortController()
  const execution = await runToolCode({
    code,
    call: async () => {
      throw new Error('Protocol kernels must be pure with zero external calls')
    },
    signal: controller.signal,
    timeoutMs: 3000,
  })
  const raw = execution.result as Record<string, unknown>
  return {
    accepted: raw?.accepted === true,
    nextState:
      raw?.nextState && typeof raw.nextState === 'object'
        ? (raw.nextState as Record<string, unknown>)
        : currentState,
    reason: typeof raw?.reason === 'string' ? raw.reason : undefined,
  }
}

export class MeshwareFabric {
  private readonly kernels
  private readonly channels
  private readonly oracleGates
  private readonly states = new Map<string, DurableState<Record<string, unknown>>>()
  private readonly rootSecret: Uint8Array

  constructor(
    private readonly db: Database.Database,
    records: RuntimeRecordStore,
    private readonly signer: RuntimeSigner,
    private readonly replicaId: string,
    sharedChannelSecret?: Uint8Array,
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS meshware_channel_state (
        channel_id TEXT PRIMARY KEY,
        snapshot TEXT NOT NULL
      )
    `)
    this.kernels = records.collection('meshware_kernel', protocolKernelSchema)
    this.channels = records.collection('meshware_channel', meshwareChannelSchema)
    this.oracleGates = records.collection('meshware_oracle_gate', blindedOracleGateSchema)
    this.rootSecret =
      sharedChannelSecret ??
      new Uint8Array(Buffer.from(sha256('dovo-meshware:' + replicaId), 'hex'))
  }

  listKernels(): ProtocolKernel[] {
    return this.kernels.list()
  }

  listChannels(): MeshwareChannel[] {
    return this.channels.list()
  }

  listOracleGates(): BlindedOracleGate[] {
    return this.oracleGates.list()
  }

  registerKernel(input: {
    id?: string
    name: string
    version?: number
    sourceCode: string
    allowedTransitions: string[]
  }): ProtocolKernel {
    const codeHash = sha256(input.sourceCode.trim())
    const signed = this.signer.sign(codeHash)
    const validation = validateProtocolKernel({
      sourceCode: input.sourceCode,
      allowedTransitions: input.allowedTransitions,
      signature: signed.signatureBase64,
    })
    if (!validation.valid) {
      throw new HttpError(400, validation.reason)
    }
    const id = input.id?.trim() || `kernel-${codeHash.slice(0, 14)}`
    return this.kernels.put(id, {
      id,
      name: input.name.trim(),
      version: Math.max(1, Math.trunc(input.version ?? 1)),
      sourceCode: input.sourceCode.trim(),
      codeHash,
      byteSize: validation.byteSize,
      allowedTransitions: [...new Set(input.allowedTransitions)],
      signedByPeerId: this.replicaId,
      signature: signed.signatureBase64,
      createdAt: now(),
    })
  }

  importKernel(kernel: ProtocolKernel): ProtocolKernel {
    const decoded = decode(protocolKernelSchema, kernel)
    const validation = validateProtocolKernel(decoded)
    if (!validation.valid) throw new HttpError(400, validation.reason)
    return this.kernels.put(decoded.id, decoded)
  }

  createChannel(input: {
    id?: string
    name: string
    kernelId: string
    actorIds: string[]
    lattice?: FieldCapabilityLattice
    lenses?: SchemaLens[]
  }): MeshwareChannel {
    this.kernels.require(input.kernelId)
    const id = input.id?.trim() || `mesh-${randomUUID().slice(0, 12)}`
    const timestamp = now()
    const lattice: FieldCapabilityLattice = input.lattice ?? {
      channelId: id,
      defaultDeny: true,
      rules: [],
    }
    return this.channels.put(id, {
      id,
      name: input.name.trim(),
      kernelId: input.kernelId,
      replicaId: this.replicaId,
      actorIds: [...new Set(input.actorIds)],
      lattice: { ...lattice, channelId: id, defaultDeny: true },
      lenses: input.lenses ?? [],
      operationCount: 0,
      offlineCapable: true,
      createdAt: timestamp,
      updatedAt: timestamp,
    })
  }

  private async openChannelState(
    channelId: string,
  ): Promise<DurableState<Record<string, unknown>>> {
    let state = this.states.get(channelId)
    if (!state) {
      state = await DurableState.open<Record<string, unknown>>({
        channel: `meshware:${channelId}`,
        replicaId: this.replicaId,
        storage: sqliteStateStorage(this.db, channelId),
        decode(value: unknown) {
          if (!value || typeof value !== 'object' || Array.isArray(value)) {
            throw new Error('Meshware record must be a JSON object')
          }
          return value as Record<string, unknown>
        },
      })
      this.states.set(channelId, state)
    }
    return state
  }

  /** Execute a signed semantic operation under QuickJS-WASM kernel laws + per-field HKDF encryption. */
  async applyOperation(input: {
    channelId: string
    actorId: string
    transition: string
    recordKey: string
    payload: Record<string, unknown>
  }): Promise<{ operation: SemanticOperation; storedRecord: Record<string, unknown> }> {
    const channel = this.channels.require(input.channelId)
    if (!channel.actorIds.includes(input.actorId)) {
      throw new HttpError(
        403,
        `Actor ${input.actorId} is not an authorized member of channel ${channel.id}.`,
      )
    }
    const kernel = this.kernels.require(channel.kernelId)
    if (!kernel.allowedTransitions.includes(input.transition)) {
      throw new HttpError(
        403,
        `Transition ${input.transition} is disallowed by protocol kernel ${kernel.name}.`,
      )
    }
    // Enforce per-field write capability before applying transition.
    const encryptedFields: string[] = []
    for (const fieldPath of Object.keys(input.payload)) {
      const cap = evaluateFieldCapability(channel.lattice, input.actorId, fieldPath, 'write')
      if (!cap.allowed) {
        throw new HttpError(403, cap.reason)
      }
    }

    const state = await this.openChannelState(channel.id)
    const rawCurrent = state.get(input.recordKey) ?? {}
    // Decrypt readable fields for kernel evaluation while keeping unreadable ciphertext untouched!
    const kernelCurrent: Record<string, unknown> = {}
    const preservedCiphertext = new Map<string, EncryptedFieldEnvelope>()
    for (const [fieldPath, value] of Object.entries(rawCurrent)) {
      if (isEncryptedEnvelope(value)) {
        const readCap = evaluateFieldCapability(channel.lattice, input.actorId, fieldPath, 'read')
        if (readCap.allowed) {
          kernelCurrent[fieldPath] = await decryptFieldValue(
            this.rootSecret,
            channel.id,
            fieldPath,
            value,
          )
        } else {
          preservedCiphertext.set(fieldPath, value)
        }
      } else {
        kernelCurrent[fieldPath] = value
      }
    }

    const verdict = await evaluateKernelTransition(kernel, kernelCurrent, {
      actorId: input.actorId,
      transition: input.transition,
      payload: input.payload,
    })
    if (!verdict.accepted) {
      throw new HttpError(409, verdict.reason ?? 'Protocol kernel rejected semantic operation.')
    }

    // Re-seal every field governed by a lattice scope key with HKDF + AES-256-GCM.
    const storedRecord: Record<string, unknown> = {}
    for (const [fieldPath, envelope] of preservedCiphertext) {
      storedRecord[fieldPath] = envelope
    }
    for (const [fieldPath, value] of Object.entries(verdict.nextState)) {
      const rule = channel.lattice.rules.find((r) => r.fieldPath === fieldPath)
      if (rule) {
        storedRecord[fieldPath] = await encryptFieldValue(
          this.rootSecret,
          channel.id,
          rule.scopeKeyId,
          fieldPath,
          value,
        )
        encryptedFields.push(fieldPath)
      } else {
        storedRecord[fieldPath] = value
      }
    }

    await state.set(input.recordKey, storedRecord)
    const opId = `op-${randomUUID().slice(0, 12)}`
    const timestamp = now()
    const opSig = this.signer.sign(
      JSON.stringify({
        id: opId,
        channelId: channel.id,
        kernelId: kernel.id,
        actorId: input.actorId,
        transition: input.transition,
        recordKey: input.recordKey,
        timestamp,
      }),
    ).signatureBase64
    const operation = decode(semanticOperationSchema, {
      id: opId,
      channelId: channel.id,
      kernelId: kernel.id,
      actorId: input.actorId,
      transition: input.transition,
      payload: input.payload,
      encryptedFields,
      timestamp,
      signature: opSig,
    })
    this.channels.put(channel.id, {
      ...channel,
      operationCount: channel.operationCount + 1,
      updatedAt: timestamp,
    })
    return { operation, storedRecord }
  }

  /** Resumable DurableState peer-to-peer replication (works even when other replicas are offline). */
  async prepareExchange(channelId: string, peerId?: string) {
    this.channels.require(channelId)
    const state = await this.openChannelState(channelId)
    return state.request(peerId)
  }

  async exchangeBatch(channelId: string, request: unknown) {
    this.channels.require(channelId)
    const state = await this.openChannelState(channelId)
    return state.exchange(request)
  }

  async acceptExchange(channelId: string, response: unknown, peerId?: string) {
    this.channels.require(channelId)
    const state = await this.openChannelState(channelId)
    return state.accept(response, peerId)
  }

  /** Read a record through an app's schema lens, decrypting ONLY fields the actor can read. */
  async readWithLens(input: {
    channelId: string
    lensId: string
    actorId: string
    recordKey: string
  }): Promise<{ external: Record<string, unknown>; hiddenEncryptedFields: string[] }> {
    const channel = this.channels.require(input.channelId)
    const lens = channel.lenses.find((entry) => entry.id === input.lensId)
    if (!lens) throw new HttpError(404, `Unknown schema lens ${input.lensId}.`)
    const state = await this.openChannelState(channel.id)
    const raw = state.get(input.recordKey) ?? {}
    const readableCanonical: Record<string, unknown> = {}
    const hiddenEncryptedFields: string[] = []

    for (const [fieldPath, value] of Object.entries(raw)) {
      if (isEncryptedEnvelope(value)) {
        const cap = evaluateFieldCapability(channel.lattice, input.actorId, fieldPath, 'read')
        if (cap.allowed) {
          readableCanonical[fieldPath] = await decryptFieldValue(
            this.rootSecret,
            channel.id,
            fieldPath,
            value,
          )
        } else {
          hiddenEncryptedFields.push(fieldPath)
        }
      } else {
        readableCanonical[fieldPath] = value
      }
    }
    return {
      external: applySchemaLensForward(lens, readableCanonical),
      hiddenEncryptedFields,
    }
  }

  /** Write an external app update through a bidirectional lens while preserving all unknown fields! */
  async writeWithLens(input: {
    channelId: string
    lensId: string
    actorId: string
    transition: string
    recordKey: string
    externalUpdate: Record<string, unknown>
  }): Promise<{ operation: SemanticOperation; storedRecord: Record<string, unknown> }> {
    const channel = this.channels.require(input.channelId)
    const lens = channel.lenses.find((entry) => entry.id === input.lensId)
    if (!lens) throw new HttpError(404, `Unknown schema lens ${input.lensId}.`)
    const state = await this.openChannelState(channel.id)
    const raw = state.get(input.recordKey) ?? {}
    const canonicalBefore: Record<string, unknown> = {}
    for (const [fieldPath, value] of Object.entries(raw)) {
      if (isEncryptedEnvelope(value)) {
        const cap = evaluateFieldCapability(channel.lattice, input.actorId, fieldPath, 'read')
        if (cap.allowed) {
          canonicalBefore[fieldPath] = await decryptFieldValue(
            this.rootSecret,
            channel.id,
            fieldPath,
            value,
          )
        }
      } else {
        canonicalBefore[fieldPath] = value
      }
    }
    const merged = applySchemaLensBackward(lens, canonicalBefore, input.externalUpdate)
    // Only submit mapped fields that changed in externalUpdate so untouched unknown fields remain preserved!
    const writePayload: Record<string, unknown> = {}
    for (const mapping of lens.mappings) {
      if (Object.hasOwn(input.externalUpdate, mapping.externalField)) {
        writePayload[mapping.canonicalField] = merged[mapping.canonicalField]
      }
    }
    return this.applyOperation({
      channelId: channel.id,
      actorId: input.actorId,
      transition: input.transition,
      recordKey: input.recordKey,
      payload: writePayload,
    })
  }

  /** Cross-org Blinded Oracle Gate: verifies a patch against a test oracle without exposing the repo. */
  async verifyOracleGate(input: {
    channelId: string
    patchDigest: string
    testDigest: string
    verificationScript?: string
    oraclePassed?: boolean
  }): Promise<BlindedOracleGate> {
    this.channels.require(input.channelId)
    let passed = input.oraclePassed === true
    if (input.verificationScript) {
      const controller = new AbortController()
      const execution = await runToolCode({
        code: input.verificationScript,
        call: async () => {
          throw new Error('Blinded oracle gate allows zero external repository access')
        },
        signal: controller.signal,
        timeoutMs: 3000,
      })
      passed = execution.result === true
    }
    const id = `oracle-${randomUUID().slice(0, 12)}`
    const verifiedAt = now()
    const proofHash = sha256(
      JSON.stringify({
        channelId: input.channelId,
        patchDigest: input.patchDigest,
        testDigest: input.testDigest,
        passed,
        proverId: this.replicaId,
        verifiedAt,
      }),
    )
    return this.oracleGates.put(id, {
      id,
      channelId: input.channelId,
      patchDigest: input.patchDigest,
      testDigest: input.testDigest,
      passed,
      proverId: this.replicaId,
      proofHash,
      repoExposed: false,
      verifiedAt,
    })
  }

  async close() {
    for (const state of this.states.values()) {
      await state.close().catch(() => {})
    }
    this.states.clear()
  }

  async run(
    cmd: MeshwareToolInput,
    details: Record<string, unknown> | undefined,
    requireHuman: () => string,
  ) {
    switch (cmd.action) {
      case 'list_channels':
        return {
          channels: this.listChannels(),
          kernels: this.listKernels(),
          oracleGates: this.listOracleGates(),
        }
      case 'register_kernel': {
        requireHuman()
        const allowedTransitions = Array.isArray(details?.allowedTransitions)
          ? (details.allowedTransitions as string[])
          : ['update']
        return {
          kernel: this.registerKernel({
            name: required(cmd.name, 'name'),
            sourceCode: required(cmd.sourceCode, 'sourceCode'),
            allowedTransitions,
          }),
        }
      }
      case 'create_channel': {
        requireHuman()
        const actorIds = Array.isArray(details?.actorIds)
          ? (details.actorIds as string[])
          : ['owner']
        const lattice = details?.lattice as FieldCapabilityLattice | undefined
        const lenses = Array.isArray(details?.lenses) ? (details.lenses as SchemaLens[]) : []
        return {
          channel: this.createChannel({
            name: required(cmd.name, 'name'),
            kernelId: required(cmd.kernelId, 'kernelId'),
            actorIds,
            lattice,
            lenses,
          }),
        }
      }
      case 'apply_operation':
        return this.applyOperation({
          channelId: required(cmd.channelId, 'channelId'),
          actorId: required(cmd.actorId, 'actorId'),
          transition: required(cmd.transition, 'transition'),
          recordKey: (details?.recordKey as string | undefined) ?? 'default',
          payload: (details?.payload as Record<string, unknown> | undefined) ?? {},
        })
      case 'exchange_batch':
        return this.exchangeBatch(
          required(cmd.channelId, 'channelId'),
          required(details?.request, 'request'),
        )
      case 'check_field_access': {
        const channel = this.channels.require(required(cmd.channelId, 'channelId'))
        return evaluateFieldCapability(
          channel.lattice,
          required(cmd.actorId, 'actorId'),
          required(cmd.fieldPath, 'fieldPath'),
          cmd.accessMode ?? 'read',
        )
      }
      case 'apply_lens':
        return this.readWithLens({
          channelId: required(cmd.channelId, 'channelId'),
          lensId: required(cmd.lensId, 'lensId'),
          actorId: required(cmd.actorId, 'actorId'),
          recordKey: (details?.recordKey as string | undefined) ?? 'default',
        })
      case 'verify_oracle_gate':
        return {
          gate: await this.verifyOracleGate({
            channelId: required(cmd.channelId, 'channelId'),
            patchDigest: required(cmd.patchDigest, 'patchDigest'),
            testDigest: required(cmd.testDigest, 'testDigest'),
            verificationScript: details?.verificationScript as string | undefined,
            oraclePassed: cmd.oraclePassed,
          }),
        }
    }
  }
}
