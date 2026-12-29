import { expect, it } from 'vite-plus/test'
import Database from 'better-sqlite3'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { tmpdir } from 'node:os'
import { builtInAgentPresets, type Agent } from '@dovo/protocol'
import { AgentRegistry } from '../../configuration/registry.js'
import { antigravityAppDataDirs } from './antigravity-profile.js'
import { watchAntigravityOutcome, watchAntigravityTurn } from './antigravity-outcome.js'
import { splitAcpModelAndReasoning } from './acp-v1-config.js'
import { providerFailureKind } from '../../execution/provider-failure.js'
import { createAcpAdapter } from './acp.js'
import { readAntigravityTranscript } from './antigravity-transcript.js'
import { antigravityPluginSkills } from './antigravity-skills.js'

it.skipIf(process.platform === 'win32').each([
  { permission: 'ask', saved: 'yolo', offersAuto: true, applied: 'default', version: '1.5.1' },
  { permission: 'auto', offersAuto: true, applied: 'auto', version: '1.5.1' },
  { permission: 'auto', offersAuto: false, applied: 'default', version: '1.5.1' },
  { permission: 'full-access', offersAuto: true, applied: 'default', version: '1.5.1' },
  { permission: 'ask', offersAuto: true, applied: 'unsupported', version: '1.5.0' },
] satisfies {
  permission: Agent['permission']
  saved?: string
  offersAuto: boolean
  applied: string
  version: string
}[])(
  'runs installed agy $version with $permission in $applied when Auto is advertised=$offersAuto',
  async ({ permission, saved, offersAuto, applied, version }) => {
    const directory = await mkdtemp(join(tmpdir(), 'dovo-installed-agy-'))
    const executable = join(directory, 'agy')
    const record = join(directory, 'calls.json')
    const registry = new AgentRegistry()
    try {
      await writeFile(
        executable,
        `#!${process.execPath}
const {createInterface}=require('node:readline');
const {readFileSync,writeFileSync}=require('node:fs');
const version=${JSON.stringify(version)};
if(process.argv[2]==='--version'){console.log(version);process.exit(0)}
if(process.argv.slice(2).join(' ')!=='acp')process.exit(2);
const record=process.env.DOVO_AGY_FIXTURE_RECORD;
const calls=()=>{try{return JSON.parse(readFileSync(record,'utf8'))}catch{return []}};
const send=message=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...message})+'\\n');
const respond=(id,result)=>send({id,result});
const configOptions=[{id:'model',name:'Model',type:'select',currentValue:'gemini-fixture',options:[{value:'gemini-fixture',name:'Gemini fixture'}]}];
configOptions.push({id:'mode',name:'Mode',type:'select',category:'mode',currentValue:'yolo',options:['yolo','default','plan',...(${offersAuto}?['auto']:[])].map(value=>({value,name:value}))});
let pendingPrompt;
createInterface({input:process.stdin}).on('line',line=>{
  const input=JSON.parse(line);writeFileSync(record,JSON.stringify([...calls(),{argv:process.argv.slice(2),method:input.method,params:input.params}]));
  if(input.method==='initialize')respond(input.id,{protocolVersion:1,agentInfo:{name:'antigravity-acp',version},agentCapabilities:{sessionCapabilities:{close:{}}}});
  if(input.method==='session/new')respond(input.id,{sessionId:'agy-session',configOptions});
  if(input.method==='session/set_config_option'){
    const option=configOptions.find(option=>option.id===input.params.configId);
    if(option)option.currentValue=input.params.value;
    respond(input.id,{configOptions});
  }
  if(input.method==='session/prompt'){
    pendingPrompt=input.id;
    send({id:'approval',method:'session/request_permission',params:{sessionId:'agy-session',toolCall:{toolCallId:'read',kind:'read',title:'Escalated'},options:[{optionId:'yes',name:'Allow',kind:'allow_once'},{optionId:'no',name:'Reject',kind:'reject_once'}]}});
  }
  if(input.id==='approval'){
    send({method:'session/update',params:{sessionId:'agy-session',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Antigravity fixture reply'}}}});
    respond(pendingPrompt,{stopReason:'end_turn'});
  }
  if(input.method==='session/close')respond(input.id,{});
});
`,
      )
      await chmod(executable, 0o700)
      const preset = builtInAgentPresets().find((agent) => agent.id === 'dovo:antigravity')!
      const agent = {
        ...preset,
        permission,
        model: 'gemini-fixture',
        env: {
          PATH: directory + delimiter + (process.env.PATH ?? ''),
          DOVO_AGY_FIXTURE_RECORD: record,
        },
      }
      const adapter = await registry.get(agent.provider)
      if (applied === 'unsupported') {
        await expect(adapter.models?.(agent)).rejects.toThrow('Update Antigravity to 1.5.1')
        expect(
          JSON.parse(await readFile(record, 'utf8')).map(
            ({ method }: { method: string }) => method,
          ),
        ).toEqual(['initialize'])
        return
      }
      expect((await adapter.models?.(agent))?.models).toEqual([
        { id: 'gemini-fixture', name: 'Gemini fixture', isDefault: true },
      ])
      const text: string[] = []
      const sessions: string[] = []
      const approvals: string[] = []
      await adapter.run({
        agent: { ...agent, acpMode: saved, acpConfig: saved ? { mode: saved } : undefined },
        cwd: directory,
        prompt: 'Reply from the fixture',
        signal: new AbortController().signal,
        onSession: (id) => sessions.push(id),
        onText: (chunk) => text.push(chunk),
        onActivity: () => {},
        approve: async (title) => {
          approvals.push(title)
          return 'deny'
        },
        ask: async () => null,
      })
      expect(sessions).toEqual(['agy-session'])
      expect(text.join('')).toBe('Antigravity fixture reply')
      const calls: Array<{
        argv: string[]
        method?: string
        params?: { configId?: string; value?: string }
      }> = JSON.parse(await readFile(record, 'utf8'))
      expect(calls.every((call) => JSON.stringify(call.argv) === '["acp"]')).toBe(true)
      expect(calls.flatMap((call) => (call.method ? [call.method] : []))).toEqual([
        'initialize',
        'session/new',
        'session/close',
        'initialize',
        'session/new',
        'session/set_config_option',
        'session/prompt',
        'session/close',
      ])
      expect(
        calls
          .filter(({ method }) => method === 'session/set_config_option')
          .map(({ params }) => params),
      ).toEqual([{ sessionId: 'agy-session', configId: 'mode', value: applied }])
      expect(approvals).toEqual(permission === 'auto' ? ['Escalated'] : [])
    } finally {
      await registry.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  },
)

it.skipIf(process.platform === 'win32')(
  'supports agy acp 1.5.24 systemPrompt append, additionalDirectories, accept-edits, and antigravity-cli data directories',
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dovo-agy-1524-'))
    const linked = await mkdtemp(join(tmpdir(), 'dovo-agy-linked-'))
    const home = join(directory, 'home')
    const cliDir = join(home, '.gemini', 'antigravity-cli')
    const executable = join(directory, 'agy')
    const record = join(directory, 'calls.json')
    const registry = new AgentRegistry()
    try {
      await mkdir(join(cliDir, 'conversations'), { recursive: true })
      await mkdir(join(cliDir, 'brain', 'parent-1', '.system_generated', 'subagents'), {
        recursive: true,
      })
      await mkdir(join(cliDir, 'brain', 'child-1', '.system_generated', 'logs'), {
        recursive: true,
      })
      await mkdir(join(home, '.gemini', 'config', 'skills', 'global-agy-skill'), {
        recursive: true,
      })
      await writeFile(
        join(home, '.gemini', 'config', 'skills', 'global-agy-skill', 'SKILL.md'),
        '---\nname: global-agy-skill\ndescription: Direct global Antigravity skill\n---\n\nSteps',
      )
      await writeFile(
        join(cliDir, 'brain', 'parent-1', '.system_generated', 'subagents', 'child-1.json'),
        JSON.stringify({ conversationId: 'child-1' }),
      )
      await writeFile(
        join(cliDir, 'brain', 'child-1', '.system_generated', 'logs', 'transcript.jsonl'),
        `${JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: 'Inspect repo' })}\n${JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', content: 'Checked everything.' })}\n`,
      )

      const launch = { command: 'agy', args: ['acp'], env: { HOME: home, GEMINI_HOME: '' } }
      expect(antigravityAppDataDirs(launch)).toEqual([
        join(home, '.gemini', 'antigravity-cli'),
        join(home, '.gemini', 'antigravity-acp'),
      ])
      expect(
        antigravityAppDataDirs({
          command: 'agy',
          args: ['acp', '--app-data-dir=custom-agy'],
          env: { HOME: home, GEMINI_HOME: '' },
        }),
      ).toEqual([join(home, '.gemini', 'custom-agy')])

      // Outcome watcher inspects antigravity-cli/conversations/<session>.db on agy >= 1.5.24.
      const dbPath = join(cliDir, 'conversations', 'sess-1524.db')
      const db = new Database(dbPath)
      db.exec('CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, step_payload BLOB)')
      db.close()
      const checkOutcome = watchAntigravityOutcome(launch, 'sess-1524')
      expect(checkOutcome).toBeDefined()
      const dbWrite = new Database(dbPath)
      dbWrite
        .prepare('INSERT INTO steps VALUES (1, 17, ?)')
        .run(Buffer.from('503 auth_not_found', 'utf8'))
      dbWrite.close()
      expect(checkOutcome?.()?.message).toContain('auth_not_found')

      // Transcript reader and direct global skill discovery work under antigravity-cli and config/skills.
      expect(await readAntigravityTranscript(launch, 'child-1', 'parent-1')).toMatchObject([
        { role: 'user', text: 'Inspect repo' },
        { role: 'assistant', text: 'Checked everything.' },
      ])
      expect(
        await antigravityPluginSkills(join(home, '.gemini'), new AbortController().signal),
      ).toEqual([{ name: 'global-agy-skill', description: 'Direct global Antigravity skill' }])

      // Real subprocess matching live agy acp 1.5.24 initialize/session capabilities.
      await writeFile(
        executable,
        `#!${process.execPath}
const {createInterface}=require('node:readline');
const {readFileSync,writeFileSync}=require('node:fs');
const record=process.env.DOVO_AGY_FIXTURE_RECORD;
const calls=()=>{try{return JSON.parse(readFileSync(record,'utf8'))}catch{return []}};
const send=message=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...message})+'\\n');
const configOptions=[
  {id:'model',name:'Model',category:'model',type:'select',currentValue:'gemini-4-neon',options:[{value:'gemini-4-neon',name:'Gemini 4 Neon'}]},
  {id:'mode',name:'Mode',category:'mode',type:'select',currentValue:'default',options:['default','accept-edits','plan'].map(value=>({value,name:value}))},
];
createInterface({input:process.stdin}).on('line',line=>{
  const input=JSON.parse(line);
  writeFileSync(record,JSON.stringify([...calls(),{method:input.method,params:input.params}]));
  if(input.method==='initialize')
    send({id:input.id,result:{protocolVersion:1,agentInfo:{name:'Antigravity ACP Server',version:process.env.TEST_VERSION||'1.5.24'},agentCapabilities:{loadSession:true,sessionCapabilities:{resume:{},close:{},additionalDirectories:{}},_meta:{antigravity:{tier:true,systemPrompt:{append:true}}}}}});
  else if(input.method==='session/new')
    send({id:input.id,result:{sessionId:'agy-1524',configOptions}});
  else if(input.method==='session/set_config_option'){
    const option=configOptions.find(item=>item.id===input.params.configId);
    if(option)option.currentValue=input.params.value;
    send({id:input.id,result:{configOptions}});
  } else if(input.method==='session/prompt'){
    send({method:'session/update',params:{sessionId:'agy-1524',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'ok'}}}});
    send({id:input.id,result:{stopReason:'end_turn'}});
  } else if(input.method==='session/close')
    send({id:input.id,result:{}});
});
`,
      )
      await chmod(executable, 0o700)
      const preset = builtInAgentPresets().find((agent) => agent.id === 'dovo:antigravity')!
      const adapter = await registry.get(preset.provider)
      // Old version check also matches "Antigravity ACP Server" name.
      await expect(
        adapter.models?.({
          ...preset,
          env: {
            PATH: directory + delimiter + (process.env.PATH ?? ''),
            DOVO_AGY_FIXTURE_RECORD: record,
            TEST_VERSION: '1.5.0',
          },
        }),
      ).rejects.toThrow('Update Antigravity to 1.5.1')

      await writeFile(record, '[]')
      await adapter.run({
        agent: {
          ...preset,
          permission: 'workspace-write',
          model: 'gemini-4-neon',
          acpMode: 'accept-edits',
          instructions: 'Antigravity system guidance',
          env: {
            PATH: directory + delimiter + (process.env.PATH ?? ''),
            DOVO_AGY_FIXTURE_RECORD: record,
          },
        },
        cwd: directory,
        linkedDirectories: [{ id: 'linked', path: linked, access: 'read-only' }],
        prompt: 'User task only',
        signal: new AbortController().signal,
        onSession: () => {},
        onText: () => {},
        onActivity: () => {},
        approve: async () => 'deny',
        ask: async () => null,
      })
      const recorded = JSON.parse(await readFile(record, 'utf8')) as Array<{
        method?: string
        params?: Record<string, unknown>
      }>
      const sessionNew = recorded.find((entry) => entry.method === 'session/new')
      expect(sessionNew?.params).toMatchObject({
        cwd: directory,
        additionalDirectories: [linked],
        _meta: { antigravity: { systemPrompt: { append: 'Antigravity system guidance' } } },
      })
      const setMode = recorded.find((entry) => entry.method === 'session/set_config_option')
      expect(setMode?.params).toMatchObject({ configId: 'mode', value: 'accept-edits' })
      const promptReq = recorded.find((entry) => entry.method === 'session/prompt')
      expect(promptReq?.params).toMatchObject({
        prompt: [{ type: 'text', text: 'User task only' }],
      })
    } finally {
      await registry.dispose()
      await rm(directory, { recursive: true, force: true })
      await rm(linked, { recursive: true, force: true })
    }
  },
)

