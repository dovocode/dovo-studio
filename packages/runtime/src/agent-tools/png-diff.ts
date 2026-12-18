import { createHash } from 'node:crypto'
import { inflateSync } from 'node:zlib'

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

export interface DecodedPng {
  width: number
  height: number
  /** Tightly packed RGBA8 pixel buffer (length === width * height * 4). */
  rgba: Uint8Array
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

/**
 * Decode a non-interlaced 8-bit PNG (grayscale, RGB, indexed PLTE, grayscale+alpha, or RGBA)
 * into a normalized RGBA8 pixel buffer using only Node's built-in zlib.
 * Returns undefined for non-PNG data or unsupported PNG variants (interlaced, != 8-bit depth).
 */
export function decodePngRgba(buffer: Buffer): DecodedPng | undefined {
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return undefined
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let interlace = 0
  const idatChunks: Buffer[] = []
  let palette: Buffer | undefined
  let trns: Buffer | undefined

  let offset = 8
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii')
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd + 4 > buffer.length) return undefined
    const data = buffer.subarray(dataStart, dataEnd)
    if (type === 'IHDR') {
      if (length < 13) return undefined
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]!
      colorType = data[9]!
      const compression = data[10]!
      const filterMethod = data[11]!
      interlace = data[12]!
      if (compression !== 0 || filterMethod !== 0 || interlace !== 0) return undefined
      if (bitDepth !== 8 || width <= 0 || height <= 0 || width * height > 25_000_000) {
        return undefined
      }
    } else if (type === 'PLTE') {
      palette = data
    } else if (type === 'tRNS') {
      trns = data
    } else if (type === 'IDAT') {
      idatChunks.push(data)
    } else if (type === 'IEND') {
      break
    }
    offset = dataEnd + 4
  }

  if (!width || !height || idatChunks.length === 0) return undefined
  const bytesPerPixel =
    colorType === 0
      ? 1
      : colorType === 2
        ? 3
        : colorType === 3
          ? 1
          : colorType === 4
            ? 2
            : colorType === 6
              ? 4
              : 0
  if (!bytesPerPixel) return undefined
  if (colorType === 3 && (!palette || palette.length < 3)) return undefined

  let inflated: Buffer
  try {
    inflated = inflateSync(Buffer.concat(idatChunks))
  } catch {
    return undefined
  }
  const stride = width * bytesPerPixel
  if (inflated.length < height * (stride + 1)) return undefined

  const reconstructed = new Uint8Array(height * stride)
  for (let y = 0; y < height; y++) {
    const rowIn = y * (stride + 1)
    const filter = inflated[rowIn]!
    const rowOut = y * stride
    const prevOut = (y - 1) * stride
    for (let x = 0; x < stride; x++) {
      const raw = inflated[rowIn + 1 + x]!
      const a = x >= bytesPerPixel ? reconstructed[rowOut + x - bytesPerPixel]! : 0
      const b = y > 0 ? reconstructed[prevOut + x]! : 0
      const c = y > 0 && x >= bytesPerPixel ? reconstructed[prevOut + x - bytesPerPixel]! : 0
      let value: number
      switch (filter) {
        case 0:
          value = raw
          break
        case 1:
          value = (raw + a) & 0xff
          break
        case 2:
          value = (raw + b) & 0xff
          break
        case 3:
          value = (raw + ((a + b) >> 1)) & 0xff
          break
        case 4:
          value = (raw + paethPredictor(a, b, c)) & 0xff
          break
        default:
          return undefined
      }
      reconstructed[rowOut + x] = value
    }
  }

  const rgba = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    const dst = i * 4
    if (colorType === 6) {
      const src = i * 4
      rgba[dst] = reconstructed[src]!
      rgba[dst + 1] = reconstructed[src + 1]!
      rgba[dst + 2] = reconstructed[src + 2]!
      rgba[dst + 3] = reconstructed[src + 3]!
    } else if (colorType === 2) {
      const src = i * 3
      rgba[dst] = reconstructed[src]!
      rgba[dst + 1] = reconstructed[src + 1]!
      rgba[dst + 2] = reconstructed[src + 2]!
      rgba[dst + 3] = 255
    } else if (colorType === 0) {
      const gray = reconstructed[i]!
      rgba[dst] = gray
      rgba[dst + 1] = gray
      rgba[dst + 2] = gray
      rgba[dst + 3] = 255
    } else if (colorType === 4) {
      const src = i * 2
      const gray = reconstructed[src]!
      rgba[dst] = gray
      rgba[dst + 1] = gray
      rgba[dst + 2] = gray
      rgba[dst + 3] = reconstructed[src + 1]!
    } else if (colorType === 3 && palette) {
      const idx = reconstructed[i]!
      const p = idx * 3
      rgba[dst] = palette[p] ?? 0
      rgba[dst + 1] = palette[p + 1] ?? 0
      rgba[dst + 2] = palette[p + 2] ?? 0
      rgba[dst + 3] = trns && idx < trns.length ? trns[idx]! : 255
    }
  }
  return { width, height, rgba }
}

