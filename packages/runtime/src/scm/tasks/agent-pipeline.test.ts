import { expect, it, vi } from 'vite-plus/test'
import { startRuntime } from '../../index.js'
import { fixture } from '../../testing/fixture.js'
import { agentPipeline } from './agent-pipeline.js'

it('reads a scoped job log and retries failed jobs only on a writable thread', async () => {
  const f = await fixture()
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'agent-pipeline-test-token-at-least-32-characters',
    port: 0,
  })
  try {
    const s = runtime.services
    s.store.update(() => f.workspace)
    const task = s.tasks.create({
      title: 'CI follow-up',
      agentId: 'agent',
      repositoryId: 'repo',
      objective: '',
    })
    const validate = vi.fn<() => void>()
    vi.spyOn(s.tasks, 'assertToolScope').mockImplementation(() => {})
    vi.spyOn(s.pulls, 'sourceContext').mockResolvedValue({
      host: 'github.com',
      provider: 'github',
      repository: 'team/project',
      readerIdentity: 'reader',
      destination: 'destination',
      validate,
    })
    const url = 'https://github.com/team/project/actions/runs/31'
    let jobRun = 31
    const gh = vi.spyOn(s.git, 'githubAccount').mockImplementation(async (args) => {
      if (args[0] === 'run') return 'unit tests\tRun test\tFAIL'
      if (args.includes('repos/team/project/actions/jobs/7'))
        return JSON.stringify({ run_id: jobRun, run_attempt: 2 })
      if (args.includes('repos/team/project/actions/runs/31'))
        return JSON.stringify({
          id: 31,
          html_url: url,
          status: 'completed',
          conclusion: 'failure',
          run_attempt: 2,
        })
      if (args.includes('repos/team/project/actions/runs/31/rerun-failed-jobs')) return ''
      throw new Error('Unexpected GitHub call')
    })
    const input = { taskId: task.id, parentRunId: 'turn', runId: '31' }
    await expect(
      agentPipeline(s, { ...input, action: 'failed-logs', jobId: '7' }, true),
    ).resolves.toMatchObject({
      id: '31',
      url,
      status: 'failure',
      log: expect.stringContaining('Run test'),
    })
    expect(gh.mock.calls.some(([args]) => args.includes('--log-failed'))).toBe(true)
    gh.mockClear()
    jobRun = 32
    await expect(
      agentPipeline(s, { ...input, action: 'failed-logs', jobId: '7' }, true),
    ).rejects.toThrow('current run attempt')
    expect(gh.mock.calls.some(([args]) => args.includes('--log-failed'))).toBe(false)

    gh.mockClear()
    expect(() => agentPipeline(s, { ...input, action: 'retry-failed' }, true)).toThrow(
      'writable thread',
    )
    expect(() =>
      agentPipeline(s, { ...input, action: 'retry-failed', repositoryId: 'unlinked' }, false),
    ).toThrow('editable linked project')
    expect(gh).not.toHaveBeenCalled()

    await expect(
      agentPipeline(s, { ...input, action: 'retry-failed' }, false),
    ).resolves.toMatchObject({ id: '31', url })
    expect(gh.mock.calls.at(-1)?.[0]).toEqual([
      'api',
      '--hostname',
      'github.com',
      '--method',
      'POST',
      'repos/team/project/actions/runs/31/rerun-failed-jobs',
    ])
  } finally {
    await runtime.close()
    await f.cleanup()
  }
})

it('falls back to REST job logs when a workflow run is still in progress or exceeds maxBuffer', async () => {
  const f = await fixture()
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'agent-pipeline-test-token-at-least-32-characters',
    port: 0,
  })
  try {
    const s = runtime.services
    s.store.update(() => f.workspace)
    const task = s.tasks.create({
      title: 'In-progress CI follow-up',
      agentId: 'agent',
      repositoryId: 'repo',
      objective: '',
    })
    vi.spyOn(s.tasks, 'assertToolScope').mockImplementation(() => {})
    vi.spyOn(s.pulls, 'sourceContext').mockResolvedValue({
      host: 'github.com',
      provider: 'github',
      repository: 'team/project',
      readerIdentity: 'reader',
      destination: 'destination',
      validate: () => {},
    })
    const url = 'https://github.com/team/project/actions/runs/99'
    let mode: 'in-progress' | 'max-buffer' = 'in-progress'
    vi.spyOn(s.git, 'githubAccount').mockImplementation(async (args) => {
      if (args[0] === 'run') {
        if (mode === 'in-progress') {
          throw new Error('run 99 is still in progress; logs will be available when it is complete')
        }
        const err = Object.assign(new Error('stdout maxBuffer length exceeded'), {
          stdout: 'earlier noise\nFAIL src/app.test.ts: expected 1 to be 2',
        })
        throw err
      }
      if (args.includes('repos/team/project/actions/runs/99'))
        return JSON.stringify({
          id: 99,
          html_url: url,
          status: 'in_progress',
          conclusion: null,
          run_attempt: 2,
        })
      if (args.includes('repos/team/project/actions/jobs/701'))
        return JSON.stringify({ run_id: 99, run_attempt: 2 })
      if (args.includes('repos/team/project/actions/jobs/701/logs'))
        return 'Step 1 ok\nError: assertion failed on line 42'
      if (args.includes('repos/team/project/actions/runs/99/attempts/2/jobs?per_page=100'))
        return JSON.stringify({
          jobs: [
            {
              id: 701,
              name: 'check',
              status: 'completed',
              conclusion: 'failure',
              html_url: `${url}/job/701`,
            },
            { id: 702, name: 'browser', status: 'in_progress', conclusion: null },
          ],
        })
      throw new Error(`Unexpected GitHub call: ${args.join(' ')}`)
    })
    // Explicit jobId while run is still in progress
    const byJob = await agentPipeline(
      s,
      { taskId: task.id, parentRunId: 'turn', runId: '99', action: 'failed-logs', jobId: '701' },
      true,
    )
    expect(byJob).toMatchObject({
      id: '99',
      inProgress: true,
      source: 'job-api',
      log: expect.stringContaining('assertion failed on line 42'),
    })
    // Without jobId: auto-discovers failed completed jobs while sibling jobs run
    const byRun = await agentPipeline(
      s,
      { taskId: task.id, parentRunId: 'turn', runId: '99', action: 'failed-logs' },
      true,
    )
    expect(byRun).toMatchObject({
      id: '99',
      inProgress: true,
      source: 'job-api',
      log: expect.stringContaining('Failed job: check'),
      failedJobs: [{ id: '701', name: 'check', conclusion: 'failure', url: `${url}/job/701` }],
      runningJobs: [{ id: '702', name: 'browser', status: 'in_progress' }],
    })
    // maxBuffer exceeded recovers partial tail instead of throwing
    mode = 'max-buffer'
    const recovered = await agentPipeline(
      s,
      { taskId: task.id, parentRunId: 'turn', runId: '99', action: 'failed-logs' },
      true,
    )
    expect(recovered).toMatchObject({
      id: '99',
      truncated: true,
      maxBufferTruncated: true,
      log: expect.stringContaining('FAIL src/app.test.ts'),
    })
  } finally {
    await runtime.close()
    await f.cleanup()
  }
})

