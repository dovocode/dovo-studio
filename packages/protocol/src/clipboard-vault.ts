import { hmac } from '@noble/hashes/hmac.js'
import { scryptAsync } from '@noble/hashes/scrypt.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { Schema } from 'effect'
import type { ClipboardEnvelope } from './desktop-palette.js'
import { decode, maxValue } from './shared/schema.js'

export const CLIPBOARD_VAULT_DOMAIN = 'dovo.clipboard.v1'
export const CLIPBOARD_AUTO_PREFIX = 'dovo-auto-clipboard:'

export const clipboardClipPayloadSchema = Schema.Struct({
  text: maxValue(Schema.String, 8000),
  source: maxValue(Schema.String, 256),
  created: Schema.Int,
})

export type ClipboardClipPayload = typeof clipboardClipPayloadSchema.Type
export type SharedClipboardClip = ClipboardClipPayload & {
  readonly id: string
  readonly expires: number
}

export type ClipboardVaultMaterial = {
  readonly vault: string
  readonly key: Uint8Array
  readonly keyBase64: string
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

export function bytesToBase64(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0
    const b1 = bytes[i + 1] ?? 0
    const b2 = bytes[i + 2] ?? 0
    const triplet = (b0 << 16) | (b1 << 8) | b2
    out += BASE64_ALPHABET[(triplet >> 18) & 63]
    out += BASE64_ALPHABET[(triplet >> 12) & 63]
    out += i + 1 < bytes.length ? BASE64_ALPHABET[(triplet >> 6) & 63] : '='
    out += i + 2 < bytes.length ? BASE64_ALPHABET[triplet & 63] : '='
  }
  return out
}

export function base64ToBytes(encoded: string): Uint8Array {
  const clean = encoded.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '')
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4))
  let outIdx = 0
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = BASE64_ALPHABET.indexOf(clean[i] ?? '')
    const c1 = BASE64_ALPHABET.indexOf(clean[i + 1] ?? '')
    const c2 = i + 2 < clean.length ? BASE64_ALPHABET.indexOf(clean[i + 2] ?? '') : 0
    const c3 = i + 3 < clean.length ? BASE64_ALPHABET.indexOf(clean[i + 3] ?? '') : 0
    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) {
      throw new Error('Invalid base64 clipboard payload.')
    }
    const triplet = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3
    out[outIdx++] = (triplet >> 16) & 0xff
    if (i + 2 < clean.length) out[outIdx++] = (triplet >> 8) & 0xff
    if (i + 3 < clean.length) out[outIdx++] = triplet & 0xff
  }
  return out
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function clipboardAutoPassphrase(syncKey: string): string {
  return `${CLIPBOARD_AUTO_PREFIX}${syncKey}`
}

export function computeClipboardVaultId(key: Uint8Array): string {
  return bytesToHex(hmac(sha256, key, utf8ToBytes(CLIPBOARD_VAULT_DOMAIN)))
}

export function clipboardEnvelopeAad(vault: string, id: string, expires: number): Uint8Array {
  return utf8ToBytes(JSON.stringify([vault, id, expires]))
}

/**
 * Derives the exact `dovo.clipboard.v1` vault ID and 32-byte AES-256-GCM key matching
 * Electron Desktop's `deriveClipboardKey` + `clipboardVault` (`scrypt(N=131072, r=8, p=1)`).
 */
export async function deriveClipboardVaultMaterial(
  passphrase: string,
  runtimeId: string,
): Promise<ClipboardVaultMaterial> {
  if (passphrase.trim().length < 16 || !runtimeId) {
    throw new Error('Use a sync passphrase of at least 16 characters.')
  }
  const key = await scryptAsync(passphrase, `${CLIPBOARD_VAULT_DOMAIN}:${runtimeId}`, {
    N: 131072,
    r: 8,
    p: 1,
    dkLen: 32,
  })
  const vault = computeClipboardVaultId(key)
  return {
    vault,
    key,
    keyBase64: bytesToBase64(key),
  }
}

