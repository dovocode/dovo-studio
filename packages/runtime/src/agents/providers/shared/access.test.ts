import { executableAvailable } from '../../../process'
import { claudeModels } from '../../catalogs/claude'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Options } from '@anthropic-ai/claude-agent-sdk'
import { supportsAccess } from '@dovo/protocol'
import type { AgentRun } from '../../execution/types'
import { codexAdapter } from '../codex/codex'
import { claudeAdapter } from '../claude/claude'
vi.mock('../../../process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../process')>()),
  executableAvailable: vi.fn<typeof executableAvailable>(async () => true),
}))
const captured = vi.hoisted(() => ({
  options: [] as Options[],
  inspect: undefined as ((options: Options) => Promise<void>) | undefined,
}))
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: ({ options }: { options: Options }) => {
    captured.options.push(options)
    return {
      async *[Symbol.asyncIterator]() {
        await captured.inspect?.(options)
        yield {
          type: 'result',
          subtype: 'success',
          is_error: false,
        }
      },
      close() {},
    }
  },
}))
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  captured.options.length = 0
  captured.inspect = undefined
  vi.mocked(executableAvailable).mockResolvedValue(true)
  for (const cleanup of cleanups.splice(0)) await cleanup()
})
function run(permission: AgentRun['agent']['permission']): AgentRun {
  return {
    agent: {
      id: 'agent',
      name: 'Test',
      provider: 'codex',
      model: '',
      endpoint: '',
      instructions: '',
      permission,
    },
    cwd: tmpdir(),
    prompt: 'test',
    signal: new AbortController().signal,
    onSession() {},
    onText() {},
    onActivity() {},
    approve: vi.fn<AgentRun['approve']>(async () => 'deny' as const),
    ask: vi.fn<AgentRun['ask']>(async () => null),
  }
}
it.each([
  ['ask', 'on-request', 'read-only', 'user', false],
  ['workspace-write', 'on-request', 'workspace-write', 'user', false],
  ['auto', 'on-request', 'workspace-write', 'auto_review', false],
  ['full-access', 'never', 'danger-full-access', 'user', false],
  ['read-only', 'never', 'read-only', 'user', false],
  ['read-only', 'never', 'read-only', 'user', true],
] as const)(
  'sends the distinct Codex policy and selected service tier for %s',
  async (permission, approvalPolicy, sandbox, approvalsReviewer, textOnly) => {
    const directory = await mkdtemp(join(tmpdir(), 'dovo-access-'))
    cleanups.push(() =>
      rm(directory, {
        recursive: true,
        force: true,
      }),
    )
    const executable = join(directory, 'harness')
    await writeFile(
      executable,
      `#!${process.execPath}
const send = x => process.stdout.write(JSON.stringify(x)+'\\n');
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line);if(m.id===undefined)return;
 if(m.method==='thread/start'){
  const expected=${JSON.stringify({
    approvalPolicy,
    sandbox,
    approvalsReviewer,
    serviceTier: 'fixture-priority',
    ...(textOnly
      ? {
          ephemeral: true,
          config: {
            'features.apps': false,
            project_doc_max_bytes: 0,
            'features.multi_agent': false,
            'features.shell_tool': false,
            web_search: 'disabled',
          },
        }
      : {}),
  })};
  if(Object.keys(expected).some(k=>JSON.stringify(m.params[k])!==JSON.stringify(expected[k]))){send({id:m.id,error:{code:-1,message:'Wrong permission policy'}});return;}
  send({id:m.id,result:{thread:{id:'t'},approvalPolicy:expected.approvalPolicy,approvalsReviewer:expected.approvalsReviewer,sandbox:{type:'dangerFullAccess'}}});return;
 }
 if(m.method==='turn/start'&&m.params.serviceTier!=='fixture-priority'){send({id:m.id,error:{code:-1,message:'Missing service tier'}});return;}
 send({id:m.id,result:{}});
 if(m.method==='turn/start')send({method:'turn/completed',params:{turn:{status:'completed'}}});
});`,
      {
        mode: 0o700,
      },
    )
    const input = run(permission)
    if (textOnly) input.tools = 'none'
    input.agent.endpoint = executable
    input.agent.serviceTier = 'fixture-priority'
    await codexAdapter.run(input)
    expect(input.approve).not.toHaveBeenCalled()
  },
)
it.each([
  ['ask', 'default'],
  ['workspace-write', 'acceptEdits'],
  ['auto', 'auto'],
  ['full-access', 'bypassPermissions'],
  ['read-only', 'default'],
] as const)('uses native Claude mode for %s', async (permission, mode) => {
  await claudeAdapter.run(run(permission))
  expect(captured.options[0].permissionMode).toBe(mode)
  expect(captured.options[0].allowDangerouslySkipPermissions).toBe(
    permission === 'full-access' ? true : undefined,
  )
})
it('offers Auto with supervised fallback where native review is unavailable', () => {
  expect(supportsAccess('opencode', 'auto')).toBe(true)
  expect(supportsAccess('acp', 'auto')).toBe(true)
  expect(supportsAccess('acp', 'workspace-write')).toBe(true)
  expect(supportsAccess('acp', 'full-access')).toBe(true)
  expect(supportsAccess('codex', 'auto')).toBe(true)
  expect(supportsAccess('claude', 'auto')).toBe(true)
})
it.each([
  ['WebFetch', 'web'],
  ['WebSearch', 'web'],
  ['Bash', 'command'],
  ['Write', undefined],
  ['mcp__web__delete', undefined],
  ['mcp__shell__run', undefined],
] as const)(
  'classifies native web and command approvals without trusting MCP names (%s)',
  async (name, kind) => {
    const input = run('ask')
    await claudeAdapter.run(input)
    const options = captured.options[0]
    const requestSignal = new AbortController().signal
    await options.canUseTool?.(
      name,
      {},
      {
        signal: requestSignal,
        toolUseID: 'tool',
        requestId: 'request',
      },
    )
    expect(input.approve).toHaveBeenCalledWith(name, '{}', kind, undefined, requestSignal)
  },
)
it('disables Claude built-ins and inherited MCP servers for text-only utility turns', async () => {
  const input = run('read-only')
  input.tools = 'none'
  input.agent.instructions = 'Punctuate only'
  input.agent.cloudIntegrations = true
  await claudeAdapter.run(input)
  const options = captured.options[0]
  expect(options.tools).toEqual([])
  expect(options.strictMcpConfig).toBe(true)
  expect(options.mcpServers).toEqual({})
  expect(options.env?.ENABLE_CLAUDEAI_MCP_SERVERS).toBe('false')
  expect(options.systemPrompt).toBe('Punctuate only')
  expect(
    await options.canUseTool?.(
      'Read',
      {},
      {
        signal: input.signal,
        toolUseID: 'read',
        requestId: 'request',
      },
    ),
  ).toMatchObject({
    behavior: 'deny',
  })
  expect(input.approve).not.toHaveBeenCalled()
})
it.each([undefined, true, false])(
  'uses the Claude account-app preference %s without changing other environment values',
  async (cloudIntegrations) => {
    const input = run('ask')
    input.agent.env = { ENABLE_CLAUDEAI_MCP_SERVERS: 'false', CUSTOM_SETTING: 'present' }
    input.agent.cloudIntegrations = cloudIntegrations
    await claudeAdapter.run(input)
    expect(captured.options[0].env).toMatchObject({
      ENABLE_CLAUDEAI_MCP_SERVERS:
        cloudIntegrations === undefined ? 'false' : String(cloudIntegrations),
      CUSTOM_SETTING: 'present',
    })
  },
)
it.each(['auto', 'full-access'] as const)(
  'rejects Codex %s when the harness does not confirm the mode',
  async (permission) => {
    const directory = await mkdtemp(join(tmpdir(), 'dovo-access-unsupported-'))
    cleanups.push(() =>
      rm(directory, {
        recursive: true,
        force: true,
      }),
    )
    const executable = join(directory, 'harness')
    await writeFile(
      executable,
      `#!${process.execPath}
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.id!==undefined)process.stdout.write(JSON.stringify({id:m.id,result:{thread:{id:'old-harness'}}})+'\\n')});`,
      {
        mode: 0o700,
      },
    )
    const input = run(permission)
    input.agent.endpoint = executable
    input.onSession = vi.fn<AgentRun['onSession']>()
    await expect(codexAdapter.run(input)).rejects.toThrow('This Codex harness did not')
    expect(input.onSession).not.toHaveBeenCalled()
  },
)

