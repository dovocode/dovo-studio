import { afterEach, expect, it, vi } from 'vite-plus/test'
import { GitService } from './git'
import { GithubTransport, GithubApiError } from './github-transport'
import { exec } from '../../process'
import { decode, commandsSchema } from '@dovo/protocol'

vi.mock('../../process', async (original) => ({
  ...(await original<typeof import('../../process')>()),
  exec: vi.fn<typeof exec>(),
}))
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})
const discovery = ['repo', 'view', '--json', 'nameWithOwner,url']
it('retains captured credential provenance after token injection and an ambient account change', async () => {
  vi.stubEnv('GH_TOKEN', 'ambient-secret')
  const git = new GitService()
  let reject: (error: unknown) => void = () => {
    throw new Error('Request not started')
  }
  const dispatched = Promise.withResolvers<void>()
  vi.spyOn(GithubTransport.prototype, 'send').mockImplementation((_request, token) => {
    expect(token).toBe('saved-secret')
    dispatched.resolve()
    return new Promise<string>((_resolve, fail) => {
      reject = fail
    })
  })
  const request = git.githubAccount(
    ['api', '--hostname', 'github.com', 'repos/team/project/pulls/1'],
    undefined,
    '/repo',
    {
      host: 'github.com',
      token: 'saved-secret',
      access: {
        host: 'github.com',
        repository: 'team/project',
        login: 'original-user',
        source: 'settings',
      },
    },
  )
  await dispatched.promise
  vi.stubEnv('GH_TOKEN', 'replacement-secret')
  reject(new GithubApiError(404, 'upstream-secret'))
  await expect(request).rejects.toMatchObject({
    status: 404,
    message: expect.stringContaining('saved GitHub token'),
  })
  await expect(request).rejects.toThrow('original-user')
  await expect(request).rejects.not.toThrow(
    /ambient-secret|saved-secret|replacement-secret|upstream-secret|environment token/,
  )
})

