import * as SecureStore from 'expo-secure-store'
import {
  generateLockedUseKeyPair,
  lockedUseCanonicalPayload,
  lockedUsePublicKeyFromSecret,
  peerDigest,
  signLockedUseChallenge,
  type LockedUseChallenge,
} from '@dovo/protocol'

type StoredKeyRecord =
  | { format: 'nacl'; publicKey: string; secretKey: string }
  | { format?: undefined; publicKey: string; privateKey: string }

function storageKey(runtimeId: string): string {
  return `dovo.locked.${peerDigest(runtimeId).slice(0, 40)}`
}

async function legacyStorageKey(runtimeId: string): Promise<string | null> {
  if (!globalThis.crypto?.subtle) return null
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(runtimeId),
  )
  const encoded = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/[^a-zA-Z0-9]/g, '')
  return `dovo.locked.${encoded}`
}

function parseStoredKeyRecord(raw: string | null): StoredKeyRecord | null {
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as StoredKeyRecord) : null
  } catch {
    return null
  }
}

async function readRecord(runtimeId: string): Promise<StoredKeyRecord | null> {
  const direct = parseStoredKeyRecord(await SecureStore.getItemAsync(storageKey(runtimeId)))
  if (direct) return direct
  const legacyKey = await legacyStorageKey(runtimeId)
  if (!legacyKey) return null
  return parseStoredKeyRecord(await SecureStore.getItemAsync(legacyKey))
}

export async function hasMobileLockedUseKey(runtimeId: string): Promise<boolean> {
  return Boolean(await readRecord(runtimeId))
}

export async function deleteMobileLockedUseKey(runtimeId: string): Promise<void> {
  await SecureStore.deleteItemAsync(storageKey(runtimeId)).catch(() => {})
  const legacyKey = await legacyStorageKey(runtimeId)
  if (legacyKey) await SecureStore.deleteItemAsync(legacyKey).catch(() => {})
}

export async function enrollMobileLockedUseKey(
  runtimeId: string,
): Promise<{ algorithm: 'ed25519'; publicKey: string }> {
  const existing = await readRecord(runtimeId)
  if (existing) {
    if (existing.format === 'nacl') {
      return { algorithm: 'ed25519', publicKey: lockedUsePublicKeyFromSecret(existing.secretKey) }
    }
    if (existing.publicKey) {
      return { algorithm: 'ed25519', publicKey: existing.publicKey }
    }
  }
  const pair = generateLockedUseKeyPair()
  await SecureStore.setItemAsync(
    storageKey(runtimeId),
    JSON.stringify({
      format: 'nacl',
      publicKey: pair.publicKey,
      secretKey: pair.secretKey,
    } satisfies StoredKeyRecord),
    { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY },
  )
  return { algorithm: 'ed25519', publicKey: pair.publicKey }
}

export async function signMobileLockedUseApproval(
  runtimeId: string,
  challenge: LockedUseChallenge,
): Promise<{ challengeId: string; signature: string }> {
  if (challenge.runtimeId !== runtimeId || !(Date.parse(challenge.expiresAt) > Date.now())) {
    throw new Error('Unlock request expired or belongs to another Mac.')
  }
  const record = await readRecord(runtimeId)
  if (!record) {
    throw new Error('Enroll this device while the Mac is unlocked.')
  }
  if (record.format === 'nacl') {
    return {
      challengeId: challenge.challengeId,
      signature: signLockedUseChallenge(challenge, record.secretKey),
    }
  }
  if (record.privateKey && globalThis.crypto?.subtle) {
    const privateKey = await globalThis.crypto.subtle.importKey(
      'pkcs8',
      Uint8Array.from(atob(record.privateKey), (character) => character.charCodeAt(0)),
      'Ed25519',
      false,
      ['sign'],
    )
    const bytes = new TextEncoder().encode(lockedUseCanonicalPayload(challenge))
    const signed = await globalThis.crypto.subtle.sign('Ed25519', privateKey, bytes)
    return {
      challengeId: challenge.challengeId,
      signature: btoa(String.fromCharCode(...new Uint8Array(signed))),
    }
  }
  throw new Error('Enroll this device again while the Mac is unlocked.')
}
