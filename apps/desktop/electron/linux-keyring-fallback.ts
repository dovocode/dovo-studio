import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import { safeStorage } from 'electron'

const PBE_PREFIX = 'DOVO_PBE_V1:'
const SALT_BYTES = 16
const IV_BYTES = 12
const TAG_BYTES = 16
const KEY_BYTES = 32

let activePassphrase: string | null = process.env.DOVO_KEYSTORE_PASSPHRASE?.trim() || null

export type DesktopKeyringStatus = {
  backend: string
  osKeyringAvailable: boolean
  fallbackUnlocked: boolean
  needsSetup: boolean
  guidance?: string
}

export function isLinuxBasicTextBackend(): boolean {
  return (
    process.platform === 'linux' &&
    typeof safeStorage.getSelectedStorageBackend === 'function' &&
    safeStorage.getSelectedStorageBackend() === 'basic_text'
  )
}

export function isOsKeyringAvailable(): boolean {
  return safeStorage.isEncryptionAvailable() && !isLinuxBasicTextBackend()
}

export function linuxKeyringRecoveryMessage(purpose: 'connections' | 'account'): string {
  const action =
    purpose === 'connections' ? 'save runtime connections securely' : 'sign in securely'
  if (process.platform === 'linux') {
    return (
      `Unlock your system keychain to ${action}. ` +
      'On Linux, start gnome-keyring-daemon or KWallet (Secret Service / libsecret), ' +
      'or unlock the opt-in passphrase-encrypted Dovo keystore in Settings.'
    )
  }
  return `Unlock your system keychain to ${action}.`
}

export function desktopKeyringStatus(): DesktopKeyringStatus {
  const backend =
    typeof safeStorage.getSelectedStorageBackend === 'function'
      ? safeStorage.getSelectedStorageBackend()
      : safeStorage.isEncryptionAvailable()
        ? 'os'
        : 'unavailable'
  const osKeyringAvailable = isOsKeyringAvailable()
  const fallbackUnlocked = Boolean(activePassphrase)
  const needsSetup = !osKeyringAvailable && !fallbackUnlocked
  return {
    backend,
    osKeyringAvailable,
    fallbackUnlocked,
    needsSetup,
    ...(needsSetup ? { guidance: linuxKeyringRecoveryMessage('connections') } : {}),
  }
}

export function unlockPassphraseKeystore(passphrase: string): void {
  const trimmed = passphrase.trim()
  if (trimmed.length < 8) {
    throw new Error('Passphrase must be at least 8 characters long.')
  }
  activePassphrase = trimmed
}

export function lockPassphraseKeystore(): void {
  activePassphrase = null
}

/** Encrypt plaintext with AES-256-GCM + scrypt key derivation. */
export function encryptWithPassphrase(plaintext: string, passphrase: string): Buffer {
  const salt = randomBytes(SALT_BYTES)
  const iv = randomBytes(IV_BYTES)
  const key = scryptSync(passphrase, salt, KEY_BYTES, { N: 16384, r: 8, p: 1 })
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  const payload = Buffer.concat([salt, iv, tag, encrypted]).toString('base64')
  return Buffer.from(`${PBE_PREFIX}${payload}`, 'utf8')
}

/** Decrypt an AES-256-GCM + scrypt payload created by encryptWithPassphrase. */
export function decryptWithPassphrase(data: Buffer, passphrase: string): string {
  const text = data.toString('utf8')
  if (!text.startsWith(PBE_PREFIX)) {
    throw new Error('Encrypted store does not use passphrase format.')
  }
  const raw = Buffer.from(text.slice(PBE_PREFIX.length), 'base64')
  if (raw.length < SALT_BYTES + IV_BYTES + TAG_BYTES) {
    throw new Error('Encrypted keystore payload is truncated.')
  }
  const salt = raw.subarray(0, SALT_BYTES)
  const iv = raw.subarray(SALT_BYTES, SALT_BYTES + IV_BYTES)
  const tag = raw.subarray(SALT_BYTES + IV_BYTES, SALT_BYTES + IV_BYTES + TAG_BYTES)
  const ciphertext = raw.subarray(SALT_BYTES + IV_BYTES + TAG_BYTES)
  const key = scryptSync(passphrase, salt, KEY_BYTES, { N: 16384, r: 8, p: 1 })
  const decipher = createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(tag)
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
  } catch {
    throw new Error('Incorrect keystore passphrase or corrupted encrypted store.')
  }
}

export function isPassphraseEncryptedPayload(data: Buffer): boolean {
  return data.subarray(0, PBE_PREFIX.length).toString('utf8') === PBE_PREFIX
}

export function requireDesktopSecretStore(purpose: 'connections' | 'account'): void {
  if (isOsKeyringAvailable() || activePassphrase) return
  throw new Error(linuxKeyringRecoveryMessage(purpose))
}

export function encryptDesktopSecret(
  plaintext: string,
  purpose: 'connections' | 'account',
): Buffer {
  if (isOsKeyringAvailable()) {
    return safeStorage.encryptString(plaintext)
  }
  if (activePassphrase) {
    return encryptWithPassphrase(plaintext, activePassphrase)
  }
  throw new Error(linuxKeyringRecoveryMessage(purpose))
}

export function decryptDesktopSecret(data: Buffer, purpose: 'connections' | 'account'): string {
  if (isPassphraseEncryptedPayload(data)) {
    if (!activePassphrase) {
      throw new Error(
        'Unlock your passphrase-encrypted Dovo keystore in Settings before reading saved secrets.',
      )
    }
    return decryptWithPassphrase(data, activePassphrase)
  }
  if (isOsKeyringAvailable()) {
    return safeStorage.decryptString(data)
  }
  throw new Error(linuxKeyringRecoveryMessage(purpose))
}
