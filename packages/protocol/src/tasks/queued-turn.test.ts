import { expect, it } from 'vite-plus/test'
import { agentTurnSettings, defaultTaskHarness } from '../workspace.js'
import { queuedAccessIncreased, queuedTurnAgent, queuedTurnPreview } from './queued-turn.js'

const thread = {
  ...defaultTaskHarness('codex'),
  model: 'gpt-5',
  permission: 'full-access' as const,
}
const message = { id: 'b', role: 'user' as const, text: 'Next', createdAt: '' }

it('previews the model, effort and access that a queued message starts with', () => {
  const earlier = {
    ...message,
    id: 'a',
    turnSettings: agentTurnSettings({ ...thread, model: 'gpt-5-mini', reasoning: 'high' }),
  }
  const preview = queuedTurnPreview(thread, message, [earlier, message])
  expect(preview.settings).toContain('High')
  expect(preview.access).toBe('Full access')
  expect(queuedTurnAgent(thread, message, [earlier, message]).model).toBe('gpt-5-mini')
  expect(queuedTurnPreview(thread, { ...message, plan: true }, [message]).access).not.toBe(
    'Full access',
  )
})

it('reports only an access increase', () => {
  const queuedWith = (permission: 'ask' | 'full-access') => ({
    accessAtQueue: { provider: 'codex' as const, permission },
  })
  expect(queuedAccessIncreased(queuedWith('ask'), thread)).toBe(true)
  expect(queuedAccessIncreased(queuedWith('full-access'), thread)).toBe(false)
  expect(queuedAccessIncreased(queuedWith('full-access'), { ...thread, permission: 'ask' })).toBe(
    false,
  )
  expect(queuedAccessIncreased({}, thread)).toBe(false)
})
