import type { RuntimeMemoryDiagnostics, RuntimeSnapshot } from '@dovo/protocol'
import { describeLockedUseEvent, type LockedUseEvent } from './locked-use/model'

export function formatPairingCountdown(
  expiresAt: string,
  nowMs: number,
): { remainingSeconds: number; expired: boolean; label: string } {
  const target = Date.parse(expiresAt)
  if (!Number.isFinite(target)) {
    return { remainingSeconds: 0, expired: true, label: 'Expired' }
  }
  const remainingSeconds = Math.max(0, Math.ceil((target - nowMs) / 1000))
  if (remainingSeconds <= 0) {
    return { remainingSeconds: 0, expired: true, label: 'Expired' }
  }
  const mins = Math.floor(remainingSeconds / 60)
  const secs = remainingSeconds % 60
  const label =
    mins > 0
      ? `${mins}:${String(secs).padStart(2, '0')} remaining`
      : `${remainingSeconds}s remaining`
  return { remainingSeconds, expired: false, label }
}

export function filterPairedDevices<
  T extends { id: string; name: string; revokedAt: string | null },
>(devices: readonly T[], query: string, hideRevoked: boolean): T[] {
  const needle = query.trim().toLowerCase()
  return devices.filter((device) => {
    if (hideRevoked && device.revokedAt) return false
    if (needle && !`${device.name} ${device.id}`.toLowerCase().includes(needle)) return false
    return true
  })
}

export function otherActiveDevices<T extends { id: string; revokedAt: string | null }>(
  devices: readonly T[],
  currentDeviceId?: string,
): T[] {
  return devices.filter(
    (device) => !device.revokedAt && (!currentDeviceId || device.id !== currentDeviceId),
  )
}

export function computeDatabaseSpaceBreakdown(space: {
  fileBytes: number
  walBytes: number
  reclaimableBytes: number
}): {
  activeBytes: number
  walBytes: number
  reclaimableBytes: number
  totalBytes: number
  activePct: number
  walPct: number
  reclaimablePct: number
} {
  const fileBytes = Math.max(0, space.fileBytes)
  const walBytes = Math.max(0, space.walBytes)
  const reclaimableBytes = Math.max(0, Math.min(fileBytes, space.reclaimableBytes))
  const activeBytes = Math.max(0, fileBytes - reclaimableBytes)
  const totalBytes = activeBytes + walBytes + reclaimableBytes
  if (totalBytes <= 0) {
    return {
      activeBytes: 0,
      walBytes: 0,
      reclaimableBytes: 0,
      totalBytes: 0,
      activePct: 0,
      walPct: 0,
      reclaimablePct: 0,
    }
  }
  return {
    activeBytes,
    walBytes,
    reclaimableBytes,
    totalBytes,
    activePct: (activeBytes / totalBytes) * 100,
    walPct: (walBytes / totalBytes) * 100,
    reclaimablePct: (reclaimableBytes / totalBytes) * 100,
  }
}

export function appendRttSample(
  history: readonly number[],
  nextMs: number,
  maxSamples = 24,
): number[] {
  if (!Number.isFinite(nextMs) || nextMs < 0) return [...history]
  const next = [...history, Math.round(nextMs)]
  return next.length > maxSamples ? next.slice(next.length - maxSamples) : next
}

export function buildSparklinePoints(
  values: readonly number[],
  width: number,
  height: number,
): string {
  if (values.length < 2 || width <= 0 || height <= 0) return ''
  const max = Math.max(10, ...values)
  const min = Math.min(0, ...values)
  const range = Math.max(1, max - min)
  const stepX = width / (values.length - 1)
  return values
    .map((val, index) => {
      const x = Number((index * stepX).toFixed(1))
      const y = Number((height - ((val - min) / range) * (height - 2) - 1).toFixed(1))
      return `${x},${y}`
    })
    .join(' ')
}

const CONFIRM_RELOCK_KEY = 'dovo.locked-use.confirmRelock.v1'

export function readConfirmRelockPref(
  storage: Pick<Storage, 'getItem'> | null | undefined,
): boolean {
  if (!storage) return false
  try {
    return storage.getItem(CONFIRM_RELOCK_KEY) === 'true'
  } catch {
    return false
  }
}

