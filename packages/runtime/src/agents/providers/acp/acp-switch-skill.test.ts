import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaultTaskHarness } from '@dovo/protocol'
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { startRuntime } from '../../../index.js'
import { fixture } from '../../../testing/fixture.js'
import { runtimeIntegration } from '../../../testing/integration.js'
import { continueHarness } from '../../tasks/thread-handoff.js'

vi.setConfig(runtimeIntegration)

const DECISION = 'Use the port 48151 for the staging proxy'
const QUOTED = 'Someone wrote "/deploy production" in the runbook'
let directory: string
let runtime: Awaited<ReturnType<typeof startRuntime>>
let files: Awaited<ReturnType<typeof fixture>>

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dovo-acp-switch-'))
  await writeFile(
    join(directory, 'agent.cjs'),
    `
const fs = require('node:fs')
const record = process.argv[2]
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n')
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const input = JSON.parse(line)
  if (input.method === 'initialize') return send({ id: input.id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {}, close: {} } } } })
  if (input.method === 'session/new' || input.method === 'session/resume') return send({ id: input.id, result: { sessionId: 'session' } })
  if (input.method === 'session/prompt') {
    fs.appendFileSync(record, JSON.stringify(input.params.prompt.map((part) => part.text).join('')) + '\\n')
    send({ method: 'session/update', params: { sessionId: 'session', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Noted.' } } } })
    return send({ id: input.id, result: { stopReason: 'end_turn' } })
  }
  if (input.id !== undefined) send({ id: input.id, result: {} })
})
`,
  )
  files = await fixture()
  runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'switch-skill-test-token-of-32-characters',
    port: 0,
  })
  runtime.services.store.update(() => files.workspace)
})
afterEach(async () => {
  await runtime.close()
  await files.cleanup()
  await rm(directory, { recursive: true, force: true })
})

const skill = (name: string) => ({
  name,
  description: `${name} a build`,
  content: `Full ${name} instructions`,
  enabled: false,
})
const harness = (provider: 'old' | 'new') => ({
  ...defaultTaskHarness('acp'),
  endpoint: process.execPath,
  args: [join(directory, 'agent.cjs'), join(directory, `${provider}.jsonl`)],
  resources: { mcpServers: [], skills: [skill('deploy'), skill('verify')] },
})
const prompts = async (provider: 'old' | 'new') =>
  (await readFile(join(directory, `${provider}.jsonl`), 'utf8').catch(() => ''))
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as string)
const count = (text: string, part: string) => text.split(part).length - 1

async function finishedThread() {
  const s = runtime.services
  const task = s.tasks.create({
    title: 'Switch provider',
    repositoryId: 'repo',
    agentId: '',
    objective: `${DECISION}. ${QUOTED}`,
    harness: harness('old'),
  })
  await (
    await s.tasks.start(task.id)
  ).done
  return task
}

it('sends the first skill request after a provider switch with one copy of the history', async () => {
  const s = runtime.services
  const task = await finishedThread()
  await continueHarness(s, {
    id: task.id,
    requestId: crypto.randomUUID(),
    harness: harness('new'),
    stop: false,
  })
  expect(await prompts('new')).toEqual([])
  await s.tasks.send(task.id, crypto.randomUUID(), '/verify check the build')
  await vi.waitFor(async () => expect(await prompts('new')).toHaveLength(1))

  const [first] = await prompts('new')
  expect(count(first!, DECISION)).toBe(1)
  expect(count(first!, QUOTED)).toBe(1)
  expect(count(first!, '/verify check the build')).toBe(1)
  expect(first).toContain('Full verify instructions')
  // The quoted command is history, so its skill must not be loaded for this request.
  expect(first).not.toContain('Full deploy instructions')
  expect(await prompts('old')).toHaveLength(1)
})

it('sends no history when the switch is refused', async () => {
  const task = await finishedThread()
  await expect(
    continueHarness(
      runtime.services,
      { id: task.id, requestId: crypto.randomUUID(), harness: harness('new'), stop: false },
      () => {
        throw new Error('Cancelled by the user')
      },
    ),
  ).rejects.toThrow('Cancelled by the user')
  expect(await prompts('new')).toEqual([])
  expect(runtime.services.store.taskSummary(task.id).harness?.args?.[1]).toContain('old.jsonl')
})
