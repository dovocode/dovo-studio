import type { Stats } from 'node:fs'
import { lstat, open, readdir, readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'

const SCAN_BATCH_SIZE = 64
const TRANSCRIPT_TAIL_BYTES = 65_536
const MAX_TRANSCRIPT_RECORD_BYTES = 16_777_216
/** A file changed this recently can change again without moving its timestamps. */
const SETTLED_FILE_AGE_MS = 100
const FINISHED_TASK_ID = /Task id "([^"]+)" (?:finished|exited|killed|failed|completed|stopped)/i

/** `incomplete` means the files changed or could not be read in full, so nothing is established. */
export type AntigravityScanResult = 'clear' | 'pending' | 'incomplete'
export type AntigravityTranscriptStatus = 'missing' | 'completed' | 'pending' | 'incomplete'

type InboxMessage = {
  readonly id?: string
  readonly lowPriority: boolean
  readonly sender?: string
  readonly finishedTaskId?: string
}
type WorkerDescriptor = { readonly alive: boolean; readonly conversationId?: string }
type Parsed<T> = { readonly value: T } | 'invalid'
type RecordOutcome = Exclude<AntigravityScanResult, 'clear'> | undefined
type OwnedFile = { readonly name: string; readonly path: string; readonly info: Stats }

const owned = (file: Stats) => !process.getuid || process.getuid() === file.uid
const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined)

async function optionalStat(path: string) {
  try {
    return await lstat(path)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
    throw error
  }
}

const fileVersion = (info: Stats | undefined) =>
  info ? `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}` : 'missing'

async function ownedDirectory(path: string) {
  const info = await optionalStat(path)
  return Boolean(info?.isDirectory() && owned(info) && (await realpath(path)) === path)
}

async function ownedFile(directory: string, name: string): Promise<OwnedFile | undefined> {
  const path = join(directory, name)
  const info = await optionalStat(path)
  if (!info?.isFile() || info.nlink !== 1 || !owned(info)) return undefined
  return (await realpath(path)) === path ? { name, path, info } : undefined
}

function parseInboxMessage(record: Record<string, unknown>): InboxMessage {
  return {
    id: text(record.id),
    lowPriority: record.priority === 'MESSAGE_PRIORITY_LOW',
    sender: text(record.sender),
    finishedTaskId: FINISHED_TASK_ID.exec(text(record.content) ?? '')?.[1],
  }
}

function parseWorkerDescriptor(record: Record<string, unknown>): WorkerDescriptor {
  return {
    alive: record.state === 'SUBAGENT_STATE_ALIVE' || record.status === 'running',
    conversationId: text(record.conversationId),
  }
}

/** Keeps the parsed form of unchanged files, and drops files that left the directory. */
class ParsedFileCache<T> {
  private entries = new Map<string, { readonly version: string; readonly parsed: Parsed<T> }>()

  constructor(private readonly parse: (record: Record<string, unknown>) => T) {}

  async read(file: OwnedFile, signal: AbortSignal | undefined): Promise<Parsed<T>> {
    const version = fileVersion(file.info)
    const cached = this.entries.get(file.name)
    if (cached?.version === version) return cached.parsed
    const source = await readFile(file.path, { encoding: 'utf8', signal })
    const parsed = this.parseSource(source)
    if (Date.now() - file.info.ctimeMs > SETTLED_FILE_AGE_MS)
      this.entries.set(file.name, { version, parsed })
    else this.entries.delete(file.name)
    return parsed
  }

  retain(names: readonly string[]) {
    const present = new Set(names)
    for (const name of this.entries.keys()) if (!present.has(name)) this.entries.delete(name)
  }

  private parseSource(source: string): Parsed<T> {
    try {
      const record: unknown = JSON.parse(source)
      return record && typeof record === 'object'
        ? { value: this.parse(record as Record<string, unknown>) }
        : 'invalid'
    } catch {
      return 'invalid'
    }
  }
}

/** Visits every owned record. Yields between batches so Stop and approvals are handled first. */
async function eachOwnedRecord(
  directory: string,
  names: readonly string[],
  signal: AbortSignal | undefined,
  visit: (file: OwnedFile) => Promise<RecordOutcome>,
): Promise<RecordOutcome> {
  let incomplete = false
  for (let start = 0; start < names.length; start += SCAN_BATCH_SIZE) {
    if (start > 0) await new Promise<void>((resolve) => setImmediate(resolve))
    signal?.throwIfAborted()
    const outcomes = await Promise.all(
      names.slice(start, start + SCAN_BATCH_SIZE).map(async (name) => {
        const file = await ownedFile(directory, name)
        return file && visit(file)
      }),
    )
    if (outcomes.includes('pending')) return 'pending'
    incomplete ||= outcomes.includes('incomplete')
  }
  return incomplete ? 'incomplete' : undefined
}

const recordNames = async (directory: string) =>
  (await readdir(directory)).filter((name) => name.endsWith('.json') && name !== 'read.json')

async function readMessageReceipts(
  directory: string,
): Promise<Record<string, unknown> | 'invalid'> {
  const path = join(directory, 'read.json')
  if (!(await optionalStat(path))) return {}
  const file = await ownedFile(directory, 'read.json')
  if (!file) return 'invalid'
  try {
    const receipts: unknown = JSON.parse(await readFile(path, 'utf8'))
    return receipts && typeof receipts === 'object' && !Array.isArray(receipts)
      ? (receipts as Record<string, unknown>)
      : {}
  } catch {
    return 'invalid'
  }
}

