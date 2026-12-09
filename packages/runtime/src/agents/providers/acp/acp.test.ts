/// <reference types="node" />
import * as warmProcesses from '../../execution/warm-processes.js'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentRun } from '../../execution/types.js'
import { acpAdapter, createAcpAdapter } from './acp.js'
import { recoverContext } from '../../execution/handover.js'
import { decode, defaultTaskHarness, resourceSettingsSchema } from '@dovo/protocol'
import { taskToolsServer } from '../../../agent-tools/config.js'
import { providerFixture } from '../shared/provider-fixture.js'
import { startRuntime } from '../../../index.js'
import { fixture as runtimeFixture } from '../../../testing/fixture.js'
import { runBotLookAround } from '../../tasks/bot-look-around-runner.js'
import Database from 'better-sqlite3'

const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function fixture(
  holdPrompt = false,
  lifecycle = false,
  compactCommand = false,
  permissionKinds: string[] = [],
  nativeChildren: boolean | 'replay' = false,
  mcpCapabilities: { acp?: boolean; http?: boolean } = {},
) {
  const cwd = await mkdtemp(join(tmpdir(), 'dovo-acp-run-'))
  dirs.push(cwd)
  const script = join(cwd, 'agent.cjs')
  const record = join(cwd, 'messages.json')
  await writeFile(
    script,
    `
const { createInterface } = require('node:readline')
const { writeFileSync } = require('node:fs')
const messages = []
const respond = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n')
const update = (text) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: {
  sessionId: 'session', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }
} }) + '\\n')
const native = (state) => process.stdout.write(JSON.stringify({ jsonrpc:'2.0',method:'session/update',params:{sessionId:'session',update:{sessionUpdate:'subagent_update',sessionId:'native-child',title:'Native',state:{state},capabilities:{cancel:{}}}}})+'\\n')
const commands = () => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: {
  sessionId: 'session', update: { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact', description: 'Compact context' }] }
} }) + '\\n')
const configOptions = [
  { id: 'model', name: 'Model', type: 'select', category: 'model', currentValue: 'a', options: [{ value: 'a', name: 'A' }, { value: 'b', name: 'B' }] },
  { id: 'toggle', name: 'Toggle', type: 'boolean', currentValue: false }
]
const modes = { currentModeId: 'code', availableModes: [{ id: 'code', name: 'Code' }, { id: 'plan', name: 'Plan' }] };
const configMode = !!process.env.TEST_ACP_CONFIG_MODE;
if (configMode) configOptions.push({ id: 'agent_mode', name: 'Mode', type: 'select', category: 'mode', currentValue: 'code', options: modes.availableModes.map(({id, name}) => ({value:id, name})) });
if (process.env.TEST_ACP_THINKING) configOptions.push({ id: 'effort', name: 'Effort', type: 'select', category: 'thought_level', currentValue: 'low', options: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }] });
if (process.env.TEST_ACP_KIRO) configOptions.push({ id: 'autopilot', name: 'Autopilot', type: 'select', currentValue: 'on', options: ['on', 'off'].map(value => ({ value, name: value })) });
const session = { configOptions, ...(!configMode && { modes }) };
let pendingPrompt
const permissionKinds = ${JSON.stringify(permissionKinds)}
let permissionIndex = 0
const requestPermission = () => {
  const kind = permissionKinds[permissionIndex]
  const toolCallId = 'tool-' + permissionIndex
  const toolCall = { toolCallId, kind: kind.startsWith('edit-') ? 'edit' : kind, title: 'Tool request' }
  if (kind === 'edit-inside' || kind === 'edit-outside') {
    const path = kind === 'edit-inside' ? 'source/new.txt' : '../outside.txt'
    process.stdout.write(JSON.stringify({jsonrpc: '2.0', method: 'session/update', params: {
      sessionId: 'session', update: { sessionUpdate: 'tool_call', ...toolCall, rawInput: { path } }
    } }) + '\\n')
  }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 'permission-' + permissionIndex, method: 'session/request_permission', params: {
    sessionId: 'session', toolCall,
    options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }]
  } }) + '\\n')
}
createInterface({ input: process.stdin }).on('line', (line) => {
  const input = JSON.parse(line)
  messages.push(input)
  writeFileSync(process.env.TEST_ACP_RECORD, JSON.stringify(messages))
  if (input.method === 'initialize') respond(input.id, { protocolVersion: 1, agentCapabilities: { mcpCapabilities: ${JSON.stringify(mcpCapabilities)}, loadSession: true, sessionCapabilities: ${lifecycle ? '{ resume: {}, close: {}, delete: {} }' : '{}'} } })
  if (input.method === 'session/new') respond(input.id, { sessionId: 'session', ...session })
  if (input.method === 'session/load') { if (${nativeChildren === 'replay'}) native('running'); update('old'); respond(input.id, session) }
  if (input.method === 'session/resume') { if (${nativeChildren === 'replay'}) native('running'); if (${compactCommand}) commands(); respond(input.id, session) }
  if (input.method === 'session/close') respond(input.id, {})
  if (input.method === 'session/delete') respond(input.id, {})
  if (input.method === 'session/set_mode') {
    if (process.env.TEST_ACP_MODE_EFFORT) {
      configOptions.push({ id: 'effort', name: 'Effort', type: 'select', category: 'thought_level', currentValue: 'low', options: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }] })
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'session', update: { sessionUpdate: 'config_option_update', configOptions } } }) + '\\n')
    }
    respond(input.id, {})
  }
  if (input.method === 'session/set_config_option') {
    const option = configOptions.find(option => option.id === input.params.configId)
    if (option && !(option.id === 'model' && process.env.TEST_IGNORE_ACP_MODEL) && !(option.id === 'agent_mode' && process.env.TEST_IGNORE_ACP_MODE) && !(option.id === 'toggle' && process.env.TEST_IGNORE_ACP_TOGGLE)) option.currentValue = input.params.value
    if (option?.id === 'model' && process.env.TEST_ACP_THINKING) configOptions.find(({ id }) => id === 'effort').currentValue = 'low';
    if (option?.id === 'model' && process.env.TEST_MODEL_CATALOG) {
      option.options.push({ value: 'c', name: 'C' })
      configOptions.push({ id: 'effort', name: 'Effort', type: 'select', category: 'thought_level', currentValue: 'high', options: [{ value: 'high', name: 'High' }] })
    }
    respond(input.id, { configOptions })
  }
  if (input.method === 'session/prompt' && process.env.TEST_ACP_NATIVE_OUTCOME) {
    const fixture = process.env.TEST_ACP_NATIVE_OUTCOME;
    if (
      fixture === 'corrupt-history' ||
      fixture === 'corrupt-history-text-only' ||
      fixture === 'corrupt-tool-step' ||
      fixture === 'corrupt-tool-step-text-only'
    ) {
      const errorText = fixture.startsWith('corrupt-tool-step')
        ? '⚠ agent executor error: expected pending tool step at index 3533, got status CORTEX_STEP_STATUS_CANCELED--'
        : '⚠ agent executor error: generating and executing: Error 0, Message: antigravity executor: invalid Gemini function call history: request.contents[147]: functionCall appears before 2 pending functionResponse part(s), Status: , Details: []';
      const sendChunk = (text) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: input.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } }) + '\\n');
      if (input.params.sessionId === 'corrupted-session') {
        if (fixture === 'corrupt-history' || fixture === 'corrupt-tool-step') {
          const { DatabaseSync } = require('node:sqlite');
          const db = new DatabaseSync(require('node:path').join(process.env.GEMINI_HOME, 'antigravity-acp', 'conversations', input.params.sessionId + '.db'));
          db.prepare('INSERT INTO steps VALUES (?, ?, ?)').run(2, 17, Buffer.from(errorText));
          db.close();
        }
        sendChunk('⚠ agent ');
        sendChunk(errorText.slice('⚠ agent '.length));
        respond(input.id, { stopReason: 'end_turn' });
        return;
      }
      sendChunk('Recovered cleanly');
      respond(input.id, { stopReason: 'end_turn' });
      return;
    }
    if (fixture === 'mid-turn-tool-step-recovered' || fixture === 'mid-turn-tool-step-terminal') {
      const sendUpdate = (updatePayload) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: input.params.sessionId, update: updatePayload } }) + '\\n');
      sendUpdate({ sessionUpdate: 'tool_call', toolCallId: 'tool-3533', title: 'Read file', status: 'in_progress' });
      sendUpdate({ sessionUpdate: 'tool_call_update', toolCallId: 'tool-3533', status: 'failed' });
      sendUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '⚠ agent executor error: expected pending tool step at index 3533, got status CORTEX_STEP_STATUS_CANCELED--' } });
      if (fixture === 'mid-turn-tool-step-recovered') {
        sendUpdate({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Continuing after server restart' } });
        sendUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Finished cleanly after recovery.' } });
      }
      respond(input.id, { stopReason: 'end_turn' });
      return;
    }
    if (fixture === 'benign-warning') {
      update('⚠ Careful: ');
      update('check the lockfile first.');
      respond(input.id, { stopReason: 'end_turn' });
      return;
    }
    if (fixture !== 'quoted') {
      const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync(require('node:path').join(process.env.GEMINI_HOME, 'antigravity-acp', 'conversations', 'session.db'));
      const error = fixture === 'quota' ? 'RESOURCE_EXHAUSTED (code 429): Individual quota reached. Resets in 4m42s.' : 'Error 503: auth_not_found';
      db.prepare('INSERT INTO steps VALUES (?, ?, ?)').run(2, 17, Buffer.from(error));
      db.close();
    }
    if (fixture !== 'receipt') process.stdout.write(JSON.stringify({jsonrpc:'2.0',method:'session/update',params:{sessionId:'session',update:{sessionUpdate:'usage_update',size:8192,used:10}}})+'\\n');
    update('503 auth_');
    update('not_found');
    if (fixture === 'missing') pendingPrompt = input.id;
    else respond(input.id, {stopReason:'end_turn'});
    return;
  }
  if (input.method === 'session/prompt') { if (${nativeChildren === true}) native('running'); if (!process.env.TEST_ACP_SILENT_PROMPT) update('new'); if (${holdPrompt} || permissionKinds.length) pendingPrompt = input.id; else respond(input.id, { stopReason: 'end_turn' }); if (permissionKinds.length) requestPermission() }
  if (input.id === 'permission-' + permissionIndex && input.method === undefined) { permissionIndex++; if (permissionIndex < permissionKinds.length) requestPermission(); else respond(pendingPrompt, { stopReason: 'end_turn' }) }
  if (input.method === 'session/prompt' && ${!!nativeChildren}) setTimeout(() => process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:'native-approval',method:'session/request_permission',params:{sessionId:'native-child',toolCall:{toolCallId:'native-tool',kind:'execute',title:'Child command'},options:[{optionId:'allow',name:'Allow',kind:'allow_once'},{optionId:'reject',name:'Reject',kind:'reject_once'}]}})+'\\n'),30)
  if (input.method === 'session/cancel' && input.params.sessionId === 'native-child') native('idle')
  if (input.method === 'session/cancel' && pendingPrompt !== undefined) respond(pendingPrompt, { stopReason: 'cancelled' })
})`,
  )
  return {
    cwd,
    record,
    launch: { command: process.execPath, args: [script], env: { TEST_ACP_RECORD: record } },
  }
}

