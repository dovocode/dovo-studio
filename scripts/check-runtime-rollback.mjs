import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mobileSmokeRuntime } from './ci/mobile-smoke-runtime.mjs'
import { raceComparisonFixture } from './ci/race-comparison-fixture.mjs'
import { fixture } from '../packages/runtime/dist/testing/fixture.js'

const root = resolve(import.meta.dirname, '..')
const previousRoot = process.argv[2]
if (!previousRoot) throw new Error('Pass the previous runtime checkout path')

async function client(checkout) {
  const directory = resolve(checkout, 'packages/protocol')
  const { Effect } = createRequire(join(directory, 'package.json'))('effect')
  const protocol = await import(pathToFileURL(join(directory, 'dist/index.js')).href)
  return (connection, previous) =>
    Effect.runPromise(
      protocol.loadRuntimeOverviewEffect(
        protocol.runtimeProfile(connection),
        previous,
        undefined,
        true,
        false,
        { loadPulls: false },
      ),
    )
}

const previous = await mobileSmokeRuntime(root, previousRoot)
const current = await mobileSmokeRuntime(root)
const readPrevious = await client(previousRoot)
const readCurrent = await client(root)
const { AUTOMATION_STARTER_EXAMPLES, SCRATCH_PROJECT_ID, defaultTaskHarness, starterAutomation } =
  await import('../packages/protocol/dist/index.js')
const repo = await fixture()
const directory = await mkdtemp(join(tmpdir(), 'dovo-rollback-'))
const token = randomBytes(32).toString('hex')
const id = randomUUID()
const message = { id, messageId: randomUUID(), text: 'shared', queueOnly: true }

const reviewPath = '/api/tasks/checkpoint-review'
const note = 'Preserve the offline draft.'
const olderEdit = 'Edited on the previous runtime'

async function seed(services, post) {
  const { store } = services
  const { tasks } = await raceComparisonFixture(services, repo.directory, 'repo', '')
  const starter = AUTOMATION_STARTER_EXAMPLES.find((item) => item.id === 'overnight-investigation')
  const job = starterAutomation(repo.workspace, {
    id: randomUUID(),
    name: starter.name,
    repositoryId: 'repo',
    starter,
  })
  store.update((workspace) => ({
    ...workspace,
    repositories: [...workspace.repositories, ...repo.workspace.repositories],
    automations: [job],
    tasks: [
      ...tasks,
      {
        id,
        repositoryId: SCRATCH_PROJECT_ID,
        agentId: '',
        harness: defaultTaskHarness('codex'),
        execution: 'main',
        title: 'Before',
        status: 'draft',
        createdAt: new Date().toISOString(),
        messages: [],
        files: [],
        draft: message.text,
        example: false,
      },
    ],
  }))
  const draft = await post('/api/tasks/draft-sync', { id })
  assert.equal(draft.text, message.text)
  await post('/api/tasks/message', { ...message, draftSyncVersion: draft.version })
  const blank = await post('/api/tasks/draft-sync', { id })
  assert.equal(blank.text, '')
  await post('/api/tasks/draft-sync', { id, write: { version: blank.version, text: 'next draft' } })
  services.preferences.save({ enableArtifacts: true })
  services.memory.configure({ scope: 'project', repositoryId: 'repo', enabled: true })
  const turn = tasks[0].turns[0]
  const selected = { taskId: tasks[0].id, turnId: turn.id, revision: turn.checkpoint.after }
  const { correction } = await post(reviewPath, { ...selected, action: 'remember', note })
  assert.equal(correction.content, note)
  const request = { ...selected, action: 'draft', purpose: 'incident', note }
  const { taskId } = await post(reviewPath, request)
  return { selected, correction, request, taskId, jobId: job.id }
}

async function check(stage, server, read, previousTitle, saved) {
  const runtime = await server.startRuntime({
    databasePath: join(directory, 'runtime.sqlite'),
    ownerToken: token,
    port: 0,
    host: '127.0.0.1',
  })
  try {
    const { store } = runtime.services
    const connection = { address: 'http://127.0.0.1:' + runtime.port, token }
    const post = async (path, body) => {
      const response = await fetch(connection.address + path, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      assert.equal(response.status, 200, path)
      return response.json()
    }
    if (previousTitle !== undefined) {
      assert.equal(store.taskSummary(id).title, previousTitle)
      await post('/api/tasks/message', message)
    }
    const review = saved ?? (await seed(runtime.services, post))
    const job = store.get().automations.find((item) => item.id === review.jobId)
    assert.equal(job.enabled, false)
    assert.equal(job.nodes[1].data.execution, 'worktree')
    assert.equal(job.nodes[2].data.kind, 'review')
    assert.equal(store.task(review.taskId).forkedFrom.snapshot, review.selected.revision)
    if (stage === 'rollback')
      store.updateTask(review.taskId, (task) => ({ ...task, draft: olderEdit }))
    if (stage === 'upgrade') {
      const report = await post(reviewPath, { ...review.selected, action: 'inspect' })
      assert.deepEqual(report.correction, review.correction)
      const preview = await post(reviewPath, { ...review.selected, action: 'preview' })
      assert.match(preview.content, /Try it/)
      const count = store.get().tasks.length
      assert.equal((await post(reviewPath, review.request)).taskId, review.taskId)
      assert.equal(store.task(review.taskId).draft, olderEdit)
      assert.equal(store.get().tasks.length, count)
    }

    const task = store.taskSummary(id)
    assert.deepEqual(
      task.queue.map((entry) => entry.id),
      [message.messageId],
    )
    assert.equal(task.draft, 'next draft')
    const before = await read(connection)
    const title = (view) => view.snapshot.workspace.tasks.find((t) => t.id === id)?.title
    assert.equal(title(before), task.title)
    store.updateTask(id, (t) => ({ ...t, title: stage }))
    assert.equal(title(await read(connection, before)), stage)
    console.log(stage, 'passed queue, draft, overview, automation and checkpoint checks')
    return review
  } finally {
    await runtime.close()
  }
}

try {
  const review = await check('initial', current, readPrevious)
  await check('rollback', previous, readCurrent, 'initial', review)
  await check('upgrade', current, readPrevious, 'rollback', review)
} finally {
  await repo.cleanup()
  await rm(directory, { recursive: true, force: true })
}
