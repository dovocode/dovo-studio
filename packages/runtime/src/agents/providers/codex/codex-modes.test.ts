/// <reference types="node" />
import { mutableStruct } from '@dovo/protocol'
import { decode, resourceSettingsSchema } from '@dovo/protocol'
import { taskToolsServer } from '../../../agent-tools/config.js'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Schema } from 'effect'
import type { AgentRun } from '../../execution/types'
import * as warmProcesses from '../../execution/warm-processes'
import { codexAdapter, createCodexAdapter } from './codex'
const cleanups: string[] = []
afterEach(async () => {
  for (const dir of cleanups.splice(0))
    await rm(dir, {
      recursive: true,
      force: true,
    })
})
async function fixture(
  version = '0.155.1',
  savedDaybreak = false,
  slowShutdown = false,
  compactBeforeResponse = false,
  lateChild = false,
  nativeRequests = false,
  webRequests = false,
  rateLimits = false,
  contextFailure?: 'request' | 'after-work',
) {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-codex-modes-'))
  cleanups.push(directory)
  const executable = join(directory, 'codex')
  const log = join(directory, 'requests.jsonl')
  await writeFile(
    executable,
    `#!${process.execPath}
const fs=require('node:fs');
if (${slowShutdown}) {
 process.on('SIGTERM', () => setTimeout(() => fs.writeFileSync(${JSON.stringify(join(directory, 'late.txt'))}, 'saved'), 150));
 setInterval(() => {}, 1000);
}
const send = x => process.stdout.write(JSON.stringify(x)+'\\n');
const approvalCases = [
 {id:'web',method:'item/commandExecution/requestApproval',params:{networkApprovalContext:{host:'example.com',protocol:'https'}}},
 {id:'shell',method:'item/commandExecution/requestApproval',params:{command:'curl https://example.com',networkApprovalContext:{host:'example.com',protocol:'https'}}},
 {id:'files',method:'item/fileChange/requestApproval',params:{networkApprovalContext:{host:'example.com',protocol:'https'}}},
 {id:'extra-permissions',method:'item/commandExecution/requestApproval',params:{additionalPermissions:{fileSystem:{}},networkApprovalContext:{host:'example.com',protocol:'https'}}},
 {id:'non-http',method:'item/commandExecution/requestApproval',params:{networkApprovalContext:{host:'example.com',protocol:'socks5Tcp'}}},
];
let approvalIndex=0;
const nextApproval=()=>{const next=approvalCases[approvalIndex++];if(next)send({...next,params:{threadId:'thread',...next.params}});else send({method:'turn/completed',params:{turn:{status:'completed'}}})};
let mcpServers, turnRequests = 0;
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line);if(m.id===undefined)return;
 fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({...m,pid:process.pid,argv:process.argv.slice(2)})+'\\n');
 if(m.method===undefined){if(${webRequests})nextApproval();return;}
 let result={};
 if(m.method==='initialize')result={userAgent:'codex/${version}'};
 if(m.method==='configRequirements/read' && process.env.TEST_CODEX_BLOCK_FAST)result={requirements:{featureRequirements:{fast_mode:false}}};
 if(m.method==='account/rateLimits/read' && ${rateLimits})result={rateLimits:{primary:{usedPercent:20,windowDurationMins:300}}};
 if(m.method==='thread/start'||m.method==='thread/resume') {
   result={thread:{id:'thread',daybreakEnabled:${savedDaybreak}},approvalsReviewer:'user'};
   if(m.method==='thread/resume' && process.env.TEST_CODEX_LARGE_HISTORY) {
     result.thread.turns=[{id:'old',items:[{type:'commandExecution',id:'output',aggregatedOutput:'x'.repeat(2844680)+'\\u2028one\\u2029two'}]}];
   }
   // A loaded Codex thread retains the original MCP connection on resume.
   mcpServers ??= m.params.config?.mcp_servers ?? {};
 }
 if(m.method==='thread/compact/start' && ${compactBeforeResponse})send({method:'item/completed',params:{threadId:'thread',item:{type:'contextCompaction',id:'compact'}}});
 if(m.method==='turn/start' && ++turnRequests===2 && ${JSON.stringify(contextFailure ?? '')}) {
   if(${JSON.stringify(contextFailure ?? '')}==='request') {
     send({id:m.id,error:{code:-32000,message:'context_length_exceeded'}});
     setTimeout(()=>send({method:'turn/completed',params:{threadId:'native-child',turn:{id:'native-turn',status:'completed'}}}),50);
   } else {
     send({id:m.id,result:{turn:{id:'failed-turn',status:'inProgress'}}});
     send({method:'item/agentMessage/delta',params:{threadId:'thread',turnId:'failed-turn',delta:'Actual partial work'}});
     send({method:'turn/completed',params:{threadId:'thread',turn:{id:'failed-turn',status:'failed',error:{message:'context_length_exceeded'}}}});
   }
   return;
 }
 send({id:m.id,result});
 if(m.method==='turn/start') {
   if (${rateLimits})send({method:'account/rateLimits/updated',params:{rateLimits:{primary:{usedPercent:20,windowDurationMins:300}}}});
   send({method:'item/agentMessage/delta',params:{delta:JSON.stringify(mcpServers.dovo_task?.env ?? {})}});
   if (${webRequests}) {nextApproval();return;}
   if (${nativeRequests})send({method:'item/started',params:{threadId:'native-child',item:{type:'commandExecution'}}});
   send({method:'turn/completed',params:{turn:{status:'completed'}}});
   if (${nativeRequests})setTimeout(()=>{
    send({id:'child-approval',method:'item/commandExecution/requestApproval',params:{threadId:'native-child',turnId:'child-turn'}});
    send({id:'parent-approval',method:'item/commandExecution/requestApproval',params:{threadId:'thread',turnId:'old'}});
   },30);
   if (${lateChild}) setTimeout(() => send({method:'item/started',params:{threadId:'native-child',item:{type:'commandExecution'}}}), 50);
 }
 if(m.method==='thread/compact/start' && !${compactBeforeResponse})send({method:'item/completed',params:{threadId:'thread',item:{type:'contextCompaction',id:'compact'}}});
});`,
    {
      mode: 0o700,
    },
  )
  const run: AgentRun = {
    agent: {
      id: 'agent',
      name: 'Test',
      provider: 'codex',
      endpoint: executable,
      model: 'gpt-6-astra',
      permission: 'ask',
      instructions: '',
    },
    cwd: directory,
    prompt: 'Fixture only',
    signal: new AbortController().signal,
    onSession: vi.fn<AgentRun['onSession']>(),
    onPromptAccepted: vi.fn<NonNullable<AgentRun['onPromptAccepted']>>(),
    onText: vi.fn<AgentRun['onText']>(),
    onActivity: vi.fn<AgentRun['onActivity']>(),
    approve: vi.fn<AgentRun['approve']>(async () => 'deny' as const),
    ask: vi.fn<AgentRun['ask']>(async () => null),
  }
  const requests = async () =>
    (await readFile(log, 'utf8'))
      .trim()
      .split('\n')
      .map((line) =>
        decode(
          mutableStruct({
            method: Schema.optional(Schema.String),
            id: Schema.optional(Schema.Union([Schema.String, Schema.Number])),
            result: Schema.optional(Schema.Unknown),
            error: Schema.optional(Schema.Unknown),
            pid: Schema.Number,
            argv: Schema.Array(Schema.String),
            params: Schema.optional(
              Schema.Record(Schema.String, Schema.mutableKey(Schema.Unknown)),
            ),
          }),
          JSON.parse(line),
        ),
      )
  return {
    run,
    requests,
  }
}
it.each(['ask', 'read-only'] as const)(
  'routes only HTTP web requests to web approval rules in %s mode',
  async (permission) => {
    const { run, requests } = await fixture('0.155.1', false, false, false, false, false, true)
    run.agent.permission = permission
    run.approve = vi.fn<AgentRun['approve']>(async () => 'approve' as const)
    const adapter = createCodexAdapter()
    try {
      await adapter.run(run)
      expect(vi.mocked(run.approve).mock.calls.map(([title]) => title)).toEqual(
        permission === 'ask'
          ? ['Web request', 'Run command', 'Apply file changes', 'Run command', 'Run command']
          : [],
      )
      expect(vi.mocked(run.approve).mock.calls.map(([, , kind]) => kind)).toEqual(
        permission === 'ask' ? ['web', 'command', undefined, 'command', 'command'] : [],
      )
      const replies = (await requests()).filter((message) => message.result !== undefined)
      expect(replies).toHaveLength(5)
      for (const reply of replies)
        expect(reply.result).toEqual({ decision: permission === 'ask' ? 'accept' : 'decline' })
    } finally {
      await adapter.dispose?.()
    }
  },
)
it('resumes a large thread with Unicode separators in command output and starts one follow-up turn', async () => {
  const { run, requests } = await fixture()
  run.sessionId = 'thread'
  run.agent.env = { TEST_CODEX_LARGE_HISTORY: '1' }
  const adapter = createCodexAdapter()
  try {
    await adapter.run(run)
    const calls = (await requests())
      .map((row) => row.method)
      .filter((method) => ['thread/start', 'thread/resume', 'turn/start'].includes(method ?? ''))
    expect(calls).toEqual(['thread/resume', 'turn/start'])
    expect(run.onText).toHaveBeenCalledWith('{}')
  } finally {
    await adapter.dispose?.()
  }
})
it('reuses the Codex app-server for follow-up turns and closes it with the adapter', async () => {
  const { run, requests } = await fixture()
  run.taskId = 'warm-task'
  const pressure = vi.spyOn(warmProcesses, 'releaseIdleProvider').mockReturnValue(false)
  try {
    await codexAdapter.run(run)
    run.sessionId = 'thread'
    await codexAdapter.run(run)
    const rows = await requests()
    expect(new Set(rows.map((row) => row.pid)).size).toBe(1)
    expect(rows.filter((row) => row.method === 'initialize')).toHaveLength(1)
    expect(rows.filter((row) => row.method === 'turn/start')).toHaveLength(2)
  } finally {
    await codexAdapter.dispose?.()
    pressure.mockRestore()
  }
})
it('does not republish cached quota notifications or reads across warm turns', async () => {
  const { run } = await fixture('0.155.1', false, false, false, false, false, false, true)
  run.taskId = 'quota-task'
  run.onEvent = vi.fn<NonNullable<AgentRun['onEvent']>>()
  const adapter = createCodexAdapter()
  const pressure = vi.spyOn(warmProcesses, 'releaseIdleProvider').mockReturnValue(false)
  try {
    await adapter.run(run)
    run.sessionId = 'thread'
    await adapter.run(run)
    expect(
      vi.mocked(run.onEvent).mock.calls.filter(([name]) => name.startsWith('account/rateLimits/')),
    ).toHaveLength(1)
  } finally {
    await adapter.dispose?.()
    pressure.mockRestore()
  }
})
it('applies account apps at launch and resume, restarting warm processes when the preference changes', async () => {
  const { run, requests } = await fixture()
  run.taskId = 'account-apps-task'
  run.agent.args = ['-c', 'features.apps=false']
  const adapter = createCodexAdapter()
  const pressure = vi.spyOn(warmProcesses, 'releaseIdleProvider').mockReturnValue(false)
  try {
    for (const cloudIntegrations of [undefined, true, false, undefined]) {
      run.agent.cloudIntegrations = cloudIntegrations
      await adapter.run(run)
      run.sessionId = 'thread'
      await adapter.run(run)
      const rows = (await requests())
        .filter((row) => row.method === 'thread/start' || row.method === 'thread/resume')
        .slice(-2)
      expect(rows[0].pid).toBe(rows[1].pid)
      for (const row of rows) {
        const config = decode(
          Schema.Record(Schema.String, Schema.Unknown),
          row.params?.config ?? {},
        )
        expect(config['features.apps']).toBe(cloudIntegrations)
        expect(row.argv).toEqual([
          'app-server',
          '--listen',
          'stdio://',
          ...run.agent.args,
          ...(cloudIntegrations === undefined ? [] : ['-c', `features.apps=${cloudIntegrations}`]),
        ])
      }
    }
    expect(new Set((await requests()).map((row) => row.pid)).size).toBe(4)
    run.agent.cloudIntegrations = true
    run.tools = 'none'
    await adapter.run(run)
    const utility = (await requests()).filter((row) => row.method === 'thread/resume').at(-1)
    expect(utility?.params?.config).toHaveProperty(['features.apps'], false)
    expect(utility?.argv.slice(-2)).toEqual(['-c', 'features.apps=false'])
  } finally {
    await adapter.dispose?.()
    pressure.mockRestore()
  }
})

