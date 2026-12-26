import * as jiraContext from '../forges/providers/jira-context.js'
import { beforeEach, afterEach, expect, it, vi } from 'vite-plus/test'
import {
  decode,
  commandsSchema,
  forgeIssuePageSchema,
  forgeSourceIdentitySchema,
} from '@dovo/protocol'
import { openDatabase } from '../../storage/database'
import { WorkspaceStore } from '../../storage/workspace'
import { JiraWork } from '../forges/providers/jira'
import { ForgeWork } from './forge-work'
import { GitService } from '../git/git'
import { deferred } from '../../testing/integration'
import { ForgeConnections } from '../forges/integration/forge-connections'
import { ForgePullRequests } from '../forges/integration/forge-pulls'
import type { runForgeCli } from '../forges/integration/forge-cli'
beforeEach(() =>
  vi.spyOn(jiraContext, 'captureJiraContext').mockResolvedValue({
    env: { ACLI_CONFIG_DIR: '/fixture/pinned-jira' },
    accountId: (_site, email) => email.toLowerCase(),
    close: async () => {},
  }),
)
const cleanup: Array<() => void> = []
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose()
  vi.restoreAllMocks()
})
function setup() {
  const db = openDatabase(':memory:')
  cleanup.push(() => db.close())
  const store = new WorkspaceStore(db)
  const source = {
    id: 'jira',
    site: 'https://first.atlassian.net',
    project: 'TEAM',
    name: 'First site',
  }
  store.update((w) => ({ ...w, jiraSources: [source] }))
  const git = new GitService()
  const connections = new ForgeConnections(db)
  let site = 'first.atlassian.net'
  let email = 'first@example.com'
  let interrupt = false
  const run = vi.fn<typeof runForgeCli>().mockImplementation(async (_cmd, args) => {
    if (args.includes('auth'))
      return `Authenticated\nSite: ${site}\nEmail: ${email}\nAuthentication Type: oauth`
    if (args.includes('project'))
      return JSON.stringify({
        key: 'TEAM',
        self: 'https://api.atlassian.com/project/1',
        issueTypes: [],
      })
    if (args.includes('search')) {
      if (interrupt) email = 'second@example.com'
      return JSON.stringify([
        {
          id: '1',
          key: 'TEAM-1',
          self: 'https://api.atlassian.com/issue/1',
          fields: {
            summary: 'Private work',
            description: '',
            status: { name: 'Open' },
            issuetype: { name: 'Task' },
            updated: 'same-revision',
          },
        },
      ])
    }
    throw new Error('Unexpected provider write')
  })
  const work = new ForgeWork(
    db,
    store,
    git,
    connections,
    new ForgePullRequests(git, connections, store),
    () => decode(commandsSchema, {}),
    run,
  )
  return {
    db,
    store,
    work,
    run,
    setSite: (value: string) => {
      site = value
    },
    setEmail: (value: string) => {
      email = value
    },
    interrupt: () => {
      interrupt = true
    },
  }
}
it('does not reuse warmed Jira account/site verification to authorize mutations', async () => {
  const f = setup()
  const before = decode(forgeSourceIdentitySchema, await f.work.sourceIdentityJira('jira'))
  await f.work.requestJira('jira', 'issues/list', {})
  f.setEmail('second@example.com')
  await expect(
    f.work.requestJira('jira', 'issues/create', {
      title: 'Keep draft',
      body: '',
      expectedDestination: before.destination,
    }),
  ).rejects.toThrow('destination or account changed')
  f.setSite('second.atlassian.net')
  await expect(
    f.work.requestJira('jira', 'issues/create', { title: 'Keep draft', body: '' }),
  ).rejects.toThrow('another Jira site')
  expect(
    f.run.mock.calls.some(([, args]) =>
      ['create', 'edit', 'switch', 'transition'].some((command) => args.includes(command)),
    ),
  ).toBe(false)
})
it('excludes cosmetic Jira names and auth-status decoration from stable destination identity', async () => {
  const f = setup()
  const first = await f.work.sourceIdentityJira('jira')
  f.store.update((w) => ({
    ...w,
    jiraSources: w.jiraSources?.map((source) => ({ ...source, name: 'Renamed' })),
  }))
  const second = await f.work.sourceIdentityJira('jira')
  expect(second).toEqual(first)
  expect(JSON.stringify(second)).not.toContain('first@example.com')
  f.setEmail('FIRST@EXAMPLE.COM')
  expect(await f.work.sourceIdentityJira('jira')).toEqual(first)
  f.setEmail('second@example.com')
  expect((await f.work.sourceIdentityJira('jira')).readerIdentity).not.toBe(first.readerIdentity)
})
it('rejects an interrupted account read before private results can enter the Jira cache', async () => {
  const f = setup()
  f.interrupt()
  await expect(f.work.requestJira('jira', 'issues/list', {})).rejects.toThrow(
    'site or account changed',
  )
  expect(f.db.prepare('SELECT count(*) AS count FROM forge_work_cache').get()).toEqual({ count: 0 })
})
it('rejects a discovered reader after an account switch before loading private issue data', async () => {
  const f = setup()
  const first = await f.work.sourceIdentityJira('jira')
  f.setEmail('second@example.com')
  await expect(
    f.work.requestJira('jira', 'issues/list', { expectedReaderIdentity: first.readerIdentity }),
  ).rejects.toThrow('reader account changed')
  expect(f.run.mock.calls.some(([, args]) => args.includes('search'))).toBe(false)
})
it('awaits the verified Jira account ID and distinguishes two accounts at the same site and email', async () => {
  const f = setup()
  let accountId = 'account-one'
  vi.spyOn(jiraContext, 'captureJiraContext').mockImplementation(async () => ({
    env: { ACLI_CONFIG_DIR: '/fixture/pinned-jira' },
    accountId: async () => accountId,
    close: async () => {},
  }))
  const first = await f.work.sourceIdentityJira('jira')
  accountId = 'account-two'
  const second = await f.work.sourceIdentityJira('jira')
  expect(second.readerIdentity).not.toBe(first.readerIdentity)
  expect(second.destination).not.toBe(first.destination)
  await expect(
    f.work.requestJira('jira', 'issues/create', {
      title: 'Keep draft',
      body: '',
      expectedDestination: first.destination,
    }),
  ).rejects.toThrow('destination or account changed')
  expect(f.run.mock.calls.some(([, args]) => args.includes('create'))).toBe(false)
})

