import Database from 'better-sqlite3'
import { lstatSync, realpathSync, type Stats } from 'node:fs'
import { join } from 'node:path'
import { Schema } from 'effect'
import { decode, mutableStruct } from '@dovo/protocol'
import type { AcpLaunch } from '../../execution/types.js'
import { antigravityAppDataDirs, antigravitySessionId } from './antigravity-profile.js'
import {
  ProviderFailure,
  providerFailureKind,
  providerQuotaResetAt,
} from '../../execution/provider-failure.js'
import { isCorruptedProviderHistory } from '../../execution/handover.js'
import {
  createAntigravityBrainScanner,
  readAntigravityTranscriptStatus,
} from './antigravity-brain-scan.js'

const PLANNER_RESPONSE_STEP_TYPE = 15
const ERROR_STEP_TYPE = 17
const DONE_STEP_STATUS = 3
const STEP_PLANNER_RESPONSE_FIELD = 20
const PLANNER_TOOL_CALLS_FIELD = 7
const MAX_STEP_PAYLOAD_BYTES = 16_777_216
const MAX_ERROR_PAYLOAD_BYTES = 16_384

const sameFile = (a: Stats, b: Stats) => a.dev === b.dev && a.ino === b.ino
const owned = (file: Stats) => !process.getuid || process.getuid() === file.uid
function optionalStat(path: string) {
  try {
    return lstatSync(path)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
    throw error
  }
}
const privateFile = (file: Stats | undefined) =>
  !file || (file.isFile() && file.nlink === 1 && owned(file))
const lastStep = mutableStruct({
  idx: Schema.Number,
  step_type: Schema.Number,
  status: Schema.NullOr(Schema.Number),
  payload: Schema.Unknown,
})

function scanProtoFields(
  bytes: Uint8Array,
): Array<readonly [number, number, Uint8Array | undefined]> | undefined {
  const fields: Array<readonly [number, number, Uint8Array | undefined]> = []
  let offset = 0
  const readVarint = (): number | undefined => {
    let value = 0
    for (let shift = 0; shift < 64; shift += 7) {
      const byte = bytes[offset++]
      if (byte === undefined) return undefined
      value += (byte & 0x7f) * 2 ** shift
      if (byte < 0x80) return value
    }
    return undefined
  }
  while (offset < bytes.length) {
    const key = readVarint()
    if (key === undefined) return undefined
    const wire = key % 8
    const field = Math.floor(key / 8)
    if (wire === 0) {
      if (readVarint() === undefined) return undefined
      fields.push([field, wire, undefined])
    } else if (wire === 1) {
      if (offset + 8 > bytes.length) return undefined
      offset += 8
      fields.push([field, wire, undefined])
    } else if (wire === 5) {
      if (offset + 4 > bytes.length) return undefined
      offset += 4
      fields.push([field, wire, undefined])
    } else if (wire === 2) {
      const length = readVarint()
      if (length === undefined || offset + length > bytes.length) return undefined
      fields.push([field, wire, bytes.subarray(offset, offset + length)])
      offset += length
    } else {
      return undefined
    }
  }
  return fields
}

/** Returns true if a PLANNER_RESPONSE payload contains tool_calls, undefined if truncated/malformed. */
function plannerResponseHasToolCalls(payload: Buffer): boolean | undefined {
  if (payload.length === 0) return false
  if (payload.length >= MAX_STEP_PAYLOAD_BYTES) return undefined
  const top = scanProtoFields(payload)
  if (!top) return undefined
  const response = top.find(
    ([field, wire, value]) => field === STEP_PLANNER_RESPONSE_FIELD && wire === 2 && value,
  )?.[2]
  if (!response) return false
  const inner = scanProtoFields(response)
  if (!inner) return undefined
  return inner.some(([field, wire]) => field === PLANNER_TOOL_CALLS_FIELD && wire === 2)
}

function extractCorruptedHistoryDetail(message: string): string {
  const match =
    /(?:antigravity executor:\s*)?(?:invalid\s+gemini\s+function\s+call\s+history|functionCall\s+appears\s+before\s+\d+\s+pending\s+functionResponse|expected\s+pending\s+tool\s+step\s+at\s+index\s+\d+,\s*got\s+status\s+CORTEX_STEP_STATUS_[A-Z0-9_]+|serializer\s+encountered\s+non-tool\s+step\s+\d+\s+of\s+type\s+CORTEX_STEP_TYPE_[A-Z0-9_]+\s+with\s+unexpected\s+status\s+CORTEX_STEP_STATUS_[A-Z0-9_]+)[^\p{Cc}]{0,300}/iu.exec(
      message,
    )
  return match?.[0]?.trim() || 'Antigravity reported a corrupted provider history.'
}

