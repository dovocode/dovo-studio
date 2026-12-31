import {
  generateLockedUseKeyPair,
  lockedUseCanonicalPayload,
  lockedUsePublicKeyFromSecret,
  signLockedUseChallenge,
  type LockedUseChallenge,
} from '@dovo/protocol'

type DesktopLockedUseKeyBridge = {
  read: (runtimeId: string) => Promise<string | null>
  write: (runtimeId: string, secretKey: string) => Promise<boolean>
  delete: (runtimeId: string) => Promise<boolean>
}

const DB_NAME = 'dovo-locked-use'
const DB_VERSION = 2
const LEGACY_STORE = 'keys'
const PORTABLE_STORE = 'portable-keys'
const FALLBACK_STORAGE_PREFIX = 'dovo:locked-use-key:'

function desktopKeyBridge(): DesktopLockedUseKeyBridge | null {
  if (typeof window === 'undefined') return null
  const dovo = (window as unknown as { dovo?: { lockedUseKeys?: DesktopLockedUseKeyBridge } }).dovo
  const bridge = dovo?.lockedUseKeys
  return bridge &&
    typeof bridge.read === 'function' &&
    typeof bridge.write === 'function' &&
    typeof bridge.delete === 'function'
    ? bridge
    : null
}

function toBase64(bytes: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
}

async function openKeyDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return null
  return await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, DB_VERSION)
    open.onupgradeneeded = () => {
      const db = open.result
      if (!db.objectStoreNames.contains(LEGACY_STORE)) db.createObjectStore(LEGACY_STORE)
      if (!db.objectStoreNames.contains(PORTABLE_STORE)) db.createObjectStore(PORTABLE_STORE)
    }
    open.onerror = () => reject(open.error)
    open.onsuccess = () => resolve(open.result)
  })
}

async function readIdb<T>(storeName: string, key: string): Promise<T | undefined> {
  const db = await openKeyDatabase()
  if (!db) return undefined
  try {
    if (!db.objectStoreNames.contains(storeName)) return undefined
    return await new Promise<T | undefined>((resolve, reject) => {
      const read = db.transaction(storeName).objectStore(storeName).get(key)
      read.onsuccess = () => resolve(read.result as T | undefined)
      read.onerror = () => reject(read.error)
    })
  } finally {
    db.close()
  }
}

