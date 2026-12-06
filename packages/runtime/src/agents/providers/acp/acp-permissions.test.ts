import { describe, expect, it } from 'vite-plus/test'
import type { AgentRun } from '../../execution/types.js'
import { acpPermissionDisposition } from './acp-permissions.js'

function makeRun(overrides: Partial<AgentRun> = {}): AgentRun {
  return {
    taskId: 'bot-1',
    turnId: 'turn-1',
    cwd: '/tmp',
    prompt: 'check',
    agent: {
      provider: 'acp',
      approvalPolicy: 'on-request',
      sandboxMode: 'read-only',
      permissionMode: 'read-only',
      resources: {
        mcpServers: [
          {
            id: 'dovo_task',
            name: 'dovo_task',
            transport: 'stdio',
            command: 'node',
            args: [],
            enabled: true,
            envValues: {
              DOVO_TASK_ID: 'bot-1',
              DOVO_TASK_READ_ONLY: '1',
            },
          },
        ],
        skills: [],
      },
    },
    ...overrides,
  } as AgentRun
}

describe('acpPermissionDisposition for Bot tools', () => {
  it('allows bot_mcp and bot_wakeup in read-only ACP runs because Dovo enforces read-only server-side', async () => {
    const run = makeRun()
    expect(
      await acpPermissionDisposition(run, 'other', undefined, {
        title: 'mcp__dovo_task__bot_mcp',
      }),
    ).toBe('allow')
    expect(
      await acpPermissionDisposition(run, 'other', undefined, {
        title: 'mcp__dovo_task__bot_wakeup',
      }),
    ).toBe('allow')
    expect(
      await acpPermissionDisposition(run, 'other', undefined, {
        title: 'mcp__dovo_task__model_race',
      }),
    ).toBe('allow')
    expect(
      await acpPermissionDisposition(run, 'other', undefined, {
        title: 'mcp__dovo_task__diff_hunks',
      }),
    ).toBe('allow')
    expect(
      await acpPermissionDisposition(run, 'other', undefined, {
        title: 'mcp__dovo_task__second_model_review',
      }),
    ).toBe('allow')
  })

  it('still denies bot_mcp and bot_wakeup in text-only runs', async () => {
    const run = makeRun({ tools: 'none' })
    expect(
      await acpPermissionDisposition(run, 'other', undefined, {
        title: 'mcp__dovo_task__bot_mcp',
      }),
    ).toBe('deny')
    expect(
      await acpPermissionDisposition(run, 'other', undefined, {
        title: 'mcp__dovo_task__bot_wakeup',
      }),
    ).toBe('deny')
  })
})
