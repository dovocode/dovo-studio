import { createRequire } from 'node:module'
import { Worker } from 'node:worker_threads'

const modulePath = createRequire(import.meta.url).resolve('diff')
const MAX_ACTIVE = 2
const MAX_QUEUED = 8
const IDLE_MS = 30_000
const JOB_TIMEOUT_MS = 2_500
const CONTEXT_LINES = 4
const TRIM_THRESHOLD = 4096

type PatchJob = {
  path: string
  before: string
  after: string
  lineOffset: number
  resolve: (patch: string | undefined) => void
}

function trimCommonContext(before: string, after: string) {
  if (before.length + after.length <= TRIM_THRESHOLD) {
    return { before, after, lineOffset: 0 }
  }
  const minLen = Math.min(before.length, after.length)
  let firstDiff = 0
  while (firstDiff < minLen && before.charCodeAt(firstDiff) === after.charCodeAt(firstDiff)) {
    firstDiff++
  }
  const prefixEnd = firstDiff > 0 ? before.lastIndexOf('\n', firstDiff - 1) + 1 : 0
  let sliceStart = prefixEnd
  let keptPrefix = 0
  while (sliceStart > 0 && keptPrefix < CONTEXT_LINES) {
    const prevNl = before.lastIndexOf('\n', sliceStart - 2)
    sliceStart = prevNl >= 0 ? prevNl + 1 : 0
    keptPrefix++
  }
  let lineOffset = 0
  if (sliceStart > 0) {
    for (let idx = 0; idx < sliceStart; idx++) {
      if (before.charCodeAt(idx) === 10) lineOffset++
    }
  }
  let beforeEnd = before.length
  let afterEnd = after.length
  while (
    beforeEnd > prefixEnd &&
    afterEnd > prefixEnd &&
    before.charCodeAt(beforeEnd - 1) === after.charCodeAt(afterEnd - 1)
  ) {
    beforeEnd--
    afterEnd--
  }
  let suffixStartBefore = before.length
  let suffixStartAfter = after.length
  if (beforeEnd < before.length) {
    const startsOnLineBoundary =
      (beforeEnd === prefixEnd || before.charCodeAt(beforeEnd - 1) === 10) &&
      (afterEnd === prefixEnd || after.charCodeAt(afterEnd - 1) === 10)
    if (startsOnLineBoundary) {
      suffixStartBefore = beforeEnd
      suffixStartAfter = afterEnd
    } else {
      const nextNl = before.indexOf('\n', beforeEnd)
      if (nextNl >= 0) {
        const advance = nextNl + 1 - beforeEnd
        suffixStartBefore = beforeEnd + advance
        suffixStartAfter = afterEnd + advance
      }
    }
  }
  let sliceEndBefore = before.length
  let sliceEndAfter = after.length
  if (suffixStartBefore < before.length) {
    let cursor = suffixStartBefore
    let keptSuffix = 0
    while (cursor < before.length && keptSuffix < CONTEXT_LINES) {
      const nl = before.indexOf('\n', cursor)
      if (nl < 0) {
        cursor = before.length
        break
      }
      cursor = nl + 1
      keptSuffix++
    }
    if (keptSuffix === CONTEXT_LINES && cursor < before.length) {
      const delta = cursor - suffixStartBefore
      sliceEndBefore = suffixStartBefore + delta
      sliceEndAfter = suffixStartAfter + delta
    }
  }
  if (sliceStart === 0 && sliceEndBefore === before.length) {
    return { before, after, lineOffset: 0 }
  }
  return {
    before: before.slice(sliceStart, sliceEndBefore),
    after: after.slice(sliceStart, sliceEndAfter),
    lineOffset,
  }
}

function shiftPatchLineNumbers(patch: string, lineOffset: number): string {
  if (lineOffset === 0) return patch
  return patch.replace(
    /^@@ -(\d+)(,\d+)? \+(\d+)(,\d+)? @@/gm,
    (
      _match,
      oldStart: string,
      oldCount: string | undefined,
      newStart: string,
      newCount: string | undefined,
    ) =>
      `@@ -${Number(oldStart) + lineOffset}${oldCount ?? ''} +${Number(newStart) + lineOffset}${newCount ?? ''} @@`,
  )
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
    finish(
      typeof payload.patch === 'string'
        ? shiftPatchLineNumbers(payload.patch, job.lineOffset)
        : undefined,
      false,
    )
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
  const trimmed = trimCommonContext(before, after)
  return new Promise<string | undefined>((resolve) => {
    queue.push({
      path,
      before: trimmed.before,
      after: trimmed.after,
      lineOffset: trimmed.lineOffset,
      resolve,
    })
    dispatchNext()
  })
}
