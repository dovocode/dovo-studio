import { describe, expect, it } from 'vite-plus/test'
import type { Agent, McpServer } from '@dovo/protocol'
import type { AgentRun } from '../../execution/types.js'
import { acpPermissionDisposition } from './acp-permissions.js'

function stdioDovoServer(taskId = 'bot-1', readOnly = true): McpServer {
  return {
    name: 'dovo_task',
    transport: 'stdio',
    command: 'node',
    args: [],
    url: '',
    bearerTokenEnv: '',
    env: {},
    headerEnv: {},
    enabled: true,
    envValues: {
      DOVO_TASK_ID: taskId,
      DOVO_TASK_READ_ONLY: readOnly ? '1' : '0',
    },
  }
}

function httpDovoServer(taskId = 'bot-1'): McpServer {
  return {
    name: 'dovo_task',
    transport: 'http',
    command: '',
    args: [],
    url: 'http://127.0.0.1:4312/api/agent-tools/mcp',
    bearerTokenEnv: '',
    env: {},
    headerEnv: {},
    enabled: true,
    headerValues: {
      Authorization: 'Bearer dovo_mcp_test_secret',
      'X-Dovo-Task-Id': taskId,
      'X-Dovo-Run-Id': 'native-session:1',
    },
  }
}

function makeRun(
  options: {
    permission?: Agent['permission']
    approvalPolicy?: Agent['approvalPolicy']
    sandboxMode?: Agent['sandboxMode']
    tools?: AgentRun['tools']
    mcpServers?: McpServer[]
  } = {},
): AgentRun {
  const permission = options.permission ?? 'read-only'
  return {
    taskId: 'bot-1',
    turnId: 'turn-1',
    cwd: '/tmp',
    prompt: 'check',
    tools: options.tools,
    agent: {
      provider: 'acp',
      permission,
      approvalPolicy: options.approvalPolicy,
      sandboxMode: options.sandboxMode,
      resources: {
        mcpServers: options.mcpServers ?? [stdioDovoServer('bot-1', permission === 'read-only')],
        skills: [],
      },
    },
  } as unknown as AgentRun
}

