import {
  AUTO_HIGHLIGHT_DIFF_LIMIT,
  FULL_FILE_DIFF_LIMIT,
  type FilePreview,
  type FilePreviewMetadata,
} from '@dovo/protocol'
import { HttpError } from '../../errors.js'
import { previewPatch } from './preview-patch.js'

const TEXT_LIMIT = 64 * 1024
/** Keep small files' text inline with `patchOnly` so context expansion needs no second round trip. */
const PATCH_ONLY_INLINE_LIMIT = 128 * 1024
const IMAGE_LIMIT = 16 * 1024 * 1024

export interface FilePreviewOptions {
  /** Compute a unified diff for text files up to 2 MB per side without sending large raw bodies. */
  patchOnly?: boolean
  /** Optional native diff provider (e.g. `git diff`) for two immutable UTF-8 blob hashes. */
  nativePatch?: (beforeHash: string, afterHash: string) => Promise<string | undefined>
  /** Optional native diff provider for a validated working-tree file against a Git baseline. */
  nativeWorkingPatch?: () => Promise<string | undefined>
}

type DecodedSide = {
  preview: NonNullable<FilePreview['before']>
  encoding?: 'utf-8' | 'gb18030'
}

function normalizeNativePatch(path: string, raw: string): string {
  const hunkStart = raw.search(/^@@ /m)
  if (hunkStart < 0) return ''
  const safe = path.replace(/[\r\n]/g, ' ')
  return `--- a/${safe}\n+++ b/${safe}\n${raw.slice(hunkStart)}`
}