function extractAuthProxyDetail(message: string): string | undefined {
  const code = /\b(auth_not_found|auth_unavailable)\b/i.exec(message)?.[1]?.toLowerCase()
  if (!code) return undefined
  const model = /\bmodel=([a-z0-9._:/-]{1,120})/i.exec(message)?.[1]
  const upstreamIndex = message.toLowerCase().indexOf('last upstream error')
  const upstreamSlice = upstreamIndex >= 0 ? message.slice(upstreamIndex) : ''
  const upstreamStatus = upstreamSlice
    ? (/"status"\s*:\s*"([A-Z_]{2,40})"/.exec(upstreamSlice)?.[1] ??
      /\\"status\\"\s*:\s*\\"([A-Z_]{2,40})\\"/.exec(upstreamSlice)?.[1])
    : undefined
  const upstreamMessage = upstreamSlice
    ? (/"message"\s*:\s*"([^"]{1,120})"/.exec(upstreamSlice)?.[1] ??
      /\\"message\\"\s*:\s*\\"([^\\"]{1,120})\\"/.exec(upstreamSlice)?.[1])
    : undefined
  const parts = [
    model ? `model=${model}` : '',
    upstreamStatus && upstreamMessage
      ? `${upstreamStatus}: ${upstreamMessage}`
      : upstreamMessage || upstreamStatus || '',
  ].filter(Boolean)
  return parts.length
    ? `Antigravity reported 503 ${code} (${parts.join('; ')}).`
    : `Antigravity reported 503 ${code}.`
}

function classifyStepError(payload: Buffer): Error {
  const message = payload.subarray(0, MAX_ERROR_PAYLOAD_BYTES).toString('utf8')
  const kind = providerFailureKind(message)
  const authDetail = extractAuthProxyDetail(message)
  const detail = authDetail
    ? authDetail
    : isCorruptedProviderHistory(message)
      ? extractCorruptedHistoryDetail(message)
      : 'Antigravity recorded a provider error for this turn.'
  const error = new Error(detail)
  return kind === 'unknown'
    ? error
    : new ProviderFailure(kind, error, kind === 'quota' ? providerQuotaResetAt(message) : undefined)
}

export type AntigravityTurnState =
  | { readonly kind: 'pending' }
  /** The records changed or could not be read in full. Inspect again before deciding. */
  | { readonly kind: 'incomplete' }
  | { readonly kind: 'completed' }
  | { readonly kind: 'error'; readonly error: Error }

export interface AntigravityTurnWatcher {
  readonly error: () => Error | undefined
  readonly inspect: (context?: {
    readonly backgroundTaskIds?: ReadonlySet<string>
    readonly signal?: AbortSignal
  }) => Promise<AntigravityTurnState>
  readonly advanceBaseline: () => void
}

