import { statfsSync } from 'node:fs'
import { cpus, freemem, loadavg, totalmem } from 'node:os'
import { classifyHostPressure, type HostResources } from '@dovo/protocol'

interface CpuTotals {
  idle: number
  total: number
}

function readCpuTotals(): CpuTotals {
  let idle = 0
  let total = 0
  for (const cpu of cpus()) {
    idle += cpu.times.idle
    total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.irq + cpu.times.idle
  }
  return { idle, total }
}

function readDiskStats(targetPath: string): {
  diskFreeBytes?: number
  diskTotalBytes?: number
  diskUsedPercent?: number
} {
  try {
    const fs = statfsSync(targetPath)
    const blockSize = Number(fs.bsize) || 0
    const total = Number(fs.blocks) * blockSize
    const free = Number(fs.bavail) * blockSize
    if (total <= 0) return {}
    const usedPercent = Math.max(0, Math.min(100, ((total - free) / total) * 100))
    return {
      diskFreeBytes: free,
      diskTotalBytes: total,
      diskUsedPercent: Math.round(usedPercent * 10) / 10,
    }
  } catch {
    return {}
  }
}

/** Lightweight cached host resource monitor (CPU, RAM, disk) with 5s TTL.
 * Feeds runtime snapshots, diagnostics, agent load awareness, and memory-aware browser cleanup. */
export class HostResourceMonitor {
  private lastCpu?: CpuTotals
  private cached?: HostResources
  private cachedAt = 0
  private readonly minIntervalMs: number

  constructor(
    private readonly diskPath: string,
    minIntervalMs = 5_000,
  ) {
    this.minIntervalMs = minIntervalMs
    this.lastCpu = readCpuTotals()
  }

  sample(force = false): HostResources {
    const now = Date.now()
    if (!force && this.cached && now - this.cachedAt < this.minIntervalMs) {
      return this.cached
    }

    const currentCpu = readCpuTotals()
    let cpuPercent = 0
    if (this.lastCpu) {
      const totalDelta = currentCpu.total - this.lastCpu.total
      const idleDelta = currentCpu.idle - this.lastCpu.idle
      if (totalDelta > 0) {
        cpuPercent = Math.max(0, Math.min(100, ((totalDelta - idleDelta) / totalDelta) * 100))
      }
    }
    this.lastCpu = currentCpu

    const cpuCores = Math.max(1, cpus().length)
    const loadAvg1m = Math.round((loadavg()[0] ?? 0) * 100) / 100
    const memoryTotalBytes = Math.max(1, totalmem())
    const memoryFreeBytes = Math.max(0, freemem())
    const memoryUsedBytes = Math.max(0, memoryTotalBytes - memoryFreeBytes)
    const memoryPercent = Math.round((memoryUsedBytes / memoryTotalBytes) * 1000) / 10
    const disk = readDiskStats(this.diskPath)

    const classification = classifyHostPressure({
      cpuPercent,
      cpuCores,
      loadAvg1m,
      memoryPercent,
      diskFreeBytes: disk.diskFreeBytes,
      diskUsedPercent: disk.diskUsedPercent,
    })

    const next: HostResources = {
      cpuPercent: Math.round(cpuPercent * 10) / 10,
      cpuCores,
      loadAvg1m,
      memoryUsedBytes,
      memoryTotalBytes,
      memoryPercent,
      ...disk,
      pressure: classification.pressure,
      reasons: classification.reasons,
      sampledAt: new Date(now).toISOString(),
    }
    this.cached = next
    this.cachedAt = now
    return next
  }
}
