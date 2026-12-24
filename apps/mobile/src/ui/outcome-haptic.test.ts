import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { Effect } from 'effect'

const haptic = vi.hoisted(() => vi.fn<(type: string) => void>())
vi.mock('./haptics', () => ({ triggerNotificationHaptic: haptic }))
const { withOutcomeHaptic } = await import('./outcome-haptic')

beforeEach(() => haptic.mockReset())

it('confirms only after the computer accepted the request', async () => {
  let accept: () => void = () => {}
  const accepted = new Promise<string>((resolve) => {
    accept = () => resolve('ok')
  })
  const running = Effect.runPromise(withOutcomeHaptic(Effect.promise(() => accepted)))
  await Promise.resolve()
  expect(haptic).not.toHaveBeenCalled()
  accept()
  expect(await running).toBe('ok')
  expect(haptic.mock.calls).toEqual([['success']])
})

it('reports a failed request as an error and keeps the failure', async () => {
  const error = await Effect.runPromise(Effect.flip(withOutcomeHaptic(Effect.fail('Expired'))))
  expect(error).toBe('Expired')
  expect(haptic.mock.calls).toEqual([['error']])
})
