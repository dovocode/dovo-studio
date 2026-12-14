import { createRequire } from 'node:module'
import { Worker } from 'node:worker_threads'

const modulePath = createRequire(import.meta.url).resolve('diff')
const MAX_ACTIVE = 2
const MAX_QUEUED = 8
const IDLE_MS = 30_000
const JOB_TIMEOUT_MS = 2_500

type PatchJob = {
  path: string
  before: string
  after: string
  resolve: (patch: string | undefined) => void
}

type WorkerSlot = {
  worker: Worker
  busy: boolean
  idleTimer?: ReturnType<typeof setTimeout>
}

const slots = new Set<WorkerSlot>()
const queue: PatchJob[] = []
let nextRequestId = 1

function sanitizeHeaderPath(path: string) {
  return path.replace(/[\r\n]/g, ' ')
}

function singleSideUnifiedPatch(path: string, text: string, kind: 'added' | 'deleted'): string {
  const hasTrailingNewline = text.endsWith('\n')
  const body = hasTrailingNewline ? text.slice(0, -1) : text
  const lines = body.split('\n')
  const prefix = kind === 'added' ? '+' : '-'
  const safe = sanitizeHeaderPath(path)
  const header =
    kind === 'added'
      ? `--- /dev/null\n+++ b/${safe}\n@@ -0,0 +1,${lines.length} @@\n`
      : `--- a/${safe}\n+++ /dev/null\n@@ -1,${lines.length} +0,0 @@\n`
  const parts = new Array<string>(lines.length + (hasTrailingNewline ? 1 : 2))
  parts[0] = header
  for (let i = 0; i < lines.length; i++) {
    parts[i + 1] = `${prefix}${lines[i]}\n`
  }
  if (!hasTrailingNewline) parts[lines.length + 1] = '\\ No newline at end of file\n'
  return parts.join('')
}

function createWorkerSlot(): WorkerSlot | undefined {
  try {
    const worker = new Worker(
      `const { parentPort, workerData } = require('node:worker_threads');
       const { createTwoFilesPatch } = require(workerData.modulePath);
       parentPort.on('message', ({ id, path, before, after }) => {
         try {
           const patch = createTwoFilesPatch(path, path, before, after, undefined, undefined, { context: 4, timeout: 1500 });
           parentPort.postMessage({ id, patch });
         } catch {
           parentPort.postMessage({ id, patch: null });
         }
       });`,
      {
        eval: true,
        execArgv: process.execArgv.filter((argument) => !argument.startsWith('--input-type')),
        workerData: { modulePath },
      },
    )
    worker.unref()
    const slot: WorkerSlot = { worker, busy: false }
    slots.add(slot)
    worker.once('exit', () => {
      if (slot.idleTimer) clearTimeout(slot.idleTimer)
      slots.delete(slot)
    })
    return slot
  } catch {
    return undefined
  }
}

function retireSlot(slot: WorkerSlot) {
  if (slot.idleTimer) {
    clearTimeout(slot.idleTimer)
    slot.idleTimer = undefined
  }
  slots.delete(slot)
  void slot.worker.terminate().catch(() => {})
}

function scheduleIdleRetire(slot: WorkerSlot) {
  if (slot.idleTimer) clearTimeout(slot.idleTimer)
  slot.idleTimer = setTimeout(() => {
    if (!slot.busy) retireSlot(slot)
  }, IDLE_MS)
  slot.idleTimer.unref()
}

function acquireSlot(): WorkerSlot | undefined {
  for (const slot of slots) {
    if (!slot.busy) {
      if (slot.idleTimer) {
        clearTimeout(slot.idleTimer)
        slot.idleTimer = undefined
      }
      return slot
    }
  }
  if (slots.size < MAX_ACTIVE) return createWorkerSlot()
  return undefined
}

function dispatchNext() {
  while (queue.length > 0) {
    const slot = acquireSlot()
    if (!slot) {
      if (slots.size === 0) {
        while (queue.length > 0) queue.shift()?.resolve(undefined)
      }
      return
    }
    const job = queue.shift()
    if (!job) return
    runOnSlot(slot, job)
  }
}

function runOnSlot(slot: WorkerSlot, job: PatchJob) {
  slot.busy = true
  const id = nextRequestId++
  let done = false
  const cleanupListeners = () => {
    slot.worker.off('message', onMessage)
    slot.worker.off('error', onError)
    slot.worker.off('exit', onExit)
  }
  const finish = (patch: string | undefined, broken: boolean) => {
    if (done) return
    done = true
    clearTimeout(timer)
    cleanupListeners()
    slot.busy = false
    if (broken) {
      retireSlot(slot)
    } else if (queue.length === 0) {
      scheduleIdleRetire(slot)
    }
    job.resolve(patch)
    dispatchNext()
  }
  const onMessage = (message: unknown) => {
    if (!message || typeof message !== 'object') return
    const payload = message as { id?: number; patch?: unknown }
    if (payload.id !== id) return
    finish(typeof payload.patch === 'string' ? payload.patch : undefined, false)
  }
  const onError = () => finish(undefined, true)
  const onExit = () => finish(undefined, true)
  const timer = setTimeout(() => finish(undefined, true), JOB_TIMEOUT_MS)
  timer.unref()
  slot.worker.on('message', onMessage)
  slot.worker.once('error', onError)
  slot.worker.once('exit', onExit)
  try {
    slot.worker.postMessage({ id, path: job.path, before: job.before, after: job.after })
  } catch {
    finish(undefined, true)
  }
}

export async function previewPatch(path: string, before: string, after: string) {
  if (before === after) return ''
  if (before.length === 0) return singleSideUnifiedPatch(path, after, 'added')
  if (after.length === 0) return singleSideUnifiedPatch(path, before, 'deleted')
  if (queue.length >= MAX_QUEUED) return undefined
  return new Promise<string | undefined>((resolve) => {
    queue.push({ path, before, after, resolve })
    dispatchNext()
  })
}
