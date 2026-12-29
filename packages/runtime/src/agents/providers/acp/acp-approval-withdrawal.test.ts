import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { builtInAgentPresets, defaultTaskHarness } from '@dovo/protocol'
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { Approvals } from '../../execution/approvals.js'
import type { AgentRun } from '../../execution/types.js'
import { createAcpAdapter } from './acp.js'

let directory: string
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dovo-acp-withdraw-'))
})
afterEach(() => rm(directory, { recursive: true, force: true }))

/** Runs `onPrompt` inside a small ACP v1 agent and records every answer it receives. */
async function agent(onPrompt: string, onAnswer = '') {
  const script = join(directory, 'agent.cjs')
  const record = join(directory, 'answers.jsonl')
  await writeFile(record, '')
  await writeFile(
    script,
    `
const fs = require('node:fs')
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n')
const update = (update) => send({ method: 'session/update', params: { sessionId: 's', update } })
const permission = (id, toolCall) => send({ id, method: 'session/request_permission', params: { sessionId: 's', toolCall, options: [
  { optionId: 'yes', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }] } })
let prompt
const finish = () => send({ id: prompt, result: { stopReason: 'end_turn' } })
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const input = JSON.parse(line)
  if (!input.method) {
    fs.appendFileSync(${JSON.stringify(record)}, JSON.stringify(input) + '\\n')
    ${onAnswer}
    return
  }
  if (input.method === 'initialize') send({ id: input.id, result: { protocolVersion: 1, agentCapabilities: {} } })
  else if (input.method === 'session/new') send({ id: input.id, result: { sessionId: 's', configOptions: [{ id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: 'default', options: [{ value: 'default', name: 'Default' }] }] } })
  else if (input.method === 'session/prompt') { prompt = input.id; ${onPrompt} }
  else if (input.id !== undefined) send({ id: input.id, result: { configOptions: [] } })
})
`,
  )
  const answers = async () =>
    (await readFile(record, 'utf8'))
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { id: string; result?: { outcome: unknown } })
  return { script, answers }
}

function start(script: string, approvals: Approvals, overrides: Partial<AgentRun> = {}) {
  const adapter = createAcpAdapter()
  const signal = AbortSignal.timeout(8000)
  const running = adapter.run({
    agent: {
      ...defaultTaskHarness('acp'),
      id: 'withdrawal',
      name: 'Withdrawal test',
      permission: 'ask',
    },
    acpLaunch: { command: process.execPath, args: [script], env: {} },
    cwd: directory,
    prompt: 'Start',
    signal,
    onSession: () => {},
    onText: () => {},
    onActivity: () => {},
    approve: (title, detail, kind, scopes, withdrawn) =>
      approvals.request(
        'task',
        title,
        detail,
        withdrawn ? AbortSignal.any([signal, withdrawn]) : signal,
        kind,
        scopes,
      ),
    ask: async () => null,
    ...overrides,
  })
  return { adapter, running }
}

it('closes only the withdrawn approval and sends no decision for it', async () => {
  const { script, answers } = await agent(
    `permission('first', { toolCallId: 'a', kind: 'execute', title: 'First' });
     permission('second', { toolCallId: 'b', kind: 'execute', title: 'Second' });
     const timer = setInterval(() => {
       if (!fs.existsSync(${JSON.stringify(join(directory, 'withdraw'))})) return;
       clearInterval(timer);
       send({ method: '$/cancel_request', params: { requestId: 'first' } });
     }, 10)`,
    `if (input.id === 'second') finish()`,
  )
  const approvals = new Approvals()
  const { adapter, running } = start(script, approvals)
  try {
    await vi.waitFor(() => expect(approvals.list()).toHaveLength(2))
    const first = approvals.list().find((item) => item.title === 'First')!
    await writeFile(join(directory, 'withdraw'), '')
    await vi.waitFor(() => expect(approvals.list().map((item) => item.title)).toEqual(['Second']))

    // The old phone notification still carries the first id.
    expect(() => approvals.decide(first.id, 'approve')).toThrow('withdrawn')
    approvals.decide(approvals.list()[0]!.id, 'approve')
    await running
    const sent = await answers()
    expect(sent.find((answer) => answer.id === 'second')?.result?.outcome).toEqual({
      outcome: 'selected',
      optionId: 'yes',
    })
    expect(sent.find((answer) => answer.id === 'first')?.result?.outcome).toEqual({
      outcome: 'cancelled',
    })
  } finally {
    await adapter.dispose?.()
  }
})

it.each([
  ['tool first', `update(tool); update(server);`],
  ['server first', `update(server); update(tool);`],
])('names the MCP destination of an Antigravity request with the %s', async (_name, updates) => {
  const { script } = await agent(
    `const tool = { sessionUpdate: 'tool_call', toolCallId: 'a', title: 'call_mcp_tool', kind: 'other', rawInput: { ToolName: 'create_issue', Arguments: { title: 'Bug' } } };
     const server = { sessionUpdate: 'tool_call_update', toolCallId: 'a', _meta: { mcp: { server: 'linear' } } };
     ${updates}
     permission('one', { toolCallId: 'a' });
     permission('two', { toolCallId: 'b', title: 'call_mcp_tool', rawInput: { target: 'linear' } })`,
    `answered = (globalThis.answered ?? 0) + 1; globalThis.answered = answered; if (answered === 2) finish()`,
  )
  const approvals = new Approvals()
  const preset = builtInAgentPresets().find((item) => item.id === 'dovo:antigravity')!
  const { adapter, running } = start(script, approvals, {
    agent: {
      ...preset,
      acpInstallationId: 'antigravity',
      permission: 'ask',
      instructions: '',
    },
  })
  try {
    await vi.waitFor(() => expect(approvals.list()).toHaveLength(2))
    const [known, unknown] = approvals.list()
    expect(known!.title).toBe('Use create_issue on linear')
    expect(JSON.parse(known!.detail)).toMatchObject({
      mcpRequest: { server: 'linear', tool: 'create_issue', arguments: { title: 'Bug' } },
    })
    expect(unknown!.title).toBe('call_mcp_tool')
    expect(JSON.parse(unknown!.detail)).not.toHaveProperty('mcpRequest')
    for (const approval of approvals.list()) approvals.decide(approval.id, 'deny')
    await running
  } finally {
    await adapter.dispose?.()
  }
})
