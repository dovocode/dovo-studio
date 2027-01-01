import { diagnosticMessage } from '@dovo/protocol'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export type DesktopCrashKind = 'uncaughtException' | 'unhandledRejection' | 'child-process-gone'

export type DesktopCrashRecord = {
  at: string
  kind: DesktopCrashKind
  message: string
  stack?: string
  detail?: Record<string, string | number>
}

const CRASH_LOG_FILENAME = 'desktop-crash-log.json'
const MAX_CRASH_RECORDS = 20

function redactStack(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const lines = raw
    .split(/\r?\n/)
    .map((line) => diagnosticMessage(line.trim()))
    .filter(Boolean)
    .slice(0, 8)
  return lines.length ? lines.join('\n').slice(0, 1200) : undefined
}

export function desktopCrashLogPath(userDataDir: string): string {
  return join(userDataDir, CRASH_LOG_FILENAME)
}

export function readDesktopCrashHistory(userDataDir: string): DesktopCrashRecord[] {
  try {
    const parsed: unknown = JSON.parse(readFileSync(desktopCrashLogPath(userDataDir), 'utf8'))
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (entry): entry is DesktopCrashRecord =>
          !!entry &&
          typeof entry === 'object' &&
          'at' in entry &&
          typeof entry.at === 'string' &&
          'kind' in entry &&
          typeof entry.kind === 'string' &&
          'message' in entry &&
          typeof entry.message === 'string',
      )
      .slice(0, MAX_CRASH_RECORDS)
  } catch {
    return []
  }
}

export function recordDesktopCrash(
  userDataDir: string,
  kind: DesktopCrashKind,
  error: unknown,
  detail?: Record<string, string | number>,
): DesktopCrashRecord {
  const message =
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : diagnosticMessage(error ?? 'Unknown error')
  const stack = error instanceof Error ? redactStack(error.stack) : undefined
  const record: DesktopCrashRecord = {
    at: new Date().toISOString(),
    kind,
    message: diagnosticMessage(message).slice(0, 600),
    ...(stack ? { stack } : {}),
    ...(detail ? { detail } : {}),
  }
  try {
    const path = desktopCrashLogPath(userDataDir)
    mkdirSync(dirname(path), { recursive: true })
    const next = [record, ...readDesktopCrashHistory(userDataDir)].slice(0, MAX_CRASH_RECORDS)
    const tmp = `${path}.${process.pid}.tmp`
    writeFileSync(`${path}.${process.pid}.tmp`, JSON.stringify(next, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    })
    renameSync(tmp, path)
  } catch {
    // Recording crash telemetry must never throw back into an error handler.
  }
  return record
}

type CrashGuardApp = {
  getPath: (name: 'userData') => string
  on: (
    event: 'child-process-gone',
    listener: (
      event: unknown,
      details: {
        type: string
        reason: string
        exitCode: number
        serviceName?: string
        name?: string
      },
    ) => void,
  ) => void
}

type CrashGuardProcess = Pick<NodeJS.Process, 'on' | 'off'>

export function installDesktopCrashGuard(options: {
  app: CrashGuardApp
  proc?: CrashGuardProcess
  logger?: Pick<Console, 'error'>
}) {
  const proc = options.proc ?? process
  const logger = options.logger ?? console
  const userData = () => {
    try {
      return options.app.getPath('userData')
    } catch {
      return undefined
    }
  }
  const onUncaughtException = (error: Error) => {
    const dir = userData()
    if (dir) recordDesktopCrash(dir, 'uncaughtException', error)
    logger.error('Desktop main uncaughtException:', error)
  }
  const onUnhandledRejection = (reason: unknown) => {
    const dir = userData()
    if (dir) recordDesktopCrash(dir, 'unhandledRejection', reason)
    logger.error('Desktop main unhandledRejection:', reason)
  }
  const onChildProcessGone = (
    _event: unknown,
    details: {
      type: string
      reason: string
      exitCode: number
      serviceName?: string
      name?: string
    },
  ) => {
    if (details.reason === 'clean-exit') return
    const dir = userData()
    const detail: Record<string, string | number> = {
      type: details.type,
      reason: details.reason,
      exitCode: details.exitCode,
      ...(details.serviceName ? { serviceName: details.serviceName } : {}),
      ...(details.name ? { name: details.name } : {}),
    }
    const summary = `Child process gone (${details.type}: ${details.reason}, exit code ${details.exitCode})`
    if (dir) recordDesktopCrash(dir, 'child-process-gone', summary, detail)
    logger.error(summary, detail)
  }
  proc.on('uncaughtException', onUncaughtException)
  proc.on('unhandledRejection', onUnhandledRejection)
  options.app.on('child-process-gone', onChildProcessGone)
  return () => {
    proc.off('uncaughtException', onUncaughtException)
    proc.off('unhandledRejection', onUnhandledRejection)
  }
}