it('rebinds Dovo task tools before a follow-up turn while resuming the same conversation', async () => {
  const { run, requests } = await fixture()
  run.taskId = 'bound-task'
  const pressure = vi.spyOn(warmProcesses, 'releaseIdleProvider').mockReturnValue(false)
  const bind = (attempt: string) => {
    run.agent.resources = decode(resourceSettingsSchema, {
      mcpServers: [
        taskToolsServer('bound-task', 1234, 'token', '127.0.0.1', false, false, attempt),
      ],
    })
  }
  try {
    bind('first-run')
    await codexAdapter.run(run)
    expect(run.onText).toHaveBeenLastCalledWith(expect.stringContaining('first-run'))
    expect((await requests()).find((row) => row.method === 'thread/start')?.params).toMatchObject({
      config: {
        mcp_servers: {
          dovo_task: {
            tools: {
              ask_question: { approval_mode: 'approve' },
              todos: { approval_mode: 'approve' },
              subagent_spawn: { approval_mode: 'approve' },
              subagent_list: { approval_mode: 'approve' },
              subagent_answer: { approval_mode: 'approve' },
              subagent_send: { approval_mode: 'approve' },
              subagent_read: { approval_mode: 'approve' },
              subagent_wait: { approval_mode: 'approve' },
              subagent_cancel: { approval_mode: 'approve' },
            },
          },
        },
      },
    })
    run.sessionId = 'thread'
    await codexAdapter.run(run)
    expect(new Set((await requests()).map((row) => row.pid)).size).toBe(1)

    bind('second-run')
    await codexAdapter.run(run)
    expect(run.onText).toHaveBeenLastCalledWith(expect.stringContaining('second-run'))
    const rows = await requests()
    expect(new Set(rows.map((row) => row.pid)).size).toBe(2)
    expect(rows.filter((row) => row.method === 'thread/start')).toHaveLength(1)
    expect(rows.filter((row) => row.method === 'thread/resume').at(-1)?.params?.threadId).toBe(
      'thread',
    )

    run.agent.resources = decode(resourceSettingsSchema, {})
    await codexAdapter.run(run)
    expect(run.onText).toHaveBeenLastCalledWith('{}')
    expect(new Set((await requests()).map((row) => row.pid)).size).toBe(3)
  } finally {
    await codexAdapter.dispose?.()
    pressure.mockRestore()
  }
})
it('disables bundled desktop control only while Dovo Cua is enabled, including resumed turns', async () => {
  const { run, requests } = await fixture()
  run.taskId = 'cua-task'
  run.agent.args = ['-c', 'features.computer_use=true']
  const pressure = vi.spyOn(warmProcesses, 'releaseIdleProvider').mockReturnValue(false)
  const adapter = createCodexAdapter()
  const bind = (enabled: boolean) => {
    run.agent.resources = decode(resourceSettingsSchema, {
      mcpServers: [
        { name: 'dovo_cua', enabled, transport: 'stdio', command: 'cua-driver', args: ['mcp'] },
      ],
    })
  }
  const config = {
    'features.computer_use': false,
    'plugins."computer-use@openai-bundled".enabled': false,
  }
  try {
    bind(true)
    await adapter.run(run)
    run.sessionId = 'thread'
    await adapter.run(run)
    const enabledRows = (await requests()).filter((row) => row.method?.startsWith('thread/'))
    expect(enabledRows.map((row) => row.method)).toEqual(['thread/start', 'thread/resume'])
    expect(new Set(enabledRows.map((row) => row.pid)).size).toBe(1)
    for (const row of enabledRows) {
      expect(row.params?.config).toMatchObject(config)
      expect(row.argv).toEqual([
        'app-server',
        '--listen',
        'stdio://',
        '-c',
        'features.computer_use=true',
        '-c',
        'features.computer_use=false',
        '-c',
        'plugins."computer-use@openai-bundled".enabled=false',
      ])
    }
    bind(false)
    await adapter.run(run)
    const resumed = (await requests()).filter((row) => row.method === 'thread/resume').at(-1)
    expect(resumed?.pid).not.toBe(enabledRows[0].pid)
    expect(resumed?.params?.threadId).toBe('thread')
    expect(resumed?.params?.config).not.toHaveProperty(['features.computer_use'])
    expect(resumed?.params?.config).not.toHaveProperty([
      'plugins."computer-use@openai-bundled".enabled',
    ])
    expect(resumed?.argv).toEqual(['app-server', '--listen', 'stdio://', ...run.agent.args])

    bind(true)
    run.tools = 'none'
    await adapter.run(run)
    const toolFree = (await requests()).filter((row) => row.method === 'thread/resume').at(-1)
    expect(toolFree?.params?.config).not.toHaveProperty(['features.computer_use'])
    expect(toolFree?.argv).not.toContain('features.computer_use=false')
  } finally {
    await adapter.dispose?.()
    pressure.mockRestore()
  }
})

