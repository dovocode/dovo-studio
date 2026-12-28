import assert from 'node:assert/strict'
import {
  builtInAgentPresets,
  defaultTaskHarness,
  providerSchema,
  resolveTaskAgent,
} from '../../packages/protocol/dist/index.js'

const presets = builtInAgentPresets()
const acp = defaultTaskHarness('acp')
export const threadStartRoutes = [
  ...providerSchema.literals.map((provider) => ({
    agentId: '',
    harness: defaultTaskHarness(provider),
  })),
  ...presets.map(({ id }) => ({ agentId: id })),
  { agentId: '', harness: { ...acp, endpoint: 'agy', args: ['acp'] } },
  { agentId: '', harness: { ...acp, acpInstallationId: 'antigravity-acp' } },
]

export function acceptedStart(route, start) {
  assert.equal(start.createTask.agentId, route.agentId)
  assert.deepEqual(start.createTask.harness, route.harness)
  const agent = resolveTaskAgent(start.createTask, presets)
  assert.ok(agent)
  return {
    ...start.createTask,
    status: 'running',
    turns: [
      {
        id: 'turn',
        assistantId: 'reply',
        status: 'running',
        provider: agent.provider,
        agentId: agent.id,
        model: agent.model,
        startedAt: '2026-12-15T09:00:00Z',
      },
    ],
    consumedMessageIds: [start.messageId, 'reply'],
  }
}

export function withFirstReply(running, start) {
  return {
    ...running,
    messages: [
      { id: start.messageId, role: 'user', text: start.text },
      { id: 'reply', role: 'assistant', text: 'First reply' },
    ],
  }
}
