import { Schema } from 'effect'
import { isoDateTime, maxValue, mutableArray, mutableStruct } from '../shared/schema.js'

export const hostPressureLevelSchema = Schema.Literals(['normal', 'elevated', 'critical'])
export type HostPressureLevel = Schema.Schema.Type<typeof hostPressureLevelSchema>

export const hostResourcesSchema = mutableStruct({
  cpuPercent: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  cpuCores: Schema.Int.check(Schema.isGreaterThan(0)),
  loadAvg1m: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  memoryUsedBytes: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  memoryTotalBytes: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  memoryPercent: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  diskFreeBytes: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isFinite()))),
  diskTotalBytes: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isFinite()))),
  diskUsedPercent: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isFinite()))),
  pressure: hostPressureLevelSchema,
  reasons: maxValue(mutableArray(maxValue(Schema.String, 160)), 8),
  sampledAt: isoDateTime(Schema.String),
})
export type HostResources = Schema.Schema.Type<typeof hostResourcesSchema>

export interface HostPressureInput {
  cpuPercent: number
  cpuCores: number
  loadAvg1m: number
  memoryPercent: number
  diskFreeBytes?: number
  diskUsedPercent?: number
}

const CRITICAL_DISK_FREE_BYTES = 2 * 1024 * 1024 * 1024 // 2 GiB
const ELEVATED_DISK_FREE_BYTES = 8 * 1024 * 1024 * 1024 // 8 GiB

/** Pure pressure classifier shared across runtime diagnostics, UI badges, and agent routing. */
export function classifyHostPressure(input: HostPressureInput): {
  pressure: HostPressureLevel
  reasons: string[]
} {
  const reasons: string[] = []
  let level: HostPressureLevel = 'normal'
  const bump = (next: HostPressureLevel) => {
    if (next === 'critical' || (next === 'elevated' && level === 'normal')) level = next
  }

  if (input.memoryPercent >= 92) {
    bump('critical')
    reasons.push(`Memory usage is critical (${Math.round(input.memoryPercent)}%).`)
  } else if (input.memoryPercent >= 82) {
    bump('elevated')
    reasons.push(`Memory usage is high (${Math.round(input.memoryPercent)}%).`)
  }

  const normalizedLoad = input.cpuCores > 0 ? input.loadAvg1m / input.cpuCores : 0
  if (input.cpuPercent >= 95 || normalizedLoad >= 2.0) {
    bump('critical')
    reasons.push(
      `CPU is overloaded (${Math.round(input.cpuPercent)}%, load ${input.loadAvg1m.toFixed(1)}).`,
    )
  } else if (input.cpuPercent >= 82 || normalizedLoad >= 1.25) {
    bump('elevated')
    reasons.push(
      `CPU load is elevated (${Math.round(input.cpuPercent)}%, load ${input.loadAvg1m.toFixed(1)}).`,
    )
  }

  if (
    (input.diskFreeBytes !== undefined && input.diskFreeBytes < CRITICAL_DISK_FREE_BYTES) ||
    (input.diskUsedPercent !== undefined && input.diskUsedPercent >= 96)
  ) {
    bump('critical')
    const freeGb =
      input.diskFreeBytes !== undefined ? (input.diskFreeBytes / 1024 ** 3).toFixed(1) : 'low'
    reasons.push(`Disk space is critically low (${freeGb} GB free).`)
  } else if (
    (input.diskFreeBytes !== undefined && input.diskFreeBytes < ELEVATED_DISK_FREE_BYTES) ||
    (input.diskUsedPercent !== undefined && input.diskUsedPercent >= 90)
  ) {
    bump('elevated')
    const freeGb =
      input.diskFreeBytes !== undefined ? (input.diskFreeBytes / 1024 ** 3).toFixed(1) : 'low'
    reasons.push(`Disk space is getting low (${freeGb} GB free).`)
  }

  return { pressure: level, reasons }
}