function run(cwd: string, launch: AgentRun['acpLaunch'], overrides: Partial<AgentRun> = {}) {
  const output: string[] = []
  const sessions: string[] = []
  const run: AgentRun = {
    agent: {
      id: 'agent',
      name: 'Agent',
      provider: 'acp',
      model: 'b',
      instructions: '',
      permission: 'ask',
      endpoint: '',
      acpMode: 'plan',
      acpConfig: { toggle: 'true' },
    },
    acpLaunch: launch,
    cwd,
    prompt: 'hello',
    signal: new AbortController().signal,
    onSession: (id) => sessions.push(id),
    onText: (text) => output.push(text),
    onActivity: () => {},
    approve: async () => 'approve' as const,
    ask: async () => null,
    ...overrides,
  }
  return { run, output, sessions }
}

it('uses an advertised ACP compact command and reports completion', async () => {
  const { cwd, record, launch } = await fixture(false, true, true)
  const events: string[] = []
  const input = run(cwd, launch, {
    sessionId: 'session',
    compact: true,
    prompt: '/compact',
    onEvent: (name) => events.push(name),
  })
  await acpAdapter.run(input.run)
  const messages = JSON.parse(await readFile(record, 'utf8')) as Array<{
    method: string
    params?: { prompt?: Array<{ text?: string }> }
  }>
  expect(messages.find((message) => message.method === 'session/prompt')?.params?.prompt).toEqual([
    { type: 'text', text: '/compact' },
  ])
  expect(events).toContain('dovo/compaction/completed')
})

it('does not report a cancelled ACP compact command as complete', async () => {
  const { cwd, launch } = await fixture(true, true, true)
  const controller = new AbortController()
  const events: string[] = []
  const input = run(cwd, launch, {
    sessionId: 'session',
    compact: true,
    signal: controller.signal,
    onText: () => controller.abort(),
    onEvent: (name) => events.push(name),
  })
  await acpAdapter.run(input.run)
  expect(controller.signal.aborted).toBe(true)
  expect(events).not.toContain('dovo/compaction/completed')
})

it('uses the installed launch, session mode and typed config values', async () => {
  const { cwd, record, launch } = await fixture()
  const boundaries: number[] = []
  const input = run(cwd, launch, {
    onTextBoundary: () => boundaries.push(input.output.join('').length),
  })
  input.run.agent.acpConfig = { ...input.run.agent.acpConfig, model: 'a' }
  await acpAdapter.run(input.run)
  expect(input.output).toEqual(['new'])
  expect(boundaries).toEqual([3])
  expect(input.sessions).toEqual(['session'])
  const messages = JSON.parse(await readFile(record, 'utf8'))
  expect(
    messages.find((item: { method: string }) => item.method === 'session/set_mode').params.modeId,
  ).toBe('plan')
  expect(
    messages
      .filter((item: { method: string }) => item.method === 'session/set_config_option')
      .map((item: { params: unknown }) => item.params),
  ).toEqual([
    { sessionId: 'session', configId: 'model', value: 'b' },
    { sessionId: 'session', configId: 'toggle', type: 'boolean', value: true },
  ])
  expect(
    messages.find((item: { method: string }) => item.method === 'initialize').params
      .clientCapabilities.terminal,
  ).toBe(true)
})

it('fails before prompting when the ACP agent leaves the requested model unchanged', async () => {
  const { cwd, launch, record } = await fixture()
  const input = run(cwd, { ...launch, env: { ...launch.env, TEST_IGNORE_ACP_MODEL: '1' } })
  await expect(acpAdapter.run(input.run)).rejects.toThrow('ACP did not apply Model: b')
  const calls = JSON.parse(await readFile(record, 'utf8'))
  expect(calls.map((call: { method: string }) => call.method)).not.toContain('session/prompt')
})

it('lists the ACP v1 models after a removed choice fails validation', async () => {
  const { cwd, launch } = await fixture()
  const input = run(cwd, launch)
  const agent = {
    ...input.run.agent,
    model: 'removed',
    acpMode: 'removed',
    acpConfig: { removedOption: 'old', toggle: 'removed' },
  }
  const catalog = await acpAdapter.models!(agent, launch)
  expect(catalog.models.map(({ id }) => id)).toEqual(['a', 'b'])
  await expect(
    acpAdapter.run({
      ...input.run,
      agent: { ...agent, acpMode: undefined, acpConfig: undefined },
    }),
  ).rejects.toThrow('ACP configuration model does not offer removed')
})

it('returns the updated ACP v1 model and reasoning options after selection', async () => {
  const { cwd, launch } = await fixture()
  const configured = { ...launch, env: { ...launch.env, TEST_MODEL_CATALOG: '1' } }
  const input = run(cwd, configured)
  const catalog = await acpAdapter.models!(input.run.agent, configured)
  expect(catalog.models.map(({ id }) => id)).toEqual(['a', 'b', 'c'])
  expect(catalog.models.find(({ id }) => id === 'b')).toMatchObject({
    isDefault: true,
    defaultReasoning: 'high',
  })
  expect(catalog.reasoning).toEqual([{ id: 'high', name: 'High' }])
})

it('discovers and applies ACP v1 mode config options without legacy session modes', async () => {
  const { cwd, launch, record } = await fixture()
  const configured = { ...launch, env: { ...launch.env, TEST_ACP_CONFIG_MODE: '1' } }
  const input = run(cwd, configured)
  const catalog = await acpAdapter.models!(input.run.agent, configured)
  expect(catalog.acp?.modes).toEqual([
    { id: 'code', name: 'Code' },
    { id: 'plan', name: 'Plan' },
  ])
  input.run.agent.permission = 'read-only'
  input.run.agent.acpMode = 'code'
  await acpAdapter.run(input.run)
  expect(input.output).toEqual(['new'])
  const messages = JSON.parse(await readFile(record, 'utf8')) as Array<{
    method: string
    params?: unknown
  }>
  expect(
    messages.find((message) => message.method === 'session/set_config_option')?.params,
  ).toEqual({
    sessionId: 'session',
    configId: 'agent_mode',
    value: 'plan',
  })
  expect(messages.map(({ method }) => method)).not.toContain('session/set_mode')
})

it('does not prompt when an ACP v1 agent fails to apply the required read-only mode', async () => {
  const { cwd, launch, record } = await fixture()
  const input = run(cwd, {
    ...launch,
    env: { ...launch.env, TEST_ACP_CONFIG_MODE: '1', TEST_IGNORE_ACP_MODE: '1' },
  })
  input.run.agent.permission = 'read-only'
  await expect(acpAdapter.run(input.run)).rejects.toThrow('ACP did not apply Mode: plan')
  const messages = JSON.parse(await readFile(record, 'utf8')) as Array<{ method: string }>
  expect(messages.map(({ method }) => method)).not.toContain('session/prompt')
})

it('applies reasoning announced after an ACP v1 legacy mode change', async () => {
  const { cwd, launch, record } = await fixture()
  const configured = { ...launch, env: { ...launch.env, TEST_ACP_MODE_EFFORT: '1' } }
  const input = run(cwd, configured)
  input.run.agent.model = ''
  const catalog = await acpAdapter.models!(input.run.agent, configured)
  expect(catalog.reasoning.map(({ id }) => id)).toEqual(['low', 'high'])
  input.run.agent.reasoning = 'high'
  await acpAdapter.run(input.run)
  const messages = JSON.parse(await readFile(record, 'utf8')) as Array<{
    method: string
    params?: unknown
  }>
  expect(messages).toContainEqual(
    expect.objectContaining({
      method: 'session/set_config_option',
      params: { sessionId: 'session', configId: 'effort', value: 'high' },
    }),
  )
})

