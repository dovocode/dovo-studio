import { readFileSync } from 'node:fs'
import { freemem, totalmem } from 'node:os'

const VOLATILE_PREWARM_ENV_KEYS = new Set([
  'DOVO_STUDIO_SERVER_RUNTIME',
  'DOVO_STUDIO_SERVER_THREAD',
  'DOVO_STUDIO_SERVER_SOURCE',
])

/** Strip per-thread server-attribution env vars so prewarmed spares match across threads and subagents. */
export function stripVolatilePrewarmEnv<T extends string | undefined>(
  env: Readonly<Record<string, T>> | undefined,
): Record<string, T> | undefined {
  if (!env) return undefined
  let changed = false
  const cleaned: Record<string, T> = {}
  for (const [key, value] of Object.entries(env)) {
    if (VOLATILE_PREWARM_ENV_KEYS.has(key)) {
      changed = true
      continue
    }
    cleaned[key] = value
  }
  return changed ? cleaned : { ...env }
}

let cachedAvailableMem: { at: number; bytes: number } | undefined

export function resetAvailableMemoryCache() {
  cachedAvailableMem = undefined
}

/** Reclaimable page cache is not memory pressure: read Linux MemAvailable when present. */
export function availableMemoryBytes(): number {
  if (process.platform === 'linux') {
    const now = Date.now()
    if (cachedAvailableMem && now - cachedAvailableMem.at < 2000) return cachedAvailableMem.bytes
    try {
      const meminfo = readFileSync('/proc/meminfo', 'utf8')
      const match = /^MemAvailable:\s+(\d+)\s+kB$/m.exec(meminfo)
      if (match) {
        const bytes = Number(match[1]) * 1024
        if (Number.isFinite(bytes) && bytes > 0) {
          cachedAvailableMem = { at: now, bytes }
          return bytes
        }
      }
    } catch {
      // Fall back to os.freemem() when /proc/meminfo is inaccessible.
    }
  }
  return freemem()
}

/** Host pressure includes provider children; runtime RSS alone cannot account for them. */
export function releaseIdleProvider() {
  const total = totalmem()
  return (
    process.memoryUsage().rss > Math.min(1024 * 1024 * 1024, total / 4) ||
    availableMemoryBytes() < Math.min(512 * 1024 * 1024, total / 10)
  )
}

const idleLifetime = 2 * 60 * 1000
/** Scale warm idle agent CLI processes with host RAM so 8-16 GiB laptops retain less RSS. */
function maxIdleProviders() {
  const total = totalmem()
  if (total <= 16 * 1024 ** 3) return 2
  if (total <= 32 * 1024 ** 3) return 3
  return 4
}
type Candidate = { idleAt: number; expiresAt: number; release: () => Promise<void> }
const pools = new Set<{ candidates: () => Candidate[] }>()
let timer: ReturnType<typeof setInterval> | undefined

export async function pruneIdleProviders(pressure: boolean, requireConfirmed = false) {
  const candidates = [...pools]
    .flatMap((pool) => pool.candidates())
    .sort((a, b) => a.idleAt - b.idleAt)
  const now = Date.now()
  const maxIdle = maxIdleProviders()
  const results = await Promise.allSettled(
    candidates
      .filter(
        (candidate, index) =>
          pressure || candidate.expiresAt <= now || index < candidates.length - maxIdle,
      )
      .map((candidate) => candidate.release()),
  )
  const failures = results.flatMap((result) =>
    result.status === 'rejected' ? [result.reason] : [],
  )
  if (failures.length && requireConfirmed)
    throw new AggregateError(failures, 'Could not confirm idle provider cleanup')
  // Budget cleanup is maintenance across all harnesses, not part of the current turn's result.
  if (failures.length)
    console.error(
      'Could not clean up idle agent providers:',
      new AggregateError(failures, 'Could not release idle agent providers'),
    )
}

/** A shared idle budget across harnesses. Sessions with working native children remain owned. */
export class IdleProviders<T> {
  private held = new Map<string, { value: T; idleAt: number; expiresAt: number }>()
  constructor(
    private close: (value: T) => Promise<void>,
    private working: (value: T) => boolean = () => false,
  ) {}
  get(key: string) {
    return this.held.get(key)?.value
  }
  set(key: string, value: T) {
    const previous = this.held.get(key)
    const now = Date.now()
    this.held.set(key, { value, idleAt: now, expiresAt: now + idleLifetime })
    if (previous && previous.value !== value && !this.working(previous.value)) {
      void this.close(previous.value).catch((error) =>
        console.error('Could not close replaced idle agent provider:', error),
      )
    }
    pools.add(this)
    timer ??= setInterval(() => {
      void pruneIdleProviders(releaseIdleProvider()).catch((error) =>
        console.error('Could not clean up idle agent providers:', error),
      )
    }, 15_000)
    timer.unref()
  }
  delete(key: string) {
    const removed = this.held.delete(key)
    if (!this.held.size) {
      pools.delete(this)
      if (!pools.size) {
        clearInterval(timer)
        timer = undefined
      }
    }
    return removed
  }
  clear() {
    for (const key of this.held.keys()) this.delete(key)
  }
  *values() {
    for (const { value } of this.held.values()) yield value
  }
  *entries(): IterableIterator<[string, T]> {
    for (const [key, { value }] of this.held) yield [key, value]
  }
  [Symbol.iterator]() {
    return this.entries()
  }
  candidates(): Candidate[] {
    return [...this.held].flatMap(([key, record]) =>
      this.working(record.value)
        ? []
        : [{ ...record, release: () => this.release(key, record.value) }],
    )
  }
  async release(key: string, expected = this.get(key)) {
    const record = this.held.get(key)
    if (!record || record.value !== expected) return
    // A completed Dovo child may still own provider-native children. Release it when they end.
    record.expiresAt = 0
    if (this.working(record.value)) return
    this.delete(key)
    await this.close(record.value)
  }
  prune(pressure = releaseIdleProvider()) {
    return pruneIdleProviders(pressure)
  }
}