it('passes a utility response schema to its Codex turn without changing later turns', async () => {
  const { run, requests } = await fixture()
  const adapter = createCodexAdapter()
  try {
    run.ephemeral = true
    run.outputSchema = {
      type: 'object',
      properties: { repositoryId: { type: 'string' } },
      required: ['repositoryId'],
      additionalProperties: false,
    }
    await adapter.run(run)
    expect(
      (await requests()).find((row) => row.method === 'turn/start')?.params?.outputSchema,
    ).toEqual(run.outputSchema)
    run.outputSchema = undefined
    await adapter.run(run)
    expect(
      (await requests()).filter((row) => row.method === 'turn/start').at(-1)?.params,
    ).not.toHaveProperty('outputSchema')
  } finally {
    await adapter.dispose?.()
  }
})

it.each(['0.164.0', '0.163.0'])(
  'configures native delegation for coding sessions and excludes it from utility turns on Codex %s',
  async (version) => {
    const { run, requests } = await fixture(version)
    const adapter = createCodexAdapter()
    try {
      await adapter.run(run)
      run.sessionId = 'thread'
      await adapter.run(run)
      const coding = (await requests()).filter((row) =>
        ['thread/start', 'thread/resume'].includes(row.method ?? ''),
      )
      expect(coding).toHaveLength(2)
      expect(
        coding.map((row) => {
          const config = row.params?.config
          return config && typeof config === 'object' && 'features.multi_agent' in config
            ? config['features.multi_agent']
            : undefined
        }),
      ).toEqual(version === '0.164.0' ? [true, true] : [undefined, undefined])
      run.tools = 'none'
      await adapter.run(run)
      expect(
        (await requests()).filter((row) => row.method === 'thread/resume').at(-1)?.params?.config,
      ).toMatchObject({
        'features.multi_agent': false,
        'features.shell_tool': false,
        web_search: 'disabled',
      })
    } finally {
      await adapter.dispose?.()
    }
  },
)

