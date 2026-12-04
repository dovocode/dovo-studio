import { expect, it } from 'vite-plus/test'
import Database from 'better-sqlite3'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { tmpdir } from 'node:os'
import { builtInAgentPresets, type Agent } from '@dovo/protocol'
import { AgentRegistry } from '../../configuration/registry.js'
import { antigravityAppDataDirs } from './antigravity-profile.js'
import { watchAntigravityOutcome } from './antigravity-outcome.js'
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
