/// <reference types="node" />
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { rm } from 'node:fs/promises'
import { createAcpAdapter } from './acp.js'
import { providerFixture } from '../shared/provider-fixture.js'
import {
  inspectAcp,
  authenticateAcp,
  logoutAcp,
  listAcpSessions,
  deleteAcpSession,
} from './acp-connection.js'
import {
  defaultTaskHarness,
  resourceSettingsSchema,
  decode,
  taskFamilyRunToken,
  toolPresentation,
} from '@dovo/protocol'
import { taskToolsServer } from '../../../agent-tools/config.js'
import { startRuntime } from '../../../index.js'
import { fixture as runtimeFixture } from '../../../testing/fixture.js'
import { acpModels } from '../../catalogs/acp.js'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dirs: string[] = []
const adapters: ReturnType<typeof createAcpAdapter>[] = []
afterEach(async () => {
  await Promise.all(
    adapters.splice(0).map(async (adapter) => {
      await adapter.dispose?.()
    }),
  )
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})
async function fixture(mode = 'normal') {
  const f = await providerFixture(
    'acp',
    String.raw`
const fs=require('node:fs'), readline=require('node:readline');const messages=[];
const mode=process.env.TEST_MODE;
const send=m=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...m})+'\n');
const reply=(id,result)=>send({id,result});const update=update=>send({method:'session/update',params:{sessionId:'s',update}});
const configOptions=[{configId:'model',type:'select',name:'Model',...(mode==='categoryless-model'?{}:{category:'model'}),currentValue:'a',options:[{value:'a',name:'A'},{value:'b',name:'B'}]},{configId:'mode',type:'select',name:'Mode',category:'mode',currentValue:'code',options:[{value:'code',name:'Code'},{value:'plan',name:'Plan'}]},{configId:'toggle',type:'boolean',name:'Toggle',currentValue:false}];
if(mode==='antigravity')Object.assign(configOptions[1],{currentValue:'yolo',options:['yolo','default','auto','plan'].map(value=>({value,name:value}))});
if(mode==='kiro')configOptions.push({configId:'autopilot',type:'select',name:'Autopilot',currentValue:'on',options:['on','off'].map(value=>({value,name:value}))});
if(mode==='categoryless-model')configOptions.push({configId:'thought',type:'select',name:'Effort',category:'thinking',currentValue:'low',options:[{value:'low',name:'Low'},{value:'high',name:'High'}]});
let pending;
const background=[{type:'terminal',terminalId:'background'}];
const cancelBackground=mode.startsWith('cancel-background');
const announce=()=>update({sessionUpdate:'terminal_update',terminalId:'background'});
const chunk=text=>update({sessionUpdate:'terminal_output_chunk',terminalId:'background',data:Buffer.from(text).toString('base64')});
const complete=()=>{update({sessionUpdate:'agent_message_chunk',messageId:'a',content:{type:'text',text:'draft'}});update({sessionUpdate:'agent_message',messageId:'a',content:[{type:'text',text:'Final answer'}]});update({sessionUpdate:'state_update',state:'idle',stopReason:mode==='error'?'error':'end_turn',...(mode==='error'?{error:{code:-32000,message:'Provider failed after acceptance'}}:{})});};
readline.createInterface({input:process.stdin}).on('line',line=>{
const m=JSON.parse(line);messages.push(m);fs.writeFileSync(process.env.TEST_RECORD,JSON.stringify(messages));
if(m.method==='initialize'){
 if(mode==='v1-error' && m.params.protocolVersion===2){send({id:m.id,error:{code:-32022,message:'Unsupported protocol version',data:{requested:2,supported:[1]}}});return}
 if(mode.startsWith('v1')){reply(m.id,{protocolVersion:1,agentCapabilities:{loadSession:true}});return}
 if(mode==='malformed'){reply(m.id,{protocolVersion:2});return}
 reply(m.id,{protocolVersion:2,info:{name:'fixture-v2',version:'1'},capabilities:{session:{delete:{},mcp:{stdio:{},http:{}}}},authMethods:[{type:'agent',methodId:'browser',name:'Browser'},{type:'agent',methodId:'cached_token',name:'Cached'},{type:'terminal',methodId:'terminal',name:'Terminal',args:['login'],env:[{name:'LOGIN_MODE',value:'interactive'}]}]});
}else if(m.method==='auth/login' && mode==='auth-error')send({id:m.id,error:{code:-32022,message:'Authentication failed',data:{supported:[1]}}});
else if(m.method==='session/new')reply(m.id,mode.startsWith('v1')?{sessionId:'s'}:{sessionId:'s',configOptions,availableCommands:[{type:'prompt',name:'compact',description:'Compact'}]});
else if(m.method==='session/resume'){update({sessionUpdate:'agent_message',messageId:'old',content:[{type:'text',text:'old history'}]});
if(mode==='busy-output') { announce(); chunk('Before snapshot. '); }
update({sessionUpdate:'state_update',state:mode.startsWith('busy')?'running':'idle',stopReason:'end_turn',...(mode==='busy-output'?{background}:{})});
if(mode==='busy-output') {
 update({sessionUpdate:'agent_message_chunk',messageId:'resumed',content:{type:'text',text:'Resumed '}});
 chunk('After snapshot. ');
 setTimeout(()=>{
   update({sessionUpdate:'agent_message',messageId:'resumed',content:[{type:'text',text:'Resumed answer'}]});
   update({sessionUpdate:'state_update',state:'idle',stopReason:'end_turn',background});
 },40);
}
if(mode==='resume-config-update'){
 update({sessionUpdate:'config_option_update',configOptions});
 reply(m.id,{});
}else reply(m.id,{configOptions});
if(mode==='busy-input') {
 send({id:'resumed-permission',method:'session/request_permission',params:{sessionId:'s',title:'Continue build',subject:{type:'command',command:'pnpm build',cwd:process.cwd()},options:[{optionId:'yes',name:'Allow',kind:'allow_once'},{optionId:'no',name:'Reject',kind:'reject_once'}]}})
}
if(mode==='busy')setTimeout(()=>update({sessionUpdate:'state_update',state:'idle',stopReason:'end_turn'}),40)}
else if(m.method==='session/set_config_option'){
 const option=configOptions.find(option=>option.configId===m.params.configId);
 if(option&&mode!=='ignore-config')option.currentValue=m.params.value;
 if(mode==='antigravity'&&m.params.configId==='model')configOptions[1].currentValue='yolo';
 reply(m.id,{configOptions});
}
else if(m.method==='session/prompt'){
 if(mode.startsWith('v1')){update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'v1 reply'}});reply(m.id,{stopReason:'end_turn'});return}
 if(cancelBackground) { announce(); chunk('Before Stop. '); update({sessionUpdate:'state_update',state:'running',background}); }
 if(mode==='cancel-background-held'){pending=m.id;return}
 update({sessionUpdate:'state_update',state:'running'});update({sessionUpdate:'user_message',messageId:'u',content:[]});reply(m.id,{messageId:'u'});
 if(mode==='hold'||mode==='stubborn'||mode==='cancel-background')return;
 if(mode==='stream-error'||mode==='stream-exit'){
   for(const text of ['first'.padEnd(1100,'x'),'last'])update({sessionUpdate:'terminal_output_chunk',terminalId:'t',data:Buffer.from(text).toString('base64')});
   if(mode==='stream-exit'){setTimeout(()=>process.exit(1),5);return}
   update({sessionUpdate:'state_update',state:'idle',stopReason:'error',error:{code:-32000,message:'Interrupted'}});return;
 }
 if(mode==='permission'){send({id:'p',method:'session/request_permission',params:{sessionId:'s',title:'Run build',subject:{type:'command',command:'pnpm build',cwd:process.cwd()},options:[{optionId:'yes',name:'Allow',kind:'allow_once'},{optionId:'no',name:'Reject',kind:'reject_once'}]}});return}
 if(mode==='form'){send({id:'form',method:'elicitation/create',params:{sessionId:'s',mode:'form',message:'Choose',requestedSchema:{type:'object',properties:{name:{type:'string',title:'Name'}},required:['name']}}});return}
 setTimeout(complete,40);
}else if(m.id==='resumed-permission'){
 send({id:'resumed-form',method:'elicitation/create',params:{sessionId:'s',mode:'form',message:'Choose',requestedSchema:{type:'object',properties:{name:{type:'string',title:'Name'}},required:['name']}}})
}else if(m.id==='resumed-form')update({sessionUpdate:'state_update',state:'idle',stopReason:'end_turn'});
else if(m.id==='p'||m.id==='form')complete();
else if(m.method==='session/cancel' && mode!=='stubborn'){
 if(pending){
  send({id:pending,error:{code:-32800,message:'Prompt withdrawn'}});
  setTimeout(()=>{update({sessionUpdate:'state_update',state:'idle',stopReason:'cancelled',background});chunk('After Stop.');},40);
  return;
 }
 update({sessionUpdate:'state_update',state:'idle',stopReason:'cancelled'});
 if(mode==='cancel-background') setTimeout(()=>chunk('After Stop.'),40);
}
else if(m.method==='session/list')reply(m.id,{sessions:[{sessionId:'s',cwd:process.cwd()}]});
else if(m.id!==undefined)reply(m.id,{});
});
`,
  )
  dirs.push(f.cwd)
  f.run.agent.env = { ...f.run.agent.env, DOVO_ACP_V2: '1', TEST_MODE: mode }
  f.run.agent.model = ''
  const adapter = createAcpAdapter()
  adapters.push(adapter)
  return {
    ...f,
    adapter,
    launch: { command: process.execPath, args: [f.script], env: f.run.agent.env },
  }
}