it('compacts an existing thread without starting a model turn', async () => {
  const { run, requests } = await fixture()
  run.sessionId = 'thread'
  run.compact = true
  const events: string[] = []
  run.onEvent = (name) => events.push(name)
  await codexAdapter.run(run)
  const rows = await requests()
  expect(rows.find((row) => row.method === 'thread/compact/start')?.params).toEqual({
    threadId: 'thread',
  })
  expect(rows.some((row) => row.method === 'turn/start')).toBe(false)
  expect(events).toContain('item/completed')
})
it('accepts a compaction event before the compact request response', async () => {
  const { run } = await fixture('0.155.1', false, false, true)
  run.sessionId = 'thread'
  run.compact = true
  await expect(codexAdapter.run(run)).resolves.toBeUndefined()
})
it('enables advertised Fast per run, then explicitly resets a resumed thread and turn to Standard', async () => {
  const { run, requests } = await fixture()
  run.agent.serviceTier = 'priority'
  await codexAdapter.run(run)
  run.sessionId = 'thread'
  run.agent.serviceTier = ''
  await codexAdapter.run(run)
  const rows = await requests()
  expect(rows.find((row) => row.method === 'thread/start')?.params).toMatchObject({
    serviceTier: 'priority',
    config: {
      'features.fast_mode': true,
    },
  })
  expect(rows.find((row) => row.method === 'thread/resume')?.params).toMatchObject({
    serviceTier: 'default',
  })
  expect(
    rows.filter((row) => row.method === 'turn/start').map((row) => row.params?.serviceTier),
  ).toEqual(['priority', 'default'])
})
it('rejects a saved Fast tier that Codex policy blocks and allows Standard', async () => {
  const { run, requests } = await fixture()
  run.agent.env = { ...run.agent.env, TEST_CODEX_BLOCK_FAST: '1' }
  run.agent.serviceTier = 'priority'
  await expect(codexAdapter.run(run)).rejects.toThrow(
    'Codex policy blocks the selected service tier',
  )
  expect((await requests()).map(({ method }) => method)).not.toContain('thread/start')
  run.agent.serviceTier = 'default'
  await codexAdapter.run(run)
  expect((await requests()).find(({ method }) => method === 'turn/start')?.params).toMatchObject({
    serviceTier: 'default',
  })
})
it.each(['daybreakBlue', 'daybreakRed', 'standard'] as const)(
  'persists %s and sends the exact turn treatment without altering access',
  async (program) => {
    const { run, requests } = await fixture()
    run.agent.cyberAccessProgram = program
    await codexAdapter.run(run)
    const rows = await requests()
    expect(rows.find((row) => row.method === 'thread/start')?.params).toMatchObject({
      approvalsReviewer: 'user',
      approvalPolicy: 'on-request',
      sandbox: 'read-only',
    })
    expect(rows.find((row) => row.method === 'thread/metadata/update')?.params).toEqual({
      threadId: 'thread',
      daybreakEnabled: program !== 'standard',
    })
    expect(rows.find((row) => row.method === 'turn/start')?.params?.cyberAccessProgram).toBe(
      program,
    )
  },
)
it('leaves Automatic omitted and never inherits a custom agent Daybreak override in utility turns', async () => {
  const { run, requests } = await fixture()
  await codexAdapter.run(run)
  run.agent.cyberAccessProgram = 'daybreakBlue'
  run.tools = 'none'
  await codexAdapter.run(run)
  const rows = await requests()
  expect(rows.some((row) => row.method === 'thread/metadata/update')).toBe(false)
  expect(
    rows
      .filter((row) => row.method === 'turn/start')
      .every((row) => !('cyberAccessProgram' in (row.params ?? {}))),
  ).toBe(true)
})
it('starts a title-style utility turn as an ephemeral Codex thread even with tools available', async () => {
  const { run, requests } = await fixture()
  run.ephemeral = true
  await codexAdapter.run(run)
  const rows = await requests()
  expect(rows.find((row) => row.method === 'thread/start')?.params?.ephemeral).toBe(true)
})
it('isolates PR repository instructions and delegation while retaining read-only source tools', async () => {
  const { run, requests } = await fixture()
  run.ephemeral = true
  run.isolateSettings = true
  run.agent.permission = 'read-only'
  await codexAdapter.run(run)
  const thread = (await requests()).find((row) => row.method === 'thread/start')
  expect(thread?.params).toMatchObject({
    sandbox: 'read-only',
    config: { project_doc_max_bytes: 0, 'features.multi_agent': false },
  })
  expect(thread?.params?.config).not.toHaveProperty('features.shell_tool')
})
it('fails before a turn on older harnesses that could silently ignore Daybreak', async () => {
  const { run, requests } = await fixture('0.150.0')
  run.agent.cyberAccessProgram = 'daybreakBlue'
  await expect(codexAdapter.run(run)).rejects.toThrow('Daybreak mode requires Codex 0.155.1')
  expect((await requests()).some((row) => row.method === 'turn/start')).toBe(false)
})
it('clears an old persisted Daybreak choice when a resumed task returns to Automatic', async () => {
  const { run, requests } = await fixture('0.155.1', true)
  run.sessionId = 'thread'
  await codexAdapter.run(run)
  const rows = await requests()
  expect(rows.find((row) => row.method === 'thread/metadata/update')?.params).toEqual({
    threadId: 'thread',
    daybreakEnabled: false,
  })
  expect(rows.find((row) => row.method === 'turn/start')?.params).not.toHaveProperty(
    'cyberAccessProgram',
  )
})

