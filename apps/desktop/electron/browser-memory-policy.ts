import { readFileSync } from 'node:fs'
import { freemem, totalmem } from 'node:os'

export type SystemMemoryInfoLike = {
  total: number
  free: number
  available?: number
  fileBacked?: number
  purgeable?: number
}

/**
 * Resolve host total and reclaimable-available memory in bytes without spawning subprocesses.
 * Uses Electron's `process.getSystemMemoryInfo()` when available (Linux `MemAvailable`,
 * macOS `free + fileBacked + purgeable`, Windows `free`), then falls back to Linux
 * `/proc/meminfo`. On macOS outside Electron, raw `os.freemem()` excludes file cache and
 * purgeable pages and routinely reports <5% on healthy machines, so host pressure stays
 * unconstrained and eviction relies on renderer working-set size.
 */
export function readHostMemoryHeadroom(options?: {
  platform?: NodeJS.Platform
  getSystemMemoryInfo?: () => SystemMemoryInfoLike
  readLinuxMeminfo?: () => string
  totalMem?: () => number
  freeMem?: () => number
}): { totalBytes: number; availableBytes: number } {
  const platform = options?.platform ?? process.platform
  const getSystemMemoryInfo =
    options?.getSystemMemoryInfo ??
    (typeof process.getSystemMemoryInfo === 'function'
      ? () => process.getSystemMemoryInfo()
      : undefined)

  if (getSystemMemoryInfo) {
    try {
      const info = getSystemMemoryInfo()
      if (info && info.total > 0) {
        const totalBytes = info.total * 1024
        let availableKiB: number
        if (platform === 'linux' && typeof info.available === 'number' && info.available > 0) {
          availableKiB = info.available
        } else if (platform === 'darwin') {
          const reclaimable =
            (typeof info.fileBacked === 'number' ? info.fileBacked : 0) +
            (typeof info.purgeable === 'number' ? info.purgeable : 0)
          availableKiB = Math.min(info.total, Math.max(0, info.free) + Math.max(0, reclaimable))
        } else {
          availableKiB = Math.max(0, info.free)
        }
        return {
          totalBytes,
          availableBytes: Math.min(totalBytes, availableKiB * 1024),
        }
      }
    } catch {
      // Fall through to OS fallback when process.getSystemMemoryInfo() is unavailable.
    }
  }

  const totalBytes = Math.max(0, (options?.totalMem ?? totalmem)())
  if (platform === 'linux') {
    try {
      const meminfo = (options?.readLinuxMeminfo ?? (() => readFileSync('/proc/meminfo', 'utf8')))()
      const match = /^MemAvailable:\s+(\d+)\s+kB$/m.exec(meminfo)
      if (match) {
        const availableBytes = Number(match[1]) * 1024
        if (Number.isFinite(availableBytes) && availableBytes >= 0) {
          return { totalBytes, availableBytes: Math.min(totalBytes, availableBytes) }
        }
      }
    } catch {
      // Fall back to os.freemem() when /proc/meminfo cannot be read.
    }
  }
  if (platform === 'darwin') {
    return { totalBytes, availableBytes: totalBytes }
  }
  const freeBytes = Math.max(0, (options?.freeMem ?? freemem)())
  return { totalBytes, availableBytes: Math.min(totalBytes, freeBytes) }
}

/** Adaptive tab eviction thresholds driven by host memory headroom and renderer working set. */
export function adaptiveBrowserTabEvictionLimits(
  totalMemBytes: number,
  freeMemBytes: number,
  rendererWorkingSetKiB: number,
): { maxPerWindow: number; maxGlobal: number; idleMs: number } {
  const freeRatio = totalMemBytes > 0 ? freeMemBytes / totalMemBytes : 1
  const rendererGiB = rendererWorkingSetKiB / (1024 * 1024)
  if (freeRatio < 0.08 || rendererGiB >= 4) {
    return { maxPerWindow: 1, maxGlobal: 2, idleMs: 30_000 }
  }
  if (freeRatio < 0.15 || rendererGiB >= 2) {
    return { maxPerWindow: 2, maxGlobal: 6, idleMs: 90_000 }
  }
  return { maxPerWindow: 4, maxGlobal: 12, idleMs: 5 * 60_000 }
}