async function withRuntime(
  f: Awaited<ReturnType<typeof fixture>>,
  check: (
    services: Awaited<ReturnType<typeof startRuntime>>['services'],
    taskId: string,
  ) => Promise<void>,
) {
  const workspace = await runtimeFixture()
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'acp-v2-lifecycle-fixture-owner-token',
    port: 0,
  })
  try {
    const services = runtime.services
    services.store.update(() => workspace.workspace)
    vi.spyOn(services.agents, 'get').mockResolvedValue({
      ...f.adapter,
      run: (run) => f.adapter.run({ ...run, acpLaunch: f.launch }),
    })
    const task = services.tasks.create({
      title: 'ACP v2 lifecycle',
      repositoryId: 'repo',
      agentId: '',
      objective: 'First prompt',
      harness: defaultTaskHarness('acp'),
    })
    await check(services, task.id)
  } finally {
    await f.adapter.dispose?.()
    await runtime.close()
    await workspace.cleanup()
  }
}

it('waits beyond the prompt acknowledgment, replaces messages, and reuses a v2 session', async () => {
  const f = await fixture()
  f.run.taskId = 'thread'
  let completed = false
  const accepted = new Promise<void>((resolve) => (f.run.onPromptAccepted = resolve))
  const running = f.adapter.run(f.run).then(() => {
    completed = true
  })
  await accepted
  expect(completed).toBe(false)
  await running
  expect(f.output.join('')).toBe('Final answer')
  expect((await f.messages()).find((m) => m.method === 'initialize')?.params).toMatchObject({
    protocolVersion: 2,
    info: { name: 'dovo-studio' },
    capabilities: { elicitation: { form: {} } },
  })
  await f.adapter.run({ ...f.run, sessionId: 's' })
  expect((await f.messages()).filter((m) => m.method === 'session/new')).toHaveLength(1)
  expect(f.output.join('')).toBe('Final answerFinal answer')
})

it('keeps the accepted prompt failed if the agent later reports an error', async () => {
  const f = await fixture('error')
  await expect(f.adapter.run(f.run)).rejects.toThrow('Provider failed after acceptance')
  expect(f.output.join('')).toBe('Final answer')
})

it.each(['stream-exit', 'stream-error'])(
  'retains the last terminal receipt after %s',
  async (mode) => {
    const f = await fixture(mode)
    await expect(f.adapter.run(f.run)).rejects.toBeInstanceOf(Error)
    const receipt = f.events.filter(({ name }) => name === 'tool_call_update').at(-1)
    expect(
      toolPresentation(JSON.stringify({ event: receipt?.value }), 'Agent terminal').output,
    ).toBe('first'.padEnd(1100, 'x') + 'last')
  },
)

it('confirms cancellation through idle before closing the owned process', async () => {
  const f = await fixture('hold')
  const controller = new AbortController()
  f.run.signal = controller.signal
  f.run.onPromptAccepted = () => controller.abort()
  await f.adapter.run(f.run)
  expect((await f.messages()).some((m) => m.method === 'session/cancel')).toBe(true)
})