it.skipIf(process.platform === 'win32')(
  'waits for owned Codex shutdown before returning a completed run',
  async () => {
    const { run } = await fixture('0.155.1', false, true)
    await codexAdapter.run(run)
    expect(run.onPromptAccepted).toHaveBeenCalled()
    expect(await readFile(join(run.cwd, 'late.txt'), 'utf8')).toBe('saved')
  },
)

it('keeps native-agent notifications subscribed after the root turn finishes', async () => {
  const { run } = await fixture('0.155.1', false, false, false, true)
  run.taskId = 'late-native-codex'
  const native = vi.fn<NonNullable<AgentRun['onSubagentEvent']>>()
  const events = vi.fn<NonNullable<AgentRun['onEvent']>>()
  run.onSubagentEvent = native
  run.onEvent = events
  const pressure = vi.spyOn(warmProcesses, 'releaseIdleProvider').mockReturnValue(false)
  try {
    await codexAdapter.run(run)
    await vi.waitFor(() =>
      expect(native).toHaveBeenCalledWith(
        'item/started',
        expect.objectContaining({ threadId: 'native-child' }),
        'thread',
      ),
    )
    expect(events).not.toHaveBeenCalledWith(
      'item/started',
      expect.objectContaining({ threadId: 'native-child' }),
    )
    await codexAdapter.dispose?.()
    expect(native).toHaveBeenCalledWith('dovo/session/closed', {}, 'thread')
  } finally {
    await codexAdapter.dispose?.()
    pressure.mockRestore()
  }
})

