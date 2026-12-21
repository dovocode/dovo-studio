import { asSecret, reveal, type Secret } from '../security/secret.js'
import { compareHlc, parseHlc } from './hlc.js'

/**
 * Unified zero-knowledge browser sync v2 (zero account, zero mandatory server, Web Crypto native):
 * - Recovery phrase -> PBKDF2-SHA256 master key -> HKDF-SHA256 domain-separated subkeys
 *   (`bookmarks`, `pins`, `groups`, `transfer`, `vault-id`).
 * - AES-256-GCM with structured AAD `(magic, scope, id, version, kind)` binding scope, record ID,
 *   protocol version, and live-vs-tombstone kind cryptographically.
 * - 1 KiB block padding with NO compression (CRIME/BREACH resistance).
 * - Encrypted tombstones competing on HLC timestamps with rollback/replay protection.
 * - Durable-before-visible CRDT merge pipeline.
 */

export const SYNC_V2_MAGIC = 'DOVO-SYNC-V2'
export const SYNC_V2_VERSION = 2 as const
export const SYNC_PADDING_BLOCK_BYTES = 1024
export const SYNC_PBKDF2_ITERATIONS = 210_000

export type SyncScope = 'bookmarks' | 'pins' | 'groups' | 'transfer'
export type SyncRecordKind = 'record' | 'tombstone'

const SYNC_SCOPES: readonly SyncScope[] = ['bookmarks', 'pins', 'groups', 'transfer']
const encoder = new TextEncoder()
const decoder = new TextDecoder()

// 256 unambiguous, short, lowercase English recovery words (8 bits per word).
const RECOVERY_WORDS: readonly string[] = [
  'able',
  'acid',
  'acre',
  'aged',
  'aide',
  'ajar',
  'akin',
  'ally',
  'aloe',
  'also',
  'alto',
  'amid',
  'ammo',
  'anew',
  'ante',
  'apex',
  'arch',
  'area',
  'aria',
  'army',
  'arts',
  'atom',
  'aunt',
  'auto',
  'avid',
  'away',
  'axis',
  'back',
  'bake',
  'bald',
  'ball',
  'band',
  'bank',
  'bark',
  'barn',
  'base',
  'bath',
  'bead',
  'beak',
  'beam',
  'bean',
  'bear',
  'beat',
  'beck',
  'beef',
  'been',
  'bell',
  'belt',
  'bend',
  'bent',
  'berg',
  'best',
  'beta',
  'bias',
  'bike',
  'bill',
  'bind',
  'bird',
  'bite',
  'blue',
  'blur',
  'boar',
  'boat',
  'body',
  'bold',
  'bolt',
  'bond',
  'bone',
  'book',
  'boom',
  'boot',
  'bore',
  'born',
  'boss',
  'both',
  'bout',
  'bowl',
  'brag',
  'bran',
  'brew',
  'brim',
  'brow',
  'buck',
  'bulb',
  'bulk',
  'bull',
  'bump',
  'bunk',
  'buoy',
  'burn',
  'burr',
  'bush',
  'busy',
  'buzz',
  'cafe',
  'cage',
  'cake',
  'calf',
  'call',
  'calm',
  'came',
  'camp',
  'cane',
  'cape',
  'card',
  'care',
  'carp',
  'cart',
  'case',
  'cash',
  'cast',
  'cave',
  'cell',
  'cent',
  'chat',
  'chef',
  'chew',
  'chin',
  'chip',
  'chop',
  'cite',
  'city',
  'clad',
  'clam',
  'clan',
  'clap',
  'claw',
  'clay',
  'clef',
  'clip',
  'clod',
  'clog',
  'club',
  'clue',
  'coal',
  'coat',
  'coax',
  'code',
  'coil',
  'coin',
  'coke',
  'cold',
  'cole',
  'colt',
  'coma',
  'comb',
  'come',
  'cone',
  'cook',
  'cool',
  'coop',
  'cope',
  'copy',
  'cord',
  'core',
  'cork',
  'corn',
  'cost',
  'cosy',
  'cove',
  'cozy',
  'crab',
  'crag',
  'cram',
  'crew',
  'crib',
  'crop',
  'crow',
  'cube',
  'cuff',
  'cult',
  'curb',
  'curd',
  'cure',
  'curl',
  'curt',
  'cusp',
  'cute',
  'cyst',
  'dale',
  'dame',
  'damp',
  'dare',
  'dark',
  'darn',
  'dart',
  'dash',
  'data',
  'date',
  'dawn',
  'days',
  'daze',
  'dead',
  'deaf',
  'deal',
  'dean',
  'dear',
  'debt',
  'deck',
  'deed',
  'deem',
  'deep',
  'deer',
  'deft',
  'defy',
  'deli',
  'dell',
  'demo',
  'dent',
  'deny',
  'desk',
  'dewy',
  'dial',
  'dice',
  'diet',
  'dime',
  'dine',
  'ding',
  'dint',
  'dire',
  'dirt',
  'disc',
  'dish',
  'disk',
  'dive',
  'dock',
  'doer',
  'dole',
  'doll',
  'dome',
  'done',
  'doom',
  'door',
  'dope',
  'dose',
  'dote',
  'dour',
  'dove',
  'down',
  'doze',
  'drab',
  'drag',
  'dram',
  'draw',
  'dray',
  'drew',
  'drip',
  'drop',
  'drug',
  'drum',
  'dual',
  'duck',
  'duct',
  'dude',
  'duel',
  'duet',
]