it('detects rejected ACP v1 boolean settings in discovery and execution', async () => {
  const { cwd, launch, record } = await fixture()
  const configured = { ...launch, env: { ...launch.env, TEST_IGNORE_ACP_TOGGLE: '1' } }
  const input = run(cwd, configured)
  await expect(acpAdapter.models!(input.run.agent, configured)).rejects.toThrow(
    'ACP did not apply Toggle: true',
  )
  await expect(acpAdapter.run(input.run)).rejects.toThrow('ACP did not apply Toggle: true')
  const messages = JSON.parse(await readFile(record, 'utf8')) as Array<{ method: string }>
  expect(messages.map(({ method }) => method)).not.toContain('session/prompt')
})

it('turns Kiro Autopilot off before an ACP v1 supervised prompt', async () => {
  const { cwd, launch, record } = await fixture()
  const input = run(cwd, {
    ...launch,
    args: [...launch.args, '--agent-engine=v3'],
    env: { ...launch.env, TEST_ACP_KIRO: '1' },
  })
  input.run.agent.acpInstallationId = 'kiro'
  input.run.agent.acpConfig = { autopilot: 'on' }
  await acpAdapter.run(input.run)
  const messages = JSON.parse(await readFile(record, 'utf8')) as Array<{
    method: string
    params?: { configId?: string; value?: string }
  }>
  expect(messages.find(({ params }) => params?.configId === 'autopilot')?.params?.value).toBe('off')
})

it('does not append replayed messages while loading a session', async () => {
  const { cwd, launch } = await fixture()
  const input = run(cwd, launch, { sessionId: 'session' })
  await acpAdapter.run(input.run)
  expect(input.output).toEqual(['new'])
})

it('prefers replay-free resume and closes the active session when supported', async () => {
  const { cwd, record, launch } = await fixture(false, true)
  const input = run(cwd, launch, { sessionId: 'session' })
  await acpAdapter.run(input.run)
  const messages = JSON.parse(await readFile(record, 'utf8'))
  expect(messages.some((item: { method: string }) => item.method === 'session/resume')).toBe(true)
  expect(messages.some((item: { method: string }) => item.method === 'session/load')).toBe(false)
  expect(messages.some((item: { method: string }) => item.method === 'session/close')).toBe(true)
})
it('keeps the ACP connection and session for a follow-up turn', async () => {
  const { cwd, record, launch } = await fixture(false, true)
  const pressure = vi.spyOn(warmProcesses, 'releaseIdleProvider').mockReturnValue(false)
  const first = run(cwd, launch, { taskId: 'warm-acp-task' })
  const second = run(cwd, launch, { taskId: 'warm-acp-task', sessionId: 'session' })
  try {
    await acpAdapter.run(first.run)
    await acpAdapter.run(second.run)
    const messages = JSON.parse(await readFile(record, 'utf8')) as Array<{ method: string }>
    expect(messages.filter((item) => item.method === 'initialize')).toHaveLength(1)
    expect(messages.filter((item) => item.method === 'session/new')).toHaveLength(1)
    expect(messages.filter((item) => item.method === 'session/prompt')).toHaveLength(2)
    expect(messages.some((item) => item.method === 'session/close')).toBe(false)
    expect(first.output).toEqual(['new'])
    expect(second.output).toEqual(['new'])
  } finally {
    await acpAdapter.dispose?.()
    pressure.mockRestore()
  }
})

it('applies Antigravity model and reasoning changes in the same idle session', async () => {
  const { cwd, record, launch } = await fixture(false, true)
  const adapter = createAcpAdapter()
  const pressure = vi.spyOn(warmProcesses, 'releaseIdleProvider').mockReturnValue(false)
  const input = run(
    cwd,
    { ...launch, env: { ...launch.env, TEST_ACP_THINKING: '1', TEST_ACP_CONFIG_MODE: '1' } },
    {
      taskId: 'antigravity-selection',
    },
  )
  const agent = { ...input.run.agent, acpInstallationId: 'antigravity-acp', reasoning: 'high' }
  try {
    await adapter.run({ ...input.run, agent })
    const resume = { ...input.run, sessionId: 'session' }
    await adapter.run({ ...resume, agent: { ...agent, model: 'a' } })
    await adapter.run({ ...resume, agent: { ...agent, model: 'a', reasoning: 'low' } })
    const messages: Array<{
      method: string
      params: { configId?: string; value?: string | boolean }
    }> = JSON.parse(await readFile(record, 'utf8'))
    expect(
      messages.map(({ method }) => method).filter((method) => method.startsWith('session/')),
    ).toEqual([
      'session/new',
      'session/set_config_option',
      'session/set_config_option',
      'session/set_config_option',
      'session/set_config_option',
      'session/prompt',
      'session/set_config_option',
      'session/set_config_option',
      'session/prompt',
      'session/set_config_option',
      'session/prompt',
    ])
    expect(
      messages
        .filter(({ method }) => method === 'session/set_config_option')
        .map(({ params }) => [params.configId, params.value]),
    ).toEqual([
      ['model', 'b'],
      ['effort', 'high'],
      ['toggle', true],
      ['agent_mode', 'plan'],
      ['model', 'a'],
      ['effort', 'high'],
      ['effort', 'low'],
    ])
    expect(input.output).toEqual(['new', 'new', 'new'])

    await adapter.run({
      ...resume,
      agent: { ...agent, model: 'a', reasoning: 'low', configDirectory: 'another-profile' },
    })
    const restarted: Array<{ method: string }> = JSON.parse(await readFile(record, 'utf8'))
    expect(restarted.map(({ method }) => method).slice(0, 2)).toEqual([
      'initialize',
      'session/resume',
    ])
  } finally {
    await adapter.dispose?.()
    pressure.mockRestore()
  }
})

async function antigravityFailureFixture(
  mode:
    | 'receipt'
    | 'missing'
    | 'quoted'
    | 'quota'
    | 'corrupt-history'
    | 'corrupt-history-text-only'
    | 'corrupt-tool-step'
    | 'corrupt-tool-step-text-only'
    | 'mid-turn-tool-step-recovered'
    | 'mid-turn-tool-step-terminal'
    | 'benign-warning',
  overrides: Partial<AgentRun> = {},
) {
  const { cwd, launch } = await fixture(false, true)
  const profile = join(cwd, 'profile')
  const directory = join(profile, 'antigravity-acp', 'conversations')
  await mkdir(directory, { recursive: true })
  const dbName = `${overrides.sessionId ?? 'session'}.db`
  const db = new Database(join(directory, dbName))
  try {
    db.exec('CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, step_payload BLOB)')
    db.prepare('INSERT INTO steps VALUES (?, ?, ?)').run(1, 17, Buffer.from('503 auth_not_found'))
  } finally {
    db.close()
  }
  const input = run(
    cwd,
    {
      ...launch,
      env: { ...launch.env, GEMINI_HOME: profile, TEST_ACP_NATIVE_OUTCOME: mode },
    },
    { signal: AbortSignal.timeout(3000), ...overrides },
  )
  input.run.agent.acpInstallationId = 'antigravity-acp'
  return input
}

it.each(['receipt', 'missing'] as const)(
  'reports a current Antigravity auth failure with %s ACP receipt',
  async (mode) => {
    const { run } = await antigravityFailureFixture(mode)
    await expect(acpAdapter.run(run)).rejects.toMatchObject({
      kind: 'authentication',
      message: expect.stringContaining('503 auth_not_found'),
    })
    expect(run.signal.aborted).toBe(false)
  },
)

it('does not use quota updates, quoted errors or an older Antigravity log row as a terminal failure', async () => {
  const input = await antigravityFailureFixture('quoted')
  await acpAdapter.run(input.run)
  expect(input.output.join('')).toBe('503 auth_not_found')
})

it('captures the reset time from an owned Antigravity terminal quota failure', async () => {
  const { run } = await antigravityFailureFixture('quota')
  const before = Date.now()
  const failure = await acpAdapter.run(run).catch((cause: unknown) => cause)
  expect(failure).toMatchObject({
    kind: 'quota',
    quotaResetAt: expect.any(Number),
    message: expect.stringContaining('Quota resets at'),
  })
  const { quotaResetAt } = failure as { quotaResetAt: number }
  expect(quotaResetAt).toBeGreaterThanOrEqual(before + 282000)
  expect(quotaResetAt).toBeLessThanOrEqual(Date.now() + 282000)
})

it.each([
  'corrupt-history',
  'corrupt-history-text-only',
  'corrupt-tool-step',
  'corrupt-tool-step-text-only',
] as const)(
  'recovers a corrupted Antigravity history (%s) into a fresh session without polluting output',
  async (mode) => {
    const input = await antigravityFailureFixture(mode, { sessionId: 'corrupted-session' })
    const acceptedCalls = vi.fn<() => void>()
    input.run.onPromptAccepted = acceptedCalls
    const fresh = vi.fn<(failedRun: AgentRun) => Promise<AgentRun>>(async (failedRun) => ({
      ...failedRun,
      sessionId: undefined,
      prompt: 'Bounded history + retry',
    }))
    const adapter = recoverContext(acpAdapter, fresh, () => false)
    await adapter.run(input.run)
    expect(fresh).toHaveBeenCalledTimes(1)
    expect(acceptedCalls).toHaveBeenCalled()
    expect(input.output.join('')).toBe('Recovered cleanly')
    expect(input.output.join('')).not.toContain('agent executor error')
  },
)