/** Looks for unread messages, background tasks and workers that can still wake one session. */
export function createAntigravityBrainScanner(
  sessionDirectory: string,
  processStartedAtMs: number,
) {
  const systemDirectory = join(sessionDirectory, '.system_generated')
  const messagesDirectory = join(systemDirectory, 'messages')
  const undeliveredDirectory = join(messagesDirectory, 'undelivered')
  const workersDirectory = join(systemDirectory, 'subagents')
  const messages = new ParsedFileCache(parseInboxMessage)
  const workers = new ParsedFileCache(parseWorkerDescriptor)

  const directoryVersions = async () =>
    (
      await Promise.all(
        [
          messagesDirectory,
          undeliveredDirectory,
          join(messagesDirectory, 'read.json'),
          workersDirectory,
        ].map(async (path) => fileVersion(await optionalStat(path))),
      )
    ).join('|')

  return async (context: {
    readonly backgroundTaskIds?: ReadonlySet<string>
    readonly signal?: AbortSignal
  }): Promise<AntigravityScanResult> => {
    const { backgroundTaskIds, signal } = context
    const before = await directoryVersions()
    const finishedTaskIds = new Set<string>()
    const latestMessageMs = new Map<string, number>()

    if (await ownedDirectory(messagesDirectory)) {
      if (
        (await ownedDirectory(undeliveredDirectory)) &&
        (await readdir(undeliveredDirectory)).some((name) => name.endsWith('.json'))
      )
        return 'pending'
      const receipts = await readMessageReceipts(messagesDirectory)
      if (receipts === 'invalid') return 'pending'
      const names = await recordNames(messagesDirectory)
      messages.retain(names)
      const unread = await eachOwnedRecord(messagesDirectory, names, signal, async (file) => {
        const fileId = file.name.slice(0, -'.json'.length)
        const fileRead = receipts[fileId] === true
        if (fileRead && !backgroundTaskIds?.size && file.info.mtimeMs < processStartedAtMs) return
        const message = await messages.read(file, signal)
        if (message === 'invalid') return fileRead ? undefined : 'pending'
        const { id = fileId, lowPriority, sender, finishedTaskId } = message.value
        if (!fileRead && receipts[id] !== true && !lowPriority) return 'pending'
        if (sender)
          latestMessageMs.set(sender, Math.max(latestMessageMs.get(sender) ?? 0, file.info.mtimeMs))
        if (finishedTaskId) finishedTaskIds.add(finishedTaskId)
      })
      if (unread) return unread
    }

    for (const taskId of backgroundTaskIds ?? []) if (!finishedTaskIds.has(taskId)) return 'pending'

    if (await ownedDirectory(workersDirectory)) {
      const names = await recordNames(workersDirectory)
      workers.retain(names)
      const working = await eachOwnedRecord(workersDirectory, names, signal, async (file) => {
        if (file.info.mtimeMs < processStartedAtMs) return
        const worker = await workers.read(file, signal)
        if (worker === 'invalid') return 'incomplete'
        if (!worker.value.alive) return
        const id = worker.value.conversationId ?? file.name.slice(0, -'.json'.length)
        return (latestMessageMs.get(id) ?? 0) < file.info.mtimeMs ? 'pending' : undefined
      })
      if (working) return working
    }

    signal?.throwIfAborted()
    return (await directoryVersions()) === before ? 'clear' : 'incomplete'
  }
}

const isBlank = (byte: number) => byte === 10 || byte === 13 || byte === 32 || byte === 9

/** Widens the tail until the last record is whole, whatever its size. */
async function readLastTranscriptRecord(file: OwnedFile, signal: AbortSignal | undefined) {
  const { size } = file.info
  const handle = await open(file.path, 'r')
  try {
    for (let window = TRANSCRIPT_TAIL_BYTES; ; window *= 4) {
      signal?.throwIfAborted()
      const length = Math.min(window, size)
      const tail = Buffer.alloc(length)
      const { bytesRead } = await handle.read(tail, 0, length, size - length)
      if (bytesRead !== length) return 'incomplete'
      let end = length
      while (end > 0 && isBlank(tail[end - 1]!)) end--
      const newline = end > 0 ? tail.lastIndexOf(10, end - 1) : -1
      if (length === size || newline >= 0) return tail.toString('utf8', newline + 1, end)
      if (length >= MAX_TRANSCRIPT_RECORD_BYTES) return 'incomplete'
    }
  } finally {
    await handle.close()
  }
}

export async function readAntigravityTranscriptStatus(
  sessionDirectory: string,
  signal?: AbortSignal,
): Promise<AntigravityTranscriptStatus> {
  const directory = join(sessionDirectory, '.system_generated', 'logs')
  if (!(await optionalStat(join(directory, 'transcript.jsonl')))) return 'missing'
  const file = await ownedFile(directory, 'transcript.jsonl')
  if (!file) return 'pending'
  const record = await readLastTranscriptRecord(file, signal)
  if (record === 'incomplete') return 'incomplete'
  try {
    const step = JSON.parse(record) as { type?: unknown; status?: unknown; tool_calls?: unknown }
    if (step.type !== 'PLANNER_RESPONSE' || step.status !== 'DONE') return 'pending'
    return Array.isArray(step.tool_calls) && step.tool_calls.length > 0 ? 'pending' : 'completed'
  } catch {
    return 'pending'
  }
}