it('caches Jira overview and discussion separately and rejects earlier-revision discussion', async () => {
  const f = setup()
  let revision = 'v1'
  const load = vi
    .spyOn(JiraWork.prototype, 'issue')
    .mockImplementation(async (id, _cursor, section) => ({
      issue: {
        id,
        title: 'Work',
        body: 'Description',
        state: 'Open',
        type: 'Task',
        url: 'https://first.atlassian.net/browse/TEAM-1',
        author: '',
        assignees: [],
        labels: [],
        updatedAt: revision,
        revision,
        bodyFormat: 'markdown',
      },
      comments:
        section === 'discussion'
          ? [{ id: '1', body: revision, author: 'Dominic', createdAt: '', bodyFormat: 'markdown' }]
          : [],
    }))
  for (const section of ['overview', 'discussion']) {
    await f.work.requestJira('jira', 'issues/detail', { id: 'TEAM-1', section })
    await f.work.requestJira('jira', 'issues/detail', { id: 'TEAM-1', section })
  }
  expect(load).toHaveBeenCalledTimes(2)
  revision = 'v2'
  await expect(
    f.work.requestJira('jira', 'issues/detail', { id: 'TEAM-1', section: 'discussion', revision }),
  ).resolves.toMatchObject({ issue: { revision }, comments: [{ body: revision }] })
  expect(load).toHaveBeenCalledTimes(3)
  f.setEmail('second@example.com')
  await f.work.requestJira('jira', 'issues/detail', {
    id: 'TEAM-1',
    section: 'discussion',
    revision,
  })
  expect(load).toHaveBeenCalledTimes(4)
})
it.each([
  ['issues/detail', 'jobs'],
  ['pipelines/detail', 'discussion'],
  ['issues/list', 'overview'],
])('rejects invalid %s section %s before provider reads', async (operation, section) => {
  const f = setup()
  await expect(f.work.requestJira('jira', operation, { id: 'TEAM-1', section })).rejects.toThrow(
    'not supported',
  )
  expect(f.run.mock.calls.some(([, args]) => args.includes('workitem'))).toBe(false)
})

