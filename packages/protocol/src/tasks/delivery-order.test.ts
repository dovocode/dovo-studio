import { expect, it } from 'vite-plus/test'
import { deliveryOrderLabel, resolveThreadComposerActions } from './thread-composer-actions.js'

const capabilities = {
  directMessageSupported: true,
  promptQueueStagingSupported: true,
  queuePausePreservationSupported: true,
}
const running = {
  threadKind: 'normal',
  running: true,
  queuePaused: false,
  headPaused: false,
  preferredRunningAction: 'steer',
  capabilities,
} as const

it('sends behind a queued plan by default and names the jump when steering is chosen', () => {
  const input = { ...running, queueCount: 1 }
  const policy = resolveThreadComposerActions(input)
  expect(policy).toMatchObject({ defaultAction: 'queue', alternateRunningAction: 'steer' })
  expect(deliveryOrderLabel(policy.defaultAction, input)).toBe('Runs after 1 queued message')
  expect(deliveryOrderLabel('steer', input)).toBe('Steer now, ahead of 1 queued message')
})

it('still steers by default when nothing waits', () => {
  const input = { ...running, queueCount: 0 }
  expect(resolveThreadComposerActions(input).defaultAction).toBe('steer')
  expect(deliveryOrderLabel('steer', input)).toBe('Steer now')
})

it('says why a plan or a settings override waits', () => {
  expect(deliveryOrderLabel('queue', { ...running, queueCount: 0, planMode: true })).toBe(
    'Runs after this turn. A plan needs its own read-only turn.',
  )
  expect(deliveryOrderLabel('queue', { ...running, queueCount: 2, hasTurnSettings: true })).toBe(
    'Runs after 2 queued messages. Its settings need their own turn.',
  )
})