it('retains native RPC handlers and the loaded process under pressure across follow-ups', async () => {
  const f = await fixture('0.155.1', false, false, false, false, true)
  const adapter = createCodexAdapter()
  const pressure = vi.spyOn(warmProcesses, 'releaseIdleProvider').mockReturnValue(true)
  const approve = vi.fn<NonNullable<AgentRun['nativeAgentInteractions']>['approve']>(
    async () => 'approve' as const,
  )
  const rootApprove = vi.fn<AgentRun['approve']>(async () => {
    throw new Error('Retired root approval')
  })
  const native = vi.fn<NonNullable<AgentRun['onSubagentEvent']>>()
  const run = {
    ...f.run,
    taskId: 'native-rpc',
    onSubagentEvent: native,
    approve: rootApprove,
    nativeAgentInteractions: { approve, ask: f.run.ask },
  }
  try {
    await adapter.run(run)
    await vi.waitFor(async () => {
      const rows = await f.requests()
      expect(rows.find((row) => row.id === 'child-approval')).toMatchObject({
        result: { decision: 'accept' },
      })
      expect(rows.find((row) => row.id === 'parent-approval')).toHaveProperty('error')
    })
    expect(rootApprove).not.toHaveBeenCalled()
    expect(approve).toHaveBeenCalledOnce()
    expect(native).not.toHaveBeenCalledWith('dovo/session/closed', {}, 'thread')
    await adapter.run({ ...run, sessionId: 'thread' })
    expect(new Set((await f.requests()).map((row) => row.pid)).size).toBe(1)
  } finally {
    await adapter.dispose?.()
    pressure.mockRestore()
  }
})

