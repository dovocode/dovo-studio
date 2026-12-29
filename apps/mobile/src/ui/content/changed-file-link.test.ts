import { describe, expect, it } from 'vite-plus/test'
import type { Task } from '@dovo/protocol'
import { changedFileLink } from './changed-file-link'

const file = (path: string) => ({ path, before: 'a', after: 'b' })
const task = {
  id: 'thread',
  title: 'Thread',
  execution: 'worktree',
  files: [file('src/app.ts'), file('README.md')],
  turns: [
    { id: 'first', checkpoint: { omitted: [], files: [file('src/old.ts')] } },
    { id: 'second', checkpoint: { omitted: [], files: [file('src/committed.ts')] } },
    { id: 'undone', checkpoint: { omitted: [], files: [file('src/undone.ts')], undone: true } },
  ],
} as unknown as Task

describe('links to changed files (#222)', () => {
  it('opens a relative link at its line in the working diff', () => {
    expect(changedFileLink('src/app.ts:42', task)).toEqual({ path: 'src/app.ts', line: 42 })
    expect(changedFileLink('./src/app.ts#L7', task)).toEqual({ path: 'src/app.ts', line: 7 })
  })

  it('opens an absolute link inside the project or the thread worktree', () => {
    expect(changedFileLink('/home/me/shop/src/app.ts', task, '/home/me/shop/')).toEqual({
      path: 'src/app.ts',
    })
    expect(
      changedFileLink('/home/me/.dovo/worktrees/shop/shop-fix-login-1a2b3c4d/src/app.ts:3', task),
    ).toEqual({ path: 'src/app.ts', line: 3 })
  })

  it('keeps the file preview for another project and for unchanged files', () => {
    expect(changedFileLink('/home/me/other/README.md', task, '/home/me/shop')).toBeUndefined()
    expect(
      changedFileLink('/w/shop-login-1a2b3c4d/README.md', { ...task, execution: 'main' }, '/shop'),
    ).toBeUndefined()
    expect(changedFileLink('src/unchanged.ts', task)).toBeUndefined()
    expect(changedFileLink('src/undone.ts', task)).toBeUndefined()
    expect(changedFileLink('https://example.com/src/app.ts', task)).toBeUndefined()
  })

  it('opens the turn that changed a file that is already committed', () => {
    expect(changedFileLink('src/committed.ts', task)).toEqual({
      path: 'src/committed.ts',
      turnId: 'second',
    })
  })
})
