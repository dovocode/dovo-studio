import { afterEach, expect, it } from 'vite-plus/test'
import { randomUUID } from 'node:crypto'
import {
  artifactCommentDeleteResponseSchema,
  artifactCommentsListResponseSchema,
  artifactCommentThreadResponseSchema,
  decode,
} from '@dovo/protocol'
import { startRuntime } from '../index.js'

const runtimes: Array<Awaited<ReturnType<typeof startRuntime>>> = []
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((runtime) => runtime.close()))
})

async function fixture() {
  const token = 'owner-artifact-comments-token-at-least-thirty-two-chars'
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: token,
    port: 0,
  })
  runtimes.push(runtime)
  runtime.services.preferences.save({ enableArtifacts: true })
  const taskId = randomUUID()
  const now = '2026-01-01T00:00:00.000Z'
  runtime.services.store.update((workspace) => ({
    ...workspace,
    tasks: [
      ...workspace.tasks,
      {
        id: taskId,
        repositoryId: workspace.repositories[0]?.id ?? 'repo',
        agentId: '',
        title: 'Artifact review thread',
        status: 'draft' as const,
        createdAt: now,
        messages: [],
        files: [],
        draft: '',
        example: false,
      },
    ],
  }))
  const post = async (endpoint: string, body: unknown, auth = token) => {
    const response = await fetch(
      `http://127.0.0.1:${runtime.port}/api/artifacts/comments/${endpoint}`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${auth}`,
        },
        body: JSON.stringify(body),
      },
    )
    return { status: response.status, value: await response.json() }
  }
  return { runtime, taskId, token, post }
}

it('creates quote-anchored threads, re-anchors across revisions, orphans deleted passages, and re-anchors when text returns', async () => {
  const f = await fixture()
  const { artifacts } = f.runtime.services

  const v1 = await artifacts.write({
    taskId: f.taskId,
    title: 'Migration Plan',
    format: 'markdown',
    content:
      '# Plan\n\nKeep pairing codes required on every LAN device.\n\n## Rollout\n\nShip in two stages.\n',
  })

  // Create a comment anchored only by exact text; runtime captures surrounding context & section.
  const createdRes = await f.post('create', {
    taskId: f.taskId,
    id: v1.id,
    anchor: { exact: 'Keep pairing codes required on every LAN device.' },
    body: 'Double check VPN routes too.',
  })
  expect(createdRes.status).toBe(200)
  const created = decode(artifactCommentThreadResponseSchema, createdRes.value).thread
  expect(created.status).toBe('open')
  expect(created.createdRevision).toBe(1)
  expect(created.anchor.section).toBe('plan')
  expect(created.anchorState).toMatchObject({
    status: 'anchored',
    rung: 'exact',
    section: 'plan',
  })
  expect(created.comments).toHaveLength(1)
  expect(created.comments[0]?.author.kind).toBe('human')

  // Reject unmatchable quotes cleanly.
  const missingQuote = await f.post('create', {
    taskId: f.taskId,
    id: v1.id,
    anchor: { exact: 'Text that does not exist in this artifact' },
    body: 'Should fail',
  })
  expect(missingQuote.status).toBe(400)

  // Revision 2 reflows whitespace across lines -> rung 2 re-anchors cleanly.
  const v2 = await artifacts.write({
    taskId: f.taskId,
    id: v1.id,
    expectedRevision: 1,
    title: 'Migration Plan',
    format: 'markdown',
    content:
      '# Plan\n\nKeep pairing codes\n  required on every\nLAN device.\n\n## Rollout\n\nShip in two stages.\n',
  })
  const listV2 = decode(
    artifactCommentsListResponseSchema,
    (await f.post('list', { taskId: f.taskId, id: v1.id, revision: v2.revision })).value,
  )
  expect(listV2.openCount).toBe(1)
  expect(listV2.orphanedCount).toBe(0)
  expect(listV2.threads[0]?.anchorState).toMatchObject({
    status: 'anchored',
    rung: 'whitespace',
    matchedText: 'Keep pairing codes\n  required on every\nLAN device.',
  })

  // Revision 3 removes the sentence -> orphaned in v3, still anchored when inspecting v1!
  const v3 = await artifacts.write({
    taskId: f.taskId,
    id: v1.id,
    expectedRevision: 2,
    title: 'Migration Plan',
    format: 'markdown',
    content: '# Plan\n\nUse device tokens everywhere.\n',
  })
  const listV3 = decode(
    artifactCommentsListResponseSchema,
    (await f.post('list', { taskId: f.taskId, id: v1.id, revision: v3.revision })).value,
  )
  expect(listV3.orphanedCount).toBe(1)
  expect(listV3.threads[0]?.anchorState.status).toBe('orphaned')

  const listV1Again = decode(
    artifactCommentsListResponseSchema,
    (await f.post('list', { taskId: f.taskId, id: v1.id, revision: 1 })).value,
  )
  expect(listV1Again.threads[0]?.anchorState.status).toBe('anchored')

  // Revision 4 restores the passage -> automatically re-anchors!
  const v4 = await artifacts.write({
    taskId: f.taskId,
    id: v1.id,
    expectedRevision: 3,
    title: 'Migration Plan',
    format: 'markdown',
    content: '# Plan\n\nKeep pairing codes required on every LAN device.\n',
  })
  const listV4 = decode(
    artifactCommentsListResponseSchema,
    (await f.post('list', { taskId: f.taskId, id: v1.id, revision: v4.revision })).value,
  )
  expect(listV4.orphanedCount).toBe(0)
  expect(listV4.threads[0]?.anchorState.status).toBe('anchored')
})

it('supports replies, resolve citing revision, reopen, delete semantics, and cascade cleanup', async () => {
  const f = await fixture()
  const { artifacts, db } = f.runtime.services

  const v1 = await artifacts.write({
    taskId: f.taskId,
    title: 'Report',
    format: 'html',
    content: '<body><section id="kpis"><p>P95 latency is 320ms.</p></section></body>',
  })
  const created = decode(
    artifactCommentThreadResponseSchema,
    (
      await f.post('create', {
        taskId: f.taskId,
        id: v1.id,
        anchor: { exact: 'P95 latency is 320ms.' },
        body: 'Update after caching fix.',
      })
    ).value,
  ).thread

  const replied = decode(
    artifactCommentThreadResponseSchema,
    (
      await f.post('reply', {
        taskId: f.taskId,
        id: v1.id,
        threadId: created.id,
        body: 'Fixed in revision 2.',
      })
    ).value,
  ).thread
  expect(replied.comments).toHaveLength(2)

  const v2 = await artifacts.write({
    taskId: f.taskId,
    id: v1.id,
    expectedRevision: 1,
    title: 'Report',
    format: 'html',
    content: '<body><section id="kpis"><p>P95 latency is 110ms.</p></section></body>',
  })

  const resolved = decode(
    artifactCommentThreadResponseSchema,
    (
      await f.post('resolve', {
        taskId: f.taskId,
        id: v1.id,
        threadId: created.id,
        resolvedInRevision: v2.revision,
      })
    ).value,
  ).thread
  expect(resolved.status).toBe('resolved')
  expect(resolved.resolvedInRevision).toBe(2)
  expect(resolved.resolvedAt).toBeTruthy()

  // Reopen reverses resolution cleanly.
  const reopened = decode(
    artifactCommentThreadResponseSchema,
    (await f.post('reopen', { taskId: f.taskId, id: v1.id, threadId: created.id })).value,
  ).thread
  expect(reopened.status).toBe('open')
  expect(reopened.resolvedInRevision).toBeUndefined()
  expect(reopened.resolvedAt).toBeUndefined()

  // Deleting a reply removes only that reply.
  const deleteReply = decode(
    artifactCommentDeleteResponseSchema,
    (
      await f.post('delete', {
        taskId: f.taskId,
        id: v1.id,
        threadId: created.id,
        commentId: replied.comments[1]!.id,
      })
    ).value,
  )
  expect(deleteReply.threadDeleted).toBe(false)
  expect(deleteReply.thread?.comments).toHaveLength(1)

  // Deleting the root comment deletes the whole thread.
  const deleteRoot = decode(
    artifactCommentDeleteResponseSchema,
    (
      await f.post('delete', {
        taskId: f.taskId,
        id: v1.id,
        threadId: created.id,
        commentId: replied.comments[0]!.id,
      })
    ).value,
  )
  expect(deleteRoot.threadDeleted).toBe(true)

  // Create one more comment and verify deleting the artifact cleans up SQLite tables.
  await f.post('create', {
    taskId: f.taskId,
    id: v1.id,
    anchor: { exact: 'P95 latency is 110ms.' },
    body: 'Cleanup check',
  })
  artifacts.delete(f.taskId, v1.id, v2.revision)
  expect(
    db.prepare('SELECT COUNT(*) AS c FROM artifact_comment_threads WHERE artifact_id=?').get(v1.id),
  ).toEqual({ c: 0 })
  expect(db.prepare('SELECT COUNT(*) AS c FROM artifact_comments').get()).toEqual({ c: 0 })
  expect(db.prepare('SELECT COUNT(*) AS c FROM artifact_comment_anchors').get()).toEqual({ c: 0 })
})

it('enforces read-only agent permissions and authoritative agent attribution', async () => {
  const f = await fixture()
  const { artifacts, runCredentials, store } = f.runtime.services

  const v1 = await artifacts.write({
    taskId: f.taskId,
    title: 'Spec',
    format: 'markdown',
    content: '# Spec\n\nAll endpoints validate inputs at the boundary.\n',
  })

  const writeRunId = randomUUID()
  store.updateTask(f.taskId, (task) => ({ ...task, status: 'running', activeRunId: writeRunId }))
  const writeController = new AbortController()
  const writeToken = runCredentials.issue(
    {
      permissions: { provider: 'claude', permission: 'full-access' },
      taskId: f.taskId,
      runId: writeRunId,
      readOnly: false,
      artifacts: true,
      deviceHub: false,
      pipelineWatching: false,
      pullRequestWatching: false,
      memoryScopes: [],
    },
    writeController.signal,
  )

  // Agent write run creates a comment; even if it tries to spoof human, server attributes agent.
  const agentCreate = await f.post(
    'create',
    {
      taskId: f.taskId,
      parentRunId: writeRunId,
      id: v1.id,
      anchor: { exact: 'All endpoints validate inputs at the boundary.' },
      body: 'Verified with Effect schemas.',
      author: { kind: 'human', label: 'Spoofed' },
    },
    writeToken,
  )
  expect(agentCreate.status).toBe(200)
  const agentThread = decode(artifactCommentThreadResponseSchema, agentCreate.value).thread
  expect(agentThread.comments[0]?.author.kind).toBe('agent')

  // Agent runs cannot delete comments.
  const agentDelete = await f.post(
    'delete',
    {
      taskId: f.taskId,
      parentRunId: writeRunId,
      id: v1.id,
      threadId: agentThread.id,
      commentId: agentThread.comments[0]!.id,
    },
    writeToken,
  )
  expect(agentDelete.status).toBe(403)
  writeController.abort()

  const readOnlyRunId = randomUUID()
  store.updateTask(f.taskId, (task) => ({ ...task, status: 'running', activeRunId: readOnlyRunId }))
  const roController = new AbortController()
  const readOnlyToken = runCredentials.issue(
    {
      permissions: { provider: 'claude', permission: 'read-only' },
      taskId: f.taskId,
      runId: readOnlyRunId,
      readOnly: true,
      artifacts: true,
      deviceHub: false,
      pipelineWatching: false,
      pullRequestWatching: false,
      memoryScopes: [],
    },
    roController.signal,
  )

  // Read-only agent run can list comments, but cannot create/reply/resolve/reopen.
  const roList = await f.post('list', { taskId: f.taskId, id: v1.id }, readOnlyToken)
  expect(roList.status).toBe(200)

  const roCreate = await f.post(
    'create',
    {
      taskId: f.taskId,
      parentRunId: readOnlyRunId,
      id: v1.id,
      anchor: { exact: 'All endpoints validate inputs at the boundary.' },
      body: 'Blocked in read-only mode',
    },
    readOnlyToken,
  )
  expect(roCreate.status).toBe(403)
  roController.abort()

  // Runtime snapshot advertises artifactCommentsSupported capability flag.
  const snapshotRes = await fetch(`http://127.0.0.1:${f.runtime.port}/api/snapshot`, {
    headers: { authorization: `Bearer ${f.token}` },
  })
  expect(snapshotRes.status).toBe(200)
  const snapshot = (await snapshotRes.json()) as { artifactCommentsSupported?: boolean }
  expect(snapshot.artifactCommentsSupported).toBe(true)
})