it.each(['0.160.0', '0.161.0', '0.162.0'])(
  'enables instant interruption only on verified Codex versions: %s',
  async (version) => {
    const { run, requests } = await fixture(version)
    await codexAdapter.run(run)
    run.sessionId = 'thread'
    await codexAdapter.run(run)
    const threads = (await requests()).filter(
      (row) => row.method === 'thread/start' || row.method === 'thread/resume',
    )
    expect(threads).toHaveLength(2)
    for (const row of threads) {
      const params = decode(
        mutableStruct({
          config: Schema.optional(
            mutableStruct({ 'features.instant_interrupt': Schema.optional(Schema.Boolean) }),
          ),
        }),
        row.params,
      )
      expect(params.config?.['features.instant_interrupt']).toBe(
        version === '0.160.0' ? undefined : true,
      )
    }
  },
)

it('keeps native work and the loaded process alive after a pre-accept context rejection', async () => {
  const f = await fixture('0.155.1', false, false, false, false, true, false, false, 'request')
  const adapter = createCodexAdapter()
  const pressure = vi.spyOn(warmProcesses, 'releaseIdleProvider').mockReturnValue(false)
  const native = vi.fn<NonNullable<AgentRun['onSubagentEvent']>>()
  const accepted = vi.fn<NonNullable<AgentRun['onPromptAccepted']>>()
  const approve = vi.fn<NonNullable<AgentRun['nativeAgentInteractions']>['approve']>(
    async () => 'approve',
  )
  const run: AgentRun = {
    ...f.run,
    taskId: 'rejected-native',
    onSubagentEvent: native,
    nativeAgentInteractions: { approve, ask: f.run.ask },
  }
  try {
    await adapter.run(run)
    await expect(
      adapter.run({ ...run, sessionId: 'thread', onPromptAccepted: accepted }),
    ).rejects.toThrow('context_length_exceeded')
    expect(accepted).not.toHaveBeenCalled()
    expect(native).not.toHaveBeenCalledWith('dovo/session/closed', {}, 'thread')
    await vi.waitFor(() =>
      expect(native).toHaveBeenCalledWith(
        'turn/completed',
        expect.objectContaining({ threadId: 'native-child' }),
        'thread',
      ),
    )
    await adapter.run({ ...run, sessionId: 'thread', compact: true })
    const rows = await f.requests()
    expect(new Set(rows.map((row) => row.pid)).size).toBe(1)
    expect(rows.filter((row) => row.method === 'initialize')).toHaveLength(1)
    expect(rows.filter((row) => row.method === 'thread/compact/start')).toHaveLength(1)
    await adapter.run({ ...run, sessionId: 'thread' })
    expect(new Set((await f.requests()).map((row) => row.pid)).size).toBe(1)
  } finally {
    await adapter.dispose?.()
    pressure.mockRestore()
  }
})