it.skipIf(process.platform === 'win32')(
  'steers agy acp >= 1.5.0 with concurrent session/prompt and marks non-zero shell exits failed',
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dovo-agy-steer-'))
    const executable = join(directory, 'agy')
    const record = join(directory, 'requests.json')
    await writeFile(record, '[]')
    await writeFile(
      executable,
      `#!/usr/bin/env node
const fs = require('node:fs');
const readline = require('node:readline');
const recordPath = process.env.DOVO_AGY_FIXTURE_RECORD;
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n');
let firstPromptId = null;
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  const input = JSON.parse(line);
  const items = JSON.parse(fs.readFileSync(recordPath, 'utf8'));
  items.push(input);
  fs.writeFileSync(recordPath, JSON.stringify(items));
  if (input.method === 'initialize') {
    send({
      id: input.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: 'Antigravity ACP Server', version: '1.5.24' },
        agentCapabilities: {
          promptCapabilities: { image: true },
          sessionCapabilities: { close: {} },
        },
      },
    });
    return;
  }
  if (input.method === 'session/new') {
    send({
      id: input.id,
      result: {
        sessionId: 'agy-steer',
        configOptions: [
          {
            id: 'mode',
            name: 'Mode',
            category: 'mode',
            type: 'select',
            currentValue: 'default',
            options: [{ value: 'default', name: 'Default' }],
          },
        ],
      },
    });
    return;
  }
  if (input.method === 'session/set_config_option') {
    send({ id: input.id, result: { configOptions: [] } });
    return;
  }
  if (input.method === 'session/prompt') {
    if (firstPromptId === null) {
      firstPromptId = input.id;
      send({
        method: 'session/update',
        params: {
          sessionId: 'agy-steer',
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'First reply' } },
        },
      });
      send({
        method: 'session/update',
        params: {
          sessionId: 'agy-steer',
          update: {
            sessionUpdate: 'tool_call_update',
            toolCallId: 'cmd-1',
            kind: 'execute',
            status: 'completed',
            rawOutput: { exitCode: 1, stderr: 'boom' },
          },
        },
      });
      return;
    }
    send({ id: firstPromptId, result: { stopReason: 'end_turn' } });
    send({
      method: 'session/update',
      params: {
        sessionId: 'agy-steer',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Steered reply' } },
      },
    });
    send({ id: input.id, result: { stopReason: 'end_turn' } });
    return;
  }
  if (input.method === 'session/close') send({ id: input.id, result: {} });
});
`,
      'utf8',
    )
    await chmod(executable, 0o755)
    const registry = new AgentRegistry()
    const preset = builtInAgentPresets().find((agent) => agent.id === 'dovo:antigravity')!
    const adapter = await registry.get(preset.provider)
    let registeredSteer: ((input: { id: string; prompt: string }) => Promise<void>) | undefined
    let ready!: () => void
    const steerReady = new Promise<void>((resolve) => {
      ready = resolve
    })
    const chunks: string[] = []
    const toolEvents: Array<{ status?: string }> = []
    let boundaries = 0
    try {
      const running = adapter.run({
        agent: {
          ...preset,
          permission: 'full-access',
          env: {
            PATH: directory + delimiter + (process.env.PATH ?? ''),
            DOVO_AGY_FIXTURE_RECORD: record,
          },
        },
        cwd: directory,
        prompt: 'Start long task',
        signal: new AbortController().signal,
        onSession: () => {},
        onText: (text) => chunks.push(text),
        onTextBoundary: () => {
          boundaries += 1
        },
        onEvent: (name, payload) => {
          if (name === 'tool_call_update') {
            toolEvents.push((payload as { update?: { status?: string } }).update ?? {})
          }
        },
        onActivity: () => {},
        onSteer: (steer) => {
          registeredSteer = steer
          if (steer) ready()
        },
        approve: async () => 'deny',
        ask: async () => null,
      })
      await steerReady
      expect(registeredSteer).toBeDefined()
      const steerFn = registeredSteer!
      await steerFn({ id: 'steer-1', prompt: 'Pivot to second task' })
      await running
      expect(registeredSteer).toBeUndefined()
      await expect(steerFn({ id: 'late', prompt: 'Too late' })).rejects.toThrow('ended')
      const recorded = JSON.parse(await readFile(record, 'utf8')) as Array<{
        method?: string
        params?: Record<string, unknown>
      }>
      const prompts = recorded.filter((entry) => entry.method === 'session/prompt')
      expect(prompts).toHaveLength(2)
      expect(prompts[1]?.params).toMatchObject({
        sessionId: 'agy-steer',
        prompt: [{ type: 'text', text: 'Pivot to second task' }],
      })
      expect(recorded.some((entry) => entry.method === 'session/cancel')).toBe(false)
      expect(chunks.join('|')).toBe('First reply|Steered reply')
      expect(boundaries).toBeGreaterThanOrEqual(2)
      expect(toolEvents).toEqual([expect.objectContaining({ status: 'failed' })])
    } finally {
      await registry.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  },
)