export function writeConfirmRelockPref(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  enabled: boolean,
): void {
  if (!storage) return
  try {
    storage.setItem(CONFIRM_RELOCK_KEY, enabled ? 'true' : 'false')
  } catch {
    // Ignore storage errors.
  }
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`
  }
  return value
}

export function formatLockedUseAuditCsv(
  events: readonly LockedUseEvent[],
  names: {
    devices: readonly { deviceId: string; deviceName: string }[]
    tasks: readonly { id: string; title: string }[]
  },
): string {
  const header = ['timestamp', 'action', 'label', 'actor', 'subject', 'detail'].join(',')
  const rows = events.map((event) => {
    const described = describeLockedUseEvent(event, names)
    return [
      event.timestamp,
      event.action,
      described.label,
      described.actor,
      described.subject,
      event.detail ?? '',
    ]
      .map(escapeCsvCell)
      .join(',')
  })
  return [header, ...rows].join('\n')
}

export function formatLockedUseAuditJson(
  events: readonly LockedUseEvent[],
  names: {
    devices: readonly { deviceId: string; deviceName: string }[]
    tasks: readonly { id: string; title: string }[]
  },
): string {
  return JSON.stringify(
    events.map((event) => ({
      ...event,
      ...describeLockedUseEvent(event, names),
    })),
    null,
    2,
  )
}

export function evaluateCanaryHealthGate(input: {
  connected: boolean
  installedVersion?: string
  expectedVersion?: string
  updateStillAvailable: boolean
  error?: string
}): {
  ready: boolean
  checks: Array<{ label: string; ok: boolean }>
  summary: string
} {
  const connectedOk = input.connected
  const versionMatched =
    !input.updateStillAvailable &&
    (!input.expectedVersion ||
      !input.installedVersion ||
      input.installedVersion === input.expectedVersion)
  const noErrors = !input.error
  const checks = [
    { label: connectedOk ? 'Connected' : 'Reconnecting', ok: connectedOk },
    { label: versionMatched ? 'Version matched' : 'Version pending', ok: versionMatched },
    { label: noErrors ? '0 errors' : 'Error reported', ok: noErrors },
  ]
  const ready = connectedOk && versionMatched && noErrors
  return {
    ready,
    checks,
    summary: checks.map((c) => c.label).join(' · '),
  }
}

export function computeMemoryDelta(
  previous: Pick<
    RuntimeMemoryDiagnostics,
    'rssBytes' | 'heapUsedBytes' | 'eventLoopUtilization'
  > | null,
  current: Pick<
    RuntimeMemoryDiagnostics,
    'rssBytes' | 'heapUsedBytes' | 'eventLoopUtilization'
  > | null,
): { rssDeltaMb: number; heapDeltaMb: number; eventLoopDeltaPct: number | null } | null {
  if (!previous || !current) return null
  const rssDeltaMb = Math.round(((current.rssBytes - previous.rssBytes) / 1024 / 1024) * 10) / 10
  const heapDeltaMb =
    Math.round(((current.heapUsedBytes - previous.heapUsedBytes) / 1024 / 1024) * 10) / 10
  const eventLoopDeltaPct =
    previous.eventLoopUtilization !== undefined && current.eventLoopUtilization !== undefined
      ? Math.round((current.eventLoopUtilization - previous.eventLoopUtilization) * 100)
      : null
  return { rssDeltaMb, heapDeltaMb, eventLoopDeltaPct }
}

export const FLEET_CAPABILITY_FLAGS = [
  { key: 'remoteDesktopStreamSupported', label: 'Desktop stream' },
  { key: 'remoteDesktopMultiDisplaySupported', label: 'Multi-display' },
  { key: 'databaseSpaceRecoverySupported', label: 'DB space recovery' },
  { key: 'secretReferencesSupported', label: 'Secret references' },
  { key: 'secretReferenceCheckSupported', label: 'Secret live check' },
  { key: 'harnessInstructionsSupported', label: 'Harness instructions' },
  { key: 'scopedAgentsSupported', label: 'Scoped agents' },
  { key: 'threadHandoffSupported', label: 'Thread handoff' },
  { key: 'runtimeTimingsSupported', label: 'Runtime timings' },
  { key: 'lockedUseSelfTestSupported', label: 'Locked-use checks' },
] as const

export type FleetCapabilityFlagKey = (typeof FLEET_CAPABILITY_FLAGS)[number]['key']

export type FleetCapabilityRow = {
  key: FleetCapabilityFlagKey
  label: string
  values: Array<{ id: string; name: string; supported: boolean }>
  hasDrift: boolean
}

export function buildFleetCapabilityDriftMatrix(
  computers: ReadonlyArray<{
    id: string
    name: string
    connected: boolean
    snapshot?: Partial<Record<FleetCapabilityFlagKey, unknown>> | RuntimeSnapshot | null
  }>,
): FleetCapabilityRow[] {
  const connected = computers.filter((entry) => entry.connected && entry.snapshot)
  if (connected.length < 2) return []
  return FLEET_CAPABILITY_FLAGS.map(({ key, label }) => {
    const values = connected.map((entry) => ({
      id: entry.id,
      name: entry.name,
      supported: (entry.snapshot as Record<string, unknown>)[key] === true,
    }))
    const first = values[0]!.supported
    const hasDrift = values.some((item) => item.supported !== first)
    return { key, label, values, hasDrift }
  })
}

export type MemorySortMode = 'updated' | 'key' | 'size'

export function sortMemoryEntries<T extends { key: string; content: string; updatedAt: string }>(
  entries: readonly T[],
  mode: MemorySortMode,
): T[] {
  const copy = [...entries]
  if (mode === 'key') {
    return copy.sort((a, b) => a.key.localeCompare(b.key))
  }
  if (mode === 'size') {
    return copy.sort((a, b) => b.content.length - a.content.length || a.key.localeCompare(b.key))
  }
  return copy.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.key.localeCompare(b.key))
}

export function groupMemoryEntriesByPrefix<T extends { key: string }>(
  entries: readonly T[],
): Array<{ prefix: string; entries: T[] }> {
  const groups = new Map<string, T[]>()
  for (const entry of entries) {
    const slashIdx = entry.key.indexOf('/')
    const prefix = slashIdx > 0 ? `${entry.key.slice(0, slashIdx)}/*` : 'General'
    const bucket = groups.get(prefix)
    if (bucket) bucket.push(entry)
    else groups.set(prefix, [entry])
  }
  return [...groups.entries()].map(([prefix, list]) => ({ prefix, entries: list }))
}

export function inspectMemoryNoteSize(
  content: string,
  thresholdChars = 4000,
): { large: boolean; chars: number; approxTokens: number } {
  const chars = content.length
  const approxTokens = Math.ceil(chars / 4)
  return {
    large: chars >= thresholdChars,
    chars,
    approxTokens,
  }
}
