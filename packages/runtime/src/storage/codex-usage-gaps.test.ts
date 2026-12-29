import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vite-plus/test'
import type { Agent } from '@dovo/protocol'
import type { CodexUsage } from './codex-usage-gaps.js'
import { UsageTranscripts } from './usage-transcripts.js'

const usage = (input: number, output: number): CodexUsage => ({
  input_tokens: input,
  cached_input_tokens: 10,
  cache_write_input_tokens: 0,
  output_tokens: output,
  reasoning_output_tokens: 5,
  total_tokens: input + output,
})
const plus = (left: CodexUsage, right: CodexUsage): CodexUsage => ({
  ...usage(left.input_tokens + right.input_tokens, left.output_tokens + right.output_tokens),
  cached_input_tokens: left.cached_input_tokens + right.cached_input_tokens,
  reasoning_output_tokens: left.reasoning_output_tokens + right.reasoning_output_tokens,
})
const start = Date.now() - 60 * 60_000
const at = (minute: number) => new Date(start + minute * 60_000).toISOString()

let home: string
let path: string
const reader = () => new UsageTranscripts()
const agent = (): Agent => ({
  id: 'codex',
  name: 'Codex',
  provider: 'codex',
  endpoint: '',
  model: '',
  instructions: '',
  permission: 'ask',
  env: { CODEX_HOME: home },
})
const append = (minute: number, last: unknown, total: unknown) =>
  appendFile(
    path,
    `${JSON.stringify({
      type: 'event_msg',
      timestamp: at(minute),
      payload: { type: 'token_count', info: { last_token_usage: last, total_token_usage: total } },
    })}\n`,
  )
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'dovo-usage-gaps-'))
  path = join(home, 'sessions', 'session.jsonl')
  await mkdir(join(home, 'sessions'))
  await writeFile(
    path,
    [
      { type: 'session_meta', payload: { id: 'session' } },
      { type: 'turn_context', payload: { model: 'gpt-6.1-sol' } },
    ]
      .map((line) => `${JSON.stringify(line)}\n`)
      .join(''),
  )
})
afterEach(() => rm(home, { recursive: true, force: true }))

it('keeps a request provisional through repeated and stale totals, then counts it once', async () => {
  const transcripts = reader()
  const read = () => transcripts.read([agent()], new Set(), true)
  const first = usage(100, 20)
  const request = usage(80, 30)
  await append(0, first, first)
  await append(5, request, undefined)
  const provisional = {
    provider: 'codex',
    from: at(0),
    to: at(5),
    reason: 'missing-total',
    requests: 1,
    tokens: 110,
  }
  const incomplete = expect.stringContaining('usage may be incomplete')
  const waiting = async () => {
    const result = await read()
    expect(result.records.map((row) => row.turn.tokens)).toEqual([120])
    expect(result.provisional.map((entry) => entry.usage)).toEqual([
      expect.objectContaining(provisional),
    ])
    expect(result.notices).toEqual([incomplete])
  }
  await waiting()
  // Two identical snapshots and a stale one do not confirm the request.
  await append(6, first, first)
  await append(6, first, first)
  await waiting()
  await append(7, usage(50, 10), usage(50, 10))
  await waiting()

  await append(8, request, plus(first, request))
  await append(8, request, plus(first, request))
  const final = await read()
  expect(final.records.map((row) => row.turn.tokens)).toEqual([120, 110])
  expect(final.provisional).toEqual([])
  expect(final.notices).toEqual([])
  expect(await reader().read([agent()], new Set(), true)).toEqual(final)
})

it('counts requests that only a later total confirms, at their own times', async () => {
  const first = usage(100, 20)
  const second = usage(80, 30)
  const third = usage(60, 15)
  await append(0, first, first)
  await append(1, second, undefined)
  await append(2, third, plus(plus(first, second), third))
  const result = await reader().read([agent()], new Set(), true)
  expect(result.records.map((row) => [row.turn.startedAt, row.turn.tokens])).toEqual([
    [at(0), 120],
    [at(1), 110],
    [at(2), 75],
  ])
  expect(result.provisional).toEqual([])
  expect(result.notices).toEqual([])
})

it('reports a total that disagrees with its request until a corrected copy arrives', async () => {
  const transcripts = reader()
  const first = usage(100, 20)
  const request = usage(80, 30)
  await append(0, first, first)
  await append(3, usage(10, 5), plus(first, request))
  const disputed = await transcripts.read([agent()], new Set(), true)
  expect(disputed.records.map((row) => row.turn.tokens)).toEqual([120])
  expect(disputed.provisional.map((entry) => entry.usage)).toEqual([
    expect.objectContaining({
      from: at(0),
      to: at(3),
      reason: 'mismatched-total',
      requests: 1,
      tokens: 110,
    }),
  ])
  await append(4, request, plus(first, request))
  await append(4, request, plus(first, request))
  const corrected = await transcripts.read([agent()], new Set(), true)
  expect(corrected.records.map((row) => row.turn.tokens)).toEqual([120, 110])
  expect(corrected.provisional).toEqual([])
  expect(corrected.notices).toEqual([])
  expect(await reader().read([agent()], new Set(), true)).toEqual(corrected)
})

it('says nothing about gaps in sessions that Dovo counts itself', async () => {
  await append(0, usage(100, 20), undefined)
  const own = await reader().read([agent()], new Set(['codex:session']), true)
  expect(own).toMatchObject({ records: [], provisional: [], notices: [] })
  const other = await reader().read([agent()], new Set(), true)
  expect(other.provisional).toHaveLength(1)
})