it('caches board/sprint discovery by account and board, with explicit refresh', async () => {
  const f = setup()
  const boards = vi.spyOn(JiraWork.prototype, 'boards').mockResolvedValue({
    boards: [{ id: '104', name: 'Delivery', type: 'scrum' }],
    truncated: false,
  })
  const sprints = vi.spyOn(JiraWork.prototype, 'sprints').mockImplementation(async (board) => ({
    board,
    sprints: [{ id: '176', name: 'Sprint 2', state: 'active' }],
    truncated: false,
  }))
  await f.work.requestJira('jira', 'jira/boards', {})
  await f.work.requestJira('jira', 'jira/boards', {})
  expect(boards).toHaveBeenCalledTimes(1)
  await f.work.requestJira('jira', 'jira/sprints', { id: '104' })
  await f.work.requestJira('jira', 'jira/sprints', { id: '104' })
  expect(sprints).toHaveBeenCalledTimes(1)
  await f.work.requestJira('jira', 'jira/sprints', { id: '105' })
  await f.work.requestJira('jira', 'jira/sprints', { id: '104', state: 'closed' })
  expect(sprints).toHaveBeenCalledTimes(3)
  await f.work.requestJira('jira', 'jira/boards', { refresh: true })
  expect(boards).toHaveBeenCalledTimes(2)
  f.setEmail('another@example.com')
  await f.work.requestJira('jira', 'jira/boards', {})
  expect(boards).toHaveBeenCalledTimes(3)
})

it('shares Jira data reads with the verified account while keeping account probes local', async () => {
  const f = setup()
  const read = vi
    .fn<NonNullable<ForgeWork['retrieval']>['read']>()
    .mockImplementation(async (_request, load) => load())
  f.work.retrieval = { active: () => true, read, invalidate: async () => {} }
  await f.work.requestJira('jira', 'issues/list', {})
  expect(read).toHaveBeenCalledWith(
    expect.objectContaining({
      provider: 'jira',
      instance: 'https://first.atlassian.net',
      project: 'TEAM',
      reader: expect.stringMatching(/^[a-f0-9]{64}$/),
      args: expect.arrayContaining(['workitem', 'search']),
    }),
    expect.any(Function),
  )
  expect(read.mock.calls.some(([request]) => request.args.includes('auth'))).toBe(false)
  expect(read.mock.calls.some(([request]) => request.args.includes('project'))).toBe(false)
})

it('reuses verified project metadata across pure reads without skipping fresh verification on mutations', async () => {
  const f = setup()
  await f.work.requestJira('jira', 'issues/list', {})
  await f.work.requestJira('jira', 'issues/list', {})
  await f.work.requestJira('jira', 'options', {})
  const projectViewsAfterReads = f.run.mock.calls.filter(([, args]) =>
    args.includes('project'),
  ).length
  expect(projectViewsAfterReads).toBe(1)
  // Refresh bypasses cached project metadata.
  await f.work.requestJira('jira', 'options', { refresh: true })
  const projectViewsAfterRefresh = f.run.mock.calls.filter(([, args]) =>
    args.includes('project'),
  ).length
  expect(projectViewsAfterRefresh).toBe(2)
})

it('loads a full later page when it joins a smaller refresh already in flight', async () => {
  const f = setup()
  const smallLoad = deferred<void>()
  const limits: number[] = []
  const rows = Array.from({ length: 130 }, (_, index) => ({
    id: String(index + 1),
    key: `TEAM-${index + 1}`,
    self: `https://api.atlassian.com/issue/${index + 1}`,
    fields: {
      summary: `Work ${index + 1}`,
      description: '',
      status: { name: 'Open' },
      issuetype: { name: 'Task' },
      updated: 'same-revision',
    },
  }))
  const run = f.run.getMockImplementation()!
  f.run.mockImplementation(async (...call) => {
    const args = call[1]
    if (!args.includes('search')) return run(...call)
    const limit = Number(args[args.indexOf('--limit') + 1])
    limits.push(limit)
    if (limits.length === 1) await smallLoad.promise
    return JSON.stringify(rows.slice(0, limit))
  })
  const page = (cursor?: string) =>
    f.work.requestJira('jira', 'issues/list', { state: 'open', ...(cursor ? { cursor } : {}) })
  const first = page()
  await vi.waitFor(() => expect(limits).toEqual([61]))
  const later = page('60')
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(limits).toEqual([61])
  smallLoad.resolve()
  expect(await first).toMatchObject({ next: '30' })
  const result = decode(forgeIssuePageSchema, await later)
  expect(result.items).toHaveLength(30)
  expect(result.next).toBe('90')
  expect(limits).toEqual([61, 91])
})
