import { setImmediate } from 'node:timers/promises'
import { readOpenCodeUsage } from './usage-opencode.js'
import { AntigravityUsageCache, readAntigravityUsage } from './usage-antigravity.js'
import { transcriptSourceIdentity } from './usage-transcript-source.js'
import {
  codexCounters,
  CodexUsageGaps,
  type CodexTotal,
  type CodexUsage,
  type CodexUsageGap,
  type GapReason,
} from './codex-usage-gaps.js'
import { antigravityAppDataDirs } from '../agents/providers/acp/antigravity-profile.js'
import { acpPermissionProvider } from '../agents/providers/acp/acp-permissions.js'
import { createReadStream } from 'node:fs'
import { createZstdDecompress } from 'node:zlib'
import { pipeline } from 'node:stream/promises'
import { readdir, open, realpath, type FileHandle } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { type Agent, type ProvisionalUsage, type UsageRecord } from '@dovo/protocol'
import { processEnvironment } from '../process.js'
const retainedSize = (value: unknown) => JSON.stringify(value).length * 2
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
const count = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
const gapNotices: Record<GapReason, string> = {
  'missing-total':
    'codex: excluded CLI records without cumulative token counters; usage may be incomplete.',
  'mismatched-total': 'codex: skipped inconsistent token counters in CLI history.',
  'invalid-counters': 'codex: skipped inconsistent token counters in CLI history.',
}
function codexTotal(value: Record<string, unknown>): CodexTotal | undefined {
  if (typeof value.total_tokens !== 'number') return
  const counters: Partial<CodexUsage> = {}
  for (const key of codexCounters) {
    const counter = value[key]
    if (counter === undefined) continue
    if (typeof counter !== 'number' || !Number.isSafeInteger(counter) || counter < 0) return
    counters[key] = counter
  }
  const {
    input_tokens: input,
    output_tokens: output,
    cached_input_tokens: cached,
    cache_write_input_tokens: cacheWrite,
    reasoning_output_tokens: reasoning,
  } = counters
  // An impossible snapshot cannot establish a baseline: doing so can make all
  // subsequent real counters look stale and suppress the rest of a session.
  if (
    (input !== undefined && output !== undefined && input + output !== value.total_tokens) ||
    (input !== undefined && input > value.total_tokens) ||
    (output !== undefined && output > value.total_tokens) ||
    (cached ?? 0) + (cacheWrite ?? 0) > (input ?? value.total_tokens) ||
    (reasoning !== undefined && reasoning > (output ?? value.total_tokens))
  )
    return
  return { ...counters, total_tokens: value.total_tokens }
}
function codexUsage(value: Record<string, unknown>): CodexUsage | undefined {
  if (typeof value.input_tokens !== 'number' || typeof value.output_tokens !== 'number') return
  const counters = codexTotal({
    cached_input_tokens: 0,
    cache_write_input_tokens: 0,
    reasoning_output_tokens: 0,
    total_tokens: value.input_tokens + value.output_tokens,
    ...value,
  })
  if (!counters) return
  const usage: CodexUsage = {
    input_tokens: value.input_tokens,
    output_tokens: value.output_tokens,
    cached_input_tokens: counters.cached_input_tokens ?? 0,
    cache_write_input_tokens: counters.cache_write_input_tokens ?? 0,
    reasoning_output_tokens: counters.reasoning_output_tokens ?? 0,
    total_tokens: counters.total_tokens,
  }
  if (
    usage.total_tokens !== usage.input_tokens + usage.output_tokens ||
    usage.cached_input_tokens + usage.cache_write_input_tokens > usage.input_tokens ||
    usage.reasoning_output_tokens > usage.output_tokens
  )
    return
  return usage
}
const uncachedInput = (usage: CodexUsage) => ({
  input: usage.input_tokens - usage.cached_input_tokens - usage.cache_write_input_tokens,
  output: usage.output_tokens,
  cacheRead: usage.cached_input_tokens,
  cacheWrite: usage.cache_write_input_tokens,
})
function codexRecord(
  session: string,
  model: string,
  usage: CodexUsage,
  at: string,
  evidence: readonly unknown[],
): UsageRecord {
  const [first, ...rest] = evidence
  const id = createHash('sha256')
    .update(JSON.stringify([session, first, usage, at, ...rest]))
    .digest('hex')
  return {
    taskId: `cli:codex:${session}`,
    title: 'Codex CLI',
    sessionId: session,
    origin: 'cli',
    turn: {
      id,
      assistantId: id,
      agentId: 'cli:codex',
      provider: 'codex',
      model,
      startedAt: at,
      finishedAt: at,
      status: 'completed',
      tokens: usage.input_tokens + usage.output_tokens,
      tokenUsage: uncachedInput(usage),
    },
  }
}
function provisionalUsage(gap: CodexUsageGap, source?: string): ProvisionalTranscriptUsage {
  const { from, to, reason, requests, usage } = gap
  return {
    usage: {
      provider: 'codex',
      from,
      to,
      reason,
      requests,
      notice: gapNotices[reason],
      ...(usage ? { tokens: usage.total_tokens } : {}),
      ...(source ? { source } : {}),
    },
    ...(usage ? { record: codexRecord(gap.sessionId, gap.model, usage, to, [reason]) } : {}),
  }
}
type ParserState = {
  session: string
  model: string
  lastTotal?: CodexTotal
  lastUsage?: CodexUsage
  lastTotalAt?: string
  gaps: CodexUsageGaps
}
function createTranscriptUsage(
  provider: 'codex' | 'claude' | 'copilot',
  fallbackSession: string,
  since = 0,
  initial?: ParserState,
) {
  const rows = new Map<string, UsageRecord>()
  // Keep later copies only for promotion when the first notification ages out.
  const duplicates = new Map<string, UsageRecord[]>()
  let lastRowId: string | undefined
  let session = initial?.session ?? fallbackSession,
    model = initial?.model ?? ''
  let lastTotal = initial?.lastTotal
  let lastUsage = initial?.lastUsage
  let lastTotalAt = initial?.lastTotalAt
  let invalidTotalAt: number | undefined
  const gaps = initial?.gaps ?? new CodexUsageGaps()
  const issues = new Map<string, number>()
  const notices = () => [...issues].filter(([, at]) => at >= since).map(([notice]) => notice)
  return {
    accept(line: unknown) {
      const value = record(line),
        payload = record(value.payload)
      if (provider === 'copilot') {
        const data = record(value.data)
        if (value.type === 'session.start' && typeof data.sessionId === 'string')
          session = data.sessionId
        if (typeof data.model === 'string') model = data.model
        if (value.type !== 'assistant.usage' && value.type !== 'assistant.message') return
        const usage = value.type === 'assistant.usage' ? data : record(data.usage)
        if (
          typeof usage.inputTokens !== 'number' ||
          typeof usage.outputTokens !== 'number' ||
          typeof value.timestamp !== 'string' ||
          !(Date.parse(value.timestamp) >= since)
        )
          return
        const id = String(data.messageId ?? value.id ?? value.timestamp)
        const input = count(usage.inputTokens),
          output = count(usage.outputTokens),
          cacheRead = count(usage.cacheReadTokens),
          cacheWrite = count(usage.cacheWriteTokens)
        const usd = usage.costUsd ?? usage.estimatedCostUsd
        rows.set(id, {
          taskId: 'cli:copilot:' + session,
          title: 'GitHub Copilot CLI',
          sessionId: session,
          origin: 'cli',
          turn: {
            id,
            assistantId: id,
            agentId: 'cli:copilot',
            provider,
            model,
            startedAt: value.timestamp,
            finishedAt: value.timestamp,
            status: 'completed',
            tokens: input + output + cacheRead + cacheWrite,
            tokenUsage: { input, output, cacheRead, cacheWrite },
            ...(typeof usd === 'number' && usd >= 0
              ? { estimatedCostUsd: usd, costSource: 'provider' }
              : {}),
          },
        })
        return
      }
      if (provider === 'codex' && value.type === 'session_meta' && typeof payload.id === 'string') {
        if (session !== payload.id) {
          gaps.close(session)
          lastTotal = undefined
          lastUsage = undefined
          lastRowId = undefined
        }
        session = payload.id
      }
      if (
        provider === 'codex' &&
        value.type === 'turn_context' &&
        typeof payload.model === 'string'
      )
        model = payload.model
      const timestamp = typeof value.timestamp === 'string' ? value.timestamp : undefined
      if (!timestamp || !Number.isFinite(Date.parse(timestamp)) || Date.parse(timestamp) < since)
        return
      if (provider === 'codex') {
        if (value.type !== 'event_msg' || payload.type !== 'token_count') return
        const info = record(payload.info),
          rawTotal = record(info.total_token_usage),
          total = codexTotal(rawTotal),
          usage = codexUsage(record(info.last_token_usage))
        // A request-only event does not establish a new billable request, even
        // before the first baseline. Its paired notification may arrive later.
        if (!total) {
          const unreadableTotal = Object.keys(rawTotal).length > 0
          if (usage || unreadableTotal)
            gaps.wait(
              {
                at: timestamp,
                reason: unreadableTotal ? 'invalid-counters' : 'missing-total',
                model,
                usage,
              },
              lastTotalAt,
              session,
            )
          return
        }
        const previousTotal = lastTotal,
          acceptedUsage = lastUsage
        // A stale snapshot must never move the baseline backwards.
        if (
          total &&
          previousTotal &&
          codexCounters.some((key) => {
            const previous = previousTotal[key],
              current = total[key]
            return previous !== undefined && current !== undefined && current < previous
          })
        )
          return
        const duplicate =
          !!total &&
          !!previousTotal &&
          codexCounters.every((key) => total[key] === previousTotal[key])
        const corrected = duplicate && !lastRowId && !!usage && gaps.corrected(total, usage)
        if (duplicate && !lastRowId && !corrected) return
        const baselineAt = lastTotalAt
        const mismatched = () => {
          gaps.mismatch({
            at: timestamp,
            baselineAt,
            sessionId: session,
            model,
            total,
            previous: previousTotal,
          })
          invalidTotalAt = Math.min(invalidTotalAt ?? Infinity, Date.parse(timestamp))
        }
        if (!duplicate) {
          lastTotal = total
          lastTotalAt = timestamp
          lastRowId = undefined
        }
        if (!usage) {
          // Codex can repeat a cumulative snapshot with zero request counters and a
          // context-size total. It contains no new billable usage; keep the accepted row.
          if (!duplicate) mismatched()
          return
        }
        if (
          duplicate &&
          !corrected &&
          (!acceptedUsage || codexCounters.some((key) => usage[key] !== acceptedUsage[key]))
        )
          return
        const contained = duplicate ? [] : gaps.explain(total, previousTotal, usage)
        if (
          !contained?.length &&
          !duplicate &&
          codexCounters.some((key) => {
            const current = total[key],
              previous = previousTotal?.[key]
            if (current === undefined) return false
            return previous === undefined ? current < usage[key] : current - previous !== usage[key]
          })
        ) {
          mismatched()
          return
        }
        // An inherited total can contain anything, so it cannot confirm the waiting requests.
        if (!contained) gaps.close(session)
        if (!total || codexCounters.some((key) => total[key] === undefined))
          issues.set(
            'codex: CLI history has partial token counters; reconciliation is limited.',
            Date.parse(timestamp),
          )
        for (const [index, request] of (contained ?? []).entries()) {
          const row = codexRecord(session, request.model, request.usage, request.at, [
            'explained',
            index,
          ])
          rows.set(row.turn.id, row)
        }
        const row = codexRecord(session, model, usage, timestamp, [total])
        const id = row.turn.id
        if (duplicate && lastRowId) {
          const copies = duplicates.get(lastRowId) ?? []
          // Exact retransmissions need no additional retained state.
          if (
            row.turn.id !== rows.get(lastRowId)?.turn.id &&
            row.turn.id !== copies.at(-1)?.turn.id
          )
            copies.push(row)
          if (copies.length) duplicates.set(lastRowId, copies)
        } else {
          rows.set(id, row)
          lastRowId = id
          lastUsage = usage
        }
      } else {
        if (value.type !== 'assistant') return
        const message = record(value.message),
          usage = record(message.usage)
        if (
          typeof message.id !== 'string' ||
          typeof usage.input_tokens !== 'number' ||
          typeof usage.output_tokens !== 'number'
        )
          return
        const id = JSON.stringify([message.id, value.requestId ?? ''])
        if (typeof value.sessionId === 'string') session = value.sessionId
        const input = count(usage.input_tokens),
          output = count(usage.output_tokens),
          cacheRead = count(usage.cache_read_input_tokens),
          cacheWrite = count(usage.cache_creation_input_tokens)
        rows.set(id, {
          taskId: `cli:claude:${session}`,
          title: 'Claude CLI',
          sessionId: session,
          origin: 'cli',
          turn: {
            id,
            assistantId: message.id,
            agentId: 'cli:claude',
            provider,
            model: typeof message.model === 'string' ? message.model : '',
            startedAt: timestamp,
            finishedAt: timestamp,
            status: 'completed',
            tokens: input + output + cacheRead + cacheWrite,
            tokenUsage: { input, output, cacheRead, cacheWrite },
          },
        })
      }
    },
    // A malformed cumulative baseline can suppress later valid copies. Once it
    // expires, rebuild this unusual file so those copies become eligible again.
    requiresRescan: (cutoff: number) => invalidTotalAt !== undefined && invalidTotalAt < cutoff,
    advance(cutoff: number) {
      since = cutoff
      gaps.advance(cutoff)
      for (const [id, row] of rows) {
        const copies = (duplicates.get(id) ?? []).filter(
          (copy) => Date.parse(copy.turn.startedAt) >= since,
        )
        if (Date.parse(row.turn.startedAt) < since) {
          const replacement = copies.shift()
          if (replacement) rows.set(id, replacement)
          else rows.delete(id)
        }
        if (copies.length) duplicates.set(id, copies)
        else duplicates.delete(id)
      }
      if (lastRowId && rows.has(lastRowId)) lastTotalAt = rows.get(lastRowId)!.turn.startedAt
      if (lastTotalAt && Date.parse(lastTotalAt) < since) {
        lastTotal = undefined
        lastUsage = undefined
        lastRowId = undefined
      }
    },
    preview(line: unknown): {
      records: UsageRecord[]
      notices: string[]
      gaps: CodexUsageGap[]
    } {
      const preview = createTranscriptUsage(provider, fallbackSession, since, {
        session,
        model,
        lastTotal,
        lastUsage,
        lastTotalAt,
        gaps: gaps.copy(),
      })
      preview.accept(line)
      return { records: preview.records(), notices: preview.notices(), gaps: preview.gaps() }
    },
    retainedBytes: (limit: number) => {
      let bytes = retainedSize(gaps.list(session))
      for (const row of rows.values()) {
        bytes += retainedSize(row)
        if (bytes > limit) return bytes
      }
      for (const copies of duplicates.values())
        for (const row of copies) {
          bytes += retainedSize(row)
          if (bytes > limit) return bytes
        }
      return bytes
    },
    records: (): UsageRecord[] => [...rows.values()],
    gaps: () => gaps.list(session),
    notices,
  }
}
export function transcriptUsage(
  provider: 'codex' | 'claude' | 'copilot',
  lines: readonly unknown[],
  fallbackSession: string,
): UsageRecord[] {
  const parser = createTranscriptUsage(provider, fallbackSession)
  for (const line of lines) parser.accept(line)
  return parser.records()
}
async function* files(directory: string, compressed: boolean): AsyncGenerator<string> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue
    const path = join(directory, entry.name)
    if (entry.isDirectory()) yield* files(path, compressed)
    else if (
      entry.isFile() &&
      (entry.name.endsWith('.jsonl') || (compressed && entry.name.endsWith('.jsonl.zst')))
    )
      yield path
  }
}
type TranscriptScan = {
  provider: 'codex' | 'claude' | 'copilot'
  device: number
  inode: number
  size: number
  mtime: number
  ctime: number
  prefix: Buffer
  suffix: Buffer
  parser: ReturnType<typeof createTranscriptUsage>
  trailing: Buffer[]
  trailingBytes: number
  droppingLine: boolean
  oversized: boolean
  retainedBytes: number
  incomplete: boolean
}
async function sample(file: FileHandle, position: number, length: number) {
  const buffer = Buffer.alloc(length)
  const { bytesRead } = await file.read(buffer, 0, length, position)
  if (bytesRead !== length) throw new Error('Transcript changed during scan')
  return buffer
}
function acceptText(scan: TranscriptScan, text: string) {
  if (scan.provider === 'codex' && !/"(?:session_meta|turn_context|token_count)"/.test(text)) return
  if (scan.provider === 'claude' && !/"type"\s*:\s*"assistant"/.test(text)) return
  try {
    const value: unknown = JSON.parse(text)
    scan.parser.accept(value)
  } catch {
    scan.incomplete = true
  }
}
/** Recognize only the canonical Codex envelope, before any unbounded message content.
 * Unknown layouts and usage-bearing events still report the size limit. */