it.each(['cancel-background', 'cancel-background-held'])(
  'keeps independent ACP v2 work running when Tasks cancels the foreground turn (%s)',
  async (mode) => {
    const f = await fixture(mode)
    await withRuntime(f, async (services, id) => {
      const { tasks, store } = services
      const { done } = await tasks.start(id)
      const cancelled = done.catch(() => undefined)
      await vi.waitFor(() =>
        expect(store.taskSummary(id).subagents?.[0]).toMatchObject({
          kind: 'background',
          status: 'working',
        }),
      )
      tasks.cancel(id)
      await cancelled
      expect(store.taskSummary(id).status).toBe('cancelled')
      await vi.waitFor(() =>
        expect(store.taskSummary(id).subagents?.[0]).toMatchObject({
          status: 'working',
          result: 'Before Stop. After Stop.',
        }),
      )
      expect((await f.messages()).map((message) => message.method)).toContain('session/cancel')
      expect((await f.messages()).map((message) => message.method)).not.toContain('session/close')
      await tasks.stopAgents(id, taskFamilyRunToken(store.get().tasks, id))
      expect((await f.messages()).map((message) => message.method)).toContain('session/close')
      expect(store.taskSummary(id).subagents?.[0].status).toBe('stopped')
    })
  },
)

it('saves live resume output on the earlier turn and keeps pre-snapshot history out', async () => {
  const f = await fixture('busy-output')
  await withRuntime(f, async ({ tasks, store }, id) => {
    await (
      await tasks.start(id)
    ).done
    const firstTurnId = store.task(id).turns?.at(-1)?.id
    await f.adapter.releaseTask?.(id)
    await (
      await tasks.start(id)
    ).done
    const task = store.task(id)
    const secondTurnId = task.turns?.at(-1)?.id
    expect(secondTurnId).not.toBe(firstTurnId)
    expect(task.messages.filter((message) => message.text.includes('Resumed'))).toEqual([
      expect.objectContaining({ role: 'assistant', turnId: firstTurnId, text: 'Resumed answer' }),
    ])
    expect(task.messages.some((message) => message.text.includes('old history'))).toBe(false)
    expect(
      task.messages.filter(
        (message) => message.turnId === secondTurnId && message.role === 'assistant',
      ),
    ).toEqual([expect.objectContaining({ text: 'Final answer' })])
    expect(task.subagents?.[0]).toMatchObject({
      kind: 'background',
      status: 'working',
      result: 'Before snapshot. After snapshot. ',
    })
  })
})

it('resumes without duplicating retained history or completing from the initial idle snapshot', async () => {
  const f = await fixture()
  f.run.sessionId = 's'
  await f.adapter.run(f.run)
  expect(f.output.join('')).toBe('Final answer')
  expect((await f.messages()).some((m) => m.method === 'session/resume')).toBe(true)
})

it.each(['ask', 'read-only'] as const)(
  'applies %s policy to command permission subjects',
  async (permission) => {
    const f = await fixture('permission')
    f.run.agent.permission = permission
    const approvals: string[] = []
    f.run.approve = async (title) => {
      approvals.push(title)
      return 'approve'
    }
    await f.adapter.run(f.run)
    const response = (await f.messages()).find((m) => m.id === 'p')
    expect(response?.result).toEqual({
      outcome: { outcome: 'selected', optionId: permission === 'ask' ? 'yes' : 'no' },
    })
    expect(approvals).toEqual(permission === 'ask' ? ['Run build'] : [])
  },
)

it('dispatches native forms through the existing question flow', async () => {
  const f = await fixture('form')
  f.run.ask = async () => ({ '0': ['Dominic'] })
  await f.adapter.run(f.run)
  expect((await f.messages()).find((m) => m.id === 'form')?.result).toMatchObject({
    action: 'accept',
    content: { name: 'Dominic' },
  })
})

it('uses typed config IDs for model, mode, and boolean configuration', async () => {
  const f = await fixture()
  f.run.agent.model = 'b'
  f.run.agent.acpMode = 'plan'
  f.run.agent.acpConfig = { mode: 'code', toggle: 'true' }
  await f.adapter.run(f.run)
  expect(
    (await f.messages())
      .filter((m) => m.method === 'session/set_config_option')
      .map((m) => m.params),
  ).toEqual([
    { sessionId: 's', configId: 'mode', type: 'id', value: 'plan' },
    { sessionId: 's', configId: 'model', type: 'id', value: 'b' },
    { sessionId: 's', configId: 'toggle', type: 'boolean', value: true },
  ])
})
it('sets Antigravity ACP v2 permissions after a model switch and ignores a wider saved mode', async () => {
  const f = await fixture('antigravity')
  f.run.agent.acpInstallationId = 'antigravity-acp'
  f.run.agent.model = 'b'
  f.run.agent.acpMode = 'yolo'
  f.run.agent.acpConfig = { mode: 'auto' }
  f.run.agent.permission = 'ask'
  await f.adapter.run(f.run)
  expect(
    (await f.messages())
      .filter(({ method }) => method === 'session/set_config_option')
      .map(({ params }) => params),
  ).toEqual([
    { sessionId: 's', configId: 'model', type: 'id', value: 'b' },
    { sessionId: 's', configId: 'mode', type: 'id', value: 'default' },
  ])
})

it.each([
  { permission: 'ask', value: 'off' },
  { permission: 'auto', value: 'off' },
  { permission: 'full-access', value: 'on' },
] as const)(
  'applies Kiro Autopilot=$value for $permission independently of saved ACP options',
  async ({ permission, value }) => {
    const f = await fixture('kiro')
    f.run.agent.acpInstallationId = 'kiro'
    f.run.agent.args = [...(f.run.agent.args ?? []), '--agent-engine=v3']
    f.run.agent.permission = permission
    f.run.agent.acpConfig = { autopilot: value === 'on' ? 'off' : 'on' }
    await f.adapter.run(f.run)
    expect(
      (await f.messages())
        .filter(({ method }) => method === 'session/set_config_option')
        .map(({ params }) => params),
    ).toEqual([{ sessionId: 's', configId: 'autopilot', type: 'id', value }])
  },
)