it('routes a mid-turn recovered Antigravity tool-step error banner to activity instead of assistant output', async () => {
  const activities: string[] = []
  const input = await antigravityFailureFixture('mid-turn-tool-step-recovered', {
    onActivity: (text) => activities.push(text),
  })
  await acpAdapter.run(input.run)
  expect(input.output.join('')).toBe('Finished cleanly after recovery.')
  expect(input.output.join('')).not.toContain('agent executor error')
  expect(activities.some((entry) => entry.includes('CORTEX_STEP_STATUS_CANCELED'))).toBe(true)
})

it('fails a mid-turn terminal Antigravity tool-step error instead of leaking raw banner text as a reply', async () => {
  const input = await antigravityFailureFixture('mid-turn-tool-step-terminal')
  await expect(acpAdapter.run(input.run)).rejects.toThrow(/CORTEX_STEP_STATUS_CANCELED/)
  expect(input.output.join('')).toBe('')
})

it('flushes normal Antigravity replies that start with a warning symbol', async () => {
  const input = await antigravityFailureFixture('benign-warning')
  await acpAdapter.run(input.run)
  expect(input.output.join('')).toBe('⚠ Careful: check the lockfile first.')
})

it('selects the restrictive mode for a tools-none turn', async () => {
  const { cwd, launch } = await fixture()
  const input = run(cwd, launch, { tools: 'none' })
  await acpAdapter.run(input.run)
  expect(input.output).toEqual(['new'])
})
it('closes and deletes an ephemeral ACP utility session when supported', async () => {
  const { cwd, record, launch } = await fixture(false, true)
  await acpAdapter.run(run(cwd, launch, { ephemeral: true }).run)
  const messages = JSON.parse(await readFile(record, 'utf8')) as Array<{ method: string }>
  expect(messages.map((item) => item.method)).toContain('session/close')
  expect(messages.map((item) => item.method)).toContain('session/delete')
})

it('auto-accepts ACP edits only when the reported paths are inside the thread workspace', async () => {
  const { cwd, record, launch } = await fixture(false, false, false, [
    'edit-inside',
    'edit-outside',
    'edit',
    'execute',
  ])
  const approve = vi.fn<AgentRun['approve']>(async () => 'deny' as const)
  const input = run(cwd, launch, { approve })
  input.run.agent.permission = 'workspace-write'
  await acpAdapter.run(input.run)
  const messages = JSON.parse(await readFile(record, 'utf8')) as Array<{
    id?: string | number
    result?: { outcome?: { optionId?: string } }
  }>
  expect(
    messages
      .filter((message) => typeof message.id === 'string' && message.id.startsWith('permission-'))
      .map((message) => message.result?.outcome?.optionId),
  ).toEqual(['allow', 'reject', 'reject', 'reject'])
  expect(approve).toHaveBeenCalledTimes(3)
})
it('classifies ACP fetch permissions independently of display titles and keeps edits supervised', async () => {
  const { cwd, launch } = await fixture(false, false, false, ['fetch', 'edit', 'execute'])
  const approve = vi.fn<AgentRun['approve']>(async () => 'approve' as const)
  const input = run(cwd, launch, { approve })
  input.run.agent.permission = 'ask'
  await acpAdapter.run(input.run)
  expect(approve.mock.calls.map(([title, , kind]) => ({ title, kind }))).toEqual([
    { title: 'Tool request', kind: 'web' },
    { title: 'Tool request', kind: undefined },
    { title: 'Tool request', kind: undefined },
  ])
})

