import { describe, expect, it } from 'vite-plus/test'
import { fixture } from '../../testing/fixture'
import { GitService } from './git'
import { gitActionState, inspectActionState, setExistingUpstream } from './action-state.js'

describe('Git action state', () => {
  it('distinguishes changed files from branch headers and tracks unpublished commits', () => {
    expect(
      gitActionState(
        '# branch.head feature\n# branch.upstream origin/feature\n# branch.ab +2 -0\n? image.png\n',
        'origin\n',
      ),
    ).toEqual({
      dirty: true,
      branch: 'feature',
      ahead: 2,
      behind: 0,
      tracking: true,
      canPush: true,
    })
  })
  it('recognizes clean branches behind their upstream', () => {
    expect(
      gitActionState(
        '# branch.head main\n# branch.upstream origin/main\n# branch.ab +0 -3\n',
        'origin',
      ),
    ).toMatchObject({ dirty: false, ahead: 0, behind: 3 })
  })
  it('does not offer pushing detached or ambiguous untracked branches', () => {
    expect(gitActionState('# branch.head (detached)\n', 'origin').canPush).toBe(false)
    expect(gitActionState('# branch.head feature\n', 'first\nsecond').canPush).toBe(false)
  })
  it('offers publishing to the sole remote', () => {
    expect(gitActionState('# branch.head feature\n', 'upstream')).toMatchObject({
      tracking: false,
      canPush: true,
    })
  })
})

it('distinguishes confirmed missing refs from unknown and equal counts', () => {
  const header = '# branch.head release\n# branch.upstream origin/release\n'
  expect(gitActionState(header, 'origin', false)).toMatchObject({
    upstreamStatus: 'gone',
    canPush: false,
  })
  expect(gitActionState(header, 'origin')).toMatchObject({
    upstreamStatus: 'unknown',
    canPush: false,
  })
  expect(gitActionState(header + '# branch.ab +? -?', 'origin')).toMatchObject({
    upstreamStatus: 'unknown',
  })
  expect(gitActionState(header + '# branch.ab +0 -0', 'origin')).toMatchObject({
    tracking: true,
    ahead: 0,
    behind: 0,
    canPush: true,
  })
})

it('offers only a real replacement for a deleted remote ref and checks again on selection', async () => {
  const f = await fixture()
  try {
    const git = new GitService()
    const run = (...args: string[]) => git.command(f.directory, args)
    await run('remote', 'add', 'origin', f.directory)
    await run('update-ref', 'refs/remotes/origin/release', 'HEAD')
    await run('update-ref', 'refs/remotes/origin/other', 'HEAD')
    await run('branch', '--set-upstream-to=origin/release')
    const branch = (await run('branch', '--show-current')).trim()
    await run('update-ref', '-d', 'refs/remotes/origin/release')
    expect(await inspectActionState(git, f.directory)).toMatchObject({
      upstreamStatus: 'gone',
      replacements: ['origin/other'],
    })
    const change = (replacement: string) =>
      setExistingUpstream(git, f.directory, { branch, missing: 'origin/release', replacement })
    await expect(change('origin/missing')).rejects.toThrow('Refresh')
    await change('origin/other')
    expect((await run('rev-parse', '--abbrev-ref', '@{upstream}')).trim()).toBe('origin/other')
    await expect(change('origin/other')).rejects.toThrow('Refresh')
  } finally {
    await f.cleanup()
  }
})