it('requires approval for a bounded runner retry and never expands it to a whole run', async () => {
  const f = await fixture()
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'agent-pipeline-test-token-at-least-32-characters',
    port: 0,
  })
  try {
    const s = runtime.services
    s.store.update(() => f.workspace)
    const task = s.tasks.create({
      title: 'Package',
      agentId: 'agent',
      repositoryId: 'repo',
      objective: '',
    })
    vi.spyOn(s.tasks, 'assertToolScope').mockImplementation(() => {})
    vi.spyOn(s.pulls, 'sourceContext').mockResolvedValue({
      host: 'github.com',
      provider: 'github',
      repository: 'team/project',
      readerIdentity: 'reader',
      destination: 'destination',
      validate: () => {},
    })
    let attempt = 1
    let reason = 'The job was not picked up by a hosted runner after 15 minutes'
    const posts: string[] = []
    vi.spyOn(s.git, 'githubAccount').mockImplementation(async (args) => {
      const api = 'repos/team/project'
      const path = args.find((arg) => arg.startsWith(api))
      if (!path) throw Error('Missing API path')
      if (args.includes('POST')) {
        posts.push(path)
        return ''
      }
      if (path === api + '/actions/runs/31')
        return JSON.stringify({
          id: 31,
          html_url: 'https://github.com/team/project/actions/runs/31',
          head_sha: 'a'.repeat(40),
          status: 'completed',
          conclusion: 'failure',
          run_attempt: attempt,
        })
      if (path === api + '/actions/runs/31/attempts/' + attempt + '/jobs?per_page=100&page=1')
        return JSON.stringify({
          jobs: [
            {
              id: attempt + 10,
              name: 'mac',
              status: 'completed',
              conclusion: 'cancelled',
              steps: [],
              labels: ['xcode-27'],
              check_run_url: 'https://api.github.com/repos/team/project/check-runs/76',
            },
          ],
        })
      if (path === api + '/check-runs/76/annotations?per_page=100')
        return JSON.stringify([{ message: reason, annotation_level: 'failure' }])
      throw new Error('Unexpected GitHub path ' + path)
    })
    const common = { taskId: task.id, parentRunId: 'run', runId: '31', action: 'retry-failed' }
    const retry = () =>
      agentPipeline(s, { ...common, jobId: String(10 + attempt), retryLimit: 2 }, false)
    const first = retry()
    await vi.waitFor(() => expect(s.approvals.list()).toHaveLength(1))
    const approval = s.approvals.list()[0]!
    expect(approval.detail).toContain('publish and distribute')
    expect(approval.detail).toContain('"maximumRetries": 2')
    expect(posts).toEqual([])
    s.approvals.decide(approval.id, 'approve')
    await expect(first).resolves.toMatchObject({ remaining: 1 })
    await expect(retry()).rejects.toThrow('mismatched')
    attempt++
    await expect(agentPipeline(s, common, false)).rejects.toThrow('cannot be broadened')
    reason = 'Cancelled by the user'
    await expect(retry()).rejects.toThrow('runner capacity')
    reason = 'GitHub could not assign a runner'
    await expect(retry()).resolves.toMatchObject({ remaining: 0 })
    attempt++
    await expect(retry()).rejects.toThrow('exhausted')
    expect(s.approvals.list()).toEqual([])
    expect(posts).toEqual([
      'repos/team/project/actions/jobs/11/rerun',
      'repos/team/project/actions/jobs/12/rerun',
    ])
  } finally {
    await runtime.close()
    await f.cleanup()
  }
})
