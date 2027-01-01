import { Schema } from 'effect'

const nullable = <S extends Schema.Top>(schema: S) => Schema.optional(Schema.NullOr(schema))

export const botComputerStatusSchema = Schema.Struct({
  running: Schema.Boolean,
  containerName: Schema.optional(Schema.String),
  status: Schema.String,
  resolution: nullable(Schema.String),
  idleRemainingMs: nullable(Schema.Number),
  idleDeadlineAt: nullable(Schema.String),
  viewerConnected: Schema.optional(Schema.Boolean),
  pidCount: nullable(Schema.Number),
  memoryMb: nullable(Schema.Number),
  diskMb: nullable(Schema.Number),
  imageTag: nullable(Schema.String),
  imageBuiltAt: nullable(Schema.String),
  selectedApps: Schema.optional(Schema.Array(Schema.String)),
  logs: Schema.optional(Schema.Array(Schema.String)),
})
export type BotComputerStatus = typeof botComputerStatusSchema.Type

export const botComputerRefreshSchema = Schema.Struct({
  ok: Schema.Boolean,
  logs: Schema.Array(Schema.String),
  status: botComputerStatusSchema,
})
export const botComputerAppsSchema = Schema.Struct({
  ok: Schema.Boolean,
  selectedApps: Schema.Array(Schema.String),
  applied: Schema.optional(Schema.Boolean),
  log: Schema.optional(Schema.String),
})
export const botComputerFilesSchema = Schema.Struct({
  ok: Schema.Boolean,
  files: Schema.Array(
    Schema.Struct({ name: Schema.String, size: Schema.Number, modifiedAt: Schema.String }),
  ),
})
export type BotComputerFile = (typeof botComputerFilesSchema.Type)['files'][number]
export const botComputerClipboardSchema = Schema.Struct({
  ok: Schema.Boolean,
  text: Schema.optional(Schema.String),
})
export const botComputerExportSchema = Schema.Struct({
  ok: Schema.Boolean,
  filename: Schema.String,
  sizeBytes: Schema.Number,
  dataBase64: Schema.String,
})

export const botComputerResolutions = ['1280x800', '1440x900', '1920x1080'] as const
export type BotComputerResolution = (typeof botComputerResolutions)[number]
export const resolutionLabel = (resolution: string) => resolution.replace('x', ' × ')

export type BotComputerPhase = 'stopped' | 'building' | 'running' | 'controlled'

export const phaseLabels = {
  stopped: 'Stopped',
  building: 'Building',
  running: 'Running',
  controlled: 'Controlled by you',
} satisfies Record<BotComputerPhase, string>

export function botComputerPhase(
  status: Pick<BotComputerStatus, 'running' | 'status'> | undefined,
): BotComputerPhase {
  if (status?.status === 'building') return 'building'
  if (status?.status === 'controlled') return 'controlled'
  return status?.running ? 'running' : 'stopped'
}

export type IdleState =
  | { kind: 'none' }
  /** The runtime holds the timer while a viewer is connected or the Bot works. */
  | { kind: 'held'; remainingMs: number }
  | { kind: 'counting'; remainingMs: number }

/** Count down from the remaining time and the moment it was read, so clocks may differ. */
export function botComputerIdle(
  status: Pick<
    BotComputerStatus,
    'running' | 'idleRemainingMs' | 'idleDeadlineAt' | 'viewerConnected'
  >,
  readAt: number,
  now: number,
): IdleState {
  if (!status.running || typeof status.idleRemainingMs !== 'number') return { kind: 'none' }
  if (status.viewerConnected || !status.idleDeadlineAt)
    return { kind: 'held', remainingMs: status.idleRemainingMs }
  return {
    kind: 'counting',
    remainingMs: Math.max(0, status.idleRemainingMs - Math.max(0, now - readAt)),
  }
}

/** Minutes until the last one, then seconds. */
export function formatRemaining(ms: number) {
  const seconds = Math.ceil(ms / 1000)
  return seconds >= 60 ? `${Math.ceil(seconds / 60)}m` : `${seconds}s`
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}

export const BOT_COMPUTER_PID_LIMIT = 4096
export const BOT_COMPUTER_EXTEND_MINUTES = [10, 30, 60] as const

export type BotComputerGaugeWarning = {
  level: 'normal' | 'warning' | 'critical'
  highIds: Array<'processes' | 'memory' | 'disk'>
  reasons: string[]
}