it('acknowledges cancellation without treating it as prompt acceptance', async () => {
  const { cwd, record, launch } = await fixture(true)
  const controller = new AbortController()
  const onPromptAccepted = vi.fn<() => void>()
  const input = run(
    cwd,
    { ...launch, env: { ...launch.env, TEST_ACP_SILENT_PROMPT: '1' } },
    { signal: controller.signal, onPromptAccepted },
  )
  const running = acpAdapter.run(input.run)
  for (let tries = 0; tries < 100; tries++) {
    const messages = await readFile(record, 'utf8')
      .then((value) => JSON.parse(value))
      .catch(() => [])
    if (messages.some((item: { method: string }) => item.method === 'session/prompt')) break
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  controller.abort()
  await running
  const messages = JSON.parse(await readFile(record, 'utf8'))
  expect(messages.some((item: { method: string }) => item.method === 'session/cancel')).toBe(true)
  expect(onPromptAccepted).not.toHaveBeenCalled()
})

it.each([true, false])(
  'restores a child announced before resume/load returns (resume=%s)',
  async (resume) => {
    const f = await fixture(false, resume, false, [], 'replay')
    const adapter = createAcpAdapter()
    const events = vi.fn<NonNullable<AgentRun['onSubagentEvent']>>()
    const approve = vi.fn<NonNullable<AgentRun['nativeAgentInteractions']>['approve']>(
      async () => 'approve',
    )
    let control: Parameters<NonNullable<AgentRun['onNativeSession']>>[0] | undefined
    const input = run(f.cwd, f.launch, {
      taskId: 'restored-thread',
      sessionId: 'session',
      onSubagentEvent: events,
      onNativeSession: (session) => {
        control = session
      },
      nativeAgentInteractions: { approve, ask: async () => null },
    })
    try {
      await adapter.run(input.run)
      expect(input.output).toEqual(['new'])
      expect(events).toHaveBeenCalledWith(
        'subagent_update',
        expect.objectContaining({
          update: expect.objectContaining({
            sessionId: 'native-child',
            state: { state: 'running' },
          }),
        }),
        'session',
      )
      await vi.waitFor(() => expect(approve).toHaveBeenCalledOnce())
      await control?.stop('native-child')
      await vi.waitFor(() =>
        expect(events).toHaveBeenCalledWith(
          'subagent_update',
          expect.objectContaining({
            update: expect.objectContaining({
              sessionId: 'native-child',
              state: { state: 'idle' },
            }),
          }),
          'session',
        ),
      )
    } finally {
      await adapter.dispose?.()
    }
  },
)

it('keeps ACP child traffic and controls connected after the parent returns and under pressure', async () => {
  const f = await fixture(false, false, false, [], true)
  const pressure = vi.spyOn(warmProcesses, 'releaseIdleProvider').mockReturnValue(true)
  const approve = vi.fn<NonNullable<AgentRun['nativeAgentInteractions']>['approve']>(
    async () => 'approve' as const,
  )
  const native = vi.fn<NonNullable<AgentRun['onSubagentEvent']>>()
  let control: Parameters<NonNullable<AgentRun['onNativeSession']>>[0] | undefined
  const input = run(f.cwd, f.launch, {
    taskId: 'native-acp',
    onSubagentEvent: native,
    onNativeSession: (session) => {
      control = session
    },
    nativeAgentInteractions: { approve, ask: async () => null },
  })
  try {
    await acpAdapter.run(input.run)
    await vi.waitFor(() => expect(approve).toHaveBeenCalledOnce())
    expect(native).not.toHaveBeenCalledWith('dovo/session/closed', {}, 'session')
    await acpAdapter.run({ ...input.run, sessionId: 'session' })
    const frames = JSON.parse(await readFile(f.record, 'utf8')) as Array<{ method: string }>
    expect(frames.filter((frame) => frame.method === 'initialize')).toHaveLength(1)
    await control?.stop('native-child')
    await vi.waitFor(() =>
      expect(native).toHaveBeenCalledWith(
        'subagent_update',
        expect.objectContaining({
          update: expect.objectContaining({ sessionId: 'native-child', state: { state: 'idle' } }),
        }),
        'session',
      ),
    )
  } finally {
    await acpAdapter.dispose?.()
    pressure.mockRestore()
  }
})

it('reports a real idle process exit to the current owner after warm-session reuse', async () => {
  const f = await fixture(false, false, false, [], true)
  const adapter = createAcpAdapter()
  const first = vi.fn<NonNullable<AgentRun['onSubagentEvent']>>()
  const current = vi.fn<NonNullable<AgentRun['onSubagentEvent']>>()
  const startup = vi.fn<NonNullable<AgentRun['onStartup']>>()
  let child: Parameters<NonNullable<AgentRun['onOwnedProcess']>>[0] | undefined
  const input = run(f.cwd, f.launch, {
    taskId: 'rebound',
    onSubagentEvent: first,
    onStartup: startup,
    onOwnedProcess: (value) => {
      child = value
    },
  })
  try {
    await adapter.run(input.run)
    expect(startup.mock.calls).toEqual([['initializing'], ['opening-session'], ['sending-prompt']])
    startup.mockClear()
    await adapter.run({ ...input.run, sessionId: 'session', onSubagentEvent: current })
    expect(startup.mock.calls).toEqual([['sending-prompt']])
    if (!child) throw new Error('Missing provider process')
    child.kill()
    await vi.waitFor(() =>
      expect(current).toHaveBeenCalledWith('dovo/session/closed', {}, 'session'),
    )
    expect(first).not.toHaveBeenCalledWith('dovo/session/closed', {}, 'session')
  } finally {
    await adapter.dispose?.()
  }
})

it.each(['on-request', 'never'] as const)(
  'honors explicit %s in ACP native permission requests',
  async (approvalPolicy) => {
    const { cwd, record, launch } = await fixture(false, false, false, ['edit', 'execute'])
    const approve = vi.fn<AgentRun['approve']>(async () => 'deny')
    const input = run(cwd, launch, { approve })
    input.run.agent.permission = 'workspace-write'
    input.run.agent.approvalPolicy = approvalPolicy
    await acpAdapter.run(input.run)
    const messages: Array<{ id?: string; result?: { outcome?: { optionId?: string } } }> =
      JSON.parse(await readFile(record, 'utf8'))
    for (const id of ['permission-0', 'permission-1'])
      expect(messages.find((message) => message.id === id)?.result?.outcome?.optionId).toBe(
        approvalPolicy === 'never' ? 'allow' : 'reject',
      )
    expect(approve).toHaveBeenCalledTimes(approvalPolicy === 'never' ? 0 : 2)
  },
)

it.each([true, false])(
  'negotiates opted-in MCP-over-ACP only when advertised=%s, retaining HTTP fallback',
  async (supported) => {
    const adapter = createAcpAdapter()
    const { cwd, launch, record } = await fixture(false, false, false, [], false, {
      acp: supported,
      http: true,
    })
    const input = run(cwd, launch)
    input.run.taskId = 'mcp-task'
    input.run.agent.resources = decode(resourceSettingsSchema, {
      mcpServers: [
        {
          name: 'native',
          enabled: true,
          transport: 'http',
          acpTransport: true,
          url: 'http://127.0.0.1:1234/mcp',
          headerValues: { Authorization: 'Bearer fixture-secret' },
        },
      ],
    })
    try {
      await adapter.run(input.run)
      await adapter.run({ ...input.run, sessionId: 'session' })
      const messages: Array<{
        method: string
        params?: {
          protocolVersion?: number
          mcpServers?: Array<{ type?: string; serverId?: string }>
        }
      }> = JSON.parse(await readFile(record, 'utf8'))
      expect(
        messages.find((message) => message.method === 'initialize')?.params?.protocolVersion,
      ).toBe(1)
      const declarations = messages.find((message) => message.method === 'session/new')?.params
        ?.mcpServers
      expect(declarations?.[0].type).toBe(supported ? 'acp' : 'http')
      expect(Boolean(declarations?.[0].serverId)).toBe(supported)
      expect(JSON.stringify(declarations).includes('fixture-secret')).toBe(!supported)
    } finally {
      await adapter.dispose?.()
    }
  },
)

it('rejects tool-free image review before prompting an agent without image capability', async () => {
  const { cwd, launch, record } = await fixture()
  const { run: input } = run(cwd, launch, { tools: 'none' })
  input.attachments = [
    {
      id: 'image',
      name: 'shot.png',
      mime: 'image/png',
      size: 1,
      path: join(cwd, 'shot.png'),
      data: 'AA==',
    },
  ]
  await expect(acpAdapter.run(input)).rejects.toThrow('does not accept image input')
  const messages = JSON.parse(await readFile(record, 'utf8')) as { method?: string }[]
  expect(messages.some((message) => message.method === 'session/prompt')).toBe(false)
})

it('omits MCP servers in tool-free ACP v1 runs and reuses warm sessions across DOVO_TASK_RUN_ID changes', async () => {
  const { cwd, record, launch } = await fixture(false, true)
  const adapter = createAcpAdapter()
  const pressure = vi.spyOn(warmProcesses, 'releaseIdleProvider').mockReturnValue(false)
  const base = run(cwd, launch, { taskId: 'warm-dovo-task' })
  const dovoServer = (attempt: string) =>
    taskToolsServer('warm-dovo-task', 1234, 'token', '127.0.0.1', false, false, attempt)
  try {
    await adapter.run({
      ...base.run,
      tools: 'none',
      agent: {
        ...base.run.agent,
        resources: decode(resourceSettingsSchema, { mcpServers: [dovoServer('text-only')] }),
      },
    })
    const textOnlyNew = (
      JSON.parse(await readFile(record, 'utf8')) as Array<{
        method?: string
        params?: { mcpServers?: unknown[] }
      }>
    ).find((message) => message.method === 'session/new')
    expect(textOnlyNew?.params?.mcpServers).toEqual([])

    await adapter.run({
      ...base.run,
      agent: {
        ...base.run.agent,
        resources: decode(resourceSettingsSchema, { mcpServers: [dovoServer('attempt-1')] }),
      },
    })
    await adapter.run({
      ...base.run,
      sessionId: 'session',
      agent: {
        ...base.run.agent,
        resources: decode(resourceSettingsSchema, { mcpServers: [dovoServer('attempt-2')] }),
      },
    })
    const reused = JSON.parse(await readFile(record, 'utf8')) as Array<{ method?: string }>
    expect(reused.filter((message) => message.method === 'initialize')).toHaveLength(1)
    expect(reused.filter((message) => message.method === 'session/new')).toHaveLength(1)
    expect(reused.filter((message) => message.method === 'session/prompt')).toHaveLength(2)

    await adapter.run({
      ...base.run,
      sessionId: 'session',
      linkedDirectories: [{ id: 'link-1', path: cwd, access: 'read-only' }],
      agent: {
        ...base.run.agent,
        resources: decode(resourceSettingsSchema, { mcpServers: [dovoServer('attempt-3')] }),
      },
    })
    const restarted = JSON.parse(await readFile(record, 'utf8')) as Array<{ method?: string }>
    expect(restarted.map((message) => message.method).slice(0, 2)).toEqual([
      'initialize',
      'session/resume',
    ])
  } finally {
    await adapter.dispose?.()
    pressure.mockRestore()
  }
})

it('mediates ACP v1 permission requests for owned dovo_task tools without allowing spoofing', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'dovo-acp-dovo-perm-'))
  dirs.push(cwd)
  const script = join(cwd, 'agent.cjs')
  const record = join(cwd, 'messages.json')
  const requests = [
    {
      id: 'ask-q',
      update: {
        toolCallId: 'c1',
        name: 'mcp__dovo_task__ask_question',
        kind: 'other',
        title: 'Ask',
      },
      perm: { toolCallId: 'c1', name: null, kind: null, title: 'Ask' },
    },
    {
      id: 'agy-todos',
      perm: { toolCallId: 'c2', name: 'mcp_dovo_task_todos', kind: 'other', title: 'Todos' },
    },
    {
      id: 'slash-a2ui',
      perm: { toolCallId: 'c3', kind: 'other', title: 'dovo_task/a2ui' },
    },
    {
      id: 'meta-browser',
      perm: {
        toolCallId: 'c4',
        kind: 'other',
        title: 'Browser',
        _meta: { mcp: { server: 'dovo_task', tool: 'browser' } },
      },
    },
    {
      id: 'code-mode',
      perm: { toolCallId: 'c5', name: 'mcp__dovo_task__code', kind: 'other', title: 'Code' },
    },
    {
      id: 'terminal-run',
      perm: { toolCallId: 'c6', name: 'mcp__dovo_task__terminal_run', kind: 'other', title: 'Run' },
    },
    {
      id: 'other-mcp',
      perm: { toolCallId: 'c7', name: 'mcp__other__todos', kind: 'other', title: 'Other' },
    },
    {
      id: 'spoofed-title',
      perm: {
        toolCallId: 'c8',
        kind: 'execute',
        title: 'mcp__dovo_task__todos',
      },
    },
  ]
  await writeFile(
    script,
    `
const { createInterface } = require('node:readline')
const { writeFileSync } = require('node:fs')
const requests = ${JSON.stringify(requests)}
const results = {}
let pendingPrompt
let index = 0
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n')
const next = () => {
  if (index >= requests.length) {
    writeFileSync(process.env.TEST_ACP_RECORD, JSON.stringify(results))
    send({ id: pendingPrompt, result: { stopReason: 'end_turn' } })
    return
  }
  const item = requests[index]
  if (item.update)
    send({ method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'tool_call', ...item.update } } })
  send({
    id: item.id,
    method: 'session/request_permission',
    params: {
      sessionId: 's',
      toolCall: item.perm,
      options: [
        { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
        { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
      ],
    },
  })
}
createInterface({ input: process.stdin }).on('line', (line) => {
  const input = JSON.parse(line)
  if (input.method === 'initialize') send({ id: input.id, result: { protocolVersion: 1, agentCapabilities: {} } })
  else if (input.method === 'session/new') send({ id: input.id, result: { sessionId: 's', modes: { currentModeId: 'code', availableModes: [{ id: 'code', name: 'Code' }, { id: 'plan', name: 'Plan' }] } } })
  else if (input.method === 'session/set_mode') send({ id: input.id, result: {} })
  else if (input.method === 'session/prompt') { pendingPrompt = input.id; next() }
  else if (input.method === undefined && requests[index] && input.id === requests[index].id) {
    results[input.id] = input.result?.outcome?.optionId
    index++
    next()
  }
})`,
  )
  const launch = { command: process.execPath, args: [script], env: { TEST_ACP_RECORD: record } }
  const runCase = async (
    permission: AgentRun['agent']['permission'],
    servers: ReturnType<typeof taskToolsServer>[],
  ) => {
    const approvals: string[] = []
    const input = run(cwd, launch, {
      taskId: 'owner-task',
      approve: async (title) => {
        approvals.push(title)
        return 'deny'
      },
    })
    input.run.agent.permission = permission
    input.run.agent.model = ''
    input.run.agent.acpMode = undefined
    input.run.agent.acpConfig = undefined
    input.run.agent.resources = decode(resourceSettingsSchema, { mcpServers: servers })
    await acpAdapter.run(input.run)
    return {
      outcomes: JSON.parse(await readFile(record, 'utf8')) as Record<string, string>,
      approvals,
    }
  }

  const readOnly = await runCase('read-only', [
    taskToolsServer('owner-task', 1234, 'token', '127.0.0.1', true, false, 'run-1'),
  ])
  expect(readOnly.outcomes).toEqual({
    'ask-q': 'allow',
    'agy-todos': 'allow',
    'slash-a2ui': 'allow',
    'meta-browser': 'allow',
    'code-mode': 'allow',
    'terminal-run': 'reject',
    'other-mcp': 'reject',
    'spoofed-title': 'reject',
  })
  expect(readOnly.approvals).toEqual([])

  // A colliding user MCP server named `dovo` disables single-underscore `mcp_dovo_task_*` auto-allow.
  const colliding = await runCase('read-only', [
    taskToolsServer('owner-task', 1234, 'token', '127.0.0.1', true, false, 'run-1'),
    {
      name: 'dovo',
      enabled: true,
      transport: 'stdio',
      command: process.execPath,
      args: [],
      url: '',
      bearerTokenEnv: '',
      env: {},
      headerEnv: {},
    },
  ])
  expect(colliding.outcomes['agy-todos']).toBe('reject')
  expect(colliding.outcomes['ask-q']).toBe('allow')

  // In supervised mode, always-safe conversation tools auto-allow while mutating/code tools still ask.
  const supervised = await runCase('ask', [
    taskToolsServer('owner-task', 1234, 'token', '127.0.0.1', false, false, 'run-1'),
  ])
  expect(supervised.outcomes).toEqual({
    'ask-q': 'allow',
    'agy-todos': 'allow',
    'slash-a2ui': 'allow',
    'meta-browser': 'reject',
    'code-mode': 'reject',
    'terminal-run': 'reject',
    'other-mcp': 'reject',
    'spoofed-title': 'reject',
  })
  expect(supervised.approvals).toEqual(['Browser', 'Code', 'Run', 'Other', 'mcp__dovo_task__todos'])

  // Without an owned dovo_task server, even qualified names are denied in read-only mode.
  const unowned = await runCase('read-only', [])
  expect(Object.values(unowned.outcomes)).toEqual(requests.map(() => 'reject'))
})