export interface ImageComparisonResult {
  mode: 'pixel' | 'bytes'
  identical: boolean
  beforeBytes: number
  afterBytes: number
  byteDelta: number
  beforeHash: string
  afterHash: string
  diffRatio: number
  beforeWidth?: number
  beforeHeight?: number
  afterWidth?: number
  afterHeight?: number
  sameDimensions?: boolean
  totalPixels?: number
  differentPixels?: number
  differingBytes?: number
}

/**
 * Compare two image buffers. Decodes standard PNGs to RGBA8 for real pixel-level diff metrics,
 * falling back to byte-level diffing for non-PNG or unsupported formats.
 */
export function compareImages(
  beforeBuf: Buffer,
  afterBuf: Buffer,
  channelThreshold = 0,
): ImageComparisonResult {
  const beforeHash = createHash('sha256').update(beforeBuf).digest('hex')
  const afterHash = createHash('sha256').update(afterBuf).digest('hex')
  const beforePng = decodePngRgba(beforeBuf)
  const afterPng = decodePngRgba(afterBuf)

  if (beforePng && afterPng) {
    const sameDimensions =
      beforePng.width === afterPng.width && beforePng.height === afterPng.height
    const maxW = Math.max(beforePng.width, afterPng.width)
    const maxH = Math.max(beforePng.height, afterPng.height)
    const totalPixels = Math.max(maxW * maxH, 1)
    let differentPixels = 0

    for (let y = 0; y < maxH; y++) {
      for (let x = 0; x < maxW; x++) {
        const inBefore = x < beforePng.width && y < beforePng.height
        const inAfter = x < afterPng.width && y < afterPng.height
        if (!inBefore || !inAfter) {
          differentPixels++
          continue
        }
        const bi = (y * beforePng.width + x) * 4
        const ai = (y * afterPng.width + x) * 4
        if (
          Math.abs(beforePng.rgba[bi]! - afterPng.rgba[ai]!) > channelThreshold ||
          Math.abs(beforePng.rgba[bi + 1]! - afterPng.rgba[ai + 1]!) > channelThreshold ||
          Math.abs(beforePng.rgba[bi + 2]! - afterPng.rgba[ai + 2]!) > channelThreshold ||
          Math.abs(beforePng.rgba[bi + 3]! - afterPng.rgba[ai + 3]!) > channelThreshold
        ) {
          differentPixels++
        }
      }
    }

    const diffRatio = Math.round((differentPixels / totalPixels) * 10_000) / 10_000
    return {
      mode: 'pixel',
      identical: sameDimensions && differentPixels === 0,
      beforeBytes: beforeBuf.byteLength,
      afterBytes: afterBuf.byteLength,
      byteDelta: afterBuf.byteLength - beforeBuf.byteLength,
      beforeHash,
      afterHash,
      diffRatio,
      beforeWidth: beforePng.width,
      beforeHeight: beforePng.height,
      afterWidth: afterPng.width,
      afterHeight: afterPng.height,
      sameDimensions,
      totalPixels,
      differentPixels,
    }
  }

  const maxLen = Math.max(beforeBuf.length, afterBuf.length, 1)
  const minLen = Math.min(beforeBuf.length, afterBuf.length)
  let differingBytes = Math.abs(beforeBuf.length - afterBuf.length)
  for (let i = 0; i < minLen; i++) {
    if (beforeBuf[i] !== afterBuf[i]) differingBytes++
  }
  const diffRatio = Math.round((differingBytes / maxLen) * 10_000) / 10_000
  return {
    mode: 'bytes',
    identical: differingBytes === 0,
    beforeBytes: beforeBuf.byteLength,
    afterBytes: afterBuf.byteLength,
    byteDelta: afterBuf.byteLength - beforeBuf.byteLength,
    beforeHash,
    afterHash,
    diffRatio,
    differingBytes,
  }
}
