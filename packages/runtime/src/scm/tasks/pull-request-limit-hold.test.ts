import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import type { PullDetail } from '@dovo/protocol'
import { ProviderFailure } from '../../agents/execution/provider-failure.js'
import type { AgentAdapter } from '../../agents/execution/types.js'
import { taskWaiting } from '../../http/endpoints/task-waiting.js'
import { startRuntime } from '../../index.js'
import { fixture } from '../../testing/fixture.js'
import { runtimeIntegration, waitForRuntime } from '../../testing/integration.js'

vi.setConfig(runtimeIntegration)
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const url = 'https://github.com/team/project/pull/7'
const hour = 60 * 60_000
const comment = (id: string) => ({
  id,
  kind: 'comment' as const,
  author: 'reviewer',
  body: `Feedback ${id}`,
  date: '2026-12-28T12:00:00Z',
  url: `${url}#${id}`,
})
const failing = (name: string) => ({ id: name, name, status: 'failure' })
const detail = (
  head: string,
  comments: PullDetail['comments'] = [],
  checks: PullDetail['checks'] = [],
): PullDetail => ({
  pull: {
    number: 7,
    title: 'Fix',
    url,
    state: 'open',
    draft: false,
    author: 'author',
    updatedAt: '2026-12-28T10:00:00Z',
    head: 'fix',
    base: 'main',
    labels: [],
    repositoryUrl: 'https://github.com/team/project',
    headSha: head.repeat(40),
    baseSha: 'b'.repeat(40),
    body: '',
    additions: 1,
    deletions: 1,
    changedFiles: 1,
    mergeable: true,
    reviewers: [],
    assignees: [],
  },
  comments,
  checks,
  files: [],
  warnings: [],
})

/** One runtime with a thread per agent. The provider refuses `main` until its reset. */
async function setup() {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const options = {
    databasePath: join(f.directory, '.git', 'runtime.sqlite'),
    ownerToken: 'pr-limit-hold-owner-token-at-least-32-characters',
    port: 0,
  }
  let runtime = await startRuntime(options)
  cleanups.push(() => runtime.close())
  let now = Date.now()
  const reset = now + 2 * hour
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  const prompts: { agentId: string; prompt: string }[] = []
  const read = vi.fn<(path: string, number: number) => Promise<PullDetail>>()
  const mock = () => {
    const s = runtime.services
    vi.spyOn(s.pulls, 'watchSource').mockImplementation(async (_url, id) => ({
      repositoryId: id ?? 'repo',
    }))
    vi.spyOn(s.pullCache, 'feedback').mockImplementation(read)
    vi.spyOn(s.agents, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (input) => {
        if (input.agent.id === 'agent' && now < reset)
          throw new ProviderFailure('quota', new Error('Usage limit reached'), reset)
        prompts.push({ agentId: input.agent.id, prompt: input.prompt })
        input.onText('Handled')
      },
    })
  }
  read.mockResolvedValue(detail('a'))
  runtime.services.store.update(() => ({
    ...f.workspace,
    agents: [
      ...f.workspace.agents,
      ...f.workspace.agents.map((agent) => ({
        ...agent,
        id: 'other',
        env: { ACCOUNT_PROFILE: 'other' },
      })),
    ],
  }))
  runtime.services.preferences.save({ enablePullRequestWatching: true })
  mock()
  const create = (agentId: string, objective = '') =>
    runtime.services.tasks.create({ title: 'Fix', agentId, repositoryId: 'repo', objective })
  const parent = create('agent')
  const limitReached = async () => {
    const refused = create('agent', 'Work')
    await expect((await runtime.services.tasks.start(refused.id)).done).rejects.toThrow(
      'Usage limit reached',
    )
  }
  return {
    get s() {
      return runtime.services
    },
    parent,
    create,
    limitReached,
    prompts,
    read,
    reset,
    advance: (time: number) => {
      now = time
    },
    watch: (taskId: string) =>
      runtime.services.pullRequestWatch.command({ taskId, action: 'watch', url }),
    tick: () => runtime.services.pullRequestWatch.tick(),
    restart: async () => {
      await runtime.close()
      runtime = await startRuntime(options)
      mock()
    },
  }
}

