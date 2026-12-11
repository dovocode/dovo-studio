import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vite-plus/test'
import { SCRATCH_PROJECT_ID } from '@dovo/protocol'
import { startRuntime } from '../index.js'
import { runBotLookAround } from '../agents/tasks/bot-look-around-runner.js'

describe('integration-aware Bot auto-wake runtime endpoints & Look Around', () => {
  it('returns connected MCPs, connectors, skills, and instruction checks via /api/bots/wakeup/suggestions and injects them into Look Around workers', async () => {
    const ownerToken = 'bot-auto-wake-owner-token-at-least-thirty-two-characters'
    const runtime = await startRuntime({
      databasePath: ':memory:',
      ownerToken,
      port: 0,
    })
    try {
      const botId = randomUUID()
      const now = new Date().toISOString()

      runtime.services.preferences.save({
        ...runtime.services.preferences.get(),
        enableMcpGateway: true,
      })
      runtime.services.mcpGateway.upsert({
        name: 'Fastmail MCP',
        upstreamUrl: 'http://127.0.0.1:4321/mcp',
        authSource: 'none',
      })

      runtime.services.store.update((w) => ({
        ...w,
        tasks: [
          ...w.tasks,
          {
            id: botId,
            title: 'Server & Inbox Bot',
            repositoryId: SCRATCH_PROJECT_ID,
            agentId: '',
            harness: {
              provider: 'claude',
              model: 'claude-sonnet-4-6',
              endpoint: '',
              instructions: 'Check server OS updates with apt and summarize unread mail.',
              permission: 'workspace-write',
            },
            status: 'done',
            createdAt: now,
            updatedAt: now,
            messages: [],
            files: [],
            draft: '',
            example: false,
            bot: {
              role: 'Inbox & Infra Watcher',
              responsibilities: 'Read last emails and verify if servers need updates.',
              state: 'active',
              revision: randomUUID(),
              resources: {
                mcpServers: [
                  {
                    name: 'homelab-server',
                    enabled: true,
                    transport: 'stdio',
                    command: 'ssh-mcp',
                    args: [],
                    url: '',
                    env: {},
                    bearerTokenEnv: '',
                    headers: {},
                    headerEnv: {},
                  },
                ],
                skills: [
                  {
                    name: 'mail-triage',
                    enabled: true,
                    description: 'Highlight urgent emails from clients',
                    content: 'Check unread mail and summarize urgent items.',
                  },
                ],
                disabledMcpServers: [],
                disabledSkills: [],
              },
              createdAt: now,
              updatedAt: now,
            },
          },
        ],
      }))

      runtime.services.localConnectors.upsert({
        botId,
        kind: 'google-direct',
        label: 'Personal Gmail',
        enabled: true,
        target: 'https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=5',
      })

      // 1. Snapshot advertises botIntegrationWakeupsSupported
      const snapRes = await fetch(`http://127.0.0.1:${runtime.port}/api/snapshot`, {
        headers: { Authorization: `Bearer ${ownerToken}` },
      })
      expect(snapRes.status).toBe(200)
      const snapshot = (await snapRes.json()) as Record<string, unknown>
      expect(snapshot.botIntegrationWakeupsSupported).toBe(true)

      // 2. /api/bots/wakeup/suggestions lists connected MCPs (Bot + gateway), connectors, skills, and checks
      const sugRes = await fetch(`http://127.0.0.1:${runtime.port}/api/bots/wakeup/suggestions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ id: botId }),
      })
      expect(sugRes.status).toBe(200)
      const { context, checks } = (await sugRes.json()) as {
        context: { mcpServers: Array<{ name: string }>; connectors: Array<{ label: string }> }
        checks: Array<{ category: string; label: string }>
      }
      expect(context.mcpServers.map((s) => s.name)).toContain('homelab-server')
      expect(context.mcpServers.map((s) => s.name)).toContain('Fastmail MCP')
      expect(context.connectors.map((c) => c.label)).toContain('Personal Gmail')
      expect(checks.some((c) => c.category === 'mail')).toBe(true)
      expect(checks.some((c) => c.category === 'server-updates')).toBe(true)

      // 3. Look Around worker inherits Bot's MCP servers/skills and gets integration-aware prompt
      const lookRes = await runBotLookAround(runtime.services, botId, {
        manual: true,
        startWorker: false,
      })
      expect(lookRes.started).toBe(true)
      const worker = runtime.services.store.task(lookRes.workerTaskId!)
      const workerPrompt = worker.messages[0]?.text ?? ''
      expect(workerPrompt).toContain('homelab-server')
      expect(workerPrompt).toContain('Fastmail MCP')
      expect(workerPrompt).toContain('Personal Gmail')
      expect(workerPrompt).toContain('mail-triage')
      expect(worker.harness?.permission).toBe('read-only')
      expect(worker.harness?.resources?.mcpServers.some((m) => m.name === 'homelab-server')).toBe(
        true,
      )
    } finally {
      await runtime.close()
    }
  })
})
