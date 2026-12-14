import { isImageAttachment } from '@dovo/protocol'
import { z } from 'zod'
import type { Services } from '../services.js'
import { HttpError } from '../errors.js'
import { detectImageMime } from './tool.js'
import type { VisionInput } from './schema.js'
import { analyzeMirage } from './mirage.js'

const ocrResult = z.object({
  result: z.object({
    text: z.array(z.object({ string: z.string() })).optional(),
  }),
})

export async function attachmentOcr(
  s: Services,
  input: { taskId: string; id: string },
  signal: AbortSignal,
) {
  const file = s.attachments.read(input.taskId, input.id)
  if (!isImageAttachment(file.attachment)) throw new HttpError(400, 'Choose an image attachment')
  return readText(Buffer.from(file.data, 'base64'), { attachmentId: input.id }, signal)
}

export async function launcherOcr(data: string, signal: AbortSignal) {
  const image = Buffer.from(data, 'base64')
  if (!detectImageMime(image) || image.toString('base64') !== data)
    throw new HttpError(400, 'Choose a PNG, JPEG or WebP screenshot.')
  return readText(image, { data }, signal)
}

async function readText(image: Buffer, source: VisionInput['image'], signal: AbortSignal) {
  const result = await analyzeMirage(
    image,
    { action: 'ocr', image: source, maxTextLines: 200, maxTokens: 4096 },
    signal,
  )
  return { text: (ocrResult.parse(result).result.text ?? []).map((line) => line.string).join('\n') }
}