function irrelevantCodexRow(prefix: string) {
  const envelope =
    /^\s*\{\s*(?:"timestamp"\s*:\s*"(?:[^"\\]|\\.)*"\s*,\s*)?(?:"ordinal"\s*:\s*\d+\s*,\s*)?"type"\s*:\s*"(response_item|event_msg|compacted)"\s*,\s*"payload"\s*:\s*/.exec(
      prefix,
    )
  if (!envelope) return false
  if (envelope[1] === 'response_item' || envelope[1] === 'compacted') return true
  return /^\{\s*"type"\s*:\s*"(?:item_completed|agent_message|agent_reasoning|user_message)"\s*[,}]/.test(
    prefix.slice(envelope[0].length),
  )
}
function appendLine(scan: TranscriptScan, chunk: Buffer, limit: number) {
  if (scan.droppingLine) return
  if (scan.trailingBytes + chunk.length > limit) {
    // Inspect a bounded header, never parse or retain the oversized message body.
    const irrelevant =
      scan.provider === 'codex' &&
      irrelevantCodexRow(
        Buffer.concat(
          [...scan.trailing, chunk],
          Math.min(scan.trailingBytes + chunk.length, 4096),
        ).toString('utf8'),
      )
    scan.trailing = []
    scan.trailingBytes = 0
    scan.droppingLine = true
    if (!irrelevant) scan.oversized = true
    return
  }
  if (chunk.length) {
    // Own just these bytes; a small tail must not retain the entire stream chunk.
    scan.trailing.push(Buffer.from(chunk))
    scan.trailingBytes += chunk.length
  }
}
// Node's zstd stream currently accepts truncated frames. Check framing incrementally
// so an unfinished archive cannot silently become a successful cached scan.
async function* completeZstdFrames(input: AsyncIterable<unknown>) {
  let stage: 'magic' | 'descriptor' | 'block' | 'skipSize' = 'magic'
  let pending = Buffer.alloc(0),
    skip = 0,
    checksum = false,
    frames = 0
  for await (const chunk of input) {
    if (!Buffer.isBuffer(chunk)) throw new Error('Unexpected archive encoding')
    let at = 0
    while (at < chunk.length) {
      if (skip) {
        const length = Math.min(skip, chunk.length - at)
        skip -= length
        at += length
        continue
      }
      const needed = stage === 'descriptor' ? 1 : stage === 'block' ? 3 : 4
      const length = Math.min(needed - pending.length, chunk.length - at)
      pending = Buffer.concat([pending, chunk.subarray(at, at + length)])
      at += length
      if (pending.length < needed) continue
      if (stage === 'magic') {
        const magic = pending.readUInt32LE()
        if (magic === 0xfd2fb528) stage = 'descriptor'
        else if ((magic & 0xfffffff0) === 0x184d2a50) stage = 'skipSize'
        else throw new Error('Invalid zstd frame')
      } else if (stage === 'skipSize') {
        skip = pending.readUInt32LE()
        stage = 'magic'
        frames++
      } else if (stage === 'descriptor') {
        const descriptor = pending[0]
        const single = !!(descriptor & 32)
        checksum = !!(descriptor & 4)
        skip =
          (single ? 0 : 1) +
          [0, 1, 2, 4][descriptor & 3] +
          [single ? 1 : 0, 2, 4, 8][descriptor >>> 6]
        stage = 'block'
      } else {
        const header = pending.readUIntLE(0, 3)
        const kind = (header >>> 1) & 3
        if (kind === 3) throw new Error('Invalid zstd block')
        const last = !!(header & 1)
        skip = kind === 1 ? 1 : header >>> 3
        if (last) {
          skip += checksum ? 4 : 0
          stage = 'magic'
          frames++
        }
      }
      pending = Buffer.alloc(0)
    }
    yield chunk
  }
  if (skip || pending.length || stage !== 'magic' || !frames)
    throw new Error('Incomplete zstd frame')
}
async function appendTranscript(
  file: FileHandle,
  scan: TranscriptScan,
  size: number,
  lineBytes: number,
  compressed: boolean,
) {
  if (compressed && !size) throw new Error('Incomplete zstd frame')
  if (size <= scan.size) return
  let scanned = 0
  let bytes = scan.size
  // Read only this snapshot's bytes; concurrent appends are picked up next time.
  const stream = createReadStream('', {
    fd: file.fd,
    autoClose: false,
    start: scan.size,
    end: size - 1,
  })
  const consume = async (input: AsyncIterable<unknown>) => {
    for await (const chunk of input) {
      if (!Buffer.isBuffer(chunk)) throw new Error('Unexpected transcript stream encoding')
      bytes += chunk.length
      let start = 0
      for (let i = 0; i < chunk.length; i++) {
        if (chunk[i] !== 10 && chunk[i] !== 13) continue
        appendLine(scan, chunk.subarray(start, i), lineBytes)
        if (!scan.droppingLine) acceptText(scan, Buffer.concat(scan.trailing).toString('utf8'))
        scan.trailing = []
        scan.trailingBytes = 0
        scan.droppingLine = false
        start = i + 1
        if (++scanned % 256 === 0) await setImmediate()
      }
      if (start < chunk.length) appendLine(scan, chunk.subarray(start), lineBytes)
    }
  }
  if (compressed) await pipeline(stream, completeZstdFrames, createZstdDecompress(), consume)
  else await consume(stream)
  if ((compressed ? stream.bytesRead : bytes) !== size)
    throw new Error('Transcript changed during scan')
  scan.size = size
}
/** Cached per-file scans run only on the explicit usage path, never during chat streaming. */
type TranscriptLimits = {
  lineBytes: number
  cacheBytes: number
  files: number
  resultBytes: number
  idleMs: number
}
/** `record` only prices the estimate. It is never saved or counted. */
export type ProvisionalTranscriptUsage = {
  usage: ProvisionalUsage
  record?: UsageRecord
}
type TranscriptUsageResult = {
  records: UsageRecord[]
  provisional: ProvisionalTranscriptUsage[]
  notices: string[]
  transcriptNoticeSources?: Record<string, string[]>
}