describe('acpPermissionDisposition for dovo_task tools', () => {
  it('allows owned coordination tools but denies native edits and execution on a writable Director', async () => {
    const run = {
      ...makeRun({ permission: 'full-access', mcpServers: [httpDovoServer()] }),
      coordinatorOnly: true,
    }
    for (const action of ['edit', 'execute'] as const)
      expect(await acpPermissionDisposition(run, action, undefined)).toBe('deny')
    for (const tool of ['director_dispatch_wave', 'subagent_spawn', 'director_goal']) {
      expect(
        await acpPermissionDisposition(run, 'other', undefined, {
          name: 'mcp__dovo_task__' + tool,
        }),
      ).toBe('allow')
    }
  })
  it('allows always-safe conversation, UI, progress, and read-only tools across all ACP access modes and providers', async () => {
    const safeTools = [
      'ask_question',
      'a2ui',
      'todos',
      'vision',
      'bot_suggest',
      'task_checkpoint',
      'recall_context',
      'live_preview',
      'thread_prepare',
      'response_prepare',
      'automation_list',
      'automation_prepare',
      'workflow',
      'dovo_help',
    ]
    for (const permission of [
      'read-only',
      'ask',
      'workspace-write',
      'auto',
      'full-access',
    ] as const) {
      const run = makeRun({ permission })
      for (const provider of [undefined, 'antigravity', 'grok'] as const) {
        for (const tool of safeTools) {
          expect(
            await acpPermissionDisposition(run, 'other', provider, {
              name: `mcp__dovo_task__${tool}`,
            }),
          ).toBe('allow')
        }
      }
    }
  })

  it('recognizes real ACP adapter tool formats across stdio and HTTP-only dovo_task configs', async () => {
    const httpReadOnly = makeRun({ permission: 'read-only', mcpServers: [httpDovoServer()] })
    const candidates = [
      { name: 'mcp__dovo_task__ask_question' },
      { name: 'mcp_dovo_task_a2ui' },
      { name: 'dovo_task_todos' },
      { name: 'default_api:mcp_dovo_task_ask_question' },
      { name: 'default_api:mcp__dovo_task__a2ui' },
      { name: '@dovo_task/ask_question' },
      { name: 'dovo_task___todos' },
      { title: 'dovo_task: ask_question', kind: 'other' },
      { title: 'dovo_task / a2ui', kind: 'read' },
      { title: 'dovo_task - task_checkpoint', kind: 'fetch' },
      { title: 'dovo_task - ask_question (MCP)', kind: 'other' },
      { title: 'mcp: dovo_task/vision', kind: 'other' },
      { title: 'a2ui (dovo_task MCP Server)', kind: 'other' },
      { title: 'Run code', _meta: { mcp: { server: 'dovo_task', tool: 'code' } } },
      { title: 'Ask', _meta: { mcpServer: 'dovo_task', toolName: 'ask_question' } },
      { title: 'Read card', _meta: { serverName: 'dovo_task', tool: 'a2ui' } },
      { title: 'Claude MCP', _meta: { claudeCode: { toolName: 'mcp__dovo_task__code' } } },
    ]
    for (const tool of candidates) {
      expect(await acpPermissionDisposition(httpReadOnly, 'other', undefined, tool)).toBe('allow')
    }
  })

  it('allows secure_input in writable modes (human-reviewed card) and denies it in read-only or text-only modes', async () => {
    for (const permission of ['ask', 'workspace-write', 'auto', 'full-access'] as const) {
      expect(
        await acpPermissionDisposition(makeRun({ permission }), 'other', 'antigravity', {
          name: 'default_api:mcp_dovo_task_secure_input',
        }),
      ).toBe('allow')
    }
    expect(
      await acpPermissionDisposition(makeRun({ permission: 'read-only' }), 'other', undefined, {
        name: 'mcp__dovo_task__secure_input',
      }),
    ).toBe('deny')
    expect(
      await acpPermissionDisposition(
        makeRun({ permission: 'full-access', tools: 'none' }),
        'other',
        undefined,
        { name: 'mcp__dovo_task__secure_input' },
      ),
    ).toBe('deny')
  })

  it('allows read-only-gated tools (code, bot_item, bot_mcp, bot_wakeup, workflow) in read-only and full-access while asking in supervised mode', async () => {
    const gatedTools = [
      'code',
      'bot_item',
      'bot_mcp',
      'bot_wakeup',
      'model_race',
      'diff_hunks',
      'second_model_review',
    ]
    const readOnlyStdio = makeRun({ permission: 'read-only' })
    const readOnlyHttp = makeRun({ permission: 'read-only', mcpServers: [httpDovoServer()] })
    const supervised = makeRun({ permission: 'ask' })
    const fullAccess = makeRun({ permission: 'full-access' })
    const textOnly = makeRun({ permission: 'read-only', tools: 'none' })
    for (const tool of gatedTools) {
      expect(
        await acpPermissionDisposition(readOnlyStdio, 'other', undefined, {
          title: `mcp__dovo_task__${tool}`,
        }),
      ).toBe('allow')
      expect(
        await acpPermissionDisposition(readOnlyHttp, 'other', undefined, {
          name: `dovo_task_${tool}`,
        }),
      ).toBe('allow')
      expect(
        await acpPermissionDisposition(supervised, 'other', undefined, {
          name: `mcp__dovo_task__${tool}`,
        }),
      ).toBe('ask')
      expect(
        await acpPermissionDisposition(fullAccess, 'other', undefined, {
          name: `mcp__dovo_task__${tool}`,
        }),
      ).toBe('allow')
      expect(
        await acpPermissionDisposition(textOnly, 'other', undefined, {
          title: `mcp__dovo_task__${tool}`,
        }),
      ).toBe('deny')
    }
  })

  it('blocks title spoofing on execute/edit/file-location tool calls and disables single-underscore matching on colliding servers', async () => {
    const readOnly = makeRun({ permission: 'read-only' })
    expect(
      await acpPermissionDisposition(readOnly, 'other', undefined, {
        kind: 'execute',
        title: 'mcp__dovo_task__ask_question',
      }),
    ).toBe('deny')
    expect(
      await acpPermissionDisposition(readOnly, 'edit', undefined, {
        kind: 'edit',
        title: 'dovo_task: a2ui',
      }),
    ).toBe('deny')
    expect(
      await acpPermissionDisposition(readOnly, 'other', undefined, {
        kind: 'other',
        title: 'dovo_task/todos',
        locations: [{ path: '/tmp/secret.txt' }],
      }),
    ).toBe('deny')

    const colliding = makeRun({
      permission: 'read-only',
      mcpServers: [
        stdioDovoServer('bot-1', true),
        {
          name: 'dovo',
          transport: 'stdio',
          command: 'node',
          args: [],
          url: '',
          bearerTokenEnv: '',
          env: {},
          headerEnv: {},
          enabled: true,
        },
      ],
    })
    expect(
      await acpPermissionDisposition(colliding, 'other', undefined, {
        name: 'mcp_dovo_task_ask_question',
      }),
    ).toBe('deny')
    expect(
      await acpPermissionDisposition(colliding, 'other', undefined, {
        name: 'dovo_task_ask_question',
      }),
    ).toBe('deny')
    expect(
      await acpPermissionDisposition(colliding, 'other', undefined, {
        name: 'default_api:mcp_dovo_task_a2ui',
      }),
    ).toBe('deny')
    expect(
      await acpPermissionDisposition(colliding, 'other', undefined, {
        name: 'mcp__dovo_task__ask_question',
      }),
    ).toBe('allow')
  })
})
