import { expect, it } from 'vite-plus/test'
import { insightsCheckout } from './file-insights'

const thread = { repositoryId: 'repo', taskId: 'thread-1' }

it('names the thread only for a computer that can read its worktree', () => {
  expect(insightsCheckout({ worktreeGitInsightsSupported: true }, thread)).toEqual(thread)
  expect(insightsCheckout({}, thread)).toEqual({ repositoryId: 'repo' })
  expect(insightsCheckout(null, thread)).toEqual({ repositoryId: 'repo' })
})
