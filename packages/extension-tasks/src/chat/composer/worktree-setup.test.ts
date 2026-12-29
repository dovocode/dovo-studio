import { it, expect } from 'vite-plus/test'
import { worktreeSetupPreview } from './worktree-setup'
it('follows checkout command precedence and reports competing defaults', () => {
  expect(
    worktreeSetupPreview({
      thread: 'pnpm i',
      project: 'pnpm i',
      computer: 'npm i',
      trusted: 'bun i',
    }),
  ).toEqual({ source: 'Project settings', command: 'pnpm i', conflict: true })
  expect(worktreeSetupPreview({ thread: '  ', trusted: 'bun i' }).command).toBe('bun i')
  expect(worktreeSetupPreview({ thread: 'TOKEN=example123 pnpm i' }).command).not.toContain(
    'example123',
  )
  expect(worktreeSetupPreview({ thread: 'pnpm i', complete: true }).command).toBeUndefined()
})
