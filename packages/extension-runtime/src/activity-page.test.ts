import type { WorkspaceContextValue } from '@dovo/studio-core'
import { Effect } from 'effect'
import { expect, it } from 'vite-plus/test'
import { readActivityPage } from './activity-page'

const input = { query: '', offset: 0, includeDetails: false }
const failure = (result: Effect.Effect<unknown, Error>) =>
  Effect.runPromise(
    Effect.flip(readActivityPage((() => result) as WorkspaceContextValue['requestEffect'], input)),
  )

it('shows the failure an Effect call wrapped', async () => {
  const wrapped = Effect.tryPromise(() => Promise.reject(new Error('The computer is offline.')))
  expect((await failure(wrapped)).message).toBe('The computer is offline.')
})

it('reports an unexpected defect instead of leaving the view loading', async () => {
  expect((await failure(Effect.die(new Error('Index is locked')))).message).toBe('Index is locked')
  expect((await failure(Effect.die(undefined))).message).toBe('Could not load activity.')
})

it('returns the recorded page with the search and position it was read for', async () => {
  const request = (() =>
    Effect.succeed({ events: [] })) as unknown as WorkspaceContextValue['requestEffect']
  expect(
    await Effect.runPromise(readActivityPage(request, { ...input, query: 'pnpm', offset: 200 })),
  ).toEqual({ events: [], query: 'pnpm', offset: 200 })
})
