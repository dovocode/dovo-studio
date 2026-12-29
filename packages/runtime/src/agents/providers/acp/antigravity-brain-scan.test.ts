import Database from 'better-sqlite3'
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { builtInAgentPresets } from '@dovo/protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createAcpAdapter } from './acp.js'
import { watchAntigravityTurn } from './antigravity-outcome.js'

const heldRead = vi.hoisted(() => ({
  name: undefined as string | undefined,
  opened: undefined as (() => void) | undefined,
  released: undefined as Promise<void> | undefined,
}))
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return {
    ...actual,
    readFile: async (...args: Parameters<typeof actual.readFile>) => {
      const [path] = args
      if (heldRead.name && typeof path === 'string' && path.endsWith(heldRead.name)) {
        heldRead.opened?.()
        await heldRead.released
      }
      return actual.readFile(...args)
    },
  }
})

const SESSION = 'agy-roster'
const PLANNER_RESPONSE = 15
const DONE = 3
const PENDING = { kind: 'pending' }
const COMPLETED = { kind: 'completed' }
/** A payload whose planner_response field holds only text of the given size. */
function plannerText(size: number) {
  const varint = (value: number) => {
    const bytes: number[] = []
    for (; value >= 0x80; value = Math.floor(value / 128)) bytes.push((value % 128) | 0x80)
    return Buffer.from([...bytes, value])
  }
  const body = Buffer.concat([Buffer.from([0x0a]), varint(size), Buffer.alloc(size, 'a')])
  return Buffer.concat([Buffer.from([0xa2, 0x01]), varint(body.length), body])
}

