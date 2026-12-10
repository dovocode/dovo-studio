import { describe, expect, it } from 'vite-plus/test'
import { formatPullBranches } from './format-branches'

describe('formatPullBranches', () => {
  it('strips matching owner prefixes for same-org pull requests', () => {
    expect(
      formatPullBranches(
        'milence-it-eng:feat/cli-config',
        'milence-it-eng:main',
        'milence-mobile-app',
      ),
    ).toEqual({ head: 'feat/cli-config', base: 'main' })
  })

  it('keeps the fork owner while stripping the base repository owner', () => {
    expect(
      formatPullBranches(
        'contributor:patch-1',
        'milence-it-eng:main',
        'milence-it-eng/code-scanner',
      ),
    ).toEqual({ head: 'contributor:patch-1', base: 'main' })
  })

  it('leaves plain branch names untouched', () => {
    expect(formatPullBranches('fix/runtime', 'main', 'Dovo Studio')).toEqual({
      head: 'fix/runtime',
      base: 'main',
    })
  })
})