it('runs real dovo_task MCP tools through an ACP v1 session in read-only mode', async () => {
  const workspace = await runtimeFixture()
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'acp-v1-real-dovo-tools-owner-token-32',
    port: 0,
  })
  const adapter = createAcpAdapter()
  const dir = await mkdtemp(join(tmpdir(), 'dovo-acp-e2e-v1-'))
  dirs.push(dir)
  try {
    const script = join(dir, 'mcp-acp-agent.cjs')
    await writeFile(
      script,
      `
const { createInterface } = require('node:readline')
const { spawn } = require('node:child_process')
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n')
let mcpChild
let mcpId = 1
const pendingMcp = new Map()
const startMcp = (server) => {
  const env = { ...process.env, ...Object.fromEntries((server.env || []).map((e) => [e.name, e.value])) }
  mcpChild = spawn(server.command, server.args, { env, stdio: ['pipe', 'pipe', 'ignore'] })
  createInterface({ input: mcpChild.stdout }).on('line', (line) => {
    const msg = JSON.parse(line)
    if (msg.id && pendingMcp.has(msg.id)) {
      const { resolve, reject } = pendingMcp.get(msg.id)
      pendingMcp.delete(msg.id)
      if (msg.error) reject(new Error(msg.error.message))
      else resolve(msg.result)
    }
  })
}
const mcpReq = (method, params) => new Promise((resolve, reject) => {
  const id = mcpId++
  pendingMcp.set(id, { resolve, reject })
  mcpChild.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\\n')
})
const mcpNotify = (method, params) => {
  mcpChild.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\\n')
}
const pendingPerm = new Map()
const askPerm = (id, name) => new Promise((resolve) => {
  pendingPerm.set(id, resolve)
  send({
    id,
    method: 'session/request_permission',
    params: {
      sessionId: 's-e2e',
      toolCall: { toolCallId: id, name: 'mcp_dovo_task_' + name, kind: 'other', title: name },
      options: [
        { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
        { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
      ],
    },
  })
})
createInterface({ input: process.stdin }).on('line', async (line) => {
  const input = JSON.parse(line)
  if (input.method === undefined && pendingPerm.has(input.id)) {
    const resolve = pendingPerm.get(input.id)
    pendingPerm.delete(input.id)
    resolve(input.result?.outcome?.optionId)
    return
  }
  if (input.method === 'initialize') {
    send({ id: input.id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { close: {} } } } })
  } else if (input.method === 'session/new') {
    const dovo = (input.params.mcpServers || []).find((s) => s.name === 'dovo_task')
    if (dovo) {
      startMcp(dovo)
      await mcpReq('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'acp-e2e', version: '1' } })
      mcpNotify('notifications/initialized', {})
    }
    send({ id: input.id, result: { sessionId: 's-e2e', modes: { currentModeId: 'code', availableModes: [{ id: 'code', name: 'Code' }, { id: 'plan', name: 'Plan' }] } } })
  } else if (input.method === 'session/set_mode') {
    send({ id: input.id, result: {} })
  } else if (input.method === 'session/prompt') {
    const permTodos = await askPerm('p-todos', 'todos')
    const permCode = await askPerm('p-code', 'code')
    const permTerm = await askPerm('p-term', 'terminal_run')
    const todosRes = permTodos === 'allow'
      ? await mcpReq('tools/call', { name: 'todos', arguments: { action: 'set', items: [{ text: 'Verified via ACP', status: 'in-progress' }] } })
      : { isError: true }
    const helpRes = await mcpReq('tools/call', { name: 'dovo_help', arguments: { action: 'search', query: 'acp' } })
    const codeRes = permCode === 'allow'
      ? await mcpReq('tools/call', { name: 'code', arguments: { code: 'return await tools.dovo.a2ui({ action: "catalog" })' } })
      : { isError: true }
    const summary = JSON.stringify({
      permTodos,
      permCode,
      permTerm,
      todosOk: !todosRes.isError,
      helpOk: !helpRes.isError,
      codeOk: !codeRes.isError,
    })
    send({ method: 'session/update', params: { sessionId: 's-e2e', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: summary } } } })
    send({ id: input.id, result: { stopReason: 'end_turn' } })
  } else if (input.method === 'session/close') {
    if (mcpChild) mcpChild.kill()
    send({ id: input.id, result: {} })
  }
})`,
    )
    const services = runtime.services
    services.store.update(() => workspace.workspace)
    vi.spyOn(services.agents, 'get').mockResolvedValue({
      ...adapter,
      run: (input) =>
        adapter.run({
          ...input,
          acpLaunch: { command: process.execPath, args: [script], env: {} },
        }),
    })
    const task = services.tasks.create({
      title: 'ACP v1 real dovo_task',
      repositoryId: 'repo',
      agentId: '',
      objective: 'Exercise dovo_task tools',
      harness: { ...defaultTaskHarness('acp'), permission: 'read-only' },
    })
    await (
      await services.tasks.start(task.id)
    ).done
    const saved = services.store.task(task.id)
    const reply = saved.messages.find((message) => message.role === 'assistant')?.text ?? ''
    expect(JSON.parse(reply)).toEqual({
      permTodos: 'allow',
      permCode: 'allow',
      permTerm: 'reject',
      todosOk: true,
      helpOk: true,
      codeOk: true,
    })
    expect(saved.nativeTodos).toEqual([{ text: 'Verified via ACP', status: 'in-progress' }])
  } finally {
    await adapter.dispose?.()
    await runtime.close()
    await workspace.cleanup()
  }
})