/** Preview bytes are requested only when a file is opened; the Git snapshot remains complete. */
export async function createFilePreview(
  path: string,
  metadata: Pick<FilePreviewMetadata, 'before' | 'after'>,
  read: (hash: string, limit: number) => Promise<Buffer>,
  full = false,
  includePatch = false,
  options?: FilePreviewOptions,
): Promise<FilePreview> {
  const imagePath = /\.(png|jpe?g|webp|gif|avif|tiff?|heic|ico)$/i.test(path)
  const patchOnlyActive = Boolean(options?.patchOnly && !full)
  const sides = [metadata.before, metadata.after].filter(
    (item): item is NonNullable<FilePreviewMetadata['before']> => item !== undefined,
  )
  const patchOnlyEligible =
    patchOnlyActive &&
    sides.every(
      (file) =>
        file.mode === '160000' ||
        (imagePath && file.mode !== '120000') ||
        file.size <= AUTO_HIGHLIGHT_DIFF_LIMIT,
    )
  const textReadLimit = full
    ? FULL_FILE_DIFF_LIMIT
    : patchOnlyEligible
      ? AUTO_HIGHLIGHT_DIFF_LIMIT
      : TEXT_LIMIT
  const requireCompleteRead = full || patchOnlyEligible

  const side = async (file: FilePreviewMetadata['before']): Promise<DecodedSide | undefined> => {
    if (!file) return undefined
    if (file.mode === '160000')
      return { preview: { kind: 'submodule', size: file.size, text: file.hash, truncated: false } }
    if (imagePath && file.mode !== '120000') {
      if (file.size > IMAGE_LIMIT)
        return {
          preview: {
            kind: 'binary',
            size: file.size,
            truncated: false,
            notice: 'Image saved in full. It exceeds the thumbnail decoder’s 16 MB input limit.',
          },
        }
      const bytes = await read(file.hash, IMAGE_LIMIT)
      try {
        const sharp = (await import('sharp')).default
        const thumbnail = await sharp(bytes, { limitInputPixels: 40 * 1024 * 1024 })
          .rotate()
          .resize(512, 512, { fit: 'inside', withoutEnlargement: true })
          .png({ palette: true, quality: 75 })
          .toBuffer()
        if (thumbnail.length <= 192 * 1024)
          return {
            preview: {
              kind: 'image',
              size: file.size,
              image: `data:image/png;base64,${thumbnail.toString('base64')}`,
              truncated: false,
            },
          }
        return {
          preview: {
            kind: 'binary',
            size: file.size,
            truncated: false,
            notice: 'Image saved in full. A compact thumbnail could not be generated.',
          },
        }
      } catch (error) {
        return {
          preview: {
            kind: 'binary',
            size: file.size,
            truncated: false,
            notice: `Image saved in full. Thumbnail unavailable: ${error instanceof Error ? error.message : String(error)}`,
          },
        }
      }
    }
    if (full && file.size > FULL_FILE_DIFF_LIMIT)
      throw new HttpError(
        413,
        'This file exceeds the 8 MB per-side text diff limit. Compact previews remain available.',
      )
    const bytes = await read(file.hash, textReadLimit)
    if (requireCompleteRead && bytes.length !== file.size)
      throw new HttpError(409, 'The file changed while loading its diff. Reload and try again.')
    if (bytes.includes(0)) return { preview: { kind: 'binary', size: file.size, truncated: false } }
    const truncated = bytes.length < file.size
    // A compact prefix can end in the middle of a character in either encoding.
    for (const encoding of ['utf-8', 'gb18030'] as const) {
      try {
        const text = new TextDecoder(encoding, { fatal: true }).decode(bytes, { stream: truncated })
        return { preview: { kind: 'text', size: file.size, text, truncated }, encoding }
      } catch {
        // The decoder rejects invalid bytes. Try the next supported encoding.
      }
    }
    return { preview: { kind: 'binary', size: file.size, truncated: false } }
  }

  // Start native Git blob diffs concurrently with blob decoding when both sides are eligible.
  const canPrestartNative =
    Boolean(options?.nativePatch) &&
    (includePatch || patchOnlyEligible) &&
    metadata.before !== undefined &&
    metadata.after !== undefined &&
    metadata.before.hash !== 'working' &&
    metadata.after.hash !== 'working' &&
    metadata.before.mode !== '160000' &&
    metadata.after.mode !== '160000' &&
    !imagePath &&
    metadata.before.size <= textReadLimit &&
    metadata.after.size <= textReadLimit
  const prestartedNative =
    canPrestartNative && options?.nativePatch && metadata.before && metadata.after
      ? options.nativePatch(metadata.before.hash, metadata.after.hash).catch(() => undefined)
      : undefined

  const [beforeDecoded, afterDecoded] = await Promise.all([
    side(metadata.before),
    side(metadata.after),
  ])
  const before = beforeDecoded?.preview
  const after = afterDecoded?.preview
  const completeText = [before, after].every(
    (item) => !item || (item.kind === 'text' && !item.truncated),
  )
  const shouldComputePatch = completeText && (includePatch || patchOnlyEligible)
  let patch: string | undefined
  if (shouldComputePatch) {
    const bothUtf8 = beforeDecoded?.encoding === 'utf-8' && afterDecoded?.encoding === 'utf-8'
    const canNative =
      Boolean(options?.nativePatch) &&
      metadata.before !== undefined &&
      metadata.after !== undefined &&
      metadata.before.hash !== 'working' &&
      metadata.after.hash !== 'working' &&
      bothUtf8
    if (canNative && options?.nativePatch && metadata.before && metadata.after) {
      const raw = await (prestartedNative ??
        options.nativePatch(metadata.before.hash, metadata.after.hash).catch(() => undefined))
      if (raw !== undefined) patch = normalizeNativePatch(path, raw)
    } else if (
      options?.nativeWorkingPatch &&
      metadata.before !== undefined &&
      metadata.after !== undefined &&
      bothUtf8
    ) {
      const raw = await options.nativeWorkingPatch().catch(() => undefined)
      if (raw !== undefined) patch = normalizeNativePatch(path, raw)
    }
    if (patch === undefined) {
      patch = await previewPatch(path, before?.text ?? '', after?.text ?? '')
    }
  }
  const combinedSize = (metadata.before?.size ?? 0) + (metadata.after?.size ?? 0)
  if (
    patchOnlyEligible &&
    completeText &&
    patch !== undefined &&
    combinedSize > PATCH_ONLY_INLINE_LIMIT
  ) {
    return {
      before: before ? { kind: before.kind, size: before.size, truncated: false } : undefined,
      after: after ? { kind: after.kind, size: after.size, truncated: false } : undefined,
      patch,
    }
  }
  return { before, after, patch }
}