it('discovers and uses a categoryless ACP v2 model with model-specific reasoning', async () => {
  const f = await fixture('categoryless-model')
  const catalog = await acpModels({ ...f.run.agent, provider: 'acp', model: 'b' }, f.launch)
  expect(catalog.models).toEqual([
    { id: 'a', name: 'A', isDefault: false },
    { id: 'b', name: 'B', isDefault: true, defaultReasoning: 'low' },
  ])
  await f.adapter.run({
    ...f.run,
    agent: {
      ...f.run.agent,
      model: 'b',
      reasoning: 'high',
      acpConfig: { model: 'a', thought: 'low' },
    },
  })
  expect(f.output.join('')).toBe('Final answer')
  expect(
    (await f.messages()).filter(({ method }) => method === 'session/set_config_option'),
  ).toEqual([
    expect.objectContaining({ params: expect.objectContaining({ configId: 'model', value: 'b' }) }),
    expect.objectContaining({
      params: expect.objectContaining({ configId: 'thought', value: 'high' }),
    }),
  ])
})

it('does not prompt when ACP v2 acknowledges a model change but keeps the old model', async () => {
  const f = await fixture('ignore-config')
  f.run.agent.model = 'b'
  await expect(f.adapter.run(f.run)).rejects.toThrow('ACP did not apply Model: b')
  expect((await f.messages()).map(({ method }) => method)).not.toContain('session/prompt')
})

it('discovers alternatives to unavailable ACP v2 settings', async () => {
  const f = await fixture()
  const catalog = await acpModels(
    {
      ...f.run.agent,
      model: 'removed',
      acpMode: 'removed',
      acpConfig: { missing: 'removed', toggle: 'removed' },
    },
    f.launch,
  )
  expect(catalog.models.map(({ id }) => id)).toEqual(['a', 'b'])
  expect(catalog.acp?.modes.map(({ id }) => id)).toEqual(['code', 'plan'])
  expect(
    (await f.messages()).filter(({ method }) => method === 'session/set_config_option'),
  ).toEqual([])
})

it('applies the selected model using the ACP v2 resume notification', async () => {
  const f = await fixture('resume-config-update')
  await f.adapter.run({ ...f.run, sessionId: 's', agent: { ...f.run.agent, model: 'b' } })
  expect(
    (await f.messages()).filter(({ method }) => method === 'session/set_config_option'),
  ).toEqual([
    expect.objectContaining({
      params: { sessionId: 's', configId: 'model', type: 'id', value: 'b' },
    }),
  ])
  expect(f.output.join('')).toBe('Final answer')
})

it.each(['v1', 'v1-error'])(
  'falls back from %s only before session work, with a fresh v1 initialization',
  async (mode) => {
    const f = await fixture(mode)
    await f.adapter.run(f.run)
    expect(f.output.join('')).toBe('v1 reply')
    expect((await f.messages()).find((m) => m.method === 'initialize')?.params).toMatchObject({
      protocolVersion: 1,
      clientInfo: { name: 'dovo-studio' },
    })
  },
)

it('does not disguise a malformed v2 initialization as v1 compatibility', async () => {
  const f = await fixture('malformed')
  await expect(f.adapter.run(f.run)).rejects.toThrow(/info/)
  expect((await f.messages()).filter((m) => m.method === 'initialize')).toHaveLength(1)
  expect((await f.messages()).some((m) => m.method === 'session/new')).toBe(false)
})

it('supports v2 discovery, sign-in, logout, listing and deletion', async () => {
  const f = await fixture()
  const info = await inspectAcp(f.launch)
  expect(info.agentInfo?.name).toBe('fixture-v2')
  expect(info.authMethods.map((m) => m.id)).toEqual(['browser', 'cached_token', 'terminal'])
  expect(info.canLogout).toBe(true)
  expect(info.authMethods.find((method) => method.id === 'terminal')).toMatchObject({
    env: { LOGIN_MODE: 'interactive' },
  })
  await authenticateAcp(f.launch, 'browser')
  expect((await f.messages()).some((m) => m.method === 'auth/login')).toBe(true)
  await expect(authenticateAcp(f.launch, 'terminal')).rejects.toThrow('interactive terminal')
  await logoutAcp(f.launch)
  expect((await f.messages()).some((m) => m.method === 'auth/logout')).toBe(true)
  expect((await listAcpSessions(f.launch)).sessions[0].sessionId).toBe('s')
  await deleteAcpSession(f.launch, 's')
  const catalog = await acpModels(f.run.agent, f.launch)
  expect(catalog.models.map((m) => m.id)).toEqual(['a', 'b'])
  expect(catalog.acp?.modes.map((m) => m.id)).toEqual(['code', 'plan'])
})

it('keeps v2 disabled when the agent explicitly sets the rollout flag to zero', async () => {
  const f = await fixture('v1')
  f.run.agent.env = { ...f.run.agent.env, DOVO_ACP_V2: '0' }
  await f.adapter.run(f.run)
  expect((await f.messages()).find((m) => m.method === 'initialize')?.params?.protocolVersion).toBe(
    1,
  )
})

it('closes a stubborn owned agent if cancellation is not confirmed', async () => {
  const f = await fixture('stubborn')
  const controller = new AbortController()
  f.run.signal = controller.signal
  f.run.onPromptAccepted = () => controller.abort()
  await expect(f.adapter.run(f.run)).rejects.toThrow(/closed|exited/i)
  expect((await f.messages()).some((m) => m.method === 'session/cancel')).toBe(true)
})

it('waits for resumed foreground work before sending a new prompt', async () => {
  const f = await fixture('busy')
  f.run.sessionId = 's'
  const activities: string[] = []
  f.run.onActivity = (text) => activities.push(text)
  await f.adapter.run(f.run)
  expect(activities).toContain('Waiting for the existing ACP foreground work to finish')
  expect(f.output.join('')).toBe('Final answer')
})

it.each(['ask', 'read-only'] as const)(
  'routes resumed foreground interactions under %s policy before sending the next prompt',
  async (permission) => {
    const f = await fixture('busy-input')
    f.run.sessionId = 's'
    f.run.agent.permission = permission
    const approvals: string[] = []
    f.run.approve = async (title) => {
      approvals.push(title)
      return 'approve'
    }
    f.run.ask = async () => ({ '0': ['Dominic'] })
    await f.adapter.run(f.run)
    const messages = await f.messages()
    expect(messages.find((m) => m.id === 'resumed-permission')?.result).toEqual({
      outcome: { outcome: 'selected', optionId: permission === 'ask' ? 'yes' : 'no' },
    })
    expect(approvals).toEqual(permission === 'ask' ? ['Continue build'] : [])
    expect(messages.find((m) => m.id === 'resumed-form')?.result).toEqual({
      action: 'accept',
      content: { name: 'Dominic' },
    })
    expect(messages.findIndex((m) => m.id === 'resumed-form')).toBeLessThan(
      messages.findIndex((m) => m.method === 'session/prompt'),
    )
    expect(f.output.join('')).toBe('Final answer')
  },
)