const WORD_INDEX = new Map<string, number>(RECOVERY_WORDS.map((w, i) => [w, i]))

function getWebCrypto(): Crypto {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Web Crypto API (crypto.subtle) is unavailable in this environment')
  }
  return globalThis.crypto
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!)
  return btoa(binary)
}

function fromBase64(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function toHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) out += bytes[i]!.toString(16).padStart(2, '0')
  return out
}

async function sha256FirstByte(bytes: Uint8Array<ArrayBuffer>): Promise<number> {
  const digest = await getWebCrypto().subtle.digest('SHA-256', bytes)
  return new Uint8Array(digest)[0]!
}

/**
 * Generate a checksummed 17-word recovery phrase (128 bits of CSPRNG entropy + 8-bit SHA-256 checksum).
 * Returns a branded `Secret<string>` so it cannot accidentally leak into logs or JSON.
 */
export async function generateRecoveryPhrase(): Promise<Secret<string>> {
  const entropy = new Uint8Array(new ArrayBuffer(16))
  getWebCrypto().getRandomValues(entropy)
  const checksum = await sha256FirstByte(entropy)
  const words: string[] = []
  for (const byte of entropy) words.push(RECOVERY_WORDS[byte]!)
  words.push(RECOVERY_WORDS[checksum]!)
  return asSecret(words.join(' '), 'sync-recovery-phrase')
}

export function normalizeRecoveryPhrase(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ')
}

/**
 * Validate a recovery phrase:
 * - For 17-word Dovo phrases, verifies every word and the trailing 8-bit SHA-256 checksum.
 * - Also accepts standard 12-word or 24-word BIP-39 style passphrases (lowercase alpha words).
 */
export async function validateRecoveryPhrase(
  phrase: string,
): Promise<{ ok: true; kind: 'dovo-17' | 'bip39-compat' } | { ok: false; reason: string }> {
  const normalized = normalizeRecoveryPhrase(phrase)
  const words = normalized.split(' ').filter(Boolean)
  if (words.length === 17) {
    const bytes = new Uint8Array(new ArrayBuffer(17))
    for (let i = 0; i < 17; i++) {
      const idx = WORD_INDEX.get(words[i]!)
      if (idx === undefined) {
        return { ok: false, reason: `Unknown recovery word at position ${i + 1}` }
      }
      bytes[i] = idx
    }
    const entropy = new Uint8Array(new ArrayBuffer(16))
    entropy.set(bytes.subarray(0, 16))
    const expectedChecksum = await sha256FirstByte(entropy)
    if (bytes[16] !== expectedChecksum) {
      return { ok: false, reason: 'Recovery phrase checksum mismatch' }
    }
    return { ok: true, kind: 'dovo-17' }
  }
  if (words.length === 12 || words.length === 24) {
    if (words.every((w) => /^[a-z]{3,12}$/.test(w))) {
      return { ok: true, kind: 'bip39-compat' }
    }
    return { ok: false, reason: 'Recovery phrase contains invalid words' }
  }
  return { ok: false, reason: 'Recovery phrase must be 17 words (Dovo) or 12/24 words (BIP-39)' }
}