export type ClipboardCipherBridge = {
  seal(input: {
    readonly keyBase64: string
    readonly vault: string
    readonly id: string
    readonly expires: number
    readonly payloadJson: string
  }): Promise<string>
  open(input: {
    readonly keyBase64: string
    readonly vault: string
    readonly id: string
    readonly expires: number
    readonly ciphertext: string
  }): Promise<string>
}

function asArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

/** WebCrypto AES-256-GCM bridge (works in browsers, Node 20+, and Electron renderers). */
export function createWebCryptoClipboardCipher(): ClipboardCipherBridge | null {
  const subtle = globalThis.crypto?.subtle
  if (!subtle || !globalThis.crypto?.getRandomValues) return null
  return {
    async seal({ keyBase64, vault, id, expires, payloadJson }) {
      const rawKey = base64ToBytes(keyBase64)
      const cryptoKey = await subtle.importKey(
        'raw',
        asArrayBuffer(rawKey),
        { name: 'AES-GCM' },
        false,
        ['encrypt'],
      )
      const nonce = new Uint8Array(12)
      globalThis.crypto.getRandomValues(nonce)
      const aad = clipboardEnvelopeAad(vault, id, expires)
      const encrypted = new Uint8Array(
        await subtle.encrypt(
          { name: 'AES-GCM', iv: asArrayBuffer(nonce), additionalData: asArrayBuffer(aad) },
          cryptoKey,
          asArrayBuffer(utf8ToBytes(payloadJson)),
        ),
      )
      const combined = new Uint8Array(nonce.byteLength + encrypted.byteLength)
      combined.set(nonce, 0)
      combined.set(encrypted, nonce.byteLength)
      return bytesToBase64Url(combined)
    },
    async open({ keyBase64, vault, id, expires, ciphertext }) {
      const rawKey = base64ToBytes(keyBase64)
      const bytes = base64ToBytes(ciphertext)
      if (bytes.byteLength < 28) throw new Error('Malformed clipboard envelope.')
      const cryptoKey = await subtle.importKey(
        'raw',
        asArrayBuffer(rawKey),
        { name: 'AES-GCM' },
        false,
        ['decrypt'],
      )
      const nonce = bytes.subarray(0, 12)
      const body = bytes.subarray(12)
      const aad = clipboardEnvelopeAad(vault, id, expires)
      const decrypted = new Uint8Array(
        await subtle.decrypt(
          { name: 'AES-GCM', iv: asArrayBuffer(nonce), additionalData: asArrayBuffer(aad) },
          cryptoKey,
          asArrayBuffer(body),
        ),
      )
      return new TextDecoder().decode(decrypted)
    },
  }
}

export async function sealSharedClipboardClip(
  cipher: ClipboardCipherBridge,
  keyBase64: string,
  vault: string,
  clip: SharedClipboardClip,
): Promise<ClipboardEnvelope> {
  const payload = decode(clipboardClipPayloadSchema, {
    text: clip.text,
    source: clip.source,
    created: clip.created,
  })
  const ciphertext = await cipher.seal({
    keyBase64,
    vault,
    id: clip.id,
    expires: clip.expires,
    payloadJson: JSON.stringify(payload),
  })
  return {
    id: clip.id,
    expires: clip.expires,
    ciphertext,
  }
}

export async function openSharedClipboardEnvelope(
  cipher: ClipboardCipherBridge,
  keyBase64: string,
  vault: string,
  envelope: ClipboardEnvelope,
): Promise<SharedClipboardClip> {
  const raw = await cipher.open({
    keyBase64,
    vault,
    id: envelope.id,
    expires: envelope.expires,
    ciphertext: envelope.ciphertext,
  })
  const payload = decode(clipboardClipPayloadSchema, JSON.parse(raw))
  return {
    ...payload,
    id: envelope.id,
    expires: envelope.expires,
  }
}