it.skipIf(process.platform === 'win32')(
  'discovers Antigravity per-model effort levels even when the default model has none',
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dovo-agy-effort-'))
    const executable = join(directory, 'agy')
    await writeFile(
      executable,
      `#!/usr/bin/env node
const readline = require('node:readline');
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n');
let currentModel = 'gemini-lite';
const configFor = (model) => [
  {
    id: 'model',
    name: 'Model',
    category: 'model',
    type: 'select',
    currentValue: model,
    options: [
      { value: 'gemini-lite', name: 'Gemini Lite' },
      { value: 'gemini-pro', name: 'Gemini Pro' },
    ],
  },
  ...(model === 'gemini-pro'
    ? [
        {
          id: 'thought_level',
          name: 'Effort',
          category: 'thought_level',
          type: 'select',
          currentValue: 'medium',
          options: [
            { value: 'low', name: 'Low' },
            { value: 'medium', name: 'Medium' },
            { value: 'high', name: 'High' },
          ],
        },
      ]
    : []),
];
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  const input = JSON.parse(line);
  if (input.method === 'initialize') {
    send({
      id: input.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: 'Antigravity ACP Server', version: '1.5.24' },
        agentCapabilities: { sessionCapabilities: { close: {} } },
      },
    });
    return;
  }
  if (input.method === 'session/new') {
    send({ id: input.id, result: { sessionId: 'agy-effort', configOptions: configFor(currentModel) } });
    return;
  }
  if (input.method === 'session/set_config_option') {
    if (input.params.configId === 'model') currentModel = input.params.value;
    send({ id: input.id, result: { configOptions: configFor(currentModel) } });
    return;
  }
  if (input.method === 'session/close') send({ id: input.id, result: {} });
});
`,
      'utf8',
    )
    await chmod(executable, 0o755)
    const registry = new AgentRegistry()
    try {
      const preset = builtInAgentPresets().find((agent) => agent.id === 'dovo:antigravity')!
      const adapter = await registry.get(preset.provider)
      const catalog = await adapter.models?.({
        ...preset,
        env: { PATH: directory + delimiter + (process.env.PATH ?? '') },
      })
      expect(catalog?.models).toEqual([
        { id: 'gemini-lite', name: 'Gemini Lite', isDefault: true },
        {
          id: 'gemini-pro',
          name: 'Gemini Pro',
          isDefault: false,
          defaultReasoning: 'medium',
          reasoning: [
            { id: 'low', name: 'Low' },
            { id: 'medium', name: 'Medium' },
            { id: 'high', name: 'High' },
          ],
        },
      ])
    } finally {
      await registry.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  },
)