it('closes the loaded process when context failure follows real accepted work', async () => {
  const f = await fixture('0.155.1', false, false, false, false, false, false, false, 'after-work')
  const adapter = createCodexAdapter()
  const pressure = vi.spyOn(warmProcesses, 'releaseIdleProvider').mockReturnValue(false)
  const native = vi.fn<NonNullable<AgentRun['onSubagentEvent']>>()
  const accepted = vi.fn<NonNullable<AgentRun['onPromptAccepted']>>()
  const run: AgentRun = { ...f.run, taskId: 'failed-work', onSubagentEvent: native }
  try {
    await adapter.run(run)
    await expect(
      adapter.run({ ...run, sessionId: 'thread', onPromptAccepted: accepted }),
    ).rejects.toThrow('context_length_exceeded')
    expect(accepted).toHaveBeenCalled()
    expect(native).toHaveBeenCalledWith('dovo/session/closed', {}, 'thread')
    expect(run.onText).toHaveBeenCalledWith('Actual partial work')
  } finally {
    await adapter.dispose?.()
    pressure.mockRestore()
  }
})

it('reuses a warm initialized utility process across back-to-back ephemeral runs and skips silent account telemetry', async () => {
  const f = await fixture()
  const adapter = createCodexAdapter(120_000, { prewarm: true })
  const pressure = vi.spyOn(warmProcesses, 'releaseIdleProvider').mockReturnValue(false)
  const firstDir = await mkdtemp(join(tmpdir(), 'dovo-codex-util-1-'))
  const secondDir = await mkdtemp(join(tmpdir(), 'dovo-codex-util-2-'))
  try {
    const baseRun: AgentRun = {
      ...f.run,
      taskId: undefined,
      ephemeral: true,
      tools: 'none',
      onEvent: undefined,
    }
    await adapter.run({ ...baseRun, cwd: firstDir })
    await rm(firstDir, { recursive: true, force: true })
    await adapter.run({ ...baseRun, cwd: secondDir })
    const rows = await f.requests()
    // Single Codex app-server PID & single initialize handshake across both utility runs.
    expect(new Set(rows.map((row) => row.pid)).size).toBe(1)
    expect(rows.filter((row) => row.method === 'initialize')).toHaveLength(1)
    const starts = rows.filter((row) => row.method === 'thread/start')
    expect(starts).toHaveLength(2)
    expect(starts.map((row) => row.params?.cwd)).toEqual([firstDir, secondDir])
    expect(starts[0]?.params?.config).toMatchObject({ project_doc_max_bytes: 0 })
    expect(rows.some((row) => row.method === 'account/read')).toBe(false)
    expect(rows.some((row) => row.method === 'account/rateLimits/read')).toBe(false)
  } finally {
    await adapter.dispose?.()
    pressure.mockRestore()
    await rm(firstDir, { recursive: true, force: true }).catch(() => {})
    await rm(secondDir, { recursive: true, force: true }).catch(() => {})
  }
})

it('withdraws a stopped child approval synchronously while the parent stays connected', async () => {
  const f = await fixture('0.155.1', false, false, false, false, true)
  const adapter = createCodexAdapter()
  let native!: import('../../execution/types.js').NativeAgentSession
  let opened!: (signal: AbortSignal) => void
  const ready = new Promise<AbortSignal>((resolve) => {
    opened = resolve
  })
  try {
    await adapter.run({
      ...f.run,
      taskId: 'pending-approval',
      onSubagentEvent: () => {},
      onNativeSession: (session) => {
        native = session
      },
      nativeAgentInteractions: {
        approve: (_title, _detail, signal) =>
          new Promise((resolve) => {
            signal.addEventListener('abort', () => resolve('deny'), { once: true })
            opened(signal)
          }),
        ask: f.run.ask,
      },
    })
    const signal = await ready
    expect(signal.aborted).toBe(false)
    const stopped = native.stop('native-child')
    expect(signal.aborted).toBe(true)
    await stopped.catch((error) => expect(error.message).toContain('cancellable child turn'))
  } finally {
    await adapter.dispose?.()
  }
})