function setup() {
  vi.stubEnv('GH_TOKEN', 'fixture-secret')
  vi.stubEnv('GH_HOST', 'github.com')
  const audit = vi.fn<NonNullable<ConstructorParameters<typeof GitService>[1]>>()
  const git = new GitService(undefined, audit)
  vi.spyOn(git, 'inspect').mockImplementation(async (path) => ({ path, branch: 'main' }))
  const config = vi
    .spyOn(git, 'command')
    .mockResolvedValue('remote.origin.url\ngit@github.com:team/app.git\0')
  const cli = vi
    .mocked(exec)
    .mockReset()
    .mockResolvedValue({
      stdout: JSON.stringify({ nameWithOwner: 'team/app', url: 'https://github.com/team/app' }),
      stderr: '',
    })
  return { git, config, cli, audit }
}
it('shares repository discovery, invalidates on config/account changes and expiry, and never caches failures', async () => {
  const { git, config, cli } = setup()
  await Promise.all([git.github('/repo', discovery), git.github('/repo', discovery)])
  await git.github('/repo', discovery)
  expect(cli).toHaveBeenCalledTimes(1)
  config.mockResolvedValue('remote.origin.url\ngit@github.com:team/other.git\0')
  await git.github('/repo', discovery)
  expect(cli).toHaveBeenCalledTimes(2)
  vi.stubEnv('GH_TOKEN', 'different-credential')
  await git.github('/repo', discovery)
  expect(cli).toHaveBeenCalledTimes(3)
  const now = Date.now()
  vi.spyOn(Date, 'now').mockReturnValue(now + 600_001)
  await git.github('/repo', discovery)
  expect(cli).toHaveBeenCalledTimes(4)
  config.mockResolvedValue('remote.origin.url\ngit@github.com:team/new.git\0')
  cli.mockRejectedValueOnce(new Error('Temporary discovery failure'))
  await expect(git.github('/repo', discovery)).rejects.toThrow('Temporary discovery failure')
  await git.github('/repo', discovery)
  expect(cli).toHaveBeenCalledTimes(6)
})
it('keeps cached discovery and REST pipelines working when the same credential exhausts GraphQL', async () => {
  const { git, cli, audit } = setup()
  await git.github('/repo', discovery)
  const transport = vi
    .spyOn(GithubTransport.prototype, 'send')
    .mockImplementation(async (request, _token, options) => {
      if (request.graphql)
        throw new GithubApiError(429, 'GitHub GraphQL rate limit reached', undefined, {
          resource: 'graphql',
          secondary: false,
          resetAt: Date.now() + 300_000,
        })
      options?.onResponse?.({
        resource: 'core',
        status: 200,
        cached: false,
        quota: { limit: 5000, remaining: 4900, resetAt: 2000000000000 },
      })
      return '{"workflow_runs":[]}'
    })
  await expect(git.github('/repo', ['api', 'graphql'])).rejects.toMatchObject({ status: 429 })
  await expect(git.github('/repo', discovery)).resolves.toContain('team/app')
  await expect(git.github('/repo', ['api', 'repos/team/app/actions/runs'])).resolves.toContain(
    'workflow_runs',
  )
  // A fresh CLI GraphQL command shares the API credential's cooldown.
  await expect(git.github('/repo', ['pr', 'view', '1', '--json', 'title'])).rejects.toMatchObject({
    status: 429,
  })
  expect(cli).toHaveBeenCalledTimes(1)
  expect(transport).toHaveBeenCalledTimes(2)
  expect(audit).toHaveBeenCalledWith('/repo', expect.any(Array), {
    github: {
      host: 'github.com',
      method: 'GET',
      endpoint: 'repos/team/app/actions/runs',
      background: false,
      responses: [
        {
          resource: 'core',
          status: 200,
          cached: false,
          quota: { limit: 5000, remaining: 4900, resetAt: 2000000000000 },
        },
      ],
    },
  })
  expect(JSON.stringify(audit.mock.calls)).not.toContain('fixture-secret')
})
it('does not cache malformed discovery responses', async () => {
  const { git, cli } = setup()
  cli.mockResolvedValueOnce({ stdout: '{}', stderr: '' })
  await expect(git.github('/repo', discovery)).rejects.toThrow(/nameWithOwner/)
  await expect(git.github('/repo', discovery)).resolves.toContain('team/app')
  expect(cli).toHaveBeenCalledTimes(2)
})
it('leaves authentication commands available during a shared secondary cooldown', async () => {
  const { git, cli } = setup()
  vi.spyOn(GithubTransport.prototype, 'send').mockRejectedValue(
    new GithubApiError(429, 'GitHub secondary rate limit', 60, { secondary: true, retryAfter: 60 }),
  )
  await expect(git.github('/repo', ['api', 'user'])).rejects.toMatchObject({ status: 429 })
  await git.github('/repo', ['auth', 'status'])
  expect(cli).toHaveBeenCalledTimes(1)
})

it('selects the enterprise credential for a non-origin remote', async () => {
  const { git, config, cli } = setup()
  vi.stubEnv('GH_HOST', undefined)
  vi.stubEnv('GH_ENTERPRISE_TOKEN', 'enterprise-secret')
  config.mockResolvedValue('remote.upstream.url\ngit@git.example.com:team/app.git\0')
  await git.github('/repo', discovery)
  expect(cli).toHaveBeenCalledWith(
    expect.any(String),
    discovery,
    expect.objectContaining({
      env: expect.objectContaining({
        GH_TOKEN: 'enterprise-secret',
        GH_ENTERPRISE_TOKEN: 'enterprise-secret',
      }),
    }),
  )
})
it('retains unchanged repository metadata when it expires during a GraphQL cooldown', async () => {
  const { git, cli } = setup()
  await git.github('/repo', discovery)
  const now = Date.now()
  vi.spyOn(Date, 'now').mockReturnValue(now + 600_001)
  vi.spyOn(GithubTransport.prototype, 'send').mockRejectedValue(
    new GithubApiError(429, 'GitHub GraphQL rate limit reached', undefined, {
      resource: 'graphql',
      secondary: false,
      resetAt: Date.now() + 300_000,
    }),
  )
  await expect(git.github('/repo', ['api', 'graphql'])).rejects.toMatchObject({ status: 429 })
  await expect(git.github('/repo', discovery)).resolves.toContain('team/app')
  expect(cli).toHaveBeenCalledTimes(1)
})