it('deletes new temporary sessions after completing their work', async () => {
  const f = await fixture()
  f.run.ephemeral = true
  await f.adapter.run(f.run)
  const messages = await f.messages()
  expect(messages.filter((m) => m.method === 'session/delete').map((m) => m.params)).toEqual([
    { sessionId: 's' },
  ])
  expect(messages.findIndex((m) => m.method === 'session/close')).toBeLessThan(
    messages.findIndex((m) => m.method === 'session/delete'),
  )
})

it('never falls back after authentication has started', async () => {
  const f = await fixture('auth-error')
  f.run.acpLaunch = { ...f.launch, authentication: 'grok' }
  await expect(f.adapter.run(f.run)).rejects.toThrow('Authentication failed')
  const messages = await f.messages()
  expect(messages.filter((m) => m.method === 'initialize')).toHaveLength(1)
  expect(messages.some((m) => m.method === 'session/new')).toBe(false)
})

it('retains a negotiated v1 warm session while the v2 rollout flag stays enabled', async () => {
  const f = await fixture('v1')
  f.run.taskId = 'warm-fallback'
  await f.adapter.run(f.run)
  await f.adapter.run({ ...f.run, sessionId: 's' })
  const messages = await f.messages()
  expect(messages.filter((m) => m.method === 'initialize')).toHaveLength(1)
  expect(messages.filter((m) => m.method === 'session/prompt')).toHaveLength(2)
  expect(f.output.join('')).toBe('v1 replyv1 reply')
})

it('rejects tool-free image review before prompting a v2 agent without image capability', async () => {
  const f = await fixture()
  f.run.tools = 'none'
  f.run.attachments = [
    {
      id: 'image',
      name: 'shot.png',
      mime: 'image/png',
      size: 1,
      path: f.cwd + '/shot.png',
      data: 'AA==',
    },
  ]
  await expect(f.adapter.run(f.run)).rejects.toThrow('does not accept image input')
  expect((await f.messages()).some((message) => message.method === 'session/prompt')).toBe(false)
})

it('omits MCP servers in tool-free ACP v2 turns and reuses warm sessions across DOVO_TASK_RUN_ID changes', async () => {
  const f = await fixture()
  f.run.taskId = 'v2-warm-dovo'
  const dovoServer = (attempt: string) =>
    taskToolsServer('v2-warm-dovo', 1234, 'token', '127.0.0.1', false, false, attempt)
  await f.adapter.run({
    ...f.run,
    tools: 'none',
    agent: {
      ...f.run.agent,
      resources: decode(resourceSettingsSchema, { mcpServers: [dovoServer('text-only')] }),
    },
  })
  const textOnlyNew = (await f.messages()).find((message) => message.method === 'session/new') as
    | { params?: { mcpServers?: unknown[] } }
    | undefined
  expect(textOnlyNew?.params?.mcpServers).toEqual([])

  await f.adapter.run({
    ...f.run,
    agent: {
      ...f.run.agent,
      resources: decode(resourceSettingsSchema, { mcpServers: [dovoServer('attempt-1')] }),
    },
  })
  await f.adapter.run({
    ...f.run,
    sessionId: 's',
    agent: {
      ...f.run.agent,
      resources: decode(resourceSettingsSchema, { mcpServers: [dovoServer('attempt-2')] }),
    },
  })
  const messages = await f.messages()
  expect(messages.filter((message) => message.method === 'initialize')).toHaveLength(1)
  expect(messages.filter((message) => message.method === 'session/new')).toHaveLength(1)
  expect(messages.filter((message) => message.method === 'session/prompt')).toHaveLength(2)
})