it.skipIf(process.platform === 'win32')(
  'settles a steered agy acp turn when session/prompt never responds after usage_update and resumes cleanly on the next turn',
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dovo-agy-stuck-steer-'))
    const home = join(directory, 'home')
    const cliDir = join(home, '.gemini', 'antigravity-cli')
    const sessionId = 'agy-stuck-steer'
    const dbPath = join(cliDir, 'conversations', `${sessionId}.db`)
    const logsDir = join(cliDir, 'brain', sessionId, '.system_generated', 'logs')
    const messagesDir = join(cliDir, 'brain', sessionId, '.system_generated', 'messages')
    const executable = join(directory, 'agy')
    const record = join(directory, 'calls.json')
    await mkdir(join(cliDir, 'conversations'), { recursive: true })
    await mkdir(logsDir, { recursive: true })
    await mkdir(messagesDir, { recursive: true })
    const initDb = new Database(dbPath)
    initDb.exec(
      'CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, step_payload BLOB)',
    )
    initDb.close()
    await writeFile(record, '[]')
    await writeFile(
      executable,
      `#!${process.execPath}
const fs = require('node:fs');
const readline = require('node:readline');
const recordPath = process.env.DOVO_AGY_FIXTURE_RECORD;
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n');
let firstPromptId = null;
let resumed = false;
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  const input = JSON.parse(line);
  const items = JSON.parse(fs.readFileSync(recordPath, 'utf8'));
  items.push({ pid: process.pid, method: input.method, params: input.params });
  fs.writeFileSync(recordPath, JSON.stringify(items));
  if (input.method === 'initialize') {
    send({
      id: input.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: 'Antigravity ACP Server', version: '1.5.24' },
        agentCapabilities: { sessionCapabilities: { resume: {}, close: {} } },
      },
    });
    return;
  }
  if (input.method === 'session/new') {
    send({
      id: input.id,
      result: {
        sessionId: ${JSON.stringify(sessionId)},
        configOptions: [
          {
            id: 'mode',
            name: 'Mode',
            category: 'mode',
            type: 'select',
            currentValue: 'default',
            options: [{ value: 'default', name: 'Default' }],
          },
        ],
      },
    });
    return;
  }
  if (input.method === 'session/resume') {
    resumed = true;
    send({
      id: input.id,
      result: {
        configOptions: [
          {
            id: 'mode',
            name: 'Mode',
            category: 'mode',
            type: 'select',
            currentValue: 'default',
            options: [{ value: 'default', name: 'Default' }],
          },
        ],
      },
    });
    return;
  }
  if (input.method === 'session/set_config_option') {
    send({ id: input.id, result: { configOptions: [] } });
    return;
  }
  if (input.method === 'session/prompt') {
    if (resumed) {
      send({
        method: 'session/update',
        params: {
          sessionId: ${JSON.stringify(sessionId)},
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Next turn reply' } },
        },
      });
      send({
        method: 'session/update',
        params: {
          sessionId: ${JSON.stringify(sessionId)},
          update: { sessionUpdate: 'usage_update', size: 128000, used: 1200 },
        },
      });
      send({ id: input.id, result: { stopReason: 'end_turn' } });
      return;
    }
    if (firstPromptId === null) {
      firstPromptId = input.id;
      send({
        method: 'session/update',
        params: {
          sessionId: ${JSON.stringify(sessionId)},
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'First reply' } },
        },
      });
      return;
    }
    // Match live agy 1.5.24: resolve the superseded prompt, stream the steered answer + usage_update,
    // and intentionally never send a JSON-RPC response for the steered session/prompt.
    send({ id: firstPromptId, result: { stopReason: 'end_turn' } });
    send({
      method: 'session/update',
      params: {
        sessionId: ${JSON.stringify(sessionId)},
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Steered final answer' } },
      },
    });
    send({
      method: 'session/update',
      params: {
        sessionId: ${JSON.stringify(sessionId)},
        update: { sessionUpdate: 'usage_update', size: 128000, used: 2400 },
      },
    });
    return;
  }
  if (input.method === 'session/close') send({ id: input.id, result: {} });
});
`,
      'utf8',
    )
    await chmod(executable, 0o755)
    const adapter = createAcpAdapter({ antigravitySteerSettleMs: 60, antigravityIdleSettleMs: 120 })
    const preset = builtInAgentPresets().find((agent) => agent.id === 'dovo:antigravity')!
    const launch = {
      command: executable,
      args: ['acp'],
      env: {
        HOME: home,
        GEMINI_HOME: '',
        PATH: directory + delimiter + (process.env.PATH ?? ''),
        DOVO_AGY_FIXTURE_RECORD: record,
      },
    }
    let registeredSteer: ((input: { id: string; prompt: string }) => Promise<void>) | undefined
    let ready!: () => void
    const steerReady = new Promise<void>((resolve) => {
      ready = resolve
    })
    const chunks: string[] = []
    let turnEnds = 0
    try {
      const running = adapter.run({
        taskId: 'task-stuck-steer',
        agent: { ...preset, permission: 'full-access', env: launch.env },
        acpLaunch: launch,
        cwd: directory,
        prompt: 'Start task',
        signal: AbortSignal.timeout(4000),
        onSession: () => {},
        onText: (text) => chunks.push(text),
        onActivity: () => {},
        onNativeTurnEnd: () => {
          turnEnds += 1
        },
        onSteer: (steer) => {
          registeredSteer = steer
          if (steer) ready()
        },
        approve: async () => 'deny',
        ask: async () => null,
      })
      await steerReady
      // Pre-steer PLANNER_RESPONSE written before steer must NOT trigger early settlement.
      const preDb = new Database(dbPath)
      preDb.prepare('INSERT INTO steps VALUES (1, 15, 3, ?)').run(Buffer.alloc(0))
      preDb.close()
      await writeFile(
        join(logsDir, 'transcript.jsonl'),
        `${JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', content: 'First reply' })}\n`,
      )
      await registeredSteer!({ id: 'steer-1', prompt: 'Finish cleanly' })
      // Write the steered turn's final PLANNER_RESPONSE (step_type=15, status=3, no tool_calls).
      const postDb = new Database(dbPath)
      postDb.prepare('INSERT INTO steps VALUES (2, 15, 3, ?)').run(Buffer.alloc(0))
      postDb.close()
      await writeFile(
        join(logsDir, 'transcript.jsonl'),
        `${JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', content: 'First reply' })}\n${JSON.stringify({ step_index: 2, type: 'PLANNER_RESPONSE', status: 'DONE', content: 'Steered final answer' })}\n`,
      )
      await running
      expect(chunks.join('|')).toBe('First reply|Steered final answer')
      expect(turnEnds).toBe(1)

      // The next turn must spawn a fresh agy process and cleanly session/resume instead of reusing the wedged RPC pipe.
      const nextChunks: string[] = []
      await adapter.run({
        taskId: 'task-stuck-steer',
        sessionId,
        agent: { ...preset, permission: 'full-access', env: launch.env },
        acpLaunch: launch,
        cwd: directory,
        prompt: 'Follow up after settled steer',
        signal: AbortSignal.timeout(4000),
        onSession: () => {},
        onText: (text) => nextChunks.push(text),
        onActivity: () => {},
        approve: async () => 'deny',
        ask: async () => null,
      })
      expect(nextChunks.join('')).toBe('Next turn reply')
      const recorded = JSON.parse(await readFile(record, 'utf8')) as Array<{
        pid: number
        method?: string
      }>
      expect(recorded.some((entry) => entry.method === 'session/cancel')).toBe(false)
      expect(recorded.some((entry) => entry.method === 'session/close')).toBe(false)
      const resumeEntry = recorded.find((entry) => entry.method === 'session/resume')
      const newEntry = recorded.find((entry) => entry.method === 'session/new')
      expect(resumeEntry).toBeDefined()
      expect(resumeEntry?.pid).not.toBe(newEntry?.pid)
    } finally {
      await adapter.dispose?.()
      await rm(directory, { recursive: true, force: true })
    }
  },
)

