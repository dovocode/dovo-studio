import { expect, it } from 'vite-plus/test'
import { randomUUID } from 'node:crypto'
import {
  decode,
  taskSchema,
  taskEvidenceSchema,
  createRuntimeClient,
  responses,
} from '@dovo/protocol'
import { startRuntime } from '../index.js'

it('shows all failed checks and lets paired users acknowledge uncertain writes without replay', async () => {
  const token = randomUUID()
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  try {
    const s = runtime.services
    const address = 'http://127.0.0.1:' + runtime.port
    const client = createRuntimeClient({ address, token })
    const taskId = 'worker'
    s.store.update((w) => ({
      ...w,
      tasks: [
        decode(taskSchema, {
          id: taskId,
          repositoryId: '',
          agentId: '',
          status: 'review',
          title: 'Worker',
          createdAt: '',
          messages: [],
          files: [],
          draft: '',
          example: false,
        }),
      ],
    }))
    for (let i = 0; i < 35; i++)
      s.revisionChecks.record(taskId, {
        revision: 'tree',
        command: 'test ' + i,
        status: 'failed',
        verifiedAt: new Date().toISOString(),
      })
    const actionId = randomUUID()
    s.mcpActionReceipts.recordPending({ actionId, taskId, server: 'issues', tool: 'create' })
    s.mcpActionReceipts.reconcilePendingOnStartup()
    const evidence = () =>
      client.request('/api/tasks/evidence?taskId=worker', undefined, taskEvidenceSchema, {
        method: 'GET',
      })
    const review = (reviewed: boolean, id: string = actionId) =>
      client.request('/api/tasks/receipt-review', { taskId, actionId: id, reviewed }, responses.ok)
    expect((await evidence()).checks).toHaveLength(35)
    s.store.updateTaskHistory(taskId, (t) => ({
      ...t,
      turns: [
        {
          id: 'one',
          agentId: 'agent',
          assistantId: 'msg',
          model: 'test',
          provider: 'codex',
          status: 'completed',
          startedAt: '',
          checkpoint: { before: 'base', after: 'tree', files: [], omitted: [] },
        },
      ],
    }))
    const record = (revision: string, exitCode: number) =>
      fetch(address + '/api/tasks/revision-checks', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({
          taskId,
          command: 'pnpm test',
          status: 'passed',
          revision,
          exitCode,
        }),
      })
    expect((await record('tree', 1)).status).toBe(400)
    expect(await (await record('old', 0)).json()).toMatchObject({
      proofSummary: { status: 'failed', revision: 'tree', checksFailed: 35 },
    })
    const compact = await client.request(
      '/api/tasks/evidence?taskId=worker&revision=tree',
      undefined,
      taskEvidenceSchema,
      { method: 'GET' },
    )
    expect(compact.checks).toHaveLength(35)
    expect(compact.receipts).toHaveLength(0)
    expect((await evidence()).checks).toHaveLength(36)
    await expect(review(true, 'other')).rejects.toThrow(/awaiting review/)
    await review(true)
    await review(true)
    expect((await evidence()).reviewed).toEqual([actionId])
    await review(false)
    expect((await evidence()).reviewed).toEqual([])
    expect(s.mcpActionReceipts.get(actionId)?.status).toBe('outcome_unknown')
    const page = (limit: number) =>
      client.request(
        '/api/tasks/evidence?taskId=worker&proofRevision=tree&limit=' + limit,
        undefined,
        taskEvidenceSchema,
        { method: 'GET' },
      )
    const newer = randomUUID()
    s.mcpActionReceipts.recordPending({ actionId: newer, taskId, server: 'tracker', tool: 'edit' })
    s.mcpActionReceipts.complete(newer)
    const recent = await page(1)
    expect(recent.checks).toMatchObject([{ revision: 'old', status: 'passed' }])
    expect(recent.receipts).toMatchObject([{ actionId: newer }])
    expect(recent).toMatchObject({ hasMore: true, unresolved: 1 })
    expect(recent.proofChecks?.filter((row) => row.status === 'failed')).toHaveLength(35)
    await review(true)
    expect(await page(1)).toMatchObject({ unresolved: 0, reviewed: [] })
    expect(await page(50)).toMatchObject({ hasMore: false, reviewed: [actionId] })
    expect((await fetch(address + '/api/tasks/evidence?taskId=worker')).status).toBe(401)
  } finally {
    await runtime.close()
  }
})
