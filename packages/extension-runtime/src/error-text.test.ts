import { Effect } from 'effect'
import { expect, it } from 'vite-plus/test'
import { errorText } from './error-text'

const failure = (cause: unknown) =>
  Effect.runPromise(Effect.flip(Effect.tryPromise(() => Promise.reject(cause))))

it('shows the original failure instead of the Effect call that wrapped it', async () => {
  const wrapped = await failure(new Error('The computer is offline.'))
  expect(wrapped.message).toContain('Effect.tryPromise')
  expect(errorText(wrapped)).toBe('The computer is offline.')
})

it('uses the fallback when the failure has no readable message', async () => {
  expect(errorText(await failure(undefined), 'Could not load activity.')).toBe(
    'Could not load activity.',
  )
  expect(errorText(new Error(' '), 'Could not load activity.')).toBe('Could not load activity.')
})

it('keeps plain error messages', () => {
  expect(errorText(new Error('Choose a folder.'))).toBe('Choose a folder.')
  expect(errorText('Choose a folder.')).toBe('Choose a folder.')
})