it('uses the host Claude CLI instead of the SDK bundled executable', async () => {
  await claudeAdapter.run(run('ask'))
  expect(captured.options[0].pathToClaudeCodeExecutable).toBe('claude')
  const custom = run('ask')
  custom.agent.endpoint = '/custom path/claude'
  await claudeAdapter.run(custom)
  expect(captured.options[1].pathToClaudeCodeExecutable).toBe('/custom path/claude')
})
it('keeps an inconclusive executable probe retryable', async () => {
  vi.mocked(executableAvailable).mockResolvedValue(undefined)
  const input = run('ask')
  input.agent.endpoint = join(tmpdir(), 'dovo-unresponsive-claude')
  expect(await claudeAdapter.probe(input.agent)).toMatchObject({
    available: false,
    transient: true,
  })
})

it('reports missing Claude CLI for discovery, model listing and execution', async () => {
  vi.mocked(executableAvailable).mockResolvedValue(false)
  const input = run('ask')
  input.agent.endpoint = join(tmpdir(), 'dovo-missing-claude-executable')
  expect(await claudeAdapter.probe(input.agent)).toMatchObject({
    available: false,
    transient: false,
  })
  await expect(claudeAdapter.run(input)).rejects.toThrow('Install Claude Code on this runtime host')
  await expect(claudeModels(input.agent)).rejects.toThrow(
    'Install Claude Code on this runtime host',
  )
  expect(captured.options).toHaveLength(0)
})