describe.skipIf(process.platform === 'win32')('Antigravity turn records', () => {
  let directory: string
  let home: string
  let dbPath: string
  let logs: string
  let messages: string
  let workers: string

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dovo-agy-roster-'))
    home = join(directory, 'home')
    const app = join(home, '.gemini', 'antigravity-cli')
    const system = join(app, 'brain', SESSION, '.system_generated')
    dbPath = join(app, 'conversations', `${SESSION}.db`)
    logs = join(system, 'logs')
    messages = join(system, 'messages')
    workers = join(system, 'subagents')
    for (const path of [join(app, 'conversations'), logs, messages, workers])
      await mkdir(path, { recursive: true })
    const db = new Database(dbPath)
    db.exec(
      'CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, step_payload BLOB)',
    )
    db.close()
  })
  afterEach(async () => {
    heldRead.name = heldRead.opened = heldRead.released = undefined
    await rm(directory, { recursive: true, force: true })
  })

  const launch = () => ({ command: 'agy', args: ['acp'], env: { HOME: home, GEMINI_HOME: '' } })
  const watch = () => watchAntigravityTurn(launch(), SESSION, { processStartedAtMs: 0 })!
  const finishTurn = async (index = 1, content = 'done', payload = Buffer.alloc(0)) => {
    const db = new Database(dbPath)
    db.prepare('INSERT INTO steps VALUES (?, ?, ?, ?)').run(index, PLANNER_RESPONSE, DONE, payload)
    db.close()
    await writeFile(
      join(logs, 'transcript.jsonl'),
      `${JSON.stringify({ type: 'USER_INPUT', status: 'DONE' })}\n${JSON.stringify({ type: 'PLANNER_RESPONSE', status: 'DONE', content })}\n`,
    )
  }
  const writeMessages = async (count: number) => {
    const ids = Array.from({ length: count }, (_, index) => `msg-${index}`)
    await Promise.all(
      ids.map((id) =>
        writeFile(
          join(messages, `${id}.json`),
          JSON.stringify({ id, priority: 'MESSAGE_PRIORITY_NORMAL', content: 'note' }),
        ),
      ),
    )
    return ids
  }
  const markRead = (ids: readonly string[]) =>
    writeFile(
      join(messages, 'read.json'),
      JSON.stringify(Object.fromEntries(ids.map((id) => [id, true]))),
    )
  const writeWorker = (id: string, state: 'SUBAGENT_STATE_ALIVE' | 'SUBAGENT_STATE_IDLE') =>
    writeFile(join(workers, `${id}.json`), JSON.stringify({ conversationId: id, state }))

  it.each([1, 512, 513, 700])(
    'keeps the turn open for the last of %i inbox messages, also after reconnecting',
    async (count) => {
      const first = watch()
      await finishTurn()
      const ids = await writeMessages(count)
      const listed = (await readdir(messages)).map((name) => name.slice(0, -'.json'.length))
      const last = listed.at(-1)!
      await markRead(ids.filter((id) => id !== last))
      expect(await first.inspect()).toEqual(PENDING)

      const reconnected = watch()
      await finishTurn(2)
      expect(await reconnected.inspect()).toEqual(PENDING)
      await markRead(ids)
      expect(await reconnected.inspect()).toEqual(COMPLETED)
    },
  )

  it.each([1, 64, 65, 200])('keeps the turn open for the last of %i workers', async (count) => {
    const watcher = watch()
    await finishTurn()
    const ids = Array.from({ length: count }, (_, index) => `worker-${index}`)
    await Promise.all(ids.map((id) => writeWorker(id, 'SUBAGENT_STATE_IDLE')))
    const last = (await readdir(workers)).at(-1)!.slice(0, -'.json'.length)
    await writeWorker(last, 'SUBAGENT_STATE_ALIVE')
    expect(await watcher.inspect()).toEqual(PENDING)
    await writeWorker(last, 'SUBAGENT_STATE_IDLE')
    expect(await watcher.inspect()).toEqual(COMPLETED)
  })

  it.each([65_000, 66_000, 400_000])(
    'reads a final transcript record of %i characters',
    async (size) => {
      const watcher = watch()
      await finishTurn(1, 'a'.repeat(size))
      expect(await watcher.inspect()).toEqual(COMPLETED)
    },
  )

  it.each([262_000, 262_200])(
    'reads a %i byte reply when the provider keeps no transcript',
    async (size) => {
      const watcher = watch()
      await finishTurn(1, 'done', plannerText(size))
      await rm(join(logs, 'transcript.jsonl'))
      expect(await watcher.inspect()).toEqual(COMPLETED)
    },
  )

  it('rereads edited, removed and newly read records', async () => {
    const watcher = watch()
    await finishTurn()
    const [id] = await writeMessages(1)
    const path = join(messages, `${id}.json`)
    const settled = new Date(Date.now() - 60_000)
    await utimes(path, settled, settled)
    // ctime cannot be backdated, so wait until the scanner accepts the file into its cache.
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(await watcher.inspect()).toEqual(PENDING)
    expect(await watcher.inspect()).toEqual(PENDING)

    await writeFile(path, JSON.stringify({ id, priority: 'MESSAGE_PRIORITY_LOW', content: 'note' }))
    expect(await watcher.inspect()).toEqual(COMPLETED)

    await writeFile(
      path,
      JSON.stringify({ id, priority: 'MESSAGE_PRIORITY_NORMAL', content: 'note' }),
    )
    expect(await watcher.inspect()).toEqual(PENDING)
    await markRead([id!])
    expect(await watcher.inspect()).toEqual(COMPLETED)
    await markRead([])
    expect(await watcher.inspect()).toEqual(PENDING)
    await rm(path)
    expect(await watcher.inspect()).toEqual(COMPLETED)
  })

  it('does not finish from a scan whose records changed while it ran', async () => {
    const watcher = watch()
    await finishTurn()
    await writeWorker('worker', 'SUBAGENT_STATE_IDLE')
    let release!: () => void
    const opened = new Promise<void>((resolve) => (heldRead.opened = resolve))
    heldRead.released = new Promise((resolve) => (release = resolve))
    heldRead.name = 'worker.json'
    const inspecting = watcher.inspect()
    await opened
    heldRead.name = undefined
    await writeMessages(1)
    release()
    expect(await inspecting).toEqual({ kind: 'incomplete' })
    expect(await watcher.inspect()).toEqual(PENDING)
  })

  describe('through the ACP adapter', () => {
    const startTurn = async (receipt: 'sent' | 'missing') => {
      const executable = join(directory, 'agy')
      const record = join(directory, 'methods.log')
      await writeFile(
        executable,
        `#!${process.execPath}
const fs = require('node:fs');
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n');
const update = (update) => send({ method: 'session/update', params: { sessionId: ${JSON.stringify(SESSION)}, update } });
let promptId;
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const input = JSON.parse(line);
  if (!input.method) return;
  fs.appendFileSync(${JSON.stringify(record)}, input.method + '\\n');
  if (input.method === 'initialize') send({ id: input.id, result: { protocolVersion: 1, agentInfo: { name: 'agy', version: '1.5.24' }, agentCapabilities: { sessionCapabilities: { close: {} } } } });
  else if (input.method === 'session/new') send({ id: input.id, result: { sessionId: ${JSON.stringify(SESSION)}, configOptions: [{ id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: 'default', options: [{ value: 'default', name: 'Default' }] }] } });
  else if (input.method === 'session/prompt') {
    promptId = input.id;
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Final reply' } });
    update({ sessionUpdate: 'usage_update', size: 1000, used: 10 });
    if (${JSON.stringify(receipt)} === 'sent') setTimeout(() => send({ id: promptId, result: { stopReason: 'end_turn' } }), 80);
  } else if (input.method === 'session/cancel') {
    update({ sessionUpdate: 'subagent_update', sessionId: 'worker', title: 'Worker', state: { state: 'running' } });
    send({ id: promptId, result: { stopReason: 'cancelled' } });
  } else if (input.id !== undefined) send({ id: input.id, result: { configOptions: [] } });
});
`,
      )
      await chmod(executable, 0o755)
      const adapter = createAcpAdapter({
        antigravityIdleSettleMs: 60,
        antigravitySteerSettleMs: 60,
      })
      const controller = new AbortController()
      const replies: string[] = []
      const turnEnds: number[] = []
      const workerEvents: string[] = []
      const preset = builtInAgentPresets().find((agent) => agent.id === 'dovo:antigravity')!
      const running = adapter.run({
        taskId: 'task-roster',
        agent: { ...preset, permission: 'full-access', env: launch().env },
        acpLaunch: { ...launch(), command: executable },
        cwd: directory,
        prompt: 'Start',
        signal: controller.signal,
        onSession: () => {},
        onText: (text) => {
          replies.push(text)
          void finishTurn()
        },
        onActivity: () => {},
        onNativeTurnEnd: () => turnEnds.push(Date.now()),
        onSubagentEvent: (name) => workerEvents.push(name),
        approve: async () => 'deny',
        ask: async () => null,
      })
      const methods = async () => (await readFile(record, 'utf8')).trim().split('\n')
      return { adapter, controller, running, replies, turnEnds, workerEvents, methods }
    }

    it.each(['sent', 'missing'] as const)(
      'delivers one final reply when the receipt is %s',
      async (receipt) => {
        await markRead(await writeMessages(600))
        const turn = await startTurn(receipt)
        try {
          await turn.running
          expect(turn.replies).toEqual(['Final reply'])
          expect(turn.turnEnds).toHaveLength(1)
        } finally {
          await turn.adapter.dispose?.()
        }
      },
    )

    it('accepts Stop while a worker read is still open and ignores the late scan', async () => {
      await writeWorker('worker', 'SUBAGENT_STATE_ALIVE')
      const future = new Date(Date.now() + 60_000)
      await utimes(join(workers, 'worker.json'), future, future)
      let release!: () => void
      const opened = new Promise<void>((resolve) => (heldRead.opened = resolve))
      heldRead.released = new Promise((resolve) => (release = resolve))
      heldRead.name = 'worker.json'
      const turn = await startTurn('missing')
      try {
        await opened
        turn.controller.abort()
        await turn.running
        expect(await turn.methods()).toContain('session/cancel')
        const settled = [...turn.workerEvents]
        expect(settled.at(-1)).toBe('dovo/session/closed')
        release()
        await new Promise((resolve) => setTimeout(resolve, 100))
        expect(turn.workerEvents).toEqual(settled)
        expect(turn.turnEnds).toHaveLength(1)
        expect(turn.replies).toEqual(['Final reply'])
      } finally {
        release()
        await turn.adapter.dispose?.()
      }
    })
  })
})
