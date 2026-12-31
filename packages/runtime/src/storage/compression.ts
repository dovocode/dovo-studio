import { gunzipSync, gzipSync } from 'node:zlib'
import * as zlib from 'node:zlib'
import { Schema } from 'effect'

const MAGIC_ZSTD = Buffer.from('DZ01', 'ascii')
const MAGIC_ZSTD_DICT = Buffer.from('DZ02', 'ascii')
const MAGIC_GZIP = Buffer.from('DG01', 'ascii')
const MAGIC_RAW = Buffer.from('DR00', 'ascii')

type ZstdFn = (buffer: Uint8Array, options?: { dictionary?: Uint8Array }) => Buffer

const zstdCompress: ZstdFn | undefined =
  typeof (zlib as Record<string, unknown>).zstdCompressSync === 'function'
    ? ((zlib as Record<string, unknown>).zstdCompressSync as ZstdFn)
    : undefined

const zstdDecompress: ZstdFn | undefined =
  typeof (zlib as Record<string, unknown>).zstdDecompressSync === 'function'
    ? ((zlib as Record<string, unknown>).zstdDecompressSync as ZstdFn)
    : undefined

function hasMagic(buf: Buffer, magic: Buffer) {
  return (
    buf.length >= 4 &&
    buf[0] === magic[0] &&
    buf[1] === magic[1] &&
    buf[2] === magic[2] &&
    buf[3] === magic[3]
  )
}

export const storedTextSchema = Schema.Union([Schema.String, Schema.instanceOf(Buffer)])

export function supportsZstd() {
  return !!zstdCompress && !!zstdDecompress
}

/** Compresses UTF-8 text into a framed BLOB when smaller than `text` by at least 32 bytes.
 * Returns `text` unchanged when below `minBytes` or when compression does not save space. */
export function compressText(text: string, minBytes = 512): string | Buffer {
  const rawBytes = Buffer.byteLength(text, 'utf8')
  if (rawBytes < minBytes) return text
  const raw = Buffer.from(text, 'utf8')
  const compressed = zstdCompress ? zstdCompress(raw) : gzipSync(raw, { level: 6 })
  if (compressed.length + 4 >= raw.length - 32) return text
  return Buffer.concat([zstdCompress ? MAGIC_ZSTD : MAGIC_GZIP, compressed])
}

/** Transparently decodes either a legacy SQLite TEXT string or a framed compressed BLOB. */
export function decompressText(value: string | Buffer): string {
  if (typeof value === 'string') return value
  if (hasMagic(value, MAGIC_ZSTD)) {
    if (!zstdDecompress)
      throw new Error('Cannot decompress zstd payload: Node zstd support is unavailable')
    return zstdDecompress(value.subarray(4)).toString('utf8')
  }
  if (hasMagic(value, MAGIC_GZIP)) return gunzipSync(value.subarray(4)).toString('utf8')
  if (hasMagic(value, MAGIC_RAW)) return value.subarray(4).toString('utf8')
  return value.toString('utf8')
}

/** Always returns a framed binary BLOB (`DZ01`, `DZ02`, `DG01`, or `DR00`) so arbitrary raw
 * bytes can never collide with a magic prefix. Supports 1-hop raw zstd dictionary compression. */
export function compressFramedBlob(
  raw: Buffer,
  dictionary?: Buffer,
): { encoded: Buffer; usedDictionary: boolean } {
  if (raw.length < 64) {
    return { encoded: Buffer.concat([MAGIC_RAW, raw]), usedDictionary: false }
  }
  if (dictionary && dictionary.length > 0 && zstdCompress) {
    const delta = zstdCompress(raw, { dictionary })
    if (delta.length < raw.length * 0.25 && delta.length + 4 < raw.length) {
      return { encoded: Buffer.concat([MAGIC_ZSTD_DICT, delta]), usedDictionary: true }
    }
    const standalone = zstdCompress(raw)
    if (delta.length < standalone.length * 0.9 && delta.length + 4 < raw.length) {
      return { encoded: Buffer.concat([MAGIC_ZSTD_DICT, delta]), usedDictionary: true }
    }
    if (standalone.length + 4 < raw.length - 32) {
      return { encoded: Buffer.concat([MAGIC_ZSTD, standalone]), usedDictionary: false }
    }
    return { encoded: Buffer.concat([MAGIC_RAW, raw]), usedDictionary: false }
  }
  const compressed = zstdCompress ? zstdCompress(raw) : gzipSync(raw, { level: 6 })
  if (compressed.length + 4 < raw.length - 32) {
    return {
      encoded: Buffer.concat([zstdCompress ? MAGIC_ZSTD : MAGIC_GZIP, compressed]),
      usedDictionary: false,
    }
  }
  return { encoded: Buffer.concat([MAGIC_RAW, raw]), usedDictionary: false }
}

/** Decodes a framed blob produced by `compressFramedBlob`. */
export function decompressFramedBlob(encoded: Buffer, dictionary?: Buffer): Buffer {
  if (hasMagic(encoded, MAGIC_ZSTD_DICT)) {
    if (!zstdDecompress)
      throw new Error('Cannot decompress zstd dictionary blob: Node zstd support is unavailable')
    if (!dictionary)
      throw new Error('Missing base dictionary blob required to decompress delta blob')
    return zstdDecompress(encoded.subarray(4), { dictionary })
  }
  if (hasMagic(encoded, MAGIC_ZSTD)) {
    if (!zstdDecompress)
      throw new Error('Cannot decompress zstd blob: Node zstd support is unavailable')
    return zstdDecompress(encoded.subarray(4))
  }
  if (hasMagic(encoded, MAGIC_GZIP)) return gunzipSync(encoded.subarray(4))
  if (hasMagic(encoded, MAGIC_RAW)) return encoded.subarray(4)
  return encoded
}
