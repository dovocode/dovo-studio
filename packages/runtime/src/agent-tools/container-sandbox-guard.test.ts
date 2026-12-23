import { describe, expect, it } from 'vite-plus/test'
import { runCodeIntelTool, runVerifyRunTool } from './code-intel-tools.js'
import type { Services } from '../services.js'

function createContainerSandboxedServices(): Services {
  const task = {
    id: 'task-sandbox',
    title: 'Sandboxed task',
    repositoryId: 'repo-1',
    agentId: 'codex',
    status: 'running',
    containerSandbox: { mode: 'mise' as const },
    createdAt: '2026-10-01T00:00:00.000Z',
    messages: [],
    files: [],
    draft: '',
    example: false,
  }
  const workspace = {
    version: 1,
    runtimeAddress: '',
    agents: [],
    repositories: [
      {
        id: 'repo-1',
        name: 'demo',
        path: '/tmp/demo',
      },
    ],
    automations: [],
    tasks: [task],
  }
  return {
    store: {
      get: () => workspace,
      task: () => task,
      taskSummary: () => task,
      projectSettings: () => ({}),
      directory: () => '/tmp/dovo-sandbox-guard-test',
    },
    checkouts: {
      directory: () => '/tmp/demo',
      reviewDirectory: () => '/tmp/demo',
    },
  } as unknown as Services
}

describe('container sandbox host-command guard', () => {
  it('blocks verify_run from executing host commands for container-sandboxed threads', async () => {
    const services = createContainerSandboxedServices()
    await expect(runVerifyRunTool(services, 'task-sandbox', { kind: 'test' })).rejects.toThrow(
      /\[CONTAINER_SANDBOX\]/,
    )
  })

  it('disables host CLI/LSP diagnostics for container-sandboxed threads', async () => {
    const services = createContainerSandboxedServices()
    const result = await runCodeIntelTool(services, 'task-sandbox', { action: 'diagnostics' })
    expect(result).toMatchObject({
      ok: true,
      tool: 'none',
      diagnostics: [],
    })
    expect((result as { note?: string }).note).toContain('container-sandboxed')
  })
})
