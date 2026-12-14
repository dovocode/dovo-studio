import { isAbsolute } from 'node:path'
import { readBoundedFile } from '../storage/read-bounded-file.js'
import type { Services } from '../services.js'
import type { RunPolicy } from '../auth/run-credentials.js'
import { HttpError } from '../errors.js'
import { checkCodeAccess } from '../agent-tools/code-access.js'
import { repositoryPath } from '../scm/repositories/paths.js'
import { openContainedPreview } from '../scm/repositories/file-preview-open.js'
import { visionSchema } from './schema.js'
import { analyzeMirage } from './mirage.js'

export function detectImageMime(
  bytes: Buffer,
): 'image/png' | 'image/jpeg' | 'image/webp' | undefined {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  )
    return 'image/png'
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return 'image/jpeg'
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  )
    return 'image/webp'
  return undefined
}

export async function visionTool(
  s: Services,
  grant: RunPolicy,
  value: unknown,
  signal: AbortSignal,
  authorize: () => void,
) {
  const input = visionSchema.parse(value)
  const check = () => {
    authorize()
    signal.throwIfAborted()
    return checkCodeAccess(s.store, grant)
  }
  const captured = check()
  const image = input.image
  let bytes: Buffer
  if ('data' in image) {
    bytes = Buffer.from(image.data, 'base64')
    if (bytes.toString('base64') !== image.data)
      throw new HttpError(400, 'Choose base64 image data')
    if (!image.mimeType && !detectImageMime(bytes))
      throw new HttpError(400, 'Unsupported base64 image format; supply PNG, JPEG, or WebP')
  } else if ('attachmentId' in image) {
    const file = s.attachments.read(grant.taskId, image.attachmentId)
    bytes = Buffer.from(file.data, 'base64')
  } else {
    const threadAttachment =
      !image.checkoutId && isAbsolute(image.path)
        ? s.attachments.readByMaterializedPath(grant.taskId, image.path)
        : undefined
    if (threadAttachment) {
      bytes = Buffer.from(threadAttachment.data, 'base64')
    } else {
      const link = image.checkoutId
        ? captured.linked.find((link) => link.id === image.checkoutId)
        : undefined
      if (image.checkoutId && !link)
        throw new HttpError(403, 'Linked checkout is outside this run snapshot')
      if (
        link &&
        !s.store
          .taskSummary(grant.taskId)
          .linkedCheckouts?.some(
            (current) =>
              current.id === link.id &&
              current.repositoryId === link.repositoryId &&
              current.access === link.access,
          )
      )
        throw new HttpError(403, 'Linked checkout access changed')
      const root = await repositoryPath(link?.path ?? captured.cwd)
      const { handle } = await openContainedPreview(root, image.path)
      try {
        const limit = 16 * 1024 * 1024
        if ((await handle.stat()).size > limit)
          throw new HttpError(413, 'Choose an image up to 16 MB')
        bytes = await readBoundedFile(handle, limit)
      } finally {
        await handle.close()
      }
    }
  }
  check()
  const result = await analyzeMirage(bytes, input, signal)
  check()
  return result
}
