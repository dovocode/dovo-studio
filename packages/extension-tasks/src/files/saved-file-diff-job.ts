import type { FileDiffMetadata } from '@pierre/diffs'

type Input = { path: string; before: string; after: string }
type Job = { input: Input; finish: (diff: FileDiffMetadata | null) => void; cancelled: boolean }

const queue: Job[] = []
let active: { job: Job; stop: () => void } | undefined
const MAX_PENDING = 8
const MAX_CACHED_DIFFS = 8
const CACHE_MIN_CHARS = 16 * 1024
const parsedDiffCache = new Map<
  string,
  { path: string; before: string; after: string; diff: FileDiffMetadata }
>()

function cacheKeyFor(input: Input) {
  return `${input.path}\0${input.before.length}\0${input.after.length}`
}

function getCachedDiff(input: Input): FileDiffMetadata | undefined {
  if (input.before.length + input.after.length <= CACHE_MIN_CHARS) return undefined
  const key = cacheKeyFor(input)
  const hit = parsedDiffCache.get(key)
  if (!hit || hit.before !== input.before || hit.after !== input.after) return undefined
  parsedDiffCache.delete(key)
  parsedDiffCache.set(key, hit)
  return hit.diff
}

function rememberCachedDiff(input: Input, diff: FileDiffMetadata) {
  if (input.before.length + input.after.length <= CACHE_MIN_CHARS) return
  const key = cacheKeyFor(input)
  parsedDiffCache.delete(key)
  parsedDiffCache.set(key, {
    path: input.path,
    before: input.before,
    after: input.after,
    diff,
  })
  if (parsedDiffCache.size > MAX_CACHED_DIFFS) {
    const oldest = parsedDiffCache.keys().next().value
    if (oldest !== undefined) parsedDiffCache.delete(oldest)
  }
}

function runNext() {
  if (active) return
  const next = queue.shift()
  if (!next) return
  const job: Job = next
  let worker: Worker
  try {
    worker = new Worker(new URL('./saved-file-diff.worker.ts', import.meta.url), { type: 'module' })
  } catch {
    job.finish(null)
    runNext()
    return
  }
  let completed = false
  const timer = setTimeout(() => complete(null), 5000)
  function complete(diff: FileDiffMetadata | null) {
    if (completed) return
    completed = true
    clearTimeout(timer)
    worker.terminate()
    active = undefined
    if (diff) rememberCachedDiff(job.input, diff)
    if (!job.cancelled) job.finish(diff)
    runNext()
  }
  active = { job, stop: () => complete(null) }
  worker.onmessage = (event: MessageEvent<{ diff?: FileDiffMetadata }>) =>
    complete(event.data.diff ?? null)
  worker.onerror = () => complete(null)
  worker.onmessageerror = () => complete(null)
  try {
    worker.postMessage(job.input)
  } catch {
    complete(null)
  }
}

export function parseSavedFileDiff(input: Input, finish: Job['finish']): () => void {
  const cached = getCachedDiff(input)
  if (cached) {
    finish(cached)
    return () => {}
  }
  if (queue.length >= MAX_PENDING) {
    finish(null)
    return () => {}
  }
  const job: Job = { input, finish, cancelled: false }
  queue.push(job)
  runNext()
  return () => {
    job.cancelled = true
    if (active?.job === job) active.stop()
    else {
      const index = queue.indexOf(job)
      if (index !== -1) queue.splice(index, 1)
    }
  }
}