export function botComputerGaugeWarning(status: BotComputerStatus): BotComputerGaugeWarning {
  if (!status.running) return { level: 'normal', highIds: [], reasons: [] }
  const highIds: Array<'processes' | 'memory' | 'disk'> = []
  const reasons: string[] = []
  let level: 'normal' | 'warning' | 'critical' = 'normal'
  const bump = (next: 'warning' | 'critical') => {
    if (next === 'critical' || level === 'normal') level = next
  }
  if (typeof status.pidCount === 'number') {
    const ratio = status.pidCount / BOT_COMPUTER_PID_LIMIT
    if (ratio >= 0.85) {
      highIds.push('processes')
      reasons.push(`Processes high (${status.pidCount}/${BOT_COMPUTER_PID_LIMIT})`)
      bump('critical')
    } else if (ratio >= 0.65) {
      highIds.push('processes')
      reasons.push(`Processes elevated (${status.pidCount}/${BOT_COMPUTER_PID_LIMIT})`)
      bump('warning')
    }
  }
  if (typeof status.memoryMb === 'number') {
    if (status.memoryMb >= 6144) {
      highIds.push('memory')
      reasons.push(`Memory high (${formatBytes(status.memoryMb * 1024 ** 2)})`)
      bump('critical')
    } else if (status.memoryMb >= 3072) {
      highIds.push('memory')
      reasons.push(`Memory elevated (${formatBytes(status.memoryMb * 1024 ** 2)})`)
      bump('warning')
    }
  }
  if (typeof status.diskMb === 'number') {
    if (status.diskMb >= 16384) {
      highIds.push('disk')
      reasons.push(`Disk usage high (${formatBytes(status.diskMb * 1024 ** 2)})`)
      bump('critical')
    } else if (status.diskMb >= 8192) {
      highIds.push('disk')
      reasons.push(`Disk usage elevated (${formatBytes(status.diskMb * 1024 ** 2)})`)
      bump('warning')
    }
  }
  return { level, highIds, reasons }
}

const LOG_ERROR_PATTERN =
  /\b(error|err|fail(?:ed|ure)?|fatal|panic|exception|traceback|denied|enoent|eaddrinuse)\b/i

export function filterBotComputerErrorLogs(logs: readonly string[]): string[] {
  return logs.filter((line) => LOG_ERROR_PATTERN.test(line))
}

export type Gauge = { id: 'processes' | 'memory' | 'disk'; label: string; value: string }
export function botComputerGauges(status: BotComputerStatus): Gauge[] {
  if (!status.running) return []
  const megabytes = (value: number) => formatBytes(value * 1024 ** 2)
  return [
    ...(typeof status.pidCount === 'number'
      ? [
          {
            id: 'processes' as const,
            label: 'Processes',
            value: `${status.pidCount} / ${BOT_COMPUTER_PID_LIMIT}`,
          },
        ]
      : []),
    ...(typeof status.memoryMb === 'number'
      ? [{ id: 'memory' as const, label: 'Memory', value: megabytes(status.memoryMb) }]
      : []),
    ...(typeof status.diskMb === 'number'
      ? [{ id: 'disk' as const, label: 'Bot files', value: megabytes(status.diskMb) }]
      : []),
  ]
}

export const MAX_UBUNTU_PACKAGES = 20
const packagePattern = /^[a-z0-9][a-z0-9.+-]{0,126}[a-z0-9]$/

export type PackageDraft = { ok: true; packages: string[] } | { ok: false; reason: string }

/** Add one or more Ubuntu package names to the current selection. */
export function addUbuntuPackages(selected: readonly string[], input: string): PackageDraft {
  const names = input
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean)
  if (!names.length) return { ok: false, reason: 'Enter an Ubuntu package name.' }
  const invalid = names.find((name) => !packagePattern.test(name))
  if (invalid) return { ok: false, reason: `${invalid} is not an Ubuntu package name.` }
  const packages = [...new Set([...selected, ...names])]
  return packages.length > MAX_UBUNTU_PACKAGES
    ? { ok: false, reason: `Choose at most ${MAX_UBUNTU_PACKAGES} Ubuntu apps.` }
    : { ok: true, packages }
}

export const samePackages = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((name) => b.includes(name))

export const MAX_UPLOAD_BYTES = 16 * 1024 ** 2
export const MAX_CLIPBOARD_BYTES = 64 * 1024

/** Explain a rejected file before its bytes leave this device. */
export function uploadIssue(file: { name: string; size: number }): string | undefined {
  if (
    !file.name ||
    file.name === '.' ||
    file.name === '..' ||
    /[\\/\u0000-\u001f\u007f]/.test(file.name)
  )
    return 'Choose a file with a plain name.'
  if (new TextEncoder().encode(file.name).length > 255) return 'This file name is too long.'
  if (file.size > MAX_UPLOAD_BYTES) return `Files can be up to ${formatBytes(MAX_UPLOAD_BYTES)}.`
  return undefined
}

export function clipboardIssue(text: string): string | undefined {
  if (!text) return 'The clipboard has no text.'
  return new TextEncoder().encode(text).length > MAX_CLIPBOARD_BYTES
    ? `Clipboard text can be up to ${formatBytes(MAX_CLIPBOARD_BYTES)}.`
    : undefined
}

export const base64ToBytes = (data: string) =>
  Uint8Array.from(atob(data), (character) => character.charCodeAt(0))

/** Chunked, because one call cannot spread megabytes of arguments. */
export function bytesToBase64(bytes: Uint8Array) {
  const chunk = 0x8000
  let binary = ''
  for (let start = 0; start < bytes.length; start += chunk)
    binary += String.fromCharCode(...bytes.subarray(start, start + chunk))
  return btoa(binary)
}