it.skipIf(process.platform === 'win32')(
  'ignores cancelled or unanswered superseded prompts when the latest steered prompt ends normally and blocks steering during pending permissions',
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dovo-agy-superseded-'))
    const executable = join(directory, 'agy')
    await writeFile(
      executable,
      `#!${process.execPath}
const readline = require('node:readline');
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n');
let firstPromptId = null;
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  const input = JSON.parse(line);
  if (input.method === 'initialize') {
    send({
      id: input.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: 'Antigravity ACP Server', version: '1.5.24' },
        agentCapabilities: { sessionCapabilities: { close: {} } },
      },
    });
    return;
  }
  if (input.method === 'session/new') {
    send({
      id: input.id,
      result: {
        sessionId: 'agy-superseded',
        configOptions: [
          {
            id: 'mode',
            name: 'Mode',
            category: 'mode',
            type: 'select',
            currentValue: 'default',
            options: [{ value: 'default', name: 'Default' }],
          },
        ],
      },
    });
    return;
  }
  if (input.method === 'session/set_config_option') {
    send({ id: input.id, result: { configOptions: [] } });
    return;
  }
  if (input.method === 'session/prompt') {
    if (firstPromptId === null) {
      firstPromptId = input.id;
      send({
        id: 'perm-1',
        method: 'session/request_permission',
        params: {
          sessionId: 'agy-superseded',
          toolCall: { toolCallId: 'tool-1', kind: 'execute', title: 'Run check' },
          options: [
            { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
            { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
          ],
        },
      });
      return;
    }
    // Resolve the steered prompt FIRST, and resolve the superseded prompt with cancelled AFTER.
    send({
      method: 'session/update',
      params: {
        sessionId: 'agy-superseded',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Steer succeeded' } },
      },
    });
    send({ id: firstPromptId, result: { stopReason: 'cancelled' } });
    send({ id: input.id, result: { stopReason: 'end_turn' } });
    return;
  }
  if (input.method === 'session/close') send({ id: input.id, result: {} });
});
`,
      'utf8',
    )
    await chmod(executable, 0o755)
    const adapter = createAcpAdapter({ antigravitySteerSettleMs: 60, antigravityIdleSettleMs: 120 })
    const preset = builtInAgentPresets().find((agent) => agent.id === 'dovo:antigravity')!
    let registeredSteer: ((input: { id: string; prompt: string }) => Promise<void>) | undefined
    let releasePermission!: (decision: 'approve') => void
    let permissionOpened!: () => void
    const permissionReady = new Promise<void>((resolve) => {
      permissionOpened = resolve
    })
    const chunks: string[] = []
    try {
      const running = adapter.run({
        agent: { ...preset, permission: 'ask' },
        acpLaunch: { command: executable, args: ['acp'], env: {} },
        cwd: directory,
        prompt: 'Start task',
        signal: AbortSignal.timeout(4000),
        onSession: () => {},
        onText: (text) => chunks.push(text),
        onActivity: () => {},
        onSteer: (steer) => {
          registeredSteer = steer
        },
        approve: () =>
          new Promise<'approve'>((resolve) => {
            releasePermission = resolve
            permissionOpened()
          }),
        ask: async () => null,
      })
      await permissionReady
      await expect(registeredSteer!({ id: 'blocked', prompt: 'Too early' })).rejects.toThrow(
        'Answer the pending permission or question',
      )
      releasePermission('approve')
      await new Promise((resolve) => setTimeout(resolve, 20))
      await registeredSteer!({ id: 'steer-ok', prompt: 'Proceed' })
      await running
      expect(chunks.join('')).toBe('Steer succeeded')
    } finally {
      await adapter.dispose?.()
      await rm(directory, { recursive: true, force: true })
    }
  },
)