export type SyncKeyHierarchy = {
  readonly scopeKeys: Readonly<Record<SyncScope, CryptoKey>>
  readonly scopeKeyFingerprints: Readonly<Record<SyncScope, string>>
  readonly vaultIdKey: CryptoKey
  readonly vaultIdFingerprint: string
}

/** Derive HKDF-SHA256 domain-separated subkeys from a recovery phrase (no server, no account). */
export async function deriveSyncKeyHierarchy(
  phrase: Secret<string>,
  options?: { iterations?: number },
): Promise<SyncKeyHierarchy> {
  const rawPhrase = normalizeRecoveryPhrase(reveal(phrase))
  const validation = await validateRecoveryPhrase(rawPhrase)
  if (!validation.ok) {
    throw new Error(`Invalid recovery phrase: ${validation.reason}`)
  }
  const { subtle } = getWebCrypto()
  const iterations = options?.iterations ?? SYNC_PBKDF2_ITERATIONS
  const baseKey = await subtle.importKey('raw', encoder.encode(rawPhrase), 'PBKDF2', false, [
    'deriveBits',
  ])
  const masterBits = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: encoder.encode('dovo-studio-sync-v2-master-salt'),
      iterations,
    },
    baseKey,
    256,
  )
  const hkdfMaster = await subtle.importKey('raw', masterBits, 'HKDF', false, ['deriveBits'])
  const hkdfSalt = encoder.encode('dovo-studio-sync-v2-hkdf')

  const deriveRaw = async (info: string): Promise<ArrayBuffer> =>
    subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: hkdfSalt, info: encoder.encode(info) },
      hkdfMaster,
      256,
    )

  const scopeKeys = {} as Record<SyncScope, CryptoKey>
  const scopeKeyFingerprints = {} as Record<SyncScope, string>
  for (const scope of SYNC_SCOPES) {
    const raw = await deriveRaw(`dovo.sync.v2.scope.${scope}`)
    scopeKeys[scope] = await subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
    scopeKeyFingerprints[scope] = toHex(new Uint8Array(await subtle.digest('SHA-256', raw))).slice(
      0,
      16,
    )
  }

  const vaultRaw = await deriveRaw('dovo.sync.v2.vault-id')
  const vaultIdKey = await subtle.importKey(
    'raw',
    vaultRaw,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const vaultIdFingerprint = toHex(new Uint8Array(await subtle.digest('SHA-256', vaultRaw))).slice(
    0,
    16,
  )

  return { scopeKeys, scopeKeyFingerprints, vaultIdKey, vaultIdFingerprint }
}

/** Derive a deterministic, opaque HMAC filename key so sync folders leak neither scope nor record ID. */
export async function opaqueRecordFilename(
  keys: SyncKeyHierarchy,
  scope: SyncScope,
  id: string,
): Promise<string> {
  const sig = await getWebCrypto().subtle.sign(
    'HMAC',
    keys.vaultIdKey,
    encoder.encode(`${scope}:${id}`),
  )
  return toHex(new Uint8Array(sig)).slice(0, 32)
}

export type SyncPlaintextRecord<T = Record<string, unknown>> = {
  scope: SyncScope
  id: string
  kind: SyncRecordKind
  hlc: string
  deviceId: string
  seq: number
  order?: string
  data?: T
}

