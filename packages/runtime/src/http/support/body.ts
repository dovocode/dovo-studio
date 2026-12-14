import type { IncomingMessage, ServerResponse } from 'node:http'
import { promisify } from 'node:util'
import { brotliCompress, constants as zlibConstants, gzip, zstdCompress } from 'node:zlib'
import { createHash } from 'node:crypto'
import { HttpError } from '../../errors.js'
const compressGzip = promisify(gzip)
const compressBrotli = promisify(brotliCompress)
const compressZstd = promisify(zstdCompress)
const cachedBodies = new WeakMap<IncomingMessage, { size: number; value: unknown }>()
const observers = new WeakMap<IncomingMessage, (value: unknown) => void>()
// WorkspaceStore replaces changed objects. Weak keys reuse large task fields and workspace
// collections without retaining them. Hash a new collection in one pass: a separate digest
// for every small message made cold history loads slower in the benchmark.
const contentFingerprints = new WeakMap<object, string>()
const taskFingerprints = new WeakMap<object, string>()
const workspaceFingerprints = new WeakMap<object, string>()
const immutableSnapshotValues = new WeakSet<object>()
const immutableJsonStrings = new WeakMap<object, string>()
const quotedSnapshotKeys = new Map<string, string>()

function quotedSnapshotKey(key: string): string {
  let quoted = quotedSnapshotKeys.get(key)
  if (quoted === undefined) {
    quoted = JSON.stringify(key)
    if (quotedSnapshotKeys.size < 1024) quotedSnapshotKeys.set(key, quoted)
  }
  return quoted
}

/**
 * Mark a strictly immutable snapshot field value (e.g. cached defaults or cached Bot store arrays)
 * so `snapshotTag` reuses its serialized JSON string across 50Hz streaming ticks without walking
 * the object graph again, while preserving byte-identical digests for `structuredClone` inputs.
 */
export function markImmutableSnapshotValue<T extends object>(value: T): T {
  immutableSnapshotValues.add(value)
  return value
}

function cachedImmutableJson(value: object): string {
  let serialized = immutableJsonStrings.get(value)
  if (serialized === undefined) {
    serialized = JSON.stringify(value)
    immutableJsonStrings.set(value, serialized)
  }
  return serialized
}
const recentMessagePrefixes: Array<{ messages: readonly unknown[]; prefixDigest: string }> = []
const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('base64url')
function contentFingerprint(value: object) {
  let result = contentFingerprints.get(value)
  if (!result) {
    result = digest(value)
    contentFingerprints.set(value, result)
  }
  return result
}
/**
 * Hash a task's messages array by splitting the immutable prefix `[0..n-2]` from the actively
 * streaming last message `[n-1]`. Cold loads pay 2 SHA-256 passes; 50Hz streaming ticks reuse the
 * cached prefix digest in O(n) pointer checks instead of re-serializing the full conversation.
 */
function messagesFingerprint(messages: readonly unknown[]) {
  if (messages.length < 2) return ['digest', contentFingerprint(messages)]
  const prefixLength = messages.length - 1
  let prefixDigest: string | undefined
  for (let idx = recentMessagePrefixes.length - 1; idx >= 0; idx--) {
    const candidate = recentMessagePrefixes[idx]
    if (candidate.messages.length !== messages.length) continue
    let same = true
    for (let i = 0; i < prefixLength; i++) {
      if (candidate.messages[i] !== messages[i]) {
        same = false
        break
      }
    }
    if (same) {
      prefixDigest = candidate.prefixDigest
      candidate.messages = messages
      break
    }
  }
  if (!prefixDigest) {
    prefixDigest = digest(messages.slice(0, prefixLength))
    recentMessagePrefixes.push({ messages, prefixDigest })
    if (recentMessagePrefixes.length > 16) recentMessagePrefixes.shift()
  }
  const last = messages[prefixLength]
  return [
    'messages-split',
    prefixDigest,
    last !== null && typeof last === 'object' ? contentFingerprint(last) : digest(last),
  ]
}
// Keep scalar and digest domains separate, including user strings that resemble digests.
const member = (value: unknown) =>
  value !== null && typeof value === 'object'
    ? ['digest', contentFingerprint(value)]
    : ['value', value]
