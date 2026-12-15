import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { afterAll, expect, it } from 'vite-plus/test'
import { analyzeMirage, disposeMirageWorkers } from './mirage.js'
import { sanitizeCactusJson } from './sanitize.js'
import { visionSchema } from './schema.js'

afterAll(async () => {
  await disposeMirageWorkers()
})

it('rejects invalid decision forms and unsupported image sources', () => {
  for (const input of [
    { action: 'decide', image: { path: 'test.png' } },
    {
      action: 'decide',
      image: { path: 'test.png' },
      form: { count: { type: 'integer', minimum: 4, maximum: 1 } },
    },
    { action: 'describe', image: { url: 'https://example.com/private.png' } },
    { action: 'describe', image: { data: 'image', mimeType: 'text/html' } },
  ])
    expect(visionSchema.safeParse(input).success).toBe(false)
})

it('sanitizes Cactus -nan and Infinity tokens without altering string literals', () => {
  const broken =
    '{"text":[{"string":"17:59","bbox":[120,22,252,49],"score":0.713},{"string":"nan -nan finance","bbox":[954,0,1000,29],"score":-nan},{"string":"inf","score":Infinity},{"string":"neg","score":-Infinity}]}'
  const parsed = JSON.parse(sanitizeCactusJson(broken)) as {
    text: Array<{ string: string; score: number | null }>
  }
  expect(parsed.text[0]?.score).toBe(0.713)
  expect(parsed.text[1]?.string).toBe('nan -nan finance')
  expect(parsed.text[1]?.score).toBeNull()
  expect(parsed.text[2]?.score).toBeNull()
  expect(parsed.text[3]?.score).toBeNull()
})

it('cancels the inference worker and handles corrupt images', async () => {
  const input = visionSchema.parse({
    action: 'ocr',
    image: { data: 'aW1hZ2U=', mimeType: 'image/png' },
  })
  const controller = new AbortController()
  const pending = analyzeMirage(Buffer.from('invalid image'), input, controller.signal)
  controller.abort()
  await expect(pending).rejects.toThrow('cancelled')
  await expect(
    analyzeMirage(Buffer.from('invalid image'), input, new AbortController().signal),
  ).rejects.toThrow(/image|format/i)
}, 15000)

it('parses tall screenshots where Mirage emits -nan scores and reuses the warm worker', async () => {
  const confirmationPath = fileURLToPath(
    new URL('../../../../apps/design-system/public/native/ios-confirmation.png', import.meta.url),
  )
  const image = await readFile(confirmationPath)
  const input = visionSchema.parse({
    action: 'ocr',
    image: { path: 'ios-confirmation.png' },
  })
  const first = (await analyzeMirage(image, input, new AbortController().signal)) as {
    result: { text?: Array<{ string: string; score: number | null }> }
  }
  expect(first.result.text?.some((t) => t.string.includes('Forget saved connection'))).toBe(true)
  const second = (await analyzeMirage(image, input, new AbortController().signal)) as {
    result: { text?: Array<{ string: string }> }
  }
  expect(second.result.text?.length).toBeGreaterThan(5)
}, 30000)

it('accepts base64 image data without explicit mimeType and rejects invalid mime', () => {
  expect(
    visionSchema.safeParse({
      action: 'describe',
      image: { data: 'iVBORw0KGgo=' },
    }).success,
  ).toBe(true)
  expect(
    visionSchema.safeParse({
      action: 'describe',
      image: { data: 'iVBORw0KGgo=', mimeType: 'image/gif' },
    }).success,
  ).toBe(false)
})