export class UsageTranscripts {
  private readonly antigravity: AntigravityUsageCache
  constructor(
    private readonly limits: TranscriptLimits = {
      lineBytes: 4 * 1024 * 1024,
      cacheBytes: 32 * 1024 * 1024,
      files: 128,
      resultBytes: 8 * 1024 * 1024,
      idleMs: 300_000,
    },
  ) {
    this.antigravity = new AntigravityUsageCache(
      Math.min(8 * 1024 * 1024, limits.cacheBytes),
      limits.files,
    )
  }
  private expiry?: ReturnType<typeof setTimeout>
  private lastRead = 0
  private expire() {
    this.cache.clear()
    this.antigravity.prune(new Set())
    this.completed = undefined
  }
  private scheduleExpiry() {
    if (!this.cache.size && !this.antigravity.size && !this.completed) return
    this.expiry = setTimeout(() => {
      this.expiry = undefined
      this.expire()
    }, this.limits.idleMs)
    this.expiry.unref()
  }
  private retain(path: string, scan: TranscriptScan) {
    const resident = this.cache.delete(path)
    scan.retainedBytes =
      scan.parser.retainedBytes(this.limits.cacheBytes) + scan.trailingBytes + 1024
    if (scan.retainedBytes > this.limits.cacheBytes) return
    let bytes = scan.retainedBytes
    for (const entry of this.cache.values()) bytes += entry.retainedBytes
    // A sequential full-directory walk must not evict every resident just before reusing it
    // on the next refresh. Admit new files only into spare space; grown residents may evict.
    if (!resident && (this.cache.size >= this.limits.files || bytes > this.limits.cacheBytes))
      return
    this.cache.set(path, scan)
    for (const [key, entry] of this.cache) {
      if (this.cache.size <= this.limits.files && bytes <= this.limits.cacheBytes) break
      this.cache.delete(key)
      bytes -= entry.retainedBytes
    }
  }
  private readonly sourceIdentity = transcriptSourceIdentity()
  private readonly cache = new Map<string, TranscriptScan>()
  private pending?: Promise<TranscriptUsageResult>
  private pendingKey?: string
  private completed?: {
    at: number
    key: string
    result: TranscriptUsageResult
  }
  async read(
    agents: readonly Agent[],
    knownSessions: ReadonlySet<string>,
    force = false,
  ): Promise<TranscriptUsageResult> {
    const directories = new Map<
      string,
      'codex' | 'claude' | 'copilot' | 'opencode' | 'antigravity'
    >()
    for (const agent of agents) {
      if (agent.provider === 'acp') {
        const launch = { command: agent.endpoint, args: agent.args ?? [], env: agent.env ?? {} }
        if (acpPermissionProvider(launch, agent) === 'antigravity') {
          for (const appDir of antigravityAppDataDirs(launch)) {
            const directory = join(appDir, 'conversations')
            directories.set(`antigravity:${directory}`, 'antigravity')
          }
        }
        continue
      }
      if (
        agent.provider !== 'codex' &&
        agent.provider !== 'claude' &&
        agent.provider !== 'copilot' &&
        agent.provider !== 'opencode'
      )
        continue
      if (agent.provider === 'opencode' && /^https?:\/\//.test(agent.endpoint)) continue
      const env = processEnvironment(agent.env),
        home = env.HOME || homedir()
      const configured =
        agent.provider === 'copilot'
          ? env.COPILOT_HOME || join(home, '.copilot')
          : agent.provider === 'opencode'
            ? env.OPENCODE_DATA_DIR ||
              join(env.XDG_DATA_HOME || join(home, '.local', 'share'), 'opencode')
            : agent.provider === 'codex'
              ? env.CODEX_HOME || join(home, '.codex')
              : env.CLAUDE_CONFIG_DIR || join(home, '.claude')
      const base = configured.startsWith('~/')
        ? join(home, configured.slice(2))
        : resolve(configured)
      const directory =
        agent.provider === 'opencode'
          ? base
          : join(
              base,
              agent.provider === 'copilot'
                ? 'session-state'
                : agent.provider === 'codex'
                  ? 'sessions'
                  : 'projects',
            )
      directories.set(`${agent.provider}:${directory}`, agent.provider)
    }
    const key = JSON.stringify([...directories.keys(), ...[...knownSessions].sort()])
    if (this.pending) {
      if (this.pendingKey === key) return this.pending
      await this.pending
      return this.read(agents, knownSessions, force)
    }
    clearTimeout(this.expiry)
    if (Date.now() - this.lastRead >= this.limits.idleMs) this.expire()
    this.lastRead = Date.now()
    if (!force && this.completed?.key === key && Date.now() - this.completed.at < 300000) {
      this.scheduleExpiry()
      return this.completed.result
    }
    this.completed = undefined
    this.pendingKey = key
    this.pending = (async () => {
      const records = new Map<string, UsageRecord>(),
        noticeSources = new Map<string, Set<string | undefined>>(),
        seen = new Set<string>(),
        scannedFiles = new Set<string>(),
        provisional: ProvisionalTranscriptUsage[] = []
      const since = Date.now() - 90 * 86400000
      for (const [source, provider] of directories) {
        const directory = source.slice(provider.length + 1)
        const notices: string[] = []
        const gaps: CodexUsageGap[] = []
        let canonical: string | undefined
        try {
          canonical = await realpath(directory)
          const key = `${provider}:${canonical}`
          if (seen.has(key)) continue
          seen.add(key)
          if (provider === 'antigravity') {
            const result = await readAntigravityUsage(
              canonical,
              since,
              knownSessions,
              this.antigravity,
              scannedFiles,
            )
            notices.push(...result.notices)
            for (const row of result.records) records.set(`antigravity:${row.turn.id}`, row)
            continue
          }
          if (provider === 'opencode') {
            const result = await readOpenCodeUsage(canonical, Date.now() - 90 * 86400000)
            notices.push(...result.notices)
            for (const row of result.records)
              if (!row.sessionId || !knownSessions.has(`opencode:${row.sessionId}`))
                records.set(`opencode:${row.turn.id}`, row)
            continue
          }
          for await (const path of files(canonical, provider === 'codex')) {
            scannedFiles.add(path)
            try {
              const file = await open(path, 'r')
              let rows: UsageRecord[]
              try {
                const info = await file.stat()
                const compressed = path.endsWith('.jsonl.zst')
                let scan = this.cache.get(path)
                if (
                  scan &&
                  (scan.parser.requiresRescan(since) ||
                    (compressed &&
                      (info.size !== scan.size ||
                        info.mtimeMs !== scan.mtime ||
                        info.ctimeMs !== scan.ctime)) ||
                    scan.provider !== provider ||
                    scan.device !== info.dev ||
                    scan.inode !== info.ino ||
                    info.size < scan.size ||
                    (info.size === scan.size &&
                      (info.mtimeMs !== scan.mtime || info.ctimeMs !== scan.ctime)))
                )
                  scan = undefined
                // Provider histories are append-only. These bounded anchors also
                // catch ordinary truncate/regrow operations between refreshes.
                if (scan && info.size > scan.size) {
                  const prefix = await sample(file, 0, scan.prefix.length)
                  const suffix = await sample(
                    file,
                    scan.size - scan.suffix.length,
                    scan.suffix.length,
                  )
                  if (!prefix.equals(scan.prefix) || !suffix.equals(scan.suffix)) scan = undefined
                }
                scan ??= {
                  provider,
                  device: info.dev,
                  inode: info.ino,
                  size: 0,
                  mtime: info.mtimeMs,
                  ctime: info.ctimeMs,
                  prefix: Buffer.alloc(0),
                  suffix: Buffer.alloc(0),
                  parser: createTranscriptUsage(
                    provider,
                    compressed ? path.slice(0, -4) : path,
                    since,
                  ),
                  trailing: [],
                  trailingBytes: 0,
                  droppingLine: false,
                  oversized: false,
                  retainedBytes: 0,
                  incomplete: false,
                }
                scan.parser.advance(since)
                const changed = scan.size !== info.size || !scan.prefix.length
                await appendTranscript(file, scan, info.size, this.limits.lineBytes, compressed)
                if (changed) {
                  scan.prefix = await sample(file, 0, Math.min(info.size, 256))
                  scan.suffix = await sample(
                    file,
                    Math.max(0, info.size - 256),
                    Math.min(info.size, 256),
                  )
                }
                if (compressed) {
                  const current = await file.stat()
                  if (
                    current.size !== info.size ||
                    current.mtimeMs !== info.mtimeMs ||
                    current.ctimeMs !== info.ctimeMs
                  )
                    throw new Error('Transcript changed during scan')
                }
                scan.mtime = info.mtimeMs
                scan.ctime = info.ctimeMs
                rows = scan.parser.records()
                let fileGaps = scan.parser.gaps()
                // Preserve valid unterminated final records without committing parser state:
                // a writer can still extend that line, including a UTF-8 code point.
                if (scan.trailing.length) {
                  let value: unknown
                  try {
                    value = JSON.parse(Buffer.concat(scan.trailing).toString('utf8'))
                  } catch {
                    if (compressed) scan.incomplete = true
                    // A partial final line belongs to the next refresh.
                  }
                  if (value !== undefined) {
                    const preview = scan.parser.preview(value)
                    const ids = new Set(preview.records.map((row) => row.turn.id))
                    rows = rows.filter((row) => !ids.has(row.turn.id)).concat(preview.records)
                    notices.push(...preview.notices)
                    fileGaps = preview.gaps
                  }
                }
                notices.push(...scan.parser.notices())
                // Dovo counts its own sessions itself, so a gap in their transcript hides nothing.
                const external = fileGaps.filter(
                  (gap) => !knownSessions.has(`${provider}:${gap.sessionId}`),
                )
                gaps.push(...external)
                notices.push(...external.map((gap) => gapNotices[gap.reason]))
                if (scan.incomplete)
                  notices.push(`${provider}: skipped an incomplete transcript row.`)
                if (scan.oversized)
                  notices.push(
                    `${provider}: skipped a transcript row exceeding ${this.limits.lineBytes} bytes; usage may be incomplete.`,
                  )
                this.retain(path, scan)
              } finally {
                await file.close()
              }
              for (const row of rows) {
                if (row.sessionId && knownSessions.has(`${provider}:${row.sessionId}`)) continue
                records.set(`${provider}:${row.turn.id}`, row)
              }
            } catch {
              this.cache.delete(path)
              notices.push(`${provider}: a transcript could not be read.`)
            }
          }
        } catch (cause) {
          if (!(cause instanceof Error && 'code' in cause && cause.code === 'ENOENT'))
            notices.push(`${provider}: CLI history could not be read.`)
        } finally {
          if (notices.length) {
            const source = canonical ? await this.sourceIdentity(provider, canonical) : undefined
            provisional.push(...gaps.map((gap) => provisionalUsage(gap, source)))
            for (const notice of notices) {
              const sources = noticeSources.get(notice) ?? new Set<string | undefined>()
              sources.add(source)
              noticeSources.set(notice, sources)
            }
          }
        }
      }
      this.antigravity.prune(scannedFiles)
      for (const path of this.cache.keys()) if (!scannedFiles.has(path)) this.cache.delete(path)
      const shared = Object.fromEntries(
        [...noticeSources].flatMap(([notice, sources]) =>
          sources.has(undefined)
            ? []
            : [[notice, [...sources].filter((source): source is string => source !== undefined)]],
        ),
      )
      return {
        records: [...records.values()],
        provisional,
        notices: [...noticeSources.keys()],
        ...(Object.keys(shared).length ? { transcriptNoticeSources: shared } : {}),
      }
    })()
    try {
      const result = await this.pending
      let resultBytes = retainedSize([
        result.notices,
        result.transcriptNoticeSources,
        result.provisional,
      ])
      for (const row of result.records) {
        resultBytes += retainedSize(row)
        if (resultBytes > this.limits.resultBytes) break
      }
      if (resultBytes <= this.limits.resultBytes) this.completed = { at: Date.now(), key, result }
      return result
    } finally {
      this.pending = undefined
      this.pendingKey = undefined
      this.scheduleExpiry()
    }
  }
}