it('mediates ACP v2 dovo_task permissions and calls real dovo_task MCP tools across warm turns', async () => {
  const workspace = await runtimeFixture()
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'acp-v2-real-dovo-tools-owner-token-32',
    port: 0,
  })
  const adapter = createAcpAdapter()
  adapters.push(adapter)
  const dir = await mkdtemp(join(tmpdir(), 'dovo-acp-e2e-v2-'))
  dirs.push(dir)
  try {
    const script = join(dir, 'mcp-acp-v2-agent.cjs')
    await writeFile(
      script,
      `
const { createInterface } = require('node:readline')
const { spawn } = require('node:child_process')
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n')
const update = (u) => send({ method: 'session/update', params: { sessionId: 's-v2', update: u } })
let mcpChild
let mcpHttp
let mcpId = 1
let turn = 0
const pendingMcp = new Map()
const startMcp = (server) => {
  if (server.type === 'http') {
    mcpHttp = {
      url: server.url,
      headers: Object.fromEntries((server.headers || []).map((h) => [h.name, h.value])),
    }
    return
  }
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
const mcpReq = async (method, params) => {
  const id = mcpId++
  if (mcpHttp) {
    const res = await fetch(mcpHttp.url, {
      method: 'POST',
      headers: {
        ...mcpHttp.headers,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    })
    const body = await res.text()
    const payload = body
      .split('\\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => line.slice(6))
      .pop() || body
    const msg = JSON.parse(payload)
    if (msg.error) throw new Error(msg.error.message)
    return msg.result
  }
  return new Promise((resolve, reject) => {
    pendingMcp.set(id, { resolve, reject })
    mcpChild.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\\n')
  })
}
const mcpNotify = (method, params) => {
  if (mcpHttp) return
  mcpChild.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\\n')
}
const pendingPerm = new Map()
const askPerm = (id, name, extra = {}) => new Promise((resolve) => {
  pendingPerm.set(id, resolve)
  send({
    id,
    method: 'session/request_permission',
    params: {
      sessionId: 's-v2',
      title: name,
      subject: { type: 'tool_call', toolCall: { toolCallId: id, name, kind: 'other', title: name, ...extra } },
      options: [
        { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
        { optionId: 'no', name: 'Reject', kind: 'reject_once' },
      ],
    },
  })
})
const configOptions = [
  { configId: 'mode', type: 'select', name: 'Mode', category: 'mode', currentValue: 'code', options: [{ value: 'code', name: 'Code' }, { value: 'plan', name: 'Plan' }] },
]
createInterface({ input: process.stdin }).on('line', async (line) => {
  const input = JSON.parse(line)
  if (input.method === undefined && pendingPerm.has(input.id)) {
    const resolve = pendingPerm.get(input.id)
    pendingPerm.delete(input.id)
    resolve(input.result?.outcome?.optionId)
    return
  }
  if (input.method === 'initialize') {
    send({ id: input.id, result: { protocolVersion: 2, info: { name: 'fixture-v2-mcp', version: '1' }, capabilities: { session: { delete: {}, mcp: { stdio: {}, http: {} } } } } })
  } else if (input.method === 'session/new') {
    const dovo = (input.params.mcpServers || []).find((s) => s.name === 'dovo_task')
    if (dovo) {
      startMcp(dovo)
      await mcpReq('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'acp-v2-e2e', version: '1' } })
      mcpNotify('notifications/initialized', {})
    }
    send({ id: input.id, result: { sessionId: 's-v2', configOptions } })
  } else if (input.method === 'session/set_config_option') {
    const opt = configOptions.find((o) => o.configId === input.params.configId)
    if (opt) opt.currentValue = input.params.value
    send({ id: input.id, result: { configOptions } })
  } else if (input.method === 'session/prompt') {
    turn++
    update({ sessionUpdate: 'state_update', state: 'running' })
    update({ sessionUpdate: 'user_message', messageId: 'u-' + turn, content: [] })
    send({ id: input.id, result: { messageId: 'u-' + turn } })
    const permTodos = await askPerm('p-todos-' + turn, 'mcp__dovo_task__todos')
    const permCode = await askPerm('p-code-' + turn, 'mcp_dovo_task_code')
    const permOther = await askPerm('p-other-' + turn, 'mcp__other__todos')
    const todosRes = permTodos === 'yes'
      ? await mcpReq('tools/call', { name: 'todos', arguments: { action: 'set', items: [{ text: 'ACP v2 turn ' + turn, status: 'in-progress' }] } })
      : { isError: true }
    const codeRes = permCode === 'yes'
      ? await mcpReq('tools/call', { name: 'code', arguments: { code: 'return await tools.dovo.dovo_help({ action: "search", query: "acp" })' } })
      : { isError: true }
    update({
      sessionUpdate: 'agent_message',
      messageId: 'a-' + turn,
      content: [{ type: 'text', text: JSON.stringify({ turn, permTodos, permCode, permOther, todosOk: !todosRes.isError, codeOk: !codeRes.isError }) }],
    })
    update({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' })
  } else if (input.method === 'session/close') {
    if (mcpChild) mcpChild.kill()
    send({ id: input.id, result: {} })
  } else if (input.id !== undefined) {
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
          acpLaunch: { command: process.execPath, args: [script], env: { DOVO_ACP_V2: '1' } },
        }),
    })
    const task = services.tasks.create({
      title: 'ACP v2 real dovo_task',
      repositoryId: 'repo',
      agentId: '',
      objective: 'First turn',
      harness: { ...defaultTaskHarness('acp'), permission: 'read-only' },
    })
    await (
      await services.tasks.start(task.id)
    ).done
    await services.tasks.send(task.id, 'follow-up', 'Second turn')
    await vi.waitFor(() => {
      const current = services.store.task(task.id)
      expect(current.status).toBe('review')
      expect(current.messages.filter((message) => message.role === 'assistant')).toHaveLength(2)
    })
    const saved = services.store.task(task.id)
    const replies = saved.messages
      .filter((message) => message.role === 'assistant')
      .map((message) => JSON.parse(message.text) as Record<string, unknown>)
    expect(replies).toEqual([
      { turn: 1, permTodos: 'yes', permCode: 'yes', permOther: 'no', todosOk: true, codeOk: true },
      { turn: 2, permTodos: 'yes', permCode: 'yes', permOther: 'no', todosOk: true, codeOk: true },
    ])
    expect(saved.nativeTodos).toEqual([{ text: 'ACP v2 turn 2', status: 'in-progress' }])
  } finally {
    await adapter.dispose?.()
    await runtime.close()
    await workspace.cleanup()
  }
})

it('uses ACP v2 additionalDirectories, systemPrompt, /goal, compaction_update, and usage/cost', async () => {
  const f = await providerFixture(
    'acp',
    String.raw`
const fs=require('node:fs'), readline=require('node:readline');
const messages=[];
const send=m=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...m})+'\n');
const update=update=>send({method:'session/update',params:{sessionId:'v2-parity',update}});
let prompts=0;
readline.createInterface({input:process.stdin}).on('line',line=>{
  const m=JSON.parse(line);
  messages.push(m);
  fs.writeFileSync(process.env.TEST_RECORD,JSON.stringify(messages));
  if(m.method==='initialize')
    send({id:m.id,result:{protocolVersion:2,info:{name:'v2-parity',version:'1'},capabilities:{session:{delete:{},additionalDirectories:{},systemPrompt:{},mcp:{stdio:{},http:{}}}}}});
  else if(m.method==='session/new')
    send({id:m.id,result:{sessionId:'v2-parity',availableCommands:[{type:'prompt',name:'goal',description:'Goal'},{type:'prompt',name:'compact',description:'Compact'}]}});
  else if(m.method==='session/prompt'){
    prompts++;
    const text=m.params.prompt[0]?.text||'';
    send({id:m.id,result:{messageId:'u'+prompts}});
    update({sessionUpdate:'state_update',state:'running'});
    update({sessionUpdate:'user_message',messageId:'u'+prompts,content:[{type:'text',text}]});
    if(prompts===1){
      update({sessionUpdate:'agent_message_chunk',messageId:'a1',content:{type:'text',text:'echo:'+text}});
      update({sessionUpdate:'usage_update',used:300,size:100000,cost:{amount:0.4,currency:'USD'}});
      update({sessionUpdate:'state_update',state:'idle',stopReason:'end_turn',usage:{inputTokens:120,outputTokens:60,cachedReadTokens:20,totalTokens:200}});
      return;
    }
    if(text==='/compact'){
      update({sessionUpdate:'compaction_update',compactionId:'c2',status:'in_progress'});
      update({sessionUpdate:'compaction_update',compactionId:'c2',status:'completed'});
      update({sessionUpdate:'compaction_update',compactionId:'c2',status:'completed',summary:[{type:'text',text:'dup'}]});
      update({sessionUpdate:'state_update',state:'idle',stopReason:'end_turn'});
      return;
    }
    update({sessionUpdate:'agent_message_chunk',messageId:'a'+prompts,content:{type:'text',text:'goal:'+text}});
    update({sessionUpdate:'state_update',state:'idle',stopReason:'end_turn'});
  } else if(m.id!==undefined) send({id:m.id,result:{}});
});`,
  )
  dirs.push(f.cwd)
  const linked = await mkdtemp(join(tmpdir(), 'dovo-acp-v2-linked-'))
  dirs.push(linked)
  const adapter = createAcpAdapter()
  adapters.push(adapter)
  const env = { ...f.run.agent.env, DOVO_ACP_V2: '1' }

  const events1: Array<{ name: string; payload: unknown }> = []
  const output1: string[] = []
  await adapter.run({
    ...f.run,
    taskId: 'v2-parity',
    linkedDirectories: [{ id: 'extra', path: linked, access: 'edit' }],
    agent: { ...f.run.agent, env, instructions: 'V2 system rules' },
    prompt: 'Primary request',
    onText: (chunk) => output1.push(chunk),
    onEvent: (name, payload) => events1.push({ name, payload }),
  })
  expect(output1.join('')).toBe('echo:Primary request')

  const frames = await f.messages()
  const newFrame = frames.find((frame) => frame.method === 'session/new')
  expect(newFrame?.params).toMatchObject({
    additionalDirectories: [linked],
    systemPrompt: { mode: 'append', content: [{ type: 'text', text: 'V2 system rules' }] },
  })
  expect(events1).toEqual(
    expect.arrayContaining([
      { name: 'dovo/acp/capabilities', payload: { sessionId: 'v2-parity', goals: true } },
      { name: 'dovo/acp/usage/baseline', payload: { sessionId: 'v2-parity', costUsd: 0 } },
      {
        name: 'dovo/acp/usage',
        payload: {
          sessionId: 'v2-parity',
          usage: { inputTokens: 120, outputTokens: 60, cachedReadTokens: 20, totalTokens: 200 },
        },
      },
    ]),
  )

  // Warm /goal turn preserves cost baseline and sends only the goal command text.
  const events2: Array<{ name: string; payload: unknown }> = []
  const output2: string[] = []
  await adapter.run({
    ...f.run,
    taskId: 'v2-parity',
    sessionId: 'v2-parity',
    linkedDirectories: [{ id: 'extra', path: linked, access: 'edit' }],
    agent: { ...f.run.agent, env, instructions: 'V2 system rules' },
    prompt: '/goal Finish v2',
    goal: { action: 'set', objective: 'Finish v2' },
    onText: (chunk) => output2.push(chunk),
    onEvent: (name, payload) => events2.push({ name, payload }),
  })
  expect(output2.join('')).toBe('goal:/goal Finish v2')
  expect(events2).toEqual(
    expect.arrayContaining([
      { name: 'dovo/acp/usage/baseline', payload: { sessionId: 'v2-parity', costUsd: 0.4 } },
    ]),
  )

  // Warm /compact emits compaction_update once without duplicating dovo/compaction/completed.
  const events3: Array<{ name: string; payload: unknown }> = []
  await adapter.run({
    ...f.run,
    taskId: 'v2-parity',
    sessionId: 'v2-parity',
    linkedDirectories: [{ id: 'extra', path: linked, access: 'edit' }],
    agent: { ...f.run.agent, env, instructions: 'V2 system rules' },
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
})

it('supports ask_question, a2ui, code mode, task_checkpoint, top-level permission title, and omitted-mode elicitation in ACP v2', async () => {
  const workspace = await runtimeFixture()
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'acp-v2-interactive-tools-owner-token-32',
    port: 0,
  })
  const adapter = createAcpAdapter()
  adapters.push(adapter)
  const dir = await mkdtemp(join(tmpdir(), 'dovo-acp-v2-http-'))
  dirs.push(dir)
  try {
    await writeFile(join(workspace.directory, 'v2-note.txt'), 'acp v2 file content\n')
    const script = join(dir, 'v2-http-mcp-agent.cjs')
    await writeFile(
      script,
      `