export type SealedSyncEnvelope = {
  magic: typeof SYNC_V2_MAGIC
  version: typeof SYNC_V2_VERSION
  scope: SyncScope
  id: string
  kind: SyncRecordKind
  ivBase64: string
  tagBase64: string
  ciphertextBase64: string
}

function buildStructuredAad(parts: {
  magic: string
  scope: SyncScope
  id: string
  version: number
  kind: SyncRecordKind
}): Uint8Array<ArrayBuffer> {
  const encoded = encoder.encode(
    JSON.stringify([parts.magic, parts.scope, parts.id, parts.version, parts.kind]),
  )
  const out = new Uint8Array(new ArrayBuffer(encoded.length))
  out.set(encoded)
  return out
}

function padToBlock(
  plaintext: Uint8Array,
  blockSize = SYNC_PADDING_BLOCK_BYTES,
): Uint8Array<ArrayBuffer> {
  const totalPayload = 4 + plaintext.length
  const paddedLen = Math.ceil(totalPayload / blockSize) * blockSize
  const out = new Uint8Array(new ArrayBuffer(paddedLen))
  const view = new DataView(out.buffer)
  view.setUint32(0, plaintext.length, false)
  out.set(plaintext, 4)
  if (paddedLen > totalPayload) {
    const pad = new Uint8Array(paddedLen - totalPayload)
    getWebCrypto().getRandomValues(pad)
    out.set(pad, totalPayload)
  }
  return out
}

function unpadFromBlock(padded: Uint8Array): Uint8Array {
  if (padded.length < 4 || padded.length % SYNC_PADDING_BLOCK_BYTES !== 0) {
    throw new Error('Invalid padded sync payload length')
  }
  const view = new DataView(padded.buffer, padded.byteOffset, padded.byteLength)
  const len = view.getUint32(0, false)
  if (4 + len > padded.length) {
    throw new Error('Corrupt sync payload length prefix')
  }
  return padded.subarray(4, 4 + len)
}

/** Seal a live record or tombstone with AES-256-GCM, structured AAD, and 1 KiB padding (no compression). */
export async function sealSyncRecord<T = Record<string, unknown>>(
  keys: SyncKeyHierarchy,
  record: SyncPlaintextRecord<T>,
): Promise<SealedSyncEnvelope> {
  parseHlc(record.hlc)
  if (!Number.isSafeInteger(record.seq) || record.seq < 0) {
    throw new Error('Sync record seq must be a non-negative safe integer')
  }
  if (!record.id || !record.deviceId) {
    throw new Error('Sync record requires non-empty id and deviceId')
  }
  const key = keys.scopeKeys[record.scope]
  const iv = new Uint8Array(new ArrayBuffer(12))
  getWebCrypto().getRandomValues(iv)
  const aad = buildStructuredAad({
    magic: SYNC_V2_MAGIC,
    scope: record.scope,
    id: record.id,
    version: SYNC_V2_VERSION,
    kind: record.kind,
  })
  const padded = padToBlock(encoder.encode(JSON.stringify(record)))
  const encrypted = new Uint8Array(
    await getWebCrypto().subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
      key,
      padded,
    ),
  )
  const ciphertext = encrypted.subarray(0, encrypted.length - 16)
  const tag = encrypted.subarray(encrypted.length - 16)
  return {
    magic: SYNC_V2_MAGIC,
    version: SYNC_V2_VERSION,
    scope: record.scope,
    id: record.id,
    kind: record.kind,
    ivBase64: toBase64(iv),
    tagBase64: toBase64(tag),
    ciphertextBase64: toBase64(ciphertext),
  }
}

