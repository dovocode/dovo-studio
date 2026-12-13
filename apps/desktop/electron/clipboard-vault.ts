import { createCipheriv, createDecipheriv, createHmac, randomBytes, scrypt } from 'node:crypto'
import { Schema } from 'effect'
import { decode, maxValue, type ClipboardEnvelope } from '@dovo/protocol'

export const clipSchema = Schema.Struct({
  text: maxValue(Schema.String, 8000),
  source: maxValue(Schema.String, 256),
  created: Schema.Int,
})
export type Clip = typeof clipSchema.Type & { id: string; expires: number }
export async function deriveClipboardKey(passphrase: string, runtimeId: string) {
  if (passphrase.trim().length < 16 || !runtimeId)
    throw new Error('Use a sync passphrase of at least 16 characters.')
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(
      passphrase,
      'dovo.clipboard.v1:' + runtimeId,
      32,
      { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 },
      (error, key) => (error ? reject(error) : resolve(key)),
    ),
  )
}
export function clipboardVault(key: Buffer) {
  const vault = createHmac('sha256', key).update('dovo.clipboard.v1').digest('hex')
  const aad = (id: string, expires: number) => Buffer.from(JSON.stringify([vault, id, expires]))
  return {
    vault,
    seal(this: void, { id, expires, text, source, created }: Clip): ClipboardEnvelope {
      const nonce = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, nonce)
      cipher.setAAD(aad(id, expires))
      const data = cipher.update(JSON.stringify({ text, source, created }), 'utf8')
      return {
        id,
        expires,
        ciphertext: Buffer.concat([nonce, data, cipher.final(), cipher.getAuthTag()]).toString(
          'base64url',
        ),
      }
    },
    open(this: void, { id, expires, ciphertext }: ClipboardEnvelope): Clip {
      const bytes = Buffer.from(ciphertext, 'base64url')
      const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
      cipher.setAuthTag(bytes.subarray(-16))
      cipher.setAAD(aad(id, expires))
      const json = Buffer.concat([
        cipher.update(bytes.subarray(12, -16)),
        cipher.final(),
      ]).toString()
      return { ...decode(clipSchema, JSON.parse(json)), id, expires }
    },
  }
}
