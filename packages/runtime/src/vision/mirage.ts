import { Worker } from 'node:worker_threads'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import type { VisionInput } from './schema.js'

const MAX_CONCURRENT_WORKERS = 2
const IDLE_TTL_MS = 5 * 60_000
const INFERENCE_TIMEOUT_MS = 120_000

const responseSchema = z.union([
  z.object({ id: z.number(), result: z.record(z.string(), z.unknown()) }),
  z.object({ id: z.number(), error: z.string() }),
])

interface MirageWorkerSlot {
  worker: Worker
  busy: boolean
  idleTimer: ReturnType<typeof setTimeout> | undefined
}

const pool: MirageWorkerSlot[] = []
let active = 0
let nextRequestId = 1

function resolveMiragePaths() {
  const adjacent = new URL('./mirage-worker.js', import.meta.url)
  const script = existsSync(adjacent)
    ? adjacent
    : new URL('../../dist/vision/mirage-worker.js', import.meta.url)
  const directory = fileURLToPath(new URL('./assets/', script))
  return { script, directory }
}

function removeSlot(slot: MirageWorkerSlot) {
  if (slot.idleTimer) {
    clearTimeout(slot.idleTimer)
    slot.idleTimer = undefined
  }
  const index = pool.indexOf(slot)
  if (index >= 0) pool.splice(index, 1)
}

function scheduleIdleDispose(slot: MirageWorkerSlot) {
  if (slot.idleTimer) clearTimeout(slot.idleTimer)
  slot.idleTimer = setTimeout(() => {
    if (slot.busy) return
    removeSlot(slot)
    void slot.worker.terminate()
  }, IDLE_TTL_MS)
  slot.idleTimer.unref()
}

function acquireSlot(script: URL, directory: string): MirageWorkerSlot {
  const idle = pool.find((entry) => !entry.busy)
  if (idle) {
    if (idle.idleTimer) {
      clearTimeout(idle.idleTimer)
      idle.idleTimer = undefined
    }
    idle.busy = true
    return idle
  }
  const worker = new Worker(script, {
    workerData: { directory },
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 256 },
  })
  const slot: MirageWorkerSlot = { worker, busy: true, idleTimer: undefined }
  worker.once('exit', () => removeSlot(slot))
  pool.push(slot)
  return slot
}

/** Terminate all warm Mirage vision workers (for clean shutdown or tests). */
export async function disposeMirageWorkers() {
  const slots = pool.splice(0, pool.length)
  await Promise.all(
    slots.map(async (slot) => {
      if (slot.idleTimer) clearTimeout(slot.idleTimer)
      await slot.worker.terminate()
    }),
  )
}

export async function analyzeMirage(image: Uint8Array, input: VisionInput, signal: AbortSignal) {
  signal.throwIfAborted()
  if (active >= MAX_CONCURRENT_WORKERS)
    throw new Error('Local vision is busy. Wait for the current analysis to finish.')
  if (image.byteLength > 16 * 1024 * 1024) throw new Error('Choose an image up to 16 MB')

  const { script, directory } = resolveMiragePaths()
  if (!existsSync(new URL('manifest.json', new URL('./assets/', script)))) {
    throw new Error(
      'Bundled Mirage assets are missing. Build the Studio runtime to prepare local vision.',
    )
  }

  active++
  const slot = acquireSlot(script, directory)
  const requestId = nextRequestId++
  let shouldTerminate = false
  let timeout: ReturnType<typeof setTimeout> | undefined
  let onAbort: () => void = () => {}
  let onMessage: (message: unknown) => void = () => {}
  let onError: (error: Error) => void = () => {}
  let onExit: (code: number) => void = () => {}

  try {
    return await new Promise<Record<string, unknown>>((resolve, reject) => {
      const failAndReset = (error: Error) => {
        shouldTerminate = true
        reject(error)
      }
      onAbort = () => failAndReset(new Error('Local vision cancelled'))
      signal.addEventListener('abort', onAbort, { once: true })
      if (signal.aborted) return onAbort()

      timeout = setTimeout(
        () => failAndReset(new Error('Local vision timed out')),
        INFERENCE_TIMEOUT_MS,
      )
      onError = (error) => failAndReset(error)
      onExit = (code) =>
        failAndReset(new Error(`Local vision worker exited before returning a result (${code})`))
      onMessage = (message: unknown) => {
        const parsed = responseSchema.safeParse(message)
        if (!parsed.success) return failAndReset(new Error('Invalid local vision response'))
        if (parsed.data.id !== requestId) return
        if ('error' in parsed.data) reject(new Error(parsed.data.error))
        else resolve(parsed.data.result)
      }

      slot.worker.on('message', onMessage)
      slot.worker.once('error', onError)
      slot.worker.once('exit', onExit)
      slot.worker.postMessage({ id: requestId, image, input })
    })
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', onAbort)
    slot.worker.off('message', onMessage)
    slot.worker.off('error', onError)
    slot.worker.off('exit', onExit)
    try {
      if (shouldTerminate) {
        removeSlot(slot)
        await slot.worker.terminate()
      } else {
        slot.busy = false
        scheduleIdleDispose(slot)
      }
    } finally {
      active--
    }
  }
}