async function writeIdb(storeName: string, key: string, value: unknown): Promise<void> {
  const db = await openKeyDatabase()
  if (!db) throw new Error('IndexedDB unavailable')
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite')
      tx.objectStore(storeName).put(value, key)
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

async function deleteIdb(storeName: string, key: string): Promise<void> {
  const db = await openKeyDatabase()
  if (!db) return
  try {
    if (!db.objectStoreNames.contains(storeName)) return
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite')
      tx.objectStore(storeName).delete(key)
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

function readLocalFallback(runtimeId: string): string | null {
  try {
    return typeof localStorage !== 'undefined'
      ? localStorage.getItem(FALLBACK_STORAGE_PREFIX + runtimeId)
      : null
  } catch {
    return null
  }
}

function writeLocalFallback(runtimeId: string, secretKey: string): void {
  try {
    if (typeof localStorage !== 'undefined')
      localStorage.setItem(FALLBACK_STORAGE_PREFIX + runtimeId, secretKey)
  } catch {
    // Ignore restricted storage environments.
  }
}

function deleteLocalFallback(runtimeId: string): void {
  try {
    if (typeof localStorage !== 'undefined')
      localStorage.removeItem(FALLBACK_STORAGE_PREFIX + runtimeId)
  } catch {
    // Ignore restricted storage environments.
  }
}

export function lockedUseKeyStorageMode(): 'keychain' | 'indexeddb' | 'local-storage' {
  if (desktopKeyBridge()) return 'keychain'
  if (typeof indexedDB !== 'undefined') return 'indexeddb'
  return 'local-storage'
}

export function canSignLockedUse(): boolean {
  return (
    Boolean(desktopKeyBridge()) ||
    typeof indexedDB !== 'undefined' ||
    typeof localStorage !== 'undefined'
  )
}

async function readPortableSecret(runtimeId: string): Promise<string | null> {
  const bridge = desktopKeyBridge()
  if (bridge) {
    try {
      const fromKeychain = await bridge.read(runtimeId)
      if (fromKeychain) return fromKeychain
    } catch {
      // Fall through to legacy/portable browser storage if keychain is temporarily locked.
    }
  }
  const fromIdb = await readIdb<string>(PORTABLE_STORE, runtimeId).catch(() => undefined)
  if (typeof fromIdb === 'string' && fromIdb.length > 0) {
    if (bridge) void bridge.write(runtimeId, fromIdb).catch(() => {})
    return fromIdb
  }
  return readLocalFallback(runtimeId)
}

async function savePortableSecret(runtimeId: string, secretKey: string): Promise<void> {
  const bridge = desktopKeyBridge()
  if (bridge) {
    await bridge.write(runtimeId, secretKey)
    return
  }
  if (typeof indexedDB !== 'undefined') {
    await writeIdb(PORTABLE_STORE, runtimeId, secretKey)
    return
  }
  writeLocalFallback(runtimeId, secretKey)
}

async function readLegacyWebCryptoKey(runtimeId: string): Promise<CryptoKeyPair | undefined> {
  if (!globalThis.crypto?.subtle) return undefined
  const saved = await readIdb<CryptoKeyPair>(LEGACY_STORE, runtimeId).catch(() => undefined)
  return saved?.privateKey && saved?.publicKey ? saved : undefined
}

export async function hasLockedUseKey(runtimeId: string): Promise<boolean> {
  if (await readPortableSecret(runtimeId)) return true
  return Boolean(await readLegacyWebCryptoKey(runtimeId))
}

export async function deleteLockedUseKey(runtimeId: string): Promise<void> {
  const bridge = desktopKeyBridge()
  if (bridge) await bridge.delete(runtimeId).catch(() => {})
  await deleteIdb(PORTABLE_STORE, runtimeId).catch(() => {})
  await deleteIdb(LEGACY_STORE, runtimeId).catch(() => {})
  deleteLocalFallback(runtimeId)
}

export async function enrollLockedUseKey(
  runtimeId: string,
): Promise<{ algorithm: 'ed25519'; publicKey: string }> {
  const existingPortable = await readPortableSecret(runtimeId)
  if (existingPortable) {
    return { algorithm: 'ed25519', publicKey: lockedUsePublicKeyFromSecret(existingPortable) }
  }
  if (!desktopKeyBridge()) {
    const legacy = await readLegacyWebCryptoKey(runtimeId)
    if (legacy) {
      return {
        algorithm: 'ed25519',
        publicKey: toBase64(await crypto.subtle.exportKey('spki', legacy.publicKey)),
      }
    }
  }
  const pair = generateLockedUseKeyPair()
  await savePortableSecret(runtimeId, pair.secretKey)
  return { algorithm: 'ed25519', publicKey: pair.publicKey }
}

export async function signLockedUseApproval(
  runtimeId: string,
  challenge: LockedUseChallenge,
): Promise<{ challengeId: string; signature: string }> {
  if (challenge.runtimeId !== runtimeId || !(Date.parse(challenge.expiresAt) > Date.now())) {
    throw new Error('Unlock request expired or belongs to another Mac.')
  }
  const portableSecret = await readPortableSecret(runtimeId)
  if (portableSecret) {
    return {
      challengeId: challenge.challengeId,
      signature: signLockedUseChallenge(challenge, portableSecret),
    }
  }
  const legacy = await readLegacyWebCryptoKey(runtimeId)
  if (legacy && globalThis.crypto?.subtle) {
    const bytes = new TextEncoder().encode(lockedUseCanonicalPayload(challenge))
    return {
      challengeId: challenge.challengeId,
      signature: toBase64(await crypto.subtle.sign('Ed25519', legacy.privateKey, bytes)),
    }
  }
  throw new Error('Enroll this device while the Mac is unlocked.')
}