it('uses ACP v1 additionalDirectories, systemPrompt, /goal, compaction_update, and per-turn usage/cost', async () => {
  const f = await providerFixture(
    'acp',
    String.raw`
const {createInterface}=require('node:readline'), {writeFileSync}=require('node:fs');
const frames=[];
const send=m=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...m})+'\n');
let turn=0;
createInterface({input:process.stdin}).on('line',line=>{
  const m=JSON.parse(line);
  frames.push(m);
  writeFileSync(process.env.TEST_RECORD,JSON.stringify(frames));
  if(m.method==='initialize')
    send({id:m.id,result:{protocolVersion:1,agentCapabilities:{sessionCapabilities:{resume:{},close:{},additionalDirectories:{},systemPrompt:{}}}}});
  else if(m.method==='session/new'){
    send({id:m.id,result:{sessionId:'s-parity'}});
    if(process.env.NO_GOAL==='1')
      setTimeout(()=>send({method:'session/update',params:{sessionId:'s-parity',update:{sessionUpdate:'available_commands_update',availableCommands:[]}}}),10);
    else if(process.env.DELAY_GOAL==='1')
      setTimeout(()=>send({method:'session/update',params:{sessionId:'s-parity',update:{sessionUpdate:'available_commands_update',availableCommands:[{name:'goal',description:'Goal'}]}}}),25);
    else
      send({method:'session/update',params:{sessionId:'s-parity',update:{sessionUpdate:'available_commands_update',availableCommands:[{name:'goal',description:'Goal'},{name:'compact',description:'Compact'}]}}});
  } else if(m.method==='session/prompt'){
    turn++;
    const text=m.params.prompt[0]?.text||'';
    if(text==='/compact'){
      send({method:'session/update',params:{sessionId:'s-parity',update:{sessionUpdate:'compaction_update',compactionId:'c1',status:'in_progress'}}});
      send({method:'session/update',params:{sessionId:'s-parity',update:{sessionUpdate:'compaction_update',compactionId:'c1',status:'completed'}}});
      send({method:'session/update',params:{sessionId:'s-parity',update:{sessionUpdate:'compaction_update',compactionId:'c1',status:'completed',summary:[{type:'text',text:'patch'}]}}});
      send({id:m.id,result:{stopReason:'end_turn'}});
      return;
    }
    send({method:'session/update',params:{sessionId:'s-parity',update:{sessionUpdate:'usage_update',used:400*turn,size:100000,cost:{amount:0.25*turn,currency:'USD'}}}});
    send({method:'session/update',params:{sessionId:'s-parity',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'echo:'+text}}}});
    send({id:m.id,result:{stopReason:'end_turn',usage:{inputTokens:100,outputTokens:40,thoughtTokens:10,cachedReadTokens:50,totalTokens:200}}});
  } else if(m.method==='session/close')
    send({id:m.id,result:{}});
});`,
  )
  dirs.push(f.cwd)
  const linked = await mkdtemp(join(tmpdir(), 'dovo-acp-v1-linked-'))
  dirs.push(linked)
  const adapter = createAcpAdapter()
  try {
    const events1: Array<{ name: string; payload: unknown }> = []
    const output1: string[] = []
    await adapter.run({
      ...f.run,
      taskId: 'v1-parity',
      linkedDirectories: [{ id: 'extra', path: linked, access: 'read-only' }],
      agent: { ...f.run.agent, instructions: 'System rules' },
      prompt: 'First prompt',
      onText: (chunk) => output1.push(chunk),
      onEvent: (name, payload) => events1.push({ name, payload }),
    })
    expect(output1.join('')).toBe('echo:First prompt')
    const frames = await f.messages()
    const initFrame = frames.find((frame) => frame.method === 'initialize')
    expect(initFrame?.params).toMatchObject({
      clientCapabilities: { session: { compaction: {} } },
    })
    const newFrame = frames.find((frame) => frame.method === 'session/new')
    expect(newFrame?.params).toMatchObject({
      additionalDirectories: [linked],
      systemPrompt: { mode: 'append', content: [{ type: 'text', text: 'System rules' }] },
    })
    expect(events1).toEqual(
      expect.arrayContaining([
        { name: 'dovo/acp/capabilities', payload: { sessionId: 's-parity', goals: true } },
        { name: 'dovo/acp/usage/baseline', payload: { sessionId: 's-parity', costUsd: 0 } },
        {
          name: 'dovo/acp/usage',
          payload: {
            sessionId: 's-parity',
            usage: {
              inputTokens: 100,
              outputTokens: 40,
              thoughtTokens: 10,
              cachedReadTokens: 50,
              totalTokens: 200,
            },
          },
        },
      ]),
    )

    // Second warm turn runs /goal and carries forward the warm USD cost baseline.
    const events2: Array<{ name: string; payload: unknown }> = []
    const output2: string[] = []
    await adapter.run({
      ...f.run,
      taskId: 'v1-parity',
      sessionId: 's-parity',
      linkedDirectories: [{ id: 'extra', path: linked, access: 'read-only' }],
      agent: { ...f.run.agent, instructions: 'System rules' },
      prompt: '/goal Ship ACP parity',
      goal: { action: 'set', objective: 'Ship ACP parity' },
      onText: (chunk) => output2.push(chunk),
      onEvent: (name, payload) => events2.push({ name, payload }),
    })
    expect(output2.join('')).toBe('echo:/goal Ship ACP parity')
    expect(events2).toEqual(
      expect.arrayContaining([
        { name: 'dovo/acp/usage/baseline', payload: { sessionId: 's-parity', costUsd: 0.25 } },
      ]),
    )

    // Third warm turn compacts via native compaction_update without emitting a duplicate dovo/compaction/completed.
    const events3: Array<{ name: string; payload: unknown }> = []
    await adapter.run({
      ...f.run,
      taskId: 'v1-parity',
      sessionId: 's-parity',
      linkedDirectories: [{ id: 'extra', path: linked, access: 'read-only' }],
      agent: { ...f.run.agent, instructions: 'System rules' },
      prompt: '/compact',
      compact: true,
      onEvent: (name, payload) => events3.push({ name, payload }),
    })
    expect(
      events3.filter(
        (event) =>
          event.name === 'compaction_update' &&
          (event.payload as { update?: { status?: string } })?.update?.status === 'completed',
      ),
    ).toHaveLength(1)
    expect(events3.some((event) => event.name === 'dovo/compaction/completed')).toBe(false)

    // A fresh session waits briefly for an async available_commands_update before running /goal.
    const delayedOut: string[] = []
    await adapter.run({
      ...f.run,
      agent: { ...f.run.agent, env: { ...f.run.agent.env, DELAY_GOAL: '1' } },
      prompt: '/goal Delayed announcement',
      goal: { action: 'set', objective: 'Delayed announcement' },
      onText: (chunk) => delayedOut.push(chunk),
    })
    expect(delayedOut.join('')).toBe('echo:/goal Delayed announcement')

    // Reject /goal explicitly when the ACP agent does not advertise a goal command.
    await expect(
      adapter.run({
        ...f.run,
        agent: { ...f.run.agent, env: { ...f.run.agent.env, NO_GOAL: '1' } },
        prompt: '/goal Blocked',
        goal: { action: 'set', objective: 'Blocked' },
      }),
    ).rejects.toThrow('does not advertise a goal command')
  } finally {
    await adapter.dispose?.()
  }
})