/** Open and bidirectionally authenticate a sealed sync envelope (rejects scope/ID/kind tampering). */
export async function openSyncRecord<T = Record<string, unknown>>(
  keys: SyncKeyHierarchy,
  envelope: SealedSyncEnvelope,
  expected?: { scope?: SyncScope; id?: string },
): Promise<SyncPlaintextRecord<T>> {
  if (envelope.magic !== SYNC_V2_MAGIC || envelope.version !== SYNC_V2_VERSION) {
    throw new Error('Unsupported sync envelope magic or version')
  }
  if (expected?.scope && envelope.scope !== expected.scope) {
    throw new Error(
      `Sync envelope scope mismatch: expected ${expected.scope}, got ${envelope.scope}`,
    )
  }
  if (expected?.id && envelope.id !== expected.id) {
    throw new Error(`Sync envelope id mismatch: expected ${expected.id}, got ${envelope.id}`)
  }
  const key = keys.scopeKeys[envelope.scope]
  if (!key) throw new Error(`Unknown sync scope: ${String(envelope.scope)}`)
  const iv = fromBase64(envelope.ivBase64)
  const tag = fromBase64(envelope.tagBase64)
  const ciphertext = fromBase64(envelope.ciphertextBase64)
  if (iv.length !== 12 || tag.length !== 16) {
    throw new Error('Malformed AES-GCM IV or authentication tag')
  }
  const combined = new Uint8Array(new ArrayBuffer(ciphertext.length + tag.length))
  combined.set(ciphertext, 0)
  combined.set(tag, ciphertext.length)

  const aad = buildStructuredAad({
    magic: envelope.magic,
    scope: envelope.scope,
    id: envelope.id,
    version: envelope.version,
    kind: envelope.kind,
  })
  const padded = new Uint8Array(
    await getWebCrypto().subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
      key,
      combined,
    ),
  )
  const plaintext = decoder.decode(unpadFromBlock(padded))
  const parsed = JSON.parse(plaintext) as SyncPlaintextRecord<T>

  // Bidirectional header <-> ciphertext verification: encrypted fields MUST match outer AAD envelope.
  if (
    parsed.scope !== envelope.scope ||
    parsed.id !== envelope.id ||
    parsed.kind !== envelope.kind
  ) {
    throw new Error('Decrypted sync record does not match envelope AAD metadata')
  }
  parseHlc(parsed.hlc)
  return parsed
}

export type SyncMergeOutcome<T = Record<string, unknown>> = {
  records: Map<string, SyncPlaintextRecord<T>>
  applied: number
  ignoredStale: number
  rejected: Array<{ id: string; reason: string }>
}

/**
 * Durable-before-visible CRDT merge:
 * Decrypts and validates every incoming envelope into a staged map BEFORE returning the next state,
 * enforcing HLC LWW ordering (tombstones compete identically so deletes never resurrect) and
 * rejecting per-(deviceId, id) sequence rollbacks.
 */
export async function mergeSealedSyncEnvelopes<T = Record<string, unknown>>(
  keys: SyncKeyHierarchy,
  current: ReadonlyMap<string, SyncPlaintextRecord<T>>,
  incomingEnvelopes: readonly SealedSyncEnvelope[],
): Promise<SyncMergeOutcome<T>> {
  const staged = new Map<string, SyncPlaintextRecord<T>>(current)
  let applied = 0
  let ignoredStale = 0
  const rejected: Array<{ id: string; reason: string }> = []

  for (const envelope of incomingEnvelopes) {
    let record: SyncPlaintextRecord<T>
    try {
      record = await openSyncRecord<T>(keys, envelope)
    } catch (error) {
      rejected.push({
        id: envelope?.id ?? '<unknown>',
        reason: error instanceof Error ? error.message : String(error),
      })
      continue
    }
    const compositeKey = `${record.scope}:${record.id}`
    const existing = staged.get(compositeKey)
    if (!existing) {
      staged.set(compositeKey, record)
      applied++
      continue
    }
    if (existing.deviceId === record.deviceId && record.seq < existing.seq) {
      rejected.push({
        id: record.id,
        reason: `Rollback rejected for device ${record.deviceId}: seq ${record.seq} < ${existing.seq}`,
      })
      continue
    }
    const cmp = compareHlc(record.hlc, existing.hlc)
    if (cmp > 0) {
      staged.set(compositeKey, record)
      applied++
    } else {
      ignoredStale++
    }
  }

  return { records: staged, applied, ignoredStale, rejected }
}