function watchConversationsDirectory(
  appDataDir: string,
  sessionId: string,
  processStartedAtMs: number,
): AntigravityTurnWatcher | undefined {
  try {
    const root = realpathSync(appDataDir)
    const parent = join(root, 'conversations')
    const directory = lstatSync(parent)
    if (!directory.isDirectory() || !owned(directory) || realpathSync(parent) !== parent) return
    const path = join(parent, `${sessionId}.db`)
    const sessionDirectory = join(root, 'brain', sessionId)
    const scanBrain = createAntigravityBrainScanner(sessionDirectory, processStartedAtMs)
    let before = optionalStat(path)
    if (!privateFile(before)) return
    const read = <T>(inspect: (db: Database.Database) => T) => {
      if (!sameFile(lstatSync(parent), directory) || realpathSync(parent) !== parent) return
      const file = optionalStat(path)
      if (!file || !privateFile(file) || (before && !sameFile(file, before))) return
      if (!['-wal', '-shm', '-journal'].every((suffix) => privateFile(optionalStat(path + suffix))))
        return
      const db = new Database(path, { readonly: true, fileMustExist: true, timeout: 0 })
      try {
        db.pragma('trusted_schema = OFF')
        if (!sameFile(file, lstatSync(path))) return
        if (
          !db
            .prepare(
              "SELECT 1 FROM pragma_table_list('steps') WHERE type='table' AND schema='main'",
            )
            .get()
        )
          return
        const result = inspect(db)
        if (
          sameFile(file, lstatSync(path)) &&
          sameFile(directory, lstatSync(parent)) &&
          realpathSync(parent) === parent
        ) {
          before ??= file
          return result
        }
      } finally {
        db.close()
      }
    }
    const readMaxIndex = () => {
      const value = read((db) =>
        db.prepare('SELECT coalesce(max(idx), -1) FROM steps').pluck().get(),
      )
      return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined
    }
    let index = before ? readMaxIndex() : -1
    if (index === undefined) return
    const readLatest = () =>
      read((db) => {
        const hasStatus =
          db.prepare("SELECT 1 FROM pragma_table_info('steps') WHERE name = 'status'").get() !==
          undefined
        const row = db
          .prepare(
            `SELECT idx, step_type, ${hasStatus ? 'status' : 'NULL'} AS status,
                    CASE WHEN step_type IN (15, 17) THEN substr(CAST(step_payload AS BLOB), 1, ?) END AS payload
             FROM steps WHERE idx > ? ORDER BY idx DESC LIMIT 1`,
          )
          .get(MAX_STEP_PAYLOAD_BYTES, index)
        return row ? { hasStatus, row } : undefined
      })
    return {
      advanceBaseline: () => {
        try {
          const latest = readMaxIndex()
          if (latest !== undefined && latest > index!) index = latest
        } catch {
          // Keep the existing baseline if the DB is temporarily busy.
        }
      },
      error: () => {
        try {
          const latest = readLatest()
          if (!latest) return undefined
          const step = decode(lastStep, latest.row)
          if (step.step_type !== ERROR_STEP_TYPE || !Buffer.isBuffer(step.payload)) return undefined
          return classifyStepError(step.payload)
        } catch {
          // Versions with a different log layout still report their ACP stop reason.
          return undefined
        }
      },
      inspect: async (context) => {
        try {
          const latest = readLatest()
          if (!latest) return { kind: 'pending' }
          const step = decode(lastStep, latest.row)
          if (step.step_type === ERROR_STEP_TYPE && Buffer.isBuffer(step.payload))
            return { kind: 'error', error: classifyStepError(step.payload) }
          if (step.step_type !== PLANNER_RESPONSE_STEP_TYPE) return { kind: 'pending' }
          if (latest.hasStatus && step.status !== DONE_STEP_STATUS) return { kind: 'pending' }
          const transcript = await readAntigravityTranscriptStatus(
            sessionDirectory,
            context?.signal,
          )
          if (transcript === 'incomplete' || transcript === 'pending') return { kind: transcript }
          if (!latest.hasStatus && transcript !== 'completed') return { kind: 'pending' }
          if (Buffer.isBuffer(step.payload)) {
            const hasTools = plannerResponseHasToolCalls(step.payload)
            if (hasTools === true) return { kind: 'pending' }
            if (hasTools === undefined && transcript !== 'completed') return { kind: 'pending' }
          }
          const brain = await scanBrain(context ?? {})
          if (brain !== 'clear') return { kind: brain }
          // The turn can advance while the scan yields.
          return { kind: readMaxIndex() === step.idx ? 'completed' : 'incomplete' }
        } catch {
          return { kind: 'incomplete' }
        }
      },
    }
  } catch {
    return undefined
  }
}

/** Watch an owned Antigravity session DB + brain state for recorded errors or finished replies. */
export function watchAntigravityTurn(
  launch: AcpLaunch,
  sessionId: string,
  options?: { readonly processStartedAtMs?: number },
): AntigravityTurnWatcher | undefined {
  if (!antigravitySessionId.test(sessionId)) return
  const processStartedAtMs = options?.processStartedAtMs ?? Date.now()
  const watchers = antigravityAppDataDirs(launch)
    .map((dir) => watchConversationsDirectory(dir, sessionId, processStartedAtMs))
    .filter((watcher): watcher is NonNullable<typeof watcher> => watcher !== undefined)
  if (!watchers.length) return
  return {
    advanceBaseline: () => {
      for (const watcher of watchers) watcher.advanceBaseline()
    },
    error: () => {
      for (const watcher of watchers) {
        const failure = watcher.error()
        if (failure) return failure
      }
      return undefined
    },
    inspect: async (context) => {
      const states: AntigravityTurnState[] = []
      for (const watcher of watchers) {
        const state = await watcher.inspect(context)
        if (state.kind === 'error') return state
        states.push(state)
      }
      return (
        states.find((state) => state.kind === 'completed') ??
        states.find((state) => state.kind === 'incomplete') ?? { kind: 'pending' }
      )
    },
  }
}

/** Only inspect an owned ACP session, and only rows that this prompt added. The log format is optional. */
export function watchAntigravityOutcome(launch: AcpLaunch, sessionId: string) {
  const watcher = watchAntigravityTurn(launch, sessionId)
  return watcher ? () => watcher.error() : undefined
}