const { createInterface } = require('node:readline')
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n')
const update = (u) => send({ method: 'session/update', params: { sessionId: 's-v2-tools', update: u } })
let mcpHttp
let reqId = 1
const pending = new Map()
const rpcClient = (method, params) => new Promise((resolve) => {
  const id = 'v2-' + (reqId++)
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
        protocolVersion: 2,
        info: { name: 'v2-tools-agent', version: '1' },
        capabilities: { session: { delete: {}, mcp: { http: {} } } },
      },
    })
  } else if (input.method === 'session/new') {
    const dovo = (input.params.mcpServers || []).find((s) => s.name === 'dovo_task')
    mcpHttp = {
      url: dovo.url,
      headers: Object.fromEntries((dovo.headers || []).map((h) => [h.name, h.value])),
    }
    await mcpCall('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'v2-http', version: '1' } })
    send({
      id: input.id,
      result: {
        sessionId: 's-v2-tools',
        configOptions: [
          {
            configId: 'mode',
            type: 'select',
            name: 'Mode',
            category: 'mode',
            currentValue: 'plan',
            options: [{ value: 'code', name: 'Code' }, { value: 'plan', name: 'Plan' }],
          },
        ],
      },
    })
  } else if (input.method === 'session/prompt') {
    update({ sessionUpdate: 'state_update', state: 'running' })
    update({ sessionUpdate: 'user_message', messageId: 'u-1', content: [] })
    send({ id: input.id, result: { messageId: 'u-1' } })
    // Permission request with top-level params.title and omitted subject.toolCall.title.
    const permAsk = await rpcClient('session/request_permission', {
      sessionId: 's-v2-tools',
      title: 'dovo_task: ask_question',
      subject: { type: 'tool_call', toolCall: { toolCallId: 'tc-ask', kind: 'other' } },
      options: [
        { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
        { optionId: 'no', name: 'Reject', kind: 'reject_once' },
      ],
    })
    const permA2ui = await rpcClient('session/request_permission', {
      sessionId: 's-v2-tools',
      title: 'dovo_task / a2ui',
      subject: { type: 'tool_call', toolCall: { toolCallId: 'tc-a2ui', kind: 'other' } },
      options: [
        { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
        { optionId: 'no', name: 'Reject', kind: 'reject_once' },
      ],
    })
    const permCode = await rpcClient('session/request_permission', {
      sessionId: 's-v2-tools',
      title: 'default_api:mcp_dovo_task_code',
      subject: { type: 'tool_call', toolCall: { toolCallId: 'tc-code', kind: 'other' } },
      options: [
        { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
        { optionId: 'no', name: 'Reject', kind: 'reject_once' },
      ],
    })
    const askRes = await mcpCall('tools/call', {
      name: 'ask_question',
      arguments: {
        key: 'v2-question',
        title: 'V2 check',
        questions: [{ id: 'choice', header: 'Choice', question: 'Select one', options: [{ value: 'x', label: 'X' }, { value: 'y', label: 'Y' }] }],
      },
    })
    const a2uiRes = await mcpCall('tools/call', {
      name: 'a2ui',
      arguments: {
        action: 'publish',
        key: 'acp-v2-card',
        title: 'ACP v2 Card',
        expectedRevision: 0,
        messages: [{
          version: '1.0',
          createSurface: {
            surfaceId: 'v2',
            catalogId: 'https://dovo.dev/a2ui/catalog/v1',
            components: [
              { id: 'root', component: 'Column', children: ['text'] },
              { id: 'text', component: 'Text', variant: 'heading', text: 'ACP v2 A2UI live' },
            ],
          },
        }],
      },
    })
    const codeRes = await mcpCall('tools/call', {
      name: 'code',
      arguments: {
        code: [
          'const file = data(await tools.read({ path: "v2-note.txt" }))',
          'const ui = data(await tools.dovo.a2ui({ action: "read", key: "acp-v2-card" }))',
          'return { text: file.contents.trim(), revision: ui.revision }',
        ].join('\\n'),
      },
    })
    const cpRes = await mcpCall('tools/call', {
      name: 'task_checkpoint',
      arguments: { action: 'set', status: 'completed', summary: 'ACP v2 tools verified' },
    })
    const elicitation = await rpcClient('elicitation/create', {
      sessionId: 's-v2-tools',
      message: 'Enter note',
      requestedSchema: {
        type: 'object',
        properties: { note: { type: 'string', title: 'Note' } },
        required: ['note'],
      },
    })
    update({
      sessionUpdate: 'agent_message',
      messageId: 'a-1',
      content: [{
        type: 'text',
        text: JSON.stringify({
          permAsk: permAsk.outcome?.optionId,
          permA2ui: permA2ui.outcome?.optionId,
          permCode: permCode.outcome?.optionId,
          askStatus: JSON.parse(askRes.content[0].text).status,
          a2uiRevision: JSON.parse(a2uiRes.content[0].text).revision,
          codeResult: JSON.parse(codeRes.content[0].text).result,
          checkpointOk: !cpRes.isError,
          elicitation,
        }),
      }],
    })
    update({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' })
  } else if (input.method === 'session/close') {
    send({ id: input.id, result: {} })
  } else if (input.id !== undefined) {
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
          acpLaunch: { command: process.execPath, args: [script], env: { DOVO_ACP_V2: '1' } },
        }),
    })
    const task = services.tasks.create({
      title: 'ACP v2 HTTP MCP interactive tools',
      repositoryId: 'repo',
      agentId: '',
      objective: 'Run interactive tools over ACP v2',
      harness: { ...defaultTaskHarness('acp'), permission: 'read-only' },
    })
    const execution = await services.tasks.start(task.id)
    await vi.waitFor(() => {
      const blocking = services.questions
        .list()
        .find((q) => q.taskId === task.id && q.prompt.blocking !== false)
      expect(blocking).toBeDefined()
    })
    const prompt = services.questions
      .list()
      .find((q) => q.taskId === task.id && q.prompt.blocking !== false)!
    services.questions.respond(prompt.id, { '0': ['v2-ok'] })
    await execution.done

    const saved = services.store.task(task.id)
    const reply = JSON.parse(
      saved.messages.find((message) => message.role === 'assistant')?.text ?? '{}',
    ) as Record<string, unknown>
    expect(reply).toEqual({
      permAsk: 'yes',
      permA2ui: 'yes',
      permCode: 'yes',
      askStatus: 'pending',
      a2uiRevision: 1,
      codeResult: { text: 'acp v2 file content', revision: 1 },
      checkpointOk: true,
      elicitation: { action: 'accept', content: { note: 'v2-ok' } },
    })
    expect(saved.statusCheckpoint).toMatchObject({
      status: 'completed',
      summary: 'ACP v2 tools verified',
    })
  } finally {
    await adapter.dispose?.()
    await runtime.close()
    await workspace.cleanup()
  }
})

