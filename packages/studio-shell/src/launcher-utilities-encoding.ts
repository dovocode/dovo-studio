const MAX_OUTPUT_CHARS = 131_072
const textEncoder = new TextEncoder()
const textDecoderStrict = new TextDecoder('utf-8', { fatal: true })

export function utf8ByteLength(text: string): number {
  return textEncoder.encode(text).length
}

export function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const d = new Date(Date.UTC(year, month - 1, day))
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day
}

export function isIsoDateOnly(text: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (!m) return false
  return isValidCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]))
}

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const BASE64_LOOKUP = new Int16Array(128).fill(-1)
for (let i = 0; i < BASE64_CHARS.length; i++) {
  BASE64_LOOKUP[BASE64_CHARS.charCodeAt(i)] = i
}
BASE64_LOOKUP['-'.charCodeAt(0)] = 62
BASE64_LOOKUP['_'.charCodeAt(0)] = 63

export function bytesToBase64(bytes: Uint8Array, urlSafe = false): string {
  let out = ''
  const len = bytes.length
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i]!
    const b1 = i + 1 < len ? bytes[i + 1]! : 0
    const b2 = i + 2 < len ? bytes[i + 2]! : 0
    const triple = (b0 << 16) | (b1 << 8) | b2
    out += BASE64_CHARS[(triple >>> 18) & 63]
    out += BASE64_CHARS[(triple >>> 12) & 63]
    out += i + 1 < len ? BASE64_CHARS[(triple >>> 6) & 63] : '='
    out += i + 2 < len ? BASE64_CHARS[triple & 63] : '='
  }
  if (!urlSafe) return out
  return out.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function base64ToBytes(input: string): Uint8Array | null {
  const clean = input.trim()
  if (clean.length === 0 || clean.length % 4 === 1) return null
  let pad = 0
  if (clean.endsWith('==')) pad = 2
  else if (clean.endsWith('=')) pad = 1

  const dataLen = clean.length - pad
  const effectiveMod = clean.length % 4
  const implicitPad = pad === 0 && effectiveMod > 0 ? 4 - effectiveMod : 0
  const totalPad = pad + implicitPad
  if (totalPad > 2) return null

  const outLen = Math.floor(((dataLen + totalPad) * 3) / 4) - totalPad
  if (outLen < 0 || outLen > MAX_OUTPUT_CHARS) return null
  const out = new Uint8Array(outLen)

  let outIdx = 0
  let buffer = 0
  let bits = 0

  for (let i = 0; i < dataLen; i++) {
    const code = clean.charCodeAt(i)
    if (code >= 128) return null
    const val = BASE64_LOOKUP[code]!
    if (val < 0) return null
    buffer = (buffer << 6) | val
    bits += 6
    if (bits >= 8) {
      bits -= 8
      if (outIdx < outLen) {
        out[outIdx++] = (buffer >>> bits) & 0xff
      }
    }
  }

  if (bits > 0 && (buffer & ((1 << bits) - 1)) !== 0) {
    return null
  }
  return out
}

export function encodeBase64Utf8(text: string, urlSafe = false): string {
  return bytesToBase64(textEncoder.encode(text), urlSafe)
}

export function decodeBase64Utf8(encoded: string): string | null {
  const bytes = base64ToBytes(encoded)
  if (!bytes || bytes.length === 0) return null
  try {
    return textDecoderStrict.decode(bytes)
  } catch {
    return null
  }
}

export function isMostlyPrintableText(text: string): boolean {
  if (text.length === 0) return false
  let printable = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127)) {
      printable++
    } else if (code < 32 || code === 127) {
      return false
    }
  }
  return printable / text.length >= 0.9
}

const CRC32_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  CRC32_TABLE[i] = c >>> 0
}

export function crc32Hex(text: string): string {
  const bytes = textEncoder.encode(text)
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8)
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0')
}