const entries = (value: object) => Object.entries(value).filter(([, item]) => item !== undefined)
function taskFingerprint(task: object) {
  let result = taskFingerprints.get(task)
  if (!result) {
    result = digest(
      entries(task).map(([key, value]) => [
        key,
        key === 'messages' && Array.isArray(value) ? messagesFingerprint(value) : member(value),
      ]),
    )
    taskFingerprints.set(task, result)
  }
  return result
}
function workspaceFingerprint(workspace: object) {
  let result = workspaceFingerprints.get(workspace)
  if (!result) {
    result = digest(
      entries(workspace).map(([key, value]) => [
        key,
        key === 'tasks' && Array.isArray(value)
          ? [
              'tasks',
              value.map((task: unknown) =>
                task && typeof task === 'object'
                  ? ['digest', taskFingerprint(task)]
                  : ['value', task],
              ),
            ]
          : member(value),
      ]),
    )
    workspaceFingerprints.set(workspace, result)
  }
  return result
}
export function snapshotTag(data: unknown) {
  if (!data || typeof data !== 'object' || !('workspace' in data)) return undefined
  const record = data as Record<string, unknown>
  const workspace = record.workspace
  if (!workspace || typeof workspace !== 'object') return undefined
  // The smaller runtime state can change independently of the workspace revision.
  // Serialize each non-workspace field deterministically while reusing cached JSON for
  // explicitly marked immutable subtrees (defaults, cached Bot lists) across streaming ticks.
  const hash = createHash('sha256')
    .update('snapshot-digests:')
    .update(workspaceFingerprint(workspace))
    .update('{')
  let first = true
  for (const key of Object.keys(record)) {
    if (key === 'workspace') continue
    const value = record[key]
    if (value === undefined) continue
    let serialized: string | undefined
    if (value === true) serialized = 'true'
    else if (value === false) serialized = 'false'
    else if (value === null) serialized = 'null'
    else if (typeof value === 'number') serialized = Number.isFinite(value) ? String(value) : 'null'
    else if (typeof value === 'object' && immutableSnapshotValues.has(value))
      serialized = cachedImmutableJson(value)
    else serialized = JSON.stringify(value)
    if (serialized === undefined) continue
    if (!first) hash.update(',')
    first = false
    hash.update(quotedSnapshotKey(key))
    hash.update(':')
    hash.update(serialized)
  }
  hash.update('}')
  return `W/"snapshot-${hash.digest('base64url')}"`
}
function matchesTag(header: string | undefined, tag: string) {
  return (header ?? '').split(',').some((value) => {
    const candidate = value.trim()
    return candidate === '*' || candidate.replace(/^W\//, '') === tag.replace(/^W\//, '')
  })
}
export function observeBody(request: IncomingMessage, callback: (value: unknown) => void) {
  observers.set(request, callback)
}
export async function body(request: IncomingMessage, limit = 8 * 1024 * 1024): Promise<unknown> {
  const cached = cachedBodies.get(request)
  if (cached) {
    if (cached.size > limit) throw new HttpError(413, 'Request is too large')
    observers.get(request)?.(cached.value)
    return cached.value
  }
  let size = 0
  const chunks: Buffer[] = []
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > limit) throw new HttpError(413, 'Request is too large')
    chunks.push(buffer)
  }
  let value: unknown
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  } catch {
    throw new HttpError(400, 'Invalid JSON')
  }
  cachedBodies.set(request, { size, value })
  observers.get(request)?.(value)
  return value
}
type ContentEncoding = 'br' | 'zstd' | 'gzip'

function negotiateEncoding(header: string | undefined): ContentEncoding | undefined {
  if (!header) return undefined
  const weights = new Map<string, number>()
  for (const entry of header.split(',')) {
    const [rawEncoding, ...parameters] = entry.trim().toLowerCase().split(';')
    const encoding = rawEncoding?.trim()
    if (!encoding) continue
    const qualityParam = parameters.find((parameter) => parameter.trim().startsWith('q='))
    const quality = qualityParam ? Number(qualityParam.trim().slice(2)) : 1
    if (!Number.isFinite(quality) || quality < 0 || quality > 1) continue
    const existing = weights.get(encoding)
    if (existing === undefined || quality > existing) weights.set(encoding, quality)
  }
  const wildcard = weights.get('*') ?? 0
  // Only emit br or zstd when explicitly advertised by the client; wildcard falls back to gzip.
  const candidates: Array<{ encoding: ContentEncoding; quality: number }> = [
    { encoding: 'br', quality: weights.get('br') ?? 0 },
    { encoding: 'zstd', quality: weights.get('zstd') ?? 0 },
    { encoding: 'gzip', quality: weights.has('gzip') ? (weights.get('gzip') ?? 0) : wildcard },
  ]
  let best: { encoding: ContentEncoding; quality: number } | undefined
  for (const candidate of candidates) {
    if (candidate.quality <= 0) continue
    if (!best || candidate.quality > best.quality) best = candidate
  }
  return best?.encoding
}

async function compressPayload(plain: Buffer, encoding: ContentEncoding): Promise<Buffer> {
  if (encoding === 'br')
    return compressBrotli(plain, {
      params: {
        [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_TEXT,
        [zlibConstants.BROTLI_PARAM_QUALITY]: 4,
        [zlibConstants.BROTLI_PARAM_SIZE_HINT]: plain.length,
      },
    })
  if (encoding === 'zstd')
    return compressZstd(plain, {
      params: { [zlibConstants.ZSTD_c_compressionLevel]: 3 },
    })
  return compressGzip(plain, { level: 4 })
}

export async function json(
  request: IncomingMessage,
  response: ServerResponse,
  status: number,
  data: unknown,
) {
  const tag =
    status === 200 &&
    request.method === 'GET' &&
    new URL(request.url ?? '/', 'http://runtime.local').pathname === '/api/snapshot'
      ? snapshotTag(data)
      : undefined
  const securityHeaders = {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'x-frame-options': 'DENY',
  }
  if (tag && matchesTag(request.headers['if-none-match'], tag)) {
    response.writeHead(304, {
      ...securityHeaders,
      etag: tag,
      'cache-control': 'no-store',
      vary: 'Accept-Encoding',
    })
    response.end()
    return
  }
  const plain = Buffer.from(JSON.stringify(data))
  // Native fetch and browsers decode br, zstd, and gzip automatically. Compressing above
  // 256 bytes shrinks routine snapshots, histories, diffs, and small API reads on VPN/cellular.
  const negotiated =
    plain.length >= 256 ? negotiateEncoding(request.headers['accept-encoding']) : undefined
  const compressed = negotiated ? await compressPayload(plain, negotiated) : undefined
  const useCompressed = !!compressed && compressed.length < plain.length
  const payload = useCompressed ? compressed : plain
  response.writeHead(status, {
    ...securityHeaders,
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    vary: 'Accept-Encoding',
    'content-length': payload.length,
    ...(tag
      ? {
          etag: tag,
        }
      : {}),
    ...(useCompressed && negotiated
      ? {
          'content-encoding': negotiated,
        }
      : {}),
  })
  response.end(payload)
}
