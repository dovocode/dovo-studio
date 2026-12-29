import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaultTaskHarness } from '@dovo/protocol'
import { expect, it, vi } from 'vite-plus/test'
import { startRuntime } from '../../../index.js'
import { fixture } from '../../../testing/fixture.js'
import { runtimeIntegration } from '../../../testing/integration.js'

vi.setConfig(runtimeIntegration)

type Call = { pid: number; method?: string; text?: string; launched?: string }

const agentSource = (record: string, release: string) => `
const fs = require('node:fs')
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n')
const update = (update, sessionId = 'parent') => send({ method: 'session/update', params: { sessionId, update } })
const worker = (id, state) => update({ sessionUpdate: 'subagent_update', sessionId: id, title: id, state, capabilities: { cancel: {} } })
const finishWorker = (id) => {
  update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: id + ' result' } }, id)
  worker(id, { state: 'idle', stopReason: 'end_turn' })
}
let workerBFinished = false
const log = (entry) => fs.appendFileSync(${JSON.stringify(record)}, JSON.stringify({ pid: process.pid, ...entry }) + '\\n')
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const input = JSON.parse(line)
  if (!input.method) return
  log({ method: input.method, text: input.params?.prompt?.map((part) => part.text).join('') })
  if (input.method === 'initialize') return send({ id: input.id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {}, close: {} } } } })
  if (input.method === 'session/new' || input.method === 'session/resume') return send({ id: input.id, result: { sessionId: 'parent' } })
  if (input.method === 'session/prompt') {
    if (input.params.prompt.some((part) => part.text.includes('Start two workers'))) {
      for (const id of ['worker-a', 'worker-b']) { log({ launched: id }); worker(id, { state: 'running' }) }
      const watch = setInterval(() => {
        if (!fs.existsSync(${JSON.stringify(release)})) return
        clearInterval(watch)
        finishWorker('worker-a')
      }, 10)
      const resetsAt = new Date(Date.now() + 1500).toISOString()
      return setTimeout(() => send({ id: input.id, error: { code: -32000, message: '429 usage limit reached. Resets at ' + resetsAt } }), 30)
    }
    if (!workerBFinished) finishWorker('worker-b')
    workerBFinished = true
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Both workers finished' } })
    return setTimeout(() => send({ id: input.id, result: { stopReason: 'end_turn' } }), 30)
  }
  if (input.id !== undefined) send({ id: input.id, result: {} })
})
`

it('keeps both workers through a usage limit and never starts them again', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-acp-quota-'))
  const script = join(directory, 'agent.cjs')
  const record = join(directory, 'calls.jsonl')
  const release = join(directory, 'finish-worker-a')
  await writeFile(script, agentSource(record, release))
  const files = await fixture()
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'quota-workers-test-token-of-32-characters',
    port: 0,
  })
  const calls = async () =>
    (await readFile(record, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Call)
  try {
    const s = runtime.services
    s.store.update(() => files.workspace)
    const task = s.tasks.create({
      title: 'Quota pause',
      repositoryId: 'repo',
      agentId: '',
      objective: 'Start two workers',
      harness: { ...defaultTaskHarness('acp'), endpoint: process.execPath, args: [script] },
    })
    const workers = () =>
      Object.fromEntries(
        (s.store.task(task.id).subagents ?? []).map((worker) => [
          worker.id,
          { status: worker.status, result: worker.result },
        ]),
      )
    await expect((await s.tasks.start(task.id)).done).rejects.toThrow('usage limit')
    const paused = s.store.taskSummary(task.id)
    expect(paused.status).toBe('failed')
    expect(paused.history.latestTurn?.quotaRetryAt).toBeDefined()
    expect(workers()).toEqual({
      'worker-a': { status: 'working', result: undefined },
      'worker-b': { status: 'working', result: undefined },
    })

    await writeFile(release, '')
    await vi.waitFor(() =>
      expect(workers()).toEqual({
        'worker-a': { status: 'completed', result: 'worker-a result' },
        'worker-b': { status: 'working', result: undefined },
      }),
    )

    s.tasks.scheduleQuotaResume(task.id, paused.history.latestTurn!.id)
    await vi.waitFor(
      async () => {
        await s.tasks.runScheduled()
        const prompts = (await calls()).filter((call) => call.method === 'session/prompt')
        // Worker A finished without its parent, so Dovo delivers it. The provider delivered B.
        expect(prompts.filter((call) => call.text?.includes('worker-a result'))).toHaveLength(1)
        expect(s.store.taskSummary(task.id)).toMatchObject({
          status: 'review',
          activeRunId: undefined,
          subagentInbox: [],
        })
      },
      { timeout: 10_000, interval: 100 },
    )
    expect(workers()).toEqual({
      'worker-a': { status: 'completed', result: 'worker-a result' },
      'worker-b': { status: 'completed', result: 'worker-b result' },
    })
    expect(s.store.task(task.id).messages.at(-1)?.text).toBe('Both workers finished')
    const recorded = await calls()
    expect(recorded.filter((call) => call.launched)).toHaveLength(2)
    const prompts = recorded.filter((call) => call.method === 'session/prompt')
    expect(new Set(prompts.map((call) => call.pid)).size).toBe(1)
    expect(prompts.some((call) => call.text?.includes('worker-b result'))).toBe(false)
    expect(prompts.filter((call) => call.text?.includes('Start two workers'))).toHaveLength(1)
    expect(recorded.some((call) => call.method === 'session/close')).toBe(false)
    expect(recorded.filter((call) => call.method === 'session/new')).toHaveLength(1)
  } finally {
    await runtime.close()
    await files.cleanup()
    await rm(directory, { recursive: true, force: true })
  }
})
