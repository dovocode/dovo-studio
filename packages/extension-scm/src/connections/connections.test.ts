import { describe, expect, it } from 'vite-plus/test'
import { decodeResult } from '@dovo/protocol'
import {
  DEFAULT_GITHUB_CLI_CONNECTION_ID,
  defaultGithubCliConnection,
  defaultGithubRepositoryFromIdentity,
  forgeConnectionInputSchema,
  matchingUrlPullConnections,
  selectableForgeConnections,
  type ForgeConnection,
} from '@dovo/studio-core'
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

describe('default GitHub CLI provider selection', () => {
  const workGithub: ForgeConnection = {
    id: 'conn-work',
    name: 'Work',
    provider: 'github',
    baseUrl: 'https://github.com',
    credential: 'gh',
    cliProfile: 'work-user',
    revision: 'rev-1',
  }
  const enterpriseGithub: ForgeConnection = {
    id: 'conn-ghe',
    name: 'Enterprise',
    provider: 'github',
    baseUrl: 'https://github.enterprise.example',
    credential: 'token',
    revision: 'rev-2',
  }
  const gitlab: ForgeConnection = {
    id: 'conn-gitlab',
    name: 'GitLab',
    provider: 'gitlab',
    baseUrl: 'https://gitlab.com',
    credential: 'token',
    revision: 'rev-3',
  }

  it('includes Default GitHub CLI when supported and omits it on older runtimes unless selected', () => {
    expect(
      selectableForgeConnections([workGithub], { includeDefaultGithubCli: true }).map((c) => c.id),
    ).toEqual([DEFAULT_GITHUB_CLI_CONNECTION_ID, 'conn-work'])
    expect(
      selectableForgeConnections([workGithub], { includeDefaultGithubCli: false }).map((c) => c.id),
    ).toEqual(['conn-work'])
    expect(
      selectableForgeConnections([workGithub], {
        includeDefaultGithubCli: false,
        selectedConnectionId: DEFAULT_GITHUB_CLI_CONNECTION_ID,
      }).map((c) => c.id),
    ).toEqual([DEFAULT_GITHUB_CLI_CONNECTION_ID, 'conn-work'])
    expect(
      selectableForgeConnections([defaultGithubCliConnection(), workGithub], {
        includeDefaultGithubCli: true,
      }).map((c) => c.id),
    ).toEqual([DEFAULT_GITHUB_CLI_CONNECTION_ID, 'conn-work'])
  })

  it('extracts owner/repo only for github.com identities', () => {
    expect(defaultGithubRepositoryFromIdentity('github.com/dovocode/dovo-studio')).toBe(
      'dovocode/dovo-studio',
    )
    expect(defaultGithubRepositoryFromIdentity('GITHUB.COM/Owner/Repo')).toBe('Owner/Repo')
    expect(defaultGithubRepositoryFromIdentity('gitlab.com/group/project')).toBe('')
    expect(defaultGithubRepositoryFromIdentity(undefined)).toBe('')
  })

  it('offers Default GitHub CLI for github.com PR URLs when saved accounts also exist', () => {
    expect(
      matchingUrlPullConnections('https://github.com/owner/repo/pull/42', [workGithub], {
        provider: 'github',
        includeDefaultGithubCli: true,
      }).map((c) => c.id),
    ).toEqual([DEFAULT_GITHUB_CLI_CONNECTION_ID, 'conn-work'])
    expect(
      matchingUrlPullConnections('https://github.com/owner/repo/pull/42', [], {
        provider: 'github',
        includeDefaultGithubCli: true,
      }),
    ).toEqual([])
    expect(
      matchingUrlPullConnections('https://github.com/owner/repo/pull/42', [workGithub], {
        provider: 'github',
        includeDefaultGithubCli: false,
      }).map((c) => c.id),
    ).toEqual(['conn-work'])
    expect(
      matchingUrlPullConnections(
        'https://github.enterprise.example/owner/repo/pull/42',
        [enterpriseGithub],
        {
          provider: 'github',
          includeDefaultGithubCli: true,
        },
      ).map((c) => c.id),
    ).toEqual(['conn-ghe'])
    expect(
      matchingUrlPullConnections('https://gitlab.com/group/project/-/merge_requests/9', [gitlab], {
        provider: 'gitlab',
        includeDefaultGithubCli: true,
      }).map((c) => c.id),
    ).toEqual(['conn-gitlab'])
  })
})