it('holds three events during a usage limit and delivers one current update after the reset', async () => {
  const f = await setup()
  await f.watch(f.parent.id)
  await f.limitReached()
  // A check fails, a review arrives, then a new commit fixes the check and draws another comment.
  f.read.mockResolvedValue(detail('a', [], [failing('lint')]))
  await f.tick()
  f.read.mockResolvedValue(detail('a', [comment('first')], [failing('lint')]))
  await f.tick()
  f.read.mockResolvedValue(detail('c', [comment('first'), comment('second')]))
  await f.tick()
  expect(f.prompts).toEqual([])
  const [held] = (await taskWaiting(f.s, { taskId: f.parent.id })).dependencies
  expect(held).toMatchObject({
    heldUntil: new Date(f.reset).toISOString(),
    status: 'Follow-ups held until the provider usage limit resets',
  })

  await f.restart()
  await f.tick()
  expect(f.prompts).toEqual([])
  f.advance(f.reset)
  await f.tick()
  await waitForRuntime(() => expect(f.prompts.length).toBeGreaterThan(0))
  await f.tick()
  const updates = f.prompts.filter(({ prompt }) => prompt.includes('Dovo PR feedback for'))
  expect(updates).toHaveLength(1)
  expect(updates[0]!.prompt).toContain(`Head: ${'c'.repeat(40)}`)
  expect(updates[0]!.prompt).toContain('Feedback first')
  expect(updates[0]!.prompt).toContain('Feedback second')
  expect(updates[0]!.prompt).not.toContain('Failed check: lint')
  const [released] = (await taskWaiting(f.s, { taskId: f.parent.id })).dependencies
  expect(released?.heldUntil).toBeUndefined()
})

it('delivers nothing when the watch stops before the reset', async () => {
  const f = await setup()
  await f.watch(f.parent.id)
  await f.limitReached()
  f.read.mockResolvedValue(detail('a', [comment('held')]))
  await f.tick()
  await f.s.pullRequestWatch.command({ taskId: f.parent.id, action: 'stop' })
  f.advance(f.reset)
  await f.tick()
  expect(f.prompts).toEqual([])
  expect(f.s.store.get().tasks.some((task) => task.delegation)).toBe(false)
})

it('keeps delivering to a thread that uses a different account', async () => {
  const f = await setup()
  const other = f.create('other')
  await f.watch(f.parent.id)
  await f.watch(other.id)
  await f.limitReached()
  f.read.mockResolvedValue(detail('a', [comment('news')]))
  await f.tick()
  await waitForRuntime(() =>
    expect(f.prompts.some(({ prompt }) => prompt.includes('Feedback news'))).toBe(true),
  )
  expect(f.prompts.every(({ agentId }) => agentId === 'other')).toBe(true)
  // The held thread moves to the other account and gets the same news without waiting.
  f.s.store.updateTask(f.parent.id, (task) => ({ ...task, agentId: 'other' }))
  await f.tick()
  await waitForRuntime(() =>
    expect(
      f.s.store.get().tasks.filter((task) => task.delegation?.parentTaskId === f.parent.id),
    ).toHaveLength(1),
  )
})

it('repeats a follow-up that the limit itself stopped, once', async () => {
  const f = await setup()
  await f.watch(f.parent.id)
  f.read.mockResolvedValue(detail('a', [comment('first')]))
  await f.tick()
  const children = () =>
    f.s.store.get().tasks.filter((task) => task.delegation?.parentTaskId === f.parent.id)
  await waitForRuntime(() => {
    expect(children()[0]?.history.latestTurn?.quotaRetryAt).toBeDefined()
    // The failed result also wakes the parent, which the same limit refuses.
    expect(f.s.store.taskSummary(f.parent.id).status).toBe('failed')
  })
  await f.tick()
  expect(children()).toHaveLength(1)
  f.advance(f.reset)
  await f.tick()
  await waitForRuntime(() =>
    expect(f.prompts.some(({ prompt }) => prompt.includes('Dovo PR feedback for'))).toBe(true),
  )
  expect(f.prompts.find(({ prompt }) => prompt.includes('Dovo PR feedback for'))!.prompt).toContain(
    'stopped at the provider usage limit before it finished',
  )
  await waitForRuntime(() => expect(children().at(-1)?.status).toBe('review'))
  await f.tick()
  expect(children()).toHaveLength(2)
})
