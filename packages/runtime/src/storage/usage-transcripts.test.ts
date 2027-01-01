import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import {
  appendFile,
  mkdtemp,
  mkdir,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
  utimes,
} from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Agent } from '@dovo/protocol'
import { transcriptUsage, UsageTranscripts } from './usage-transcripts.js'
import { openCodeUsage } from './usage-opencode.js'
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>()
  return { ...fs, createReadStream: vi.fn<typeof fs.createReadStream>(fs.createReadStream) }
})
const FIXED_NOW_MS = Date.parse('2026-10-01T00:00:00.000Z')
const FIXED_NOW_ISO = '2026-10-01T00:00:00.000Z'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(FIXED_NOW_MS)
})
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

it('evicts deleted transcripts, removed sources and aged rows from retained scans', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-transcript-retention-'))
  const configured = join(directory, 'config')
  const source = join(configured, 'projects')
  const path = join(source, 'session.jsonl')
  try {
    await mkdir(join(directory, 'projects'))
    await symlink(directory, configured, process.platform === 'win32' ? 'junction' : 'dir')
    const timestamp = new Date(FIXED_NOW_MS - 89 * 86400000).toISOString()
    await writeFile(
      path,
      JSON.stringify({
        type: 'assistant',
        sessionId: 'session',
        timestamp,
        message: { id: 'message', model: 'claude', usage: { input_tokens: 10, output_tokens: 5 } },
      }) + '\n',
    )
    const canonicalPath = await realpath(path)
    const agent: Agent = {
      id: 'claude',
      name: 'Claude',
      provider: 'claude',
      model: '',
      instructions: '',
      endpoint: '',
      permission: 'ask',
      env: { CLAUDE_CONFIG_DIR: configured },
    }
    const usage = new UsageTranscripts()
    expect((await usage.read([agent], new Set(), true)).records).toHaveLength(1)
    vi.setSystemTime(FIXED_NOW_MS + 2 * 86400000)
    expect((await usage.read([agent], new Set(), true)).records).toHaveLength(0)
    expect(usage['cache'].get(canonicalPath)?.parser.records()).toHaveLength(0)
    await rm(path)
    await usage.read([agent], new Set(), true)
    expect(usage['cache'].size).toBe(0)
    await writeFile(
      path,
      JSON.stringify({
        type: 'assistant',
        sessionId: 'session',
        timestamp: new Date(FIXED_NOW_MS + 2 * 86400000).toISOString(),
        message: { id: 'message', model: 'claude', usage: { input_tokens: 10, output_tokens: 5 } },
      }) + '\n',
    )
    await usage.read([agent], new Set(), true)
    expect(usage['cache'].size).toBe(1)
    await usage.read([], new Set(), true)
    expect(usage['cache'].size).toBe(0)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
it('deduplicates cumulative Codex notifications and keeps cache input disjoint', () => {
  const event = {
    type: 'event_msg',
    timestamp: '2026-10-01T00:00:00Z',
    payload: {
      type: 'token_count',
      info: {
        total_token_usage: { total_tokens: 130 },
        last_token_usage: { input_tokens: 100, output_tokens: 30, cached_input_tokens: 70 },
      },
    },
  }
  const rows = transcriptUsage(
    'codex',
    [
      { type: 'session_meta', payload: { id: 'session' } },
      { type: 'turn_context', payload: { model: 'gpt-6.1-sol' } },
      event,
      event,
    ],
    'path',
  )
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({
    sessionId: 'session',
    turn: {
      tokens: 130,
      model: 'gpt-6.1-sol',
      tokenUsage: { input: 30, output: 30, cacheRead: 70 },
    },
  })
})
function codexCounters(input = 100, output = 20) {
  return {
    input_tokens: input,
    cached_input_tokens: 30,
    cache_write_input_tokens: 10,
    output_tokens: output,
    reasoning_output_tokens: 5,
    total_tokens: input + output,
  }
}
function codexCounted(last: unknown, total: unknown, timestamp = '2026-10-01T00:00:00Z') {
  return {
    type: 'event_msg',
    timestamp,
    payload: { type: 'token_count', info: { last_token_usage: last, total_token_usage: total } },
  }
}
function addCodexCounters(
  left: ReturnType<typeof codexCounters>,
  right: ReturnType<typeof codexCounters>,
) {
  return {
    input_tokens: left.input_tokens + right.input_tokens,
    cached_input_tokens: left.cached_input_tokens + right.cached_input_tokens,
    cache_write_input_tokens: left.cache_write_input_tokens + right.cache_write_input_tokens,
    output_tokens: left.output_tokens + right.output_tokens,
    reasoning_output_tokens: left.reasoning_output_tokens + right.reasoning_output_tokens,
    total_tokens: left.total_tokens + right.total_tokens,
  }
}
it('skips stale changed requests while counting identical requests with advancing cumulative counters', () => {
  const request = codexCounters()
  const rows = transcriptUsage(
    'codex',
    [
      codexCounted(request, request),
      codexCounted(codexCounters(60, 10), request),
      codexCounted(request, addCodexCounters(request, request)),
      codexCounted(request, request),
    ],
    'session',
  )
  expect(rows).toHaveLength(2)
  expect(rows.map((row) => row.turn.tokens)).toEqual([120, 120])
  expect(rows[0]?.turn.tokenUsage).toEqual({ input: 60, cacheRead: 30, cacheWrite: 10, output: 20 })
})
it.each([
  'input_tokens',
  'cached_input_tokens',
  'cache_write_input_tokens',
  'output_tokens',
  'reasoning_output_tokens',
  'total_tokens',
] as const)(
  'reconciles %s and recovers from the new cumulative baseline after an inconsistent pair',
  (counter) => {
    const request = codexCounters()
    const inconsistent = addCodexCounters(request, request)
    inconsistent[counter] += 1
    // Keep the cumulative snapshot internally valid. It disagrees only with
    // this request's delta and remains a usable baseline for the next event.
    if (counter === 'input_tokens' || counter === 'output_tokens') inconsistent.total_tokens += 1
    if (counter === 'total_tokens') inconsistent.input_tokens += 1
    const rows = transcriptUsage(
      'codex',
      [
        codexCounted(request, request),
        codexCounted(request, inconsistent),
        codexCounted(request, addCodexCounters(inconsistent, request)),
      ],
      'session',
    )
    expect(rows).toHaveLength(2)
    expect(rows.map((row) => row.turn.tokens)).toEqual([120, 120])
  },
)
it('uses inherited cumulative counters as a baseline without billing inherited context', () => {
  const inherited = codexCounters(10000, 2000)
  const request = codexCounters()
  const rows = transcriptUsage(
    'codex',
    [
      codexCounted(undefined, inherited),
      codexCounted(request, addCodexCounters(inherited, request)),
    ],
    'session',
  )
  expect(rows).toHaveLength(1)
  expect(rows[0]?.turn.tokens).toBe(120)
  expect(
    transcriptUsage('codex', [codexCounted(request, inherited)], 'session')[0]?.turn.tokens,
  ).toBe(120)
})
it('waits for a cumulative snapshot instead of billing request-only notifications twice', () => {
  const first = codexCounters()
  const next = codexCounters(80, 20)
  const rows = transcriptUsage(
    'codex',
    [
      codexCounted(first, first),
      codexCounted(next, undefined),
      codexCounted(next, addCodexCounters(first, next)),
    ],
    'session',
  )
  expect(rows.map((row) => row.turn.tokens)).toEqual([120, 100])
  expect(
    transcriptUsage(
      'codex',
      [codexCounted(first, undefined), codexCounted(first, first)],
      'session',
    ).map((row) => row.turn.tokens),
  ).toEqual([120])
  expect(transcriptUsage('codex', [codexCounted(first, undefined)], 'session')).toEqual([])
})
it.each([
  { input_tokens: 1_000_000_000 },
  { output_tokens: 1_000_000_000 },
  { cached_input_tokens: 201 },
  { cache_write_input_tokens: 201 },
  { reasoning_output_tokens: 41 },
  { total_tokens: 241 },
])('does not poison the baseline with internally impossible cumulative counters: %j', (invalid) => {
  const first = codexCounters()
  const next = codexCounters(200, 40)
  const malformed = { ...addCodexCounters(first, first), ...invalid }
  expect(
    transcriptUsage(
      'codex',
      [
        codexCounted(first, first),
        codexCounted(first, malformed),
        codexCounted(next, addCodexCounters(first, next)),
      ],
      'session',
    ).map((row) => row.turn.tokens),
  ).toEqual([120, 240])
})
it.each([NaN, Infinity, -1, 1.5])(
  'rejects invalid Codex counters (%s) instead of treating them as zero',
  (invalid) => {
    const request = codexCounters()
    const rows = transcriptUsage(
      'codex',
      [
        codexCounted({ ...request, input_tokens: invalid }, request),
        codexCounted(request, { ...request, total_tokens: invalid }),
      ],
      'session',
    )
    expect(rows).toEqual([])
  },
)
it('replaces repeated Claude message updates and counts cache creation separately', () => {
  const event = {
    type: 'assistant',
    sessionId: 'session',
    timestamp: '2026-10-01T00:00:00Z',
    message: {
      id: 'm',
      model: 'claude-sonnet-4-6',
      usage: {
        input_tokens: 10,
        output_tokens: 5,
        cache_read_input_tokens: 70,
        cache_creation_input_tokens: 15,
      },
    },
  }
  const rows = transcriptUsage(
    'claude',
    [
      event,
      {
        ...event,
        message: { ...event.message, usage: { ...event.message.usage, output_tokens: 8 } },
      },
    ],
    'path',
  )
  expect(rows).toHaveLength(1)
  expect(rows[0]?.turn.tokens).toBe(103)
})
it('reads OpenCode token categories and does not mistake unknown zero cost for free billing', () => {
  const row = openCodeUsage({
    role: 'assistant',
    id: 'm',
    sessionID: 's',
    modelID: 'custom',
    providerID: 'provider',
    time: { created: Date.parse('2026-10-01T00:00:00Z') },
    tokens: { input: 10, output: 5, reasoning: 3, cache: { read: 20, write: 2 } },
    cost: 0,
  })
  expect(row?.turn).toMatchObject({
    model: 'provider/custom',
    tokens: 40,
    tokenUsage: { input: 10, output: 8, cacheRead: 20, cacheWrite: 2 },
  })
  expect(row?.turn.costSource).toBeUndefined()
})

function cliAgent(provider: 'codex' | 'claude', directory: string): Agent {
  return {
    id: provider,
    name: provider,
    provider,
    model: '',
    instructions: '',
    endpoint: '',
    permission: 'ask',
    env: provider === 'codex' ? { CODEX_HOME: directory } : { CLAUDE_CONFIG_DIR: directory },
  }
}
function claudeEvent(id: string, output = 5, timestamp = FIXED_NOW_ISO) {
  return {
    type: 'assistant',
    sessionId: 'session',
    timestamp,
    message: { id, model: 'claude-🙂', usage: { input_tokens: 10, output_tokens: output } },
  }
}
function codexEvent(total: number, timestamp = FIXED_NOW_ISO) {
  return {
    type: 'event_msg',
    timestamp,
    payload: {
      type: 'token_count',
      info: {
        total_token_usage: { total_tokens: total },
        last_token_usage: { input_tokens: 10, output_tokens: 5, cached_input_tokens: 3 },
      },
    },
  }
}
it('reports excluded standalone request-only history, then counts its paired snapshot once', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-usage-unpaired-'))
  const source = join(directory, 'sessions')
  const path = join(source, 'session.jsonl')
  const agent = cliAgent('codex', directory)
  const request = codexCounters()
  const event = (total: unknown) =>
    JSON.stringify(codexCounted(request, total, FIXED_NOW_ISO)) + '\n'
  try {
    await mkdir(source)
    await writeFile(path, event(undefined))
    const usage = new UsageTranscripts()
    const unpaired = await usage.read([agent], new Set(), true)
    expect(unpaired.records).toEqual([])
    expect(unpaired.notices).toContain(
      'codex: excluded CLI records without cumulative token counters; usage may be incomplete.',
    )
    await appendFile(path, event(request))
    const paired = await usage.read([agent], new Set(), true)
    expect(paired.records.map((row) => row.turn.tokens)).toEqual([120])
    expect(await new UsageTranscripts().read([agent], new Set(), true)).toEqual(paired)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
it('ignores Codex context-size notifications with unchanged totals without hiding new inconsistent usage', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-usage-context-count-'))
  const path = join(directory, 'sessions', 'session.jsonl')
  const agent = cliAgent('codex', directory)
  const reader = new UsageTranscripts()
  const request = codexCounters()
  const contextOnly = {
    ...codexCounters(0, 0),
    cached_input_tokens: 0,
    cache_write_input_tokens: 0,
    reasoning_output_tokens: 0,
    total_tokens: 23061,
  }
  const event = (last: unknown, total: unknown) =>
    JSON.stringify(codexCounted(last, total, FIXED_NOW_ISO)) + '\n'
  try {
    await mkdir(join(directory, 'sessions'))
    await writeFile(path, event(request, request) + event(contextOnly, request))
    const result = await reader.read([agent], new Set(), true)
    expect(result.records.map((row) => row.turn.tokens)).toEqual([120])
    expect(result.notices).toEqual([])
    await appendFile(path, event(contextOnly, request))
    expect(await reader.read([agent], new Set(), true)).toEqual(result)
    await appendFile(path, event(request, addCodexCounters(request, request)))
    const next = await reader.read([agent], new Set(), true)
    expect(next.records.map((row) => row.turn.tokens)).toEqual([120, 120])
    expect(next.notices).toEqual([])
    expect(await new UsageTranscripts().read([agent], new Set(), true)).toEqual(next)
    await appendFile(
      path,
      event(contextOnly, addCodexCounters(request, addCodexCounters(request, request))),
    )
    expect((await reader.read([agent], new Set(), true)).notices).toContain(
      'codex: skipped inconsistent token counters in CLI history.',
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
it('keeps reconciliation state across appends and previews without committing an unterminated row', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-usage-reconciliation-'))
  const source = join(directory, 'sessions')
  const path = join(source, 'session.jsonl')
  const agent = cliAgent('codex', directory)
  const usage = new UsageTranscripts()
  const request = codexCounters()
  const inconsistent = {
    ...addCodexCounters(request, request),
    input_tokens: 201,
    total_tokens: 241,
  }
  const event = (last: unknown, total: unknown) =>
    JSON.stringify(codexCounted(last, total, FIXED_NOW_ISO))
  try {
    await mkdir(source)
    await writeFile(path, event(request, request) + '\n')
    const initial = await usage.read([agent], new Set(), true)
    expect(initial.records).toHaveLength(1)
    expect(initial.notices).toEqual([])
    await appendFile(path, event(request, inconsistent))
    const preview = await usage.read([agent], new Set(), true)
    expect(preview.records).toEqual(initial.records)
    expect(preview.notices).toContain('codex: skipped inconsistent token counters in CLI history.')
    expect(await usage.read([agent], new Set(), true)).toEqual(preview)
    await appendFile(path, '\n' + event(request, addCodexCounters(inconsistent, request)) + '\n')
    const recovered = await usage.read([agent], new Set(), true)
    expect(recovered.records.map((row) => row.turn.tokens)).toEqual([120, 120])
    expect(await new UsageTranscripts().read([agent], new Set(), true)).toEqual(recovered)
    await appendFile(path, event(request, { total_tokens: 481 }) + '\n')
    const partial = await usage.read([agent], new Set(), true)
    expect(partial.records).toHaveLength(3)
    expect(partial.notices).toContain(
      'codex: CLI history has partial token counters; reconciliation is limited.',
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
it('reads only appended bytes and preserves Codex session, model and cumulative dedupe across refreshes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-usage-append-'))
  const source = join(directory, 'sessions')
  const path = join(source, 'session.jsonl')
  const agent = cliAgent('codex', directory)
  const usage = new UsageTranscripts()
  const lines: unknown[] = [
    { type: 'session_meta', payload: { id: 'session' } },
    { type: 'turn_context', payload: { model: 'model-one' } },
    codexEvent(15),
  ]
  const encode = (events: readonly unknown[]) =>
    events.map((event) => JSON.stringify(event) + '\n').join('')
  try {
    await mkdir(source)
    const initial = encode(lines)
    await writeFile(path, initial)
    expect((await usage.read([agent], new Set(), true)).records).toEqual(
      transcriptUsage('codex', lines, path),
    )
    vi.mocked(createReadStream).mockClear()
    await usage.read([agent], new Set(), true)
    expect(createReadStream).not.toHaveBeenCalled()
    const appended = [
      codexEvent(15),
      { type: 'turn_context', payload: { model: 'model-two' } },
      codexEvent(30),
    ]
    lines.push(...appended)
    await appendFile(path, encode(appended))
    expect((await usage.read([agent], new Set(), true)).records).toEqual(
      transcriptUsage('codex', lines, path),
    )
    expect(createReadStream).toHaveBeenCalledTimes(1)
    expect(vi.mocked(createReadStream).mock.calls[0]?.[1]).toMatchObject({
      start: Buffer.byteLength(initial),
    })
    expect((await usage.read([agent], new Set(['codex:session']), true)).records).toEqual([])
    expect((await usage.read([agent], new Set(), true)).records).toHaveLength(2)
    expect((await new UsageTranscripts().read([agent], new Set(), true)).records).toEqual(
      transcriptUsage('codex', lines, path),
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
it('handles partial UTF-8 lines, unterminated records and repeated Claude message updates without double counting', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-usage-partial-'))
  const source = join(directory, 'projects')
  const path = join(source, 'session.jsonl')
  const agent = cliAgent('claude', directory)
  const usage = new UsageTranscripts()
  const first = claudeEvent('first')
  const next = claudeEvent('first', 8)
  const encoded = Buffer.from(JSON.stringify(next))
  const split = encoded.indexOf(Buffer.from('🙂')) + 2
  try {
    await mkdir(source)
    await writeFile(path, JSON.stringify(first) + '\r\n')
    await usage.read([agent], new Set(), true)
    await appendFile(path, encoded.subarray(0, split))
    const partial = await usage.read([agent], new Set(), true)
    expect(partial.records).toEqual(transcriptUsage('claude', [first], path))
    expect(partial.notices).toEqual([])
    await appendFile(path, encoded.subarray(split))
    const preview = await usage.read([agent], new Set(), true)
    expect(preview.records).toEqual(transcriptUsage('claude', [first, next], path))
    expect((await new UsageTranscripts().read([agent], new Set(), true)).records).toEqual(
      preview.records,
    )
    const third = claudeEvent('third')
    await appendFile(path, '\n' + JSON.stringify(third) + '\n')
    expect((await usage.read([agent], new Set(), true)).records).toEqual(
      transcriptUsage('claude', [first, next, third], path),
    )
    await appendFile(path, '{"type":"assistant",broken}\n')
    expect((await usage.read([agent], new Set(), true)).notices).toContain(
      'claude: skipped an incomplete transcript row.',
    )
    expect((await usage.read([agent], new Set(), true)).notices).toContain(
      'claude: skipped an incomplete transcript row.',
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
it('resets state after truncation, inode replacement, equal-size rewrites and truncate/regrow between reads', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-usage-rotation-'))
  const source = join(directory, 'projects')
  const path = join(source, 'session.jsonl')
  const agent = cliAgent('claude', directory)
  const usage = new UsageTranscripts()
  const timestamp = FIXED_NOW_ISO
  const encode = (id: string, padding = '') =>
    JSON.stringify({ ...claudeEvent(id, 5, timestamp), padding }) + '\n'
  try {
    await mkdir(source)
    await writeFile(path, encode('original', 'x'.repeat(1000)))
    await usage.read([agent], new Set(), true)
    await writeFile(path, encode('short'))
    expect((await usage.read([agent], new Set(), true)).records[0]?.turn.assistantId).toBe('short')
    await rename(path, path + '.old')
    await writeFile(path, encode('replacement', 'x'.repeat(1000)))
    expect(
      (await usage.read([agent], new Set(), true)).records.map((row) => row.turn.assistantId),
    ).toEqual(['replacement'])
    await writeFile(path, encode('same-length', 'x'.repeat(1000)))
    const currentStat = await stat(path)
    await utimes(path, new Date(currentStat.atimeMs), new Date(currentStat.mtimeMs + 1000))
    expect(
      (await usage.read([agent], new Set(), true)).records.map((row) => row.turn.assistantId),
    ).toEqual(['same-length'])
    await writeFile(path, encode('grown', 'y'.repeat(2000)))
    expect(
      (await usage.read([agent], new Set(), true)).records.map((row) => row.turn.assistantId),
    ).toEqual(['grown'])
    await writeFile(path, '')
    expect((await usage.read([agent], new Set(), true)).records).toEqual([])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
it('includes the exact retention boundary and ages Codex dedupe state with its rows', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-01T00:00:00Z'))
  const directory = await mkdtemp(join(tmpdir(), 'dovo-usage-boundary-'))
  const source = join(directory, 'sessions')
  const path = join(source, 'session.jsonl')
  const agent = cliAgent('codex', directory)
  const usage = new UsageTranscripts()
  const boundary = Date.now() - 90 * 86400000
  try {
    await mkdir(source)
    await writeFile(
      path,
      [
        { type: 'session_meta', payload: { id: 'session' } },
        { type: 'turn_context', payload: { model: 'model' } },
        codexEvent(10, new Date(boundary - 1).toISOString()),
        codexEvent(15, new Date(boundary).toISOString()),
      ]
        .map((event) => JSON.stringify(event) + '\n')
        .join(''),
    )
    expect((await usage.read([agent], new Set(), true)).records).toHaveLength(1)
    vi.setSystemTime(Date.now() + 1)
    const fresh = codexEvent(15)
    await appendFile(path, JSON.stringify(fresh) + '\n')
    const result = await usage.read([agent], new Set(), true)
    expect(result.records).toHaveLength(1)
    expect(result.records[0]?.turn.startedAt).toBe(fresh.timestamp)
    expect((await new UsageTranscripts().read([agent], new Set(), true)).records).toEqual(
      result.records,
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('promotes a newer duplicate when the first Codex notification ages out of retention', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-01T00:00:00Z'))
  const directory = await mkdtemp(join(tmpdir(), 'dovo-usage-duplicate-age-'))
  const source = join(directory, 'sessions')
  const path = join(source, 'session.jsonl')
  const agent = cliAgent('codex', directory)
  const usage = new UsageTranscripts()
  try {
    await mkdir(source)
    const first = codexEvent(15, new Date(Date.now() - 90 * 86400000).toISOString())
    const duplicate = codexEvent(15)
    await writeFile(path, [first, duplicate].map((event) => JSON.stringify(event) + '\n').join(''))
    expect((await usage.read([agent], new Set(), true)).records[0]?.turn.startedAt).toBe(
      first.timestamp,
    )
    vi.setSystemTime(Date.now() + 1)
    const result = await usage.read([agent], new Set(), true)
    expect(result.records).toHaveLength(1)
    expect(result.records[0]?.turn.startedAt).toBe(duplicate.timestamp)
    expect((await new UsageTranscripts().read([agent], new Set(), true)).records).toEqual(
      result.records,
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
it('keeps concurrent reads with different known-session exclusions separate', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-usage-exclusions-'))
  const source = join(directory, 'projects')
  const path = join(source, 'session.jsonl')
  const agent = cliAgent('claude', directory)
  const usage = new UsageTranscripts()
  try {
    await mkdir(source)
    await writeFile(path, JSON.stringify(claudeEvent('first')) + '\n')
    const [included, excluded] = await Promise.all([
      usage.read([agent], new Set(), true),
      usage.read([agent], new Set(['claude:session']), true),
    ])
    expect(included.records).toHaveLength(1)
    expect(excluded.records).toEqual([])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('rebuilds expired malformed Codex dedupe baselines so valid copies are not lost', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-01T00:00:00Z'))
  const directory = await mkdtemp(join(tmpdir(), 'dovo-usage-invalid-age-'))
  const source = join(directory, 'sessions')
  const path = join(source, 'session.jsonl')
  const agent = cliAgent('codex', directory)
  const usage = new UsageTranscripts()
  try {
    await mkdir(source)
    const first = codexEvent(15, new Date(Date.now() - 90 * 86400000).toISOString())
    const invalid = {
      ...first,
      payload: { ...first.payload, info: { ...first.payload.info, last_token_usage: {} } },
    }
    const duplicate = codexEvent(15)
    await writeFile(
      path,
      [invalid, duplicate].map((event) => JSON.stringify(event) + '\n').join(''),
    )
    expect((await usage.read([agent], new Set(), true)).records).toEqual([])
    vi.setSystemTime(Date.now() + 1)
    const result = await usage.read([agent], new Set(), true)
    expect(result.records).toHaveLength(1)
    expect((await new UsageTranscripts().read([agent], new Set(), true)).records).toEqual(
      result.records,
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

const smallTranscriptLimits = {
  lineBytes: 1024,
  cacheBytes: 16 * 1024,
  files: 2,
  resultBytes: 8 * 1024,
  idleMs: 1000,
}
it('discards oversized partial and complete rows, then resumes at the next line across refreshes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-usage-line-budget-'))
  const source = join(directory, 'sessions')
  const path = join(source, 'session.jsonl')
  const agent = cliAgent('codex', directory)
  const usage = new UsageTranscripts(smallTranscriptLimits)
  try {
    await mkdir(source)
    await writeFile(path, 'x'.repeat(8192))
    const partial = await usage.read([agent], new Set(), true)
    expect(partial.notices.join(' ')).toContain('usage may be incomplete')
    const scan = usage['cache'].get(await realpath(path))!
    expect(scan.trailingBytes).toBe(0)
    expect(scan.trailing).toEqual([])
    await appendFile(path, 'x'.repeat(8192) + '\n' + JSON.stringify(codexEvent(15)) + '\n')
    const recovered = await usage.read([agent], new Set(), true)
    expect(recovered.records).toHaveLength(1)
    await appendFile(path, 'x'.repeat(8192) + '\r\n' + JSON.stringify(codexEvent(30)) + '\n')
    const next = await usage.read([agent], new Set(), true)
    expect(next.records).toHaveLength(2)
    expect(next).toEqual(
      await new UsageTranscripts(smallTranscriptLimits).read([agent], new Set(), true),
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
it.each(['item_completed', 'agent_message', 'response_item', 'compacted'])(
  'skips oversized non-usage Codex %s rows without claiming lost usage',
  async (type) => {
    const directory = await mkdtemp(join(tmpdir(), 'dovo-usage-nonusage-size-'))
    const path = join(directory, 'sessions', 'session.jsonl')
    const agent = cliAgent('codex', directory)
    const reader = new UsageTranscripts(smallTranscriptLimits)
    const event = JSON.stringify({
      timestamp: FIXED_NOW_ISO,
      ordinal: 42,
      type: type === 'response_item' || type === 'compacted' ? type : 'event_msg',
      payload: { type: type === 'response_item' ? 'message' : type, text: '🙂'.repeat(3000) },
    })
    const usage = JSON.stringify(codexEvent(15)) + '\n'
    try {
      await mkdir(join(directory, 'sessions'))
      // Keep the size guard and discard state through an append in the middle of the row.
      await writeFile(path, event.slice(0, -100))
      expect((await reader.read([agent], new Set(), true)).notices).toEqual([])
      const scan = reader['cache'].get(await realpath(path))!
      expect(scan.trailingBytes).toBe(0)
      expect(scan.droppingLine).toBe(true)
      await appendFile(path, event.slice(-100) + '\n' + usage)
      const result = await reader.read([agent], new Set(), true)
      expect(result.records.map((row) => row.turn.tokens)).toEqual([15])
      expect(result.notices).not.toContainEqual(expect.stringContaining('exceeding'))
      expect(
        await new UsageTranscripts(smallTranscriptLimits).read([agent], new Set(), true),
      ).toEqual(result)
      const { zstdCompressSync } = await import('node:zlib')
      await rm(path)
      await writeFile(path + '.zst', zstdCompressSync(event + '\n' + usage))
      expect(await reader.read([agent], new Set(), true)).toEqual(result)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  },
)
it('still warns for oversized Codex usage and unknown envelopes, including misleading text', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-usage-size-warning-'))
  const path = join(directory, 'sessions', 'session.jsonl')
  const agent = cliAgent('codex', directory)
  try {
    await mkdir(join(directory, 'sessions'))
    for (const row of [
      {
        ...codexEvent(15),
        payload: { ...codexEvent(15).payload, text: 'item_completed'.repeat(200) },
      },
      { text: 'response_item'.repeat(200), ...codexEvent(15) },
    ]) {
      await writeFile(path, JSON.stringify(row) + '\n')
      expect(
        (await new UsageTranscripts(smallTranscriptLimits).read([agent], new Set(), true)).notices,
      ).toContain('codex: skipped a transcript row exceeding 1024 bytes; usage may be incomplete.')
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
it('bounds retained scan count and bytes without truncating usage results', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-usage-cache-budget-'))
  const source = join(directory, 'sessions')
  try {
    await mkdir(source)
    for (let index = 0; index < 4; index++)
      await writeFile(join(source, `${index}.jsonl`), JSON.stringify(codexEvent(15)) + '\n')
    const agent = cliAgent('codex', directory)
    const usage = new UsageTranscripts(smallTranscriptLimits)
    expect((await usage.read([agent], new Set(), true)).records).toHaveLength(4)
    expect(usage['cache'].size).toBe(2)
    const tiny = new UsageTranscripts({ ...smallTranscriptLimits, cacheBytes: 1, resultBytes: 1 })
    expect((await tiny.read([agent], new Set(), true)).records).toHaveLength(4)
    expect(tiny['cache'].size).toBe(0)
    expect(tiny['completed']).toBeUndefined()
    expect((await tiny.read([agent], new Set())).records).toHaveLength(4)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
it('releases cached results and transcript buffers after inactivity', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-usage-idle-budget-'))
  try {
    await mkdir(join(directory, 'sessions'))
    await writeFile(join(directory, 'sessions', 'a.jsonl'), JSON.stringify(codexEvent(15)) + '\n')
    vi.useRealTimers()
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(FIXED_NOW_MS)
    const usage = new UsageTranscripts(smallTranscriptLimits)
    const agent = cliAgent('codex', directory)
    const initial = await usage.read([agent], new Set())
    expect(usage['cache'].size).toBe(1)
    await vi.advanceTimersByTimeAsync(1001)
    expect(usage['cache'].size).toBe(0)
    expect(usage['completed']).toBeUndefined()
    expect(await usage.read([agent], new Set())).toEqual(initial)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
it('reuses admitted scans on repeated full walks larger than the cache capacity', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-usage-cache-churn-'))
  const source = join(directory, 'sessions')
  try {
    await mkdir(source)
    for (let index = 0; index < 4; index++)
      await writeFile(join(source, `${index}.jsonl`), JSON.stringify(codexEvent(15)) + '\n')
    const usage = new UsageTranscripts(smallTranscriptLimits)
    const agent = cliAgent('codex', directory)
    const first = await usage.read([agent], new Set(), true)
    vi.mocked(createReadStream).mockClear()
    expect(await usage.read([agent], new Set(), true)).toEqual(first)
    expect(createReadStream).toHaveBeenCalledTimes(2) // Only the two non-resident files.
    vi.mocked(createReadStream).mockClear()
    await usage.read([agent], new Set(['codex:unrelated-new-session']), true)
    expect(createReadStream).toHaveBeenCalledTimes(2)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('streams compressed Codex histories, caches unchanged archives and fully reparses rewrites', async () => {
  const { zstdCompressSync, constants } = await import('node:zlib')
  const directory = await mkdtemp(join(tmpdir(), 'dovo-zstd-'))
  const sessions = join(directory, 'sessions')
  const path = join(sessions, 'session.jsonl')
  const agent: Agent = {
    id: 'codex',
    name: 'Codex',
    provider: 'codex',
    model: '',
    instructions: '',
    endpoint: '',
    permission: 'ask',
    env: { CODEX_HOME: directory },
  }
  const text = (tokens: number) =>
    [
      { type: 'session_meta', payload: { id: 'compressed-session' } },
      {
        type: 'event_msg',
        timestamp: FIXED_NOW_ISO,
        payload: {
          type: 'token_count',
          info: {
            total_token_usage: { total_tokens: tokens },
            last_token_usage: { input_tokens: tokens, output_tokens: 0 },
          },
        },
      },
    ]
      .map((line) => JSON.stringify(line))
      .join('\n') + '\n'
  try {
    await mkdir(sessions)
    const original = text(10)
    await writeFile(path, original)
    await writeFile(`${path}.zst`, zstdCompressSync(original))
    await writeFile(`${path}.zst.bak`, zstdCompressSync(text(999)))
    const reader = new UsageTranscripts()
    const both = await reader.read([agent], new Set(), true)
    expect(both.records).toHaveLength(1)
    expect(both.records[0].turn.tokens).toBe(10)
    await rm(path)
    vi.mocked(createReadStream).mockClear()
    expect((await reader.read([agent], new Set(), true)).records).toEqual(both.records)
    expect(createReadStream).not.toHaveBeenCalled()
    expect((await new UsageTranscripts().read([agent], new Set(), true)).records).toEqual(
      both.records,
    )
    expect(
      (await reader.read([agent], new Set(['codex:compressed-session']), true)).records,
    ).toEqual([])
    await writeFile(`${path}.zst`, zstdCompressSync(text(20)))
    expect((await reader.read([agent], new Set(), true)).records[0].turn.tokens).toBe(20)
    // Concatenated checksummed frames must work even when stream chunks split every header.
    const frames = Buffer.concat([
      zstdCompressSync(original, { params: { [constants.ZSTD_c_checksumFlag]: 1 } }),
      zstdCompressSync('\n'),
    ])
    await writeFile(`${path}.zst`, frames)
    const fs = await vi.importActual<typeof import('node:fs')>('node:fs')
    vi.mocked(createReadStream).mockImplementationOnce((path, options) =>
      fs.createReadStream(path, {
        ...(typeof options === 'object' ? options : {}),
        highWaterMark: 1,
      }),
    )
    expect((await reader.read([agent], new Set(), true)).records).toEqual(both.records)
    const archive = zstdCompressSync(text(30))
    for (const bytes of [
      Buffer.alloc(0),
      Buffer.from('invalid zstd'),
      ...[1, 2, 5, archive.length - 1].map((length) => archive.subarray(0, length)),
    ]) {
      await writeFile(`${path}.zst`, bytes)
      const failed = await reader.read([agent], new Set(), true)
      expect(failed.records).toEqual([])
      expect(failed.notices).toContain('codex: a transcript could not be read.')
    }
    await writeFile(`${path}.zst`, zstdCompressSync('x'.repeat(5000) + '\n' + original))
    const bounded = new UsageTranscripts({
      lineBytes: 1024,
      cacheBytes: 100000,
      files: 10,
      resultBytes: 100000,
      idleMs: 1000,
    })
    const result = await bounded.read([agent], new Set(), true)
    expect(result.records).toEqual(both.records)
    expect(result.notices.some((notice) => notice.includes('exceeding 1024 bytes'))).toBe(true)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('counts two Copilot turns once including cache reads, and sums local Wrapped costs', async () => {
  const { usageWrapped } = await import('./usage-wrapped')
  const usage = { inputTokens: 40, outputTokens: 20, cacheReadTokens: 10, costUsd: 0.25 }
  const timestamp = '2026-12-01T10:00:00Z'
  const records = transcriptUsage(
    'copilot',
    [
      { type: 'session.start', data: { sessionId: 's' } },
      { type: 'user.message', data: { content: '/src/test.ts Please review' } },
      { type: 'assistant.message', timestamp, data: { model: 'gpt', messageId: 'a', usage } },
      { type: 'assistant.usage', timestamp, data: { model: 'gpt', messageId: 'a', ...usage } },
      {
        type: 'assistant.usage',
        timestamp: '2026-12-02T10:00:00Z',
        data: { model: 'gpt', messageId: 'b', ...usage },
      },
    ],
    'unknown',
  )
  expect(records).toHaveLength(2)
  expect(records[0].turn.tokenUsage).toMatchObject({ input: 40, output: 20, cacheRead: 10 })
  expect(usageWrapped(records, [], [], 30)).toMatchObject({
    totalTokens: 140,
    totalCostUsd: 0.5,
    totalTurns: 2,
    longestStreakDays: 2,
    topModels: [{ id: 'gpt', turns: 2 }],
    topProjects: [{ tokens: 140 }],
  })
})
