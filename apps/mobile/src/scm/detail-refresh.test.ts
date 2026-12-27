import { hooks } from '../tasks/test-hooks'
import { Effect } from 'effect'
import type { ForgeIssueDetail } from '@dovo/protocol'
import { expect, it, vi } from 'vite-plus/test'
import { useIssueDiscussion } from './work/use-issue-discussion'
import { usePullDetail } from './pulls/detail/use-pull-detail'

const readEffect = vi.fn(() => Effect.succeed({}))
let poll: Promise<void>
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>()
  const { hooks } = await import('../tasks/test-hooks')
  return { ...react, ...hooks }
})
vi.mock('../runtime/state/application-state', async () => ({
  useApplicationState: (await import('react')).useState,
}))
vi.mock('../runtime/connection/provider', () => ({}))
vi.mock('../runtime/connection/selector', () => ({
  sameRuntimeSlice: () => true,
  useSelectedRuntime: () => ({ connected: false }),
}))
vi.mock('../shell/navigation', () => ({ useNavigation: () => ({ focused: false }) }))
vi.mock('./source-reader', () => ({ useSourceReader: () => ({ readEffect }) }))
vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
}))
vi.mock('@dovo/client-runtime', () => ({
  startPolling: (effect: Effect.Effect<void, Error>) => {
    poll = Effect.runPromise(effect)
    return { stop() {} }
  },
  runClientEffect: (effect: Effect.Effect<unknown>) => Effect.runPromise(effect),
}))

it('keeps artifact effects stable between renders and rebinds them on account change', async () => {
  hooks.reset()
  const api = (account: string) => hooks.render(() => usePullDetail('repo', 7, account)).artifacts
  const first = api('a')
  expect(api('a')).toBe(first)
  const second = api('b')
  expect(second).not.toBe(first)
  await second.detail(3)
  expect(readEffect).toHaveBeenCalledWith(
    '/api/scm/pulls/artifacts/detail',
    expect.objectContaining({ connectionId: 'b', artifactNumber: 3 }),
    expect.anything(),
  )
})

it('keeps Jira comments during revision refresh and failure without copying stale cursors', async () => {
  hooks.reset()
  const load = vi.fn<() => Promise<ForgeIssueDetail>>()
  const show = (revision: string, id = '1') =>
    hooks.render(() =>
      useIssueDiscussion({
        cacheKey: id,
        enabled: true,
        refreshToken: 0,
        load,
        refreshOverview: vi.fn(),
        overview: { issue: { id, revision, url: 'https://jira/' + id } } as ForgeIssueDetail,
      }),
    )
  const comments = [{ id: 'a', body: 'Keep me' }]
  load
    .mockResolvedValueOnce({
      issue: { id: '1', revision: '1', url: 'https://jira/1' },
      comments,
      next: 'old',
    } as ForgeIssueDetail)
    .mockRejectedValue(new Error('offline'))
  show('1')
  await poll
  expect(show('1').issue?.comments).toEqual(comments)
  expect(show('2').issue?.comments).toEqual(comments)
  await poll
  expect(show('2')).toMatchObject({ error: 'offline', issue: { comments, next: undefined } })
  expect(show('2', '2').issue?.comments).toEqual([])
  await poll
})
