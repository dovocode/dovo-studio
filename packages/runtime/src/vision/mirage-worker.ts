import { fileTypeFromBuffer } from 'file-type'
import { parentPort, workerData } from 'node:worker_threads'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import sharp from 'sharp'
import { visionSchema, visionOptions, type VisionInput } from './schema.js'
import { sanitizeCactusJson } from './sanitize.js'

const workerInitSchema = z.object({
  directory: z.string(),
})

const messageSchema = z.object({
  id: z.number().int().nonnegative(),
  image: z.instanceof(Uint8Array),
  input: visionSchema,
})

const SUPPORTED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/heic',
  'image/heif',
  'image/tiff',
])

const OUTPUT_CAPACITY = 4 * 1024 * 1024

interface WarmMirageRuntime {
  describe(image: Uint8Array, input: VisionInput): Promise<Record<string, unknown>>
}

async function loadWarmMirage(directory: string): Promise<WarmMirageRuntime> {
  const manifest = z
    .array(
      z.object({
        name: z.enum(['cactus.cjs', 'cactus.wasm', 'mirage.cact', 'LICENSE']),
        bytes: z.number().int().positive(),
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
      }),
    )
    .parse(JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8')))

  const assets = new Map<string, Buffer>()
  for (const name of ['cactus.cjs', 'cactus.wasm', 'mirage.cact']) {
    const asset = manifest.find((entry) => entry.name === name)
    if (!asset) throw new Error(`Missing Mirage asset: ${name}`)
    const bytes = await readFile(join(directory, name))
    if (
      bytes.length !== asset.bytes ||
      createHash('sha256').update(bytes).digest('hex') !== asset.sha256
    )
      throw new Error(`Mirage ${name} checksum mismatch. Repair this Studio installation.`)
    assets.set(name, bytes)
  }

  const get = (name: string) => {
    const value = assets.get(name)
    if (!value) throw new Error(`Missing Mirage ${name}`)
    return value
  }

  const factory: unknown = createRequire(import.meta.url)(join(directory, 'cactus.cjs'))
  if (typeof factory !== 'function') throw new Error('Invalid Mirage runtime module')

  const module = z
    .custom<Record<string, unknown>>(
      (value) => typeof value === 'object' && value !== null && !Array.isArray(value),
    )
    .parse(await factory({ wasmBinary: get('cactus.wasm') }))

  // Keep the original heap getter. Emscripten replaces HEAPU8 when memory grows.
  const heap = () => z.instanceof(Uint8Array).parse(module.HEAPU8)
  const malloc = z.function({ input: [z.number()], output: z.number() }).parse(module._malloc)
  const free = z.function({ input: [z.number()], output: z.void() }).parse(module._free)
  const text = z.function({ input: [z.number()], output: z.string() }).parse(module.UTF8ToString)
  const lastError = z.function({ input: [], output: z.number() }).parse(module._cactus_last_error)
  const load = z
    .function({ input: [z.number(), z.bigint()], output: z.number() })
    .parse(module._cactus_load)
  const models = z.function({ input: [], output: z.number() }).parse(module._cactus_models)
  const describeFn = z
    .function({
      input: [
        z.number(),
        z.number(),
        z.number(),
        z.number(),
        z.number(),
        z.number(),
        z.number(),
        z.number(),
      ],
      output: z.number(),
    })
    .parse(module._cactus_describe)

  const weights = get('mirage.cact')
  const weightsPointer = malloc(weights.length)
  if (!weightsPointer) throw new Error('Mirage weight allocation failed')
  try {
    heap().set(weights, weightsPointer)
    if (load(weightsPointer, BigInt(weights.length)) < 0 || !(models() & 4))
      throw new Error(text(lastError()) || 'Mirage model could not load')
  } finally {
    free(weightsPointer)
  }

  const output = malloc(OUTPUT_CAPACITY)
  if (!output) throw new Error('Mirage output allocation failed')

  return {
    async describe(image: Uint8Array, input: VisionInput) {
      const format = await fileTypeFromBuffer(image)
      if (!format || !SUPPORTED_IMAGE_MIMES.has(format.mime))
        throw new Error('Choose a supported raster image format')

      const { data, info } = await sharp(image, { limitInputPixels: 20_000_000 })
        .rotate()
        .flatten({ background: '#ffffff' })
        .removeAlpha()
        .toColourspace('srgb')
        .raw()
        .toBuffer({ resolveWithObject: true })
      if (info.channels !== 3) throw new Error('Mirage requires RGB image data')

      const allocated: number[] = []
      const allocate = (bytes: Uint8Array) => {
        const pointer = malloc(bytes.length)
        if (!pointer) throw new Error('Mirage memory allocation failed')
        allocated.push(pointer)
        heap().set(bytes, pointer)
        return pointer
      }
      const allocateString = (value: string) => allocate(Buffer.from(value + '\0'))

      try {
        const started = performance.now()
        const length = describeFn(
          allocate(data),
          info.width,
          info.height,
          allocateString(JSON.stringify(visionOptions(input))),
          input.language ? allocateString(input.language) : 0,
          input.keywords?.length ? allocateString(input.keywords.join('\n')) : 0,
          output,
          OUTPUT_CAPACITY,
        )
        if (length < 0) throw new Error(text(lastError()) || 'Mirage inference failed')
        const rawJson = sanitizeCactusJson(text(output))
        const result: unknown = JSON.parse(rawJson)
        return {
          model: 'Cactus Mirage',
          runtime: '4.0.0',
          local: true,
          action: input.action,
          image: { width: info.width, height: info.height },
          coordinateScale: 1000,
          elapsedMs: Math.round(performance.now() - started),
          result,
        }
      } finally {
        for (const pointer of allocated.reverse()) free(pointer)
      }
    },
  }
}

const port = parentPort
if (!port) throw new Error('Mirage worker needs a parent port')

const { directory } = workerInitSchema.parse(workerData)
let runtimePromise: Promise<WarmMirageRuntime> | undefined
let queue = Promise.resolve()

port.on('message', (raw: unknown) => {
  const parsed = messageSchema.safeParse(raw)
  if (!parsed.success) {
    const id =
      typeof raw === 'object' && raw !== null && 'id' in raw && typeof raw.id === 'number'
        ? raw.id
        : -1
    port.postMessage({ id, error: 'Invalid local vision worker request' })
    return
  }
  const { id, image, input } = parsed.data
  queue = queue.then(async () => {
    try {
      const runtime = await (runtimePromise ??= loadWarmMirage(directory))
      const result = await runtime.describe(image, input)
      port.postMessage({ id, result })
    } catch (error) {
      if (runtimePromise) {
        // Clear cached startup promise if loading itself failed so the next call can retry.
        runtimePromise.catch(() => {
          runtimePromise = undefined
        })
      }
      port.postMessage({
        id,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  })
})