it('uses Git URL rewrites when choosing the CLI credential host', async () => {
  const { git, config, cli } = setup()
  vi.stubEnv('GH_HOST', undefined)
  vi.stubEnv('GH_ENTERPRISE_TOKEN', 'enterprise-secret')
  config.mockImplementation(async (_cwd, args) =>
    args[0] === 'config'
      ? 'remote.origin.url\nhttps://git-alias/team/app\0url.https://git.example.com/.insteadof\nhttps://git-alias/\0'
      : 'https://git.example.com/team/app',
  )
  await git.github('/repo', discovery)
  expect(cli).toHaveBeenCalledWith(
    expect.any(String),
    discovery,
    expect.objectContaining({
      env: expect.objectContaining({ GH_TOKEN: 'enterprise-secret' }),
    }),
  )
})

it('keeps an account rejection bound to the credential source captured before a settings change', async () => {
  for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'])
    vi.stubEnv(name, undefined)
  let executable = 'old-gh'
  const cli = vi
    .mocked(exec)
    .mockReset()
    .mockImplementation(async (command) => ({
      stdout: `${command}-token`,
      stderr: '',
    }))
  const git = new GitService(() => ({ ...decode(commandsSchema, {}), gh: executable }))
  const old = await git.githubCredential('/repo', 'github.com', {})
  executable = 'new-gh'
  const current = await git.githubCredential('/repo', 'github.com', {})
  old.onUnauthorized?.()
  expect((await git.githubCredential('/repo', 'github.com', {})).token).toBe(current.token)
  expect(cli).toHaveBeenCalledTimes(2)
  executable = 'old-gh'
  await git.githubCredential('/repo', 'github.com', {})
  expect(cli).toHaveBeenCalledTimes(3)
})

it('serves pr view statusCheckRollup in-process over GraphQL without spawning gh', async () => {
  const { git, cli } = setup()
  const transport = vi.spyOn(GithubTransport.prototype, 'send').mockResolvedValueOnce(
    JSON.stringify({
      data: {
        repository: {
          pullRequest: {
            commits: {
              nodes: [
                {
                  commit: {
                    statusCheckRollup: {
                      contexts: {
                        pageInfo: { hasNextPage: false, endCursor: null },
                        nodes: [
                          {
                            __typename: 'CheckRun',
                            name: 'ci',
                            status: 'COMPLETED',
                            conclusion: 'SUCCESS',
                            detailsUrl: 'https://github.com/team/app/actions/runs/1',
                          },
                          {
                            __typename: 'StatusContext',
                            context: 'deploy',
                            state: 'PENDING',
                            targetUrl: 'https://deploy.example.com/1',
                          },
                        ],
                      },
                    },
                  },
                },
              ],
            },
          },
        },
      },
    }),
  )
  const raw = await git.github('/repo', [
    'pr',
    'view',
    '42',
    '--repo',
    'github.com/team/app',
    '--json',
    'statusCheckRollup',
  ])
  expect(cli).not.toHaveBeenCalled()
  expect(transport).toHaveBeenCalledTimes(1)
  expect(JSON.parse(raw)).toEqual({
    statusCheckRollup: [
      {
        name: 'ci',
        status: 'COMPLETED',
        conclusion: 'SUCCESS',
        detailsUrl: 'https://github.com/team/app/actions/runs/1',
      },
      {
        context: 'deploy',
        state: 'PENDING',
        targetUrl: 'https://deploy.example.com/1',
      },
    ],
  })
})

it('coalesces concurrent identical PR GET requests before consuming duplicate budget slots', async () => {
  const { git } = setup()
  let resolve!: (value: string) => void
  const pending = new Promise<string>((done) => {
    resolve = done
  })
  const transport = vi.spyOn(GithubTransport.prototype, 'send').mockImplementation(() => pending)
  const checks = [vi.fn<() => void>(), vi.fn<() => void>(), vi.fn<() => void>()]
  const requests = checks.map((beforeDispatch) =>
    git.githubAccount(
      ['api', '--hostname', 'github.com', 'repos/team/app/pulls/42'],
      undefined,
      '/repo',
      { host: 'github.com', token: 'fixture-secret', beforeDispatch },
    ),
  )
  await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(1))
  resolve('{"number":42}')
  expect(await Promise.all(requests)).toEqual(['{"number":42}', '{"number":42}', '{"number":42}'])
  expect(transport).toHaveBeenCalledTimes(1)
  for (const check of checks) expect(check).toHaveBeenCalled()
})