it('completes an ACP v2 turn when agent_message_chunk transitions directly to idle without a running state_update', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dovo-acp-v2-direct-idle-'))
  const script = join(dir, 'agent.mjs')
  await writeFile(
    script,
    `import { createInterface } from 'node:readline'
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n')
const update = (payload) => send({ method: 'session/update', params: { sessionId: 'direct-idle', update: payload } })
createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return
  const input = JSON.parse(line)
  if (input.method === 'initialize') {
    send({
      id: input.id,
      result: {
        protocolVersion: 2,
        info: { name: 'direct-idle', version: '1.0.0' },
        capabilities: { session: { close: {} } },
      },
    })
  } else if (input.method === 'session/new') {
    send({ id: input.id, result: { sessionId: 'direct-idle' } })
  } else if (input.method === 'session/prompt') {
    send({ id: input.id, result: { messageId: 'u1' } })
    update({ sessionUpdate: 'agent_message_chunk', messageId: 'm1', content: { type: 'text', text: 'Direct reply' } })
    update({ sessionUpdate: 'state_update', state: 'idle', stopReason: 'end_turn' })
  } else if (input.method === 'session/close') {
    send({ id: input.id, result: {} })
  }
})`,
  )
  const adapter = createAcpAdapter()
  const chunks: string[] = []
  try {
    await adapter.run({
      agent: {
        id: 'acp-v2',
        name: 'ACP v2',
        provider: 'acp',
        model: '',
        permission: 'full-access',
        instructions: '',
        endpoint: process.execPath,
        args: [script],
        env: { DOVO_ACP_V2: '1' },
      },
      cwd: dir,
      prompt: 'Reply directly',
      signal: AbortSignal.timeout(4000),
      onSession: () => {},
      onText: (text) => chunks.push(text),
      onActivity: () => {},
      approve: async () => 'deny',
      ask: async () => null,
    })
    expect(chunks.join('')).toBe('Direct reply')
  } finally {
    await adapter.dispose?.()
    await rm(dir, { recursive: true, force: true })
  }
})