it('runs ask_question, a2ui, todos, task_checkpoint, code mode, and omitted-mode elicitation over in-process HTTP MCP in ACP v1', async () => {
  const workspace = await runtimeFixture()
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'acp-v1-http-mcp-interactive-tools-32',
    port: 0,
  })
  const adapter = createAcpAdapter()
  const dir = await mkdtemp(join(tmpdir(), 'dovo-acp-v1-http-'))
  dirs.push(dir)
  try {
    await writeFile(join(workspace.directory, 'acp-note.txt'), 'hello from acp workspace\n')
    const script = join(dir, 'http-mcp-acp-agent.cjs')
    await writeFile(
      script,
      `
const { createInterface } = require('node:readline')
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n')
let mcpHttp
let reqId = 1
const pending = new Map()
const rpcClient = (method, params) => new Promise((resolve) => {
  const id = 'c-' + (reqId++)
  pending.set(id, resolve)
  send({ id, method, params })
})
const mcpCall = async (method, params) => {
  const res = await fetch(mcpHttp.url, {
    method: 'POST',
    headers: { ...mcpHttp.headers, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: reqId++, method, params }),
  })
  if (!res.ok) throw new Error('HTTP MCP failed: ' + res.status)
  const json = await res.json()
  if (json.error) throw new Error(json.error.message)
  return json.result
}
const askPerm = (toolCall) => rpcClient('session/request_permission', {
  sessionId: 's-http',
  toolCall,
  options: [
    { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
    { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
  ],
})
createInterface({ input: process.stdin }).on('line', async (line) => {
  const input = JSON.parse(line)
  if (input.method === undefined && pending.has(input.id)) {
    const resolve = pending.get(input.id)
    pending.delete(input.id)
    resolve(input.result)
    return
  }
  if (input.method === 'initialize') {
    send({
      id: input.id,
      result: {
        protocolVersion: 1,
        agentCapabilities: {
          mcpCapabilities: { http: true },
          sessionCapabilities: { close: {} },
        },
      },
    })
  } else if (input.method === 'session/new') {
    const dovo = (input.params.mcpServers || []).find((s) => s.name === 'dovo_task')
    if (dovo && dovo.type === 'http') {
      mcpHttp = {
        url: dovo.url,
        headers: Object.fromEntries((dovo.headers || []).map((h) => [h.name, h.value])),
      }
      await mcpCall('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'acp-http', version: '1' } })
    }
    send({ id: input.id, result: { sessionId: 's-http' } })
  } else if (input.method === 'session/prompt') {
    const pAsk = await askPerm({ toolCallId: 't1', name: 'dovo_task_ask_question', kind: 'other', title: 'Ask question' })
    const pA2ui = await askPerm({ toolCallId: 't2', name: 'default_api:mcp_dovo_task_a2ui', kind: 'other', title: 'A2UI' })
    const pCheckpoint = await askPerm({ toolCallId: 't3', kind: 'other', title: 'dovo_task: task_checkpoint' })
    const pSecure = await askPerm({ toolCallId: 't4', name: '@dovo_task/secure_input', kind: 'other', title: 'Secure input' })
    const pCode = await askPerm({ toolCallId: 't5', kind: 'other', title: 'dovo_task - code (MCP)' })

    const askRes = await mcpCall('tools/call', {
      name: 'ask_question',
      arguments: {
        key: 'acp-choice',
        title: 'Choose mode',
        questions: [{ id: 'q1', header: 'Mode', question: 'Pick one', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] }],
      },
    })
    const a2uiRes = await mcpCall('tools/call', {
      name: 'a2ui',
      arguments: {
        action: 'publish',
        key: 'acp-v1-card',
        title: 'ACP v1 Status',
        expectedRevision: 0,
        messages: [{
          version: '1.0',
          createSurface: {
            surfaceId: 'status',
            catalogId: 'https://dovo.dev/a2ui/catalog/v1',
            components: [
              { id: 'root', component: 'Column', children: ['heading'] },
              { id: 'heading', component: 'Text', variant: 'heading', text: 'ACP v1 A2UI live' },
            ],
          },
        }],
      },
    })
    const cpRes = await mcpCall('tools/call', {
      name: 'task_checkpoint',
      arguments: { action: 'set', status: 'in-review', summary: 'ACP v1 tools verified' },
    })
    const codeRes = await mcpCall('tools/call', {
      name: 'code',
      arguments: {
        code: [
          'const file = data(await tools.read({ path: "acp-note.txt" }))',
          'const ui = data(await tools.dovo.a2ui({ action: "read", key: "acp-v1-card" }))',
          'return { text: file.contents.trim(), a2uiRevision: ui.revision }',
        ].join('\\n'),
      },
    })
    const elicitation = await rpcClient('elicitation/create', {
      sessionId: 's-http',
      message: 'Confirm release tag',
      requestedSchema: {
        type: 'object',
        properties: { tag: { type: 'string', title: 'Tag' } },
        required: ['tag'],
      },
    })
    const summary = {
      transport: mcpHttp ? 'http' : 'missing',
      perms: {
        ask: pAsk.outcome?.optionId,
        a2ui: pA2ui.outcome?.optionId,
        checkpoint: pCheckpoint.outcome?.optionId,
        secure: pSecure.outcome?.optionId,
        code: pCode.outcome?.optionId,
      },
      askStatus: JSON.parse(askRes.content[0].text).status,
      a2uiRevision: JSON.parse(a2uiRes.content[0].text).revision,
      checkpointOk: !cpRes.isError,
      codeResult: JSON.parse(codeRes.content[0].text).result,
      elicitation,
    }
    send({ method: 'session/update', params: { sessionId: 's-http', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: JSON.stringify(summary) } } } })
    send({ id: input.id, result: { stopReason: 'end_turn' } })
  } else if (input.method === 'session/close') {
    send({ id: input.id, result: {} })
  }
})`,
    )
    const services = runtime.services
    services.store.update(() => workspace.workspace)
    const askedApprovals: string[] = []
    vi.spyOn(services.agents, 'get').mockResolvedValue({
      ...adapter,
      run: (input) =>
        adapter.run({
          ...input,
          approve: async (title) => {
            askedApprovals.push(title)
            return 'approve'
          },
          acpLaunch: { command: process.execPath, args: [script], env: {} },
        }),
    })
    const task = services.tasks.create({
      title: 'ACP v1 HTTP MCP tools',
      repositoryId: 'repo',
      agentId: '',
      objective: 'Exercise all interactive tools and code mode over HTTP MCP',
      harness: { ...defaultTaskHarness('acp'), permission: 'ask' },
    })
    const execution = await services.tasks.start(task.id)
    // Answer the native elicitation form (the blocking question opened after ask_question).
    await vi.waitFor(() => {
      const blocking = services.questions
        .list()
        .find((q) => q.taskId === task.id && q.prompt.blocking !== false)
      expect(blocking).toBeDefined()
    })
    const elicitationPrompt = services.questions
      .list()
      .find((q) => q.taskId === task.id && q.prompt.blocking !== false)!
    services.questions.respond(elicitationPrompt.id, { '0': ['v1.2.3'] })
    await execution.done

    const saved = services.store.task(task.id)
    const reply = JSON.parse(
      saved.messages.find((message) => message.role === 'assistant')?.text ?? '{}',
    ) as Record<string, unknown>
    expect(reply).toEqual({
      transport: 'http',
      perms: {
        ask: 'allow',
        a2ui: 'allow',
        checkpoint: 'allow',
        secure: 'allow',
        code: 'allow',
      },
      askStatus: 'pending',
      a2uiRevision: 1,
      checkpointOk: true,
      codeResult: { text: 'hello from acp workspace', a2uiRevision: 1 },
      elicitation: { action: 'accept', content: { tag: 'v1.2.3' } },
    })
    // Safe conversation/UI/progress/secure_input tools never prompted; only code mode asked in `ask` mode.
    expect(askedApprovals).toEqual(['dovo_task - code (MCP)'])
    expect(saved.statusCheckpoint).toMatchObject({
      status: 'in-review',
      summary: 'ACP v1 tools verified',
    })
    // Non-blocking ask_question card stays visible for the user to answer.
    expect(
      services.questions.list().some((q) => q.taskId === task.id && q.prompt.blocking === false),
    ).toBe(true)
  } finally {
    await adapter.dispose?.()
    await runtime.close()
    await workspace.cleanup()
  }
}, 20_000)

it('runs read-only Look Around on an ACP Bot without unsupported sandboxMode errors and emits bot_suggest', async () => {
  const workspace = await runtimeFixture()
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'acp-look-around-owner-token-32-chars',
    port: 0,
  })
  const adapter = createAcpAdapter()
  const dir = await mkdtemp(join(tmpdir(), 'dovo-acp-look-around-'))
  dirs.push(dir)
  try {
    const script = join(dir, 'look-around-acp-agent.cjs')
    await writeFile(
      script,
      `
const { createInterface } = require('node:readline')
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n')
let mcpHttp
let reqId = 1
const pending = new Map()
const rpcClient = (method, params) => new Promise((resolve) => {
  const id = 'p-' + (reqId++)
  pending.set(id, resolve)
  send({ id, method, params })
})
const mcpCall = async (method, params) => {
  const res = await fetch(mcpHttp.url, {
    method: 'POST',
    headers: { ...mcpHttp.headers, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: reqId++, method, params }),
  })
  const json = await res.json()
  if (json.error) throw new Error(json.error.message)
  return json.result
}
createInterface({ input: process.stdin }).on('line', async (line) => {
  const input = JSON.parse(line)
  if (input.method === undefined && pending.has(input.id)) {
    const resolve = pending.get(input.id)
    pending.delete(input.id)
    resolve(input.result)
    return
  }
  if (input.method === 'initialize') {
    send({ id: input.id, result: { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true }, sessionCapabilities: { close: {} } } } })
  } else if (input.method === 'session/new') {
    const dovo = (input.params.mcpServers || []).find((s) => s.name === 'dovo_task')
    mcpHttp = { url: dovo.url, headers: Object.fromEntries((dovo.headers || []).map((h) => [h.name, h.value])) }
    await mcpCall('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'la', version: '1' } })
    send({ id: input.id, result: { sessionId: 's-la', modes: { currentModeId: 'plan', availableModes: [{ id: 'code', name: 'Code' }, { id: 'plan', name: 'Plan' }] } } })
  } else if (input.method === 'session/set_mode') {
    send({ id: input.id, result: {} })
  } else if (input.method === 'session/prompt') {
    const perm = await rpcClient('session/request_permission', {
      sessionId: 's-la',
      toolCall: { toolCallId: 'la1', name: 'dovo_task_bot_suggest', kind: 'other', title: 'Suggest' },
      options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }],
    })
    const res = perm.outcome?.optionId === 'allow'
      ? await mcpCall('tools/call', { name: 'bot_suggest', arguments: { title: 'Review flaky ACP test', why: 'Detected intermittent timeout' } })
      : { isError: true }
    send({ method: 'session/update', params: { sessionId: 's-la', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: JSON.stringify({ perm: perm.outcome?.optionId, ok: !res.isError }) } } } })
    send({ id: input.id, result: { stopReason: 'end_turn' } })
  } else if (input.method === 'session/close') {
    send({ id: input.id, result: {} })
  }
})`,
    )
    const services = runtime.services
    services.store.update(() => workspace.workspace)
    vi.spyOn(services.agents, 'get').mockResolvedValue({
      ...adapter,
      run: (input) =>
        adapter.run({
          ...input,
          acpLaunch: { command: process.execPath, args: [script], env: {} },
        }),
    })
    const now = new Date().toISOString()
    const scratch = await services.scratch.ensure()
    const bot = services.tasks.create({
      title: 'ACP Watcher Bot',
      repositoryId: scratch.id,
      agentId: '',
      objective: 'Watch repos',
      harness: { ...defaultTaskHarness('acp'), permission: 'full-access' },
    })
    services.store.updateTask(bot.id, (current) => ({
      ...current,
      bot: {
        role: 'Watcher',
        responsibilities: 'Look around',
        state: 'active',
        revision: randomUUID(),
        createdAt: now,
        updatedAt: now,
        lookAround: {
          enabled: true,
          schedule: '0 8,12,16,20 * * 1-5',
          timezone: 'UTC',
          focus: 'Flaky tests',
          respectQuietHours: false,
        },
      },
    }))
    const launched = await runBotLookAround(services, bot.id, { manual: true })
    expect(launched.started).toBe(true)
    const workerId = launched.workerTaskId!
    await vi.waitFor(() => {
      const worker = services.store.task(workerId)
      expect(worker.status).toBe('review')
      expect(worker.error).toBeUndefined()
    })
    const worker = services.store.task(workerId)
    expect(worker.harness?.sandboxMode).toBeUndefined()
    const reply = JSON.parse(
      worker.messages.find((message) => message.role === 'assistant')?.text ?? '{}',
    ) as Record<string, unknown>
    expect(reply).toEqual({ perm: 'allow', ok: true })
    expect(services.botSuggestions.list(bot.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          botId: bot.id,
          title: 'Review flaky ACP test',
        }),
      ]),
    )
  } finally {
    await adapter.dispose?.()
    await runtime.close()
    await workspace.cleanup()
  }
})
