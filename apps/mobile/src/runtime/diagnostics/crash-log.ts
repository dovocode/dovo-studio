import AsyncStorage from '@react-native-async-storage/async-storage'
import { diagnosticMessage, recordClientError } from '@dovo/protocol'

const legacyKey = 'dovo.lastCrash'
const historyKey = 'dovo.crashHistory.v1'
const MAX_CRASH_HISTORY = 10

export type CrashRecord = {
  at: string
  message: string
  fatal: boolean
  stack?: string
}

let pending: Promise<unknown> = Promise.resolve()

function redactStack(rawStack: string | undefined): string | undefined {
  if (!rawStack) return undefined
  const frames = rawStack
    .split(/\r?\n/)
    .map((line) => diagnosticMessage(line.trim()))
    .filter(Boolean)
    .slice(0, 8)
  if (frames.length === 0) return undefined
  return frames.join('\n').slice(0, 1200)
}

function normalizeRecord(value: unknown): CrashRecord | null {
  if (
    !value ||
    typeof value !== 'object' ||
    !('at' in value) ||
    typeof value.at !== 'string' ||
    !('message' in value) ||
    typeof value.message !== 'string' ||
    !('fatal' in value) ||
    typeof value.fatal !== 'boolean'
  )
    return null
  const stack =
    'stack' in value && typeof value.stack === 'string' ? redactStack(value.stack) : undefined
  return {
    at: value.at,
    message: diagnosticMessage(value.message).slice(0, 600),
    fatal: value.fatal,
    ...(stack ? { stack } : {}),
  }
}

/** Keep a 10-entry redacted ring buffer of unexpected errors on this device so diagnostics include
 * recent crashes and stack frames without sending anything off-device (#40). */
export function recordCrash(error: unknown, fatal: boolean) {
  recordClientError(error, fatal ? 'fatal' : 'unhandled')
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  const stack = error instanceof Error ? redactStack(error.stack) : undefined
  const record: CrashRecord = {
    at: new Date().toISOString(),
    message: diagnosticMessage(message).slice(0, 600),
    fatal,
    ...(stack ? { stack } : {}),
  }
  pending = pending
    .then(async () => {
      const existing = await readCrashHistory()
      const next = [record, ...existing].slice(0, MAX_CRASH_HISTORY)
      await AsyncStorage.setItem(historyKey, JSON.stringify(next))
      await AsyncStorage.setItem(legacyKey, JSON.stringify(record))
    })
    .catch(() => undefined)
  return pending
}

export async function readCrashHistory(): Promise<CrashRecord[]> {
  try {
    const raw = await AsyncStorage.getItem(historyKey)
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        return parsed
          .map(normalizeRecord)
          .filter((entry): entry is CrashRecord => entry !== null)
          .slice(0, MAX_CRASH_HISTORY)
      }
    }
    const legacyRaw = await AsyncStorage.getItem(legacyKey)
    if (!legacyRaw) return []
    const legacy = normalizeRecord(JSON.parse(legacyRaw))
    return legacy ? [legacy] : []
  } catch {
    return []
  }
}

export async function readLastCrash(): Promise<CrashRecord | null> {
  const history = await readCrashHistory()
  return history[0] ?? null
}

export function clearLastCrash() {
  return Promise.all([
    AsyncStorage.removeItem(historyKey).catch(() => undefined),
    AsyncStorage.removeItem(legacyKey).catch(() => undefined),
  ]).then(() => undefined)
}
type Tracker = {
  enablePromiseRejectionTracker?: (options: {
    allRejections: boolean
    onUnhandled: (id: number, error: unknown) => void
    onHandled: (id: number) => void
  }) => void
}
type ErrorUtilsLike = {
  getGlobalHandler?: () => ((error: unknown, isFatal?: boolean) => void) | undefined
  setGlobalHandler?: (handler: (error: unknown, isFatal?: boolean) => void) => void
}
let installed = false
/** Fatal JS errors and unhandled rejections are recorded, then handed to the default handler so
 * development overlays and the native crash path behave as before. */
export function installCrashRecorder() {
  if (installed) return
  installed = true
  const globals = globalThis as { ErrorUtils?: ErrorUtilsLike; HermesInternal?: Tracker }
  const utils = globals.ErrorUtils
  const previous = utils?.getGlobalHandler?.()
  utils?.setGlobalHandler?.((error, isFatal) => {
    void recordCrash(error, isFatal === true)
    previous?.(error, isFatal)
  })
  globals.HermesInternal?.enablePromiseRejectionTracker?.({
    allRejections: true,
    onUnhandled: (_id, error) => {
      console.error('Unhandled promise rejection', error)
      void recordCrash(error, false)
    },
    onHandled: () => {},
  })
}