it.each([
  ['full-access', 'on-request', 'default'],
  ['workspace-write', 'on-request', 'default'],
  ['ask', 'never', 'bypassPermissions'],
  ['read-only', 'never', 'default'],
] as const)(
  'maps explicit Claude approval %s/%s without bypassing restrictions',
  async (permission, approvalPolicy, permissionMode) => {
    const input = run(permission)
    input.agent.provider = 'claude'
    input.agent.approvalPolicy = approvalPolicy
    await claudeAdapter.run(input)
    const options = captured.options.at(-1)!
    expect(options.permissionMode).toBe(permissionMode)
    const decision = await options.canUseTool!(
      'Bash',
      { command: 'pwd' },
      { signal: input.signal, toolUseID: 'policy', requestId: 'policy-request' },
    )
    expect(decision?.behavior).toBe(permissionMode === 'bypassPermissions' ? 'allow' : 'deny')
    expect(input.approve).toHaveBeenCalledTimes(approvalPolicy === 'on-request' ? 1 : 0)
  },
)

it('keeps explicit never text-only Claude sessions tool-free', async () => {
  const input = run('full-access')
  input.agent.provider = 'claude'
  input.agent.approvalPolicy = 'never'
  input.tools = 'none'
  await claudeAdapter.run(input)
  const options = captured.options.at(-1)!
  expect(options.tools).toEqual([])
  expect(options.allowDangerouslySkipPermissions).toBeUndefined()
  expect(
    await options.canUseTool!(
      'Bash',
      {},
      { signal: input.signal, toolUseID: 'policy', requestId: 'policy-request' },
    ),
  ).toMatchObject({ behavior: 'deny' })
  expect(input.approve).not.toHaveBeenCalled()
})

it('allows native Claude discovery in read-only runs without authorizing discovered tools', async () => {
  const input = run('read-only')
  await claudeAdapter.run(input)
  const options = captured.options[0]
  expect(options.tools).toContain('ToolSearch')
  const check = (name: string) =>
    options.canUseTool?.(
      name,
      {},
      {
        signal: input.signal,
        toolUseID: 'search',
        requestId: 'request',
      },
    )
  expect(await check('ToolSearch')).toMatchObject({ behavior: 'allow' })
  for (const name of ['mcp__files__write', 'mcp__files__ToolSearch', 'Bash', 'Write'])
    expect(await check(name)).toMatchObject({ behavior: 'deny' })
  expect(input.approve).not.toHaveBeenCalled()
  expect(options.env?.ENABLE_TOOL_SEARCH).toBe(process.env.ENABLE_TOOL_SEARCH)
})

it('denies pre-allowed mutating Claude tools before execution and preserves owned conversation tools', async () => {
  const input = run('read-only')
  input.taskId = 'owner'
  const { taskToolsServer } = await import('../../../agent-tools/config.js')
  input.agent.resources = {
    skills: [],
    mcpServers: [taskToolsServer('owner', 1234, 'test-token', '127.0.0.1', true, false, 'attempt')],
  }
  captured.inspect = async (options) => {
    const hook = options.hooks?.PreToolUse?.[0].hooks[0]
    if (!hook) throw new Error('Missing pre-execution policy')
    const check = (name: string) =>
      hook(
        {
          hook_event_name: 'PreToolUse',
          session_id: 'session',
          transcript_path: '/tmp/test-transcript',
          cwd: input.cwd,
          tool_name: name,
          tool_input: {},
          tool_use_id: 'preallowed',
        },
        'preallowed',
        { signal: input.signal },
      )
    for (const name of ['mcp__files__write', 'mcp__files__ToolSearch', 'Bash', 'Write']) {
      // No canUseTool call: Claude settings may have pre-allowed these tools.
      expect(await check(name)).toMatchObject({
        hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny' },
      })
    }
    for (const name of [
      'Read',
      'ToolSearch',
      'AskUserQuestion',
      'mcp__dovo_task__ask_question',
      'mcp__dovo_task__a2ui',
      'mcp__dovo_task__todos',
    ]) {
      expect(await check(name)).toEqual({})
    }
    expect(await check('mcp__unowned__todos')).toMatchObject({
      hookSpecificOutput: { permissionDecision: 'deny' },
    })
    expect(input.approve).not.toHaveBeenCalled()
  }
  await claudeAdapter.run(input)
})

it.each(['false', 'auto:15'])(
  'preserves explicitly configured Claude tool search %s',
  async (value) => {
    const input = run('read-only')
    input.agent.env = { ENABLE_TOOL_SEARCH: value }
    await claudeAdapter.run(input)
    expect(captured.options[0].env?.ENABLE_TOOL_SEARCH).toBe(value)
    expect(captured.options[0].settingSources).toEqual(['user', 'project', 'local'])
  },
)
