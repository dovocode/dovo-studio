import { describe, expect, it } from 'vite-plus/test'
import { decodeResult } from '@dovo/protocol'
import { forgeConnectionInputSchema } from '@dovo/studio-core'
import { switchBitbucketDeployment } from './bitbucket-deployment'
import { projectUsage, projectUsageLabel } from './project-usage'

describe('Bitbucket deployment', () => {
  const save = (fields: object) =>
    decodeResult(forgeConnectionInputSchema, {
      name: 'Work',
      provider: 'bitbucket',
      token: 'secret',
      ...fields,
    }).success
  it('accepts a Data Center server over HTTP on the local network with a token only', () => {
    const fields = switchBitbucketDeployment('datacenter', 'cli')
    expect(fields).toEqual({ baseUrl: '', credential: 'token', username: '' })
    expect(
      save({
        deployment: 'datacenter',
        baseUrl: 'http://bitbucket.lan:7990',
        credential: fields.credential,
      }),
    ).toBe(true)
  })
  it('still asks for the account email on Cloud', () => {
    const { baseUrl, credential } = switchBitbucketDeployment('cloud', 'token')
    expect(save({ baseUrl, credential })).toBe(false)
    expect(save({ baseUrl, credential, username: 'me@example.com' })).toBe(true)
  })
  it('returns to the saved server when the user switches back', () => {
    const saved = {
      provider: 'bitbucket' as const,
      deployment: 'datacenter' as const,
      baseUrl: 'https://git.acme.dev',
    }
    expect(switchBitbucketDeployment('cloud', 'environment', saved).baseUrl).toBe(
      'https://api.bitbucket.org/2.0',
    )
    expect(switchBitbucketDeployment('datacenter', 'environment', saved)).toEqual({
      baseUrl: 'https://git.acme.dev',
      credential: 'environment',
      username: '',
    })
  })
})

describe('project usage', () => {
  const task = (id: string, changes: object = {}) =>
    ({ id, repositoryId: 'app', status: 'review', ...changes }) as never
  it('counts threads, worktrees and working turns of one project', () => {
    const usage = projectUsage('app', [
      task('a', { status: 'running', execution: 'worktree' }),
      task('b'),
      task('c', { archived: true, execution: 'worktree' }),
      task('d', { repositoryId: 'other', status: 'running' }),
    ])
    expect(usage).toEqual({ threads: 3, active: 2, worktrees: 2, working: 1 })
    expect(projectUsageLabel(usage)).toBe('3 threads · 2 active · 2 worktrees · 1 working now')
  })
  it('says when a project is unused', () => {
    expect(projectUsageLabel(projectUsage('empty', [task('a')]))).toBe('No threads')
  })
})