it('watchAntigravityTurn does not report completion while tool calls, unread inbox messages, or background tasks remain pending', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-agy-turn-guard-'))
  const home = join(directory, 'home')
  const cliDir = join(home, '.gemini', 'antigravity-cli')
  const sessionId = 'sess-guard'
  const dbPath = join(cliDir, 'conversations', `${sessionId}.db`)
  const logsDir = join(cliDir, 'brain', sessionId, '.system_generated', 'logs')
  const messagesDir = join(cliDir, 'brain', sessionId, '.system_generated', 'messages')
  try {
    await mkdir(join(cliDir, 'conversations'), { recursive: true })
    await mkdir(logsDir, { recursive: true })
    await mkdir(messagesDir, { recursive: true })
    const db = new Database(dbPath)
    db.exec(
      'CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, step_payload BLOB)',
    )
    db.close()
    const launch = { command: 'agy', args: ['acp'], env: { HOME: home, GEMINI_HOME: '' } }
    const watcher = watchAntigravityTurn(launch, sessionId)
    expect(watcher).toBeDefined()
    expect(await watcher!.inspect()).toEqual({ kind: 'pending' })

    // 1. Protobuf PLANNER_RESPONSE with field 20 (planner_response) -> field 7 (tool_calls) must stay pending.
    // Field 7 wire 2 len 2 ('{}') => [0x3a, 0x02, 0x7b, 0x7d]; Field 20 wire 2 len 4 => [0xa2, 0x01, 0x04, ...]
    const plannerWithTools = Buffer.from([0xa2, 0x01, 0x04, 0x3a, 0x02, 0x7b, 0x7d])
    const db1 = new Database(dbPath)
    db1.prepare('INSERT INTO steps VALUES (1, 15, 3, ?)').run(plannerWithTools)
    db1.close()
    expect(await watcher!.inspect()).toEqual({ kind: 'pending' })

    // 2. Final tool-free PLANNER_RESPONSE (field 20 -> field 1 text) with trailing USER_INPUT in transcript stays pending.
    const plannerNoTools = Buffer.from([0xa2, 0x01, 0x04, 0x0a, 0x02, 0x6f, 0x6b])
    const db2 = new Database(dbPath)
    db2.prepare('INSERT INTO steps VALUES (2, 15, 3, ?)').run(plannerNoTools)
    db2.close()
    await writeFile(
      join(logsDir, 'transcript.jsonl'),
      `${JSON.stringify({ step_index: 2, type: 'PLANNER_RESPONSE', status: 'DONE', content: 'ok' })}\n${JSON.stringify({ step_index: 3, type: 'USER_INPUT', status: 'DONE', content: 'steer' })}\n`,
    )
    expect(await watcher!.inspect()).toEqual({ kind: 'pending' })

    // 3. Transcript ends on DONE tool-free PLANNER_RESPONSE, but unread normal-priority inbox message blocks completion.
    await writeFile(
      join(logsDir, 'transcript.jsonl'),
      `${JSON.stringify({ step_index: 4, type: 'PLANNER_RESPONSE', status: 'DONE', content: 'done' })}\n`,
    )
    await writeFile(
      join(messagesDir, 'msg-1.json'),
      JSON.stringify({ id: 'msg-1', priority: 'MESSAGE_PRIORITY_NORMAL', content: 'Wake up' }),
    )
    expect(await watcher!.inspect()).toEqual({ kind: 'pending' })

    // 4. Once msg-1 is marked read, an unresolved background task ID still blocks completion.
    await writeFile(join(messagesDir, 'read.json'), JSON.stringify({ 'msg-1': true }))
    const bg = new Set(['sess-guard/task-99'])
    expect(await watcher!.inspect({ backgroundTaskIds: bg })).toEqual({ kind: 'pending' })

    // 5. Once the background task completion message is delivered and read, inspect confirms completion.
    await writeFile(
      join(messagesDir, 'msg-2.json'),
      JSON.stringify({
        id: 'msg-2',
        priority: 'MESSAGE_PRIORITY_HIGH',
        content: 'Task id "sess-guard/task-99" finished with result: ok',
      }),
    )
    await writeFile(
      join(messagesDir, 'read.json'),
      JSON.stringify({ 'msg-1': true, 'msg-2': true }),
    )
    expect(await watcher!.inspect({ backgroundTaskIds: bg })).toEqual({ kind: 'completed' })

    // 6. Advancing the baseline on steer resets completion until a newer step arrives.
    watcher!.advanceBaseline()
    expect(await watcher!.inspect({ backgroundTaskIds: bg })).toEqual({ kind: 'pending' })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('splits compound <model>-<effort> guesses against offered ACP models and classifies ACP config failures', () => {
  const modelOption = {
    id: 'model',
    name: 'Model',
    type: 'select' as const,
    category: 'model' as const,
    currentValue: 'gemini-4-neon',
    options: [
      { value: 'gemini-4-neon', name: 'Gemini 4 Neon' },
      { value: 'gemini-4-carbon', name: 'Gemini 4 Carbon' },
      { value: 'gemini-helium', name: 'Gemini Helium' },
    ],
  }
  expect(splitAcpModelAndReasoning(modelOption, 'gemini-4-neon-high', '')).toEqual({
    model: 'gemini-4-neon',
    reasoning: 'high',
  })
  expect(splitAcpModelAndReasoning(modelOption, 'gemini-4-helium', '')).toEqual({
    model: 'gemini-helium',
    reasoning: '',
  })
  expect(splitAcpModelAndReasoning(modelOption, 'gemini-4-helium-xhigh', '')).toEqual({
    model: 'gemini-helium',
    reasoning: 'xhigh',
  })
  expect(
    splitAcpModelAndReasoning(
      {
        ...modelOption,
        options: [{ value: 'gemini-4-helium', name: 'Gemini 4 Helium' }],
      },
      'gemini-helium-high',
      '',
    ),
  ).toEqual({
    model: 'gemini-4-helium',
    reasoning: 'high',
  })
  expect(splitAcpModelAndReasoning(modelOption, 'gemini-4-carbon-xhigh', 'low')).toEqual({
    model: 'gemini-4-carbon-xhigh',
    reasoning: 'low',
  })
  expect(splitAcpModelAndReasoning(modelOption, 'unknown-high', '')).toEqual({
    model: 'unknown-high',
    reasoning: '',
  })
  expect(
    providerFailureKind(
      new Error('ACP configuration model does not offer bogus (offered: gemini-4-neon)'),
    ),
  ).toBe('configuration')
})

it('preserves model and upstream details for Antigravity 503 auth_unavailable and auth_not_found step errors', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-agy-error-detail-'))
  try {
    const appDir = join(directory, 'antigravity-cli')
    const convDir = join(appDir, 'conversations')
    await mkdir(convDir, { recursive: true })
    const sessionId = 'sess-auth-detail'
    const dbPath = join(convDir, `${sessionId}.db`)
    const initDb = new Database(dbPath)
    initDb.exec(
      'CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, step_payload BLOB)',
    )
    initDb.close()

    const watcher = watchAntigravityTurn(
      { command: 'agy', args: ['acp', '--gemini-dir', directory], env: {} },
      sessionId,
    )
    expect(watcher).toBeDefined()

    const db1 = new Database(dbPath)
    db1
      .prepare('INSERT INTO steps VALUES (1, 17, 4, ?)')
      .run(
        Buffer.from(
          'Error 503, Message: {"error":{"message":"auth_unavailable: no auth available (providers=antigravity, model=gemini-4-neon; last upstream error: {\\"error\\":{\\"code\\":404,\\"message\\":\\"Requested entity was not found.\\",\\"status\\":\\"NOT_FOUND\\"}})"}}',
        ),
      )
    db1.close()
    const unavailable = watcher!.error()
    expect(unavailable?.message).toContain('auth_unavailable')
    expect(unavailable?.message).toContain('model=gemini-4-neon')
    expect(unavailable?.message).toContain('NOT_FOUND: Requested entity was not found.')
    expect(providerFailureKind(unavailable)).toBe('unavailable')

    const db2 = new Database(dbPath)
    db2
      .prepare('INSERT INTO steps VALUES (2, 17, 4, ?)')
      .run(
        Buffer.from(
          'Error 503, Message: {"error":{"message":"auth_not_found: no auth available (providers=antigravity, model=gemini-4-carbon)"}}',
        ),
      )
    db2.close()
    const notFound = watcher!.error()
    expect(notFound?.message).toContain('auth_not_found (model=gemini-4-carbon)')
    expect(providerFailureKind(notFound)).toBe('authentication')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
