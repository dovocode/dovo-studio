import { expect, it, vi } from 'vite-plus/test'
import { decode, draftSyncStateSchema } from '@dovo/protocol'
import { botTestToken, setupBotRuntime } from '../testing/bots.js'

it('protects another composer, sent drafts and attachment settings across a lost reply and restart', async () => {
  const f = await setupBotRuntime()
  const draftAttachments = [{ id: crypto.randomUUID(), name: 'a.txt', mime: 'text/plain', size: 5 }]
  const task = { ...f.draft(), draft: 'original', draftPlan: true, draftAttachments }
  const { id } = task
  f.runtime.services.store.update((w) => ({ ...w, tasks: [task] }))
  const sync = (write?: { version: string; text: string }) =>
    f.request('/api/tasks/draft-sync', { id, write })
  const read = async () => {
    const response = await sync()
    expect(response.status).toBe(200)
    return decode(draftSyncStateSchema, await response.json())
  }
  const initial = await read()
  expect(initial.text).toBe('original')
  const change = { version: initial.version, text: 'phone' }
  expect((await sync(change)).status).toBe(200)
  const saved = await read()
  expect(saved.text).toBe('phone')
  expect(saved.version).not.toBe(initial.version)
  await f.restart()
  expect(await (await sync(change)).json()).toMatchObject({ text: 'phone', version: saved.version })
  const store = f.runtime.services.store
  const desktop = (before: string, after: string) =>
    store.patch({ collection: 'tasks', id, changes: { draft: { before, after } } })
  desktop('phone', 'phone ')
  expect(await (await sync({ version: saved.version, text: 'late' })).json()).toMatchObject({
    text: 'phone ',
  })
  expect(store.taskSummary(id)).toMatchObject({
    draft: 'phone ',
    draftPlan: true,
    draftAttachments,
  })
  desktop('phone ', '')
  const blank = await read()
  const submitted = await f.request('/api/tasks/message', {
    id,
    messageId: 'sent',
    text: 'outgoing',
    queueOnly: true,
  })
  expect(submitted.status).toBe(200)
  const delayed = await sync({ version: blank.version, text: 'outgoing' })
  expect(await delayed.json()).toMatchObject({ text: '' })
  expect(store.taskSummary(id).draft).toBe('')
  expect((await read()).version).not.toBe(blank.version)
  expect((await sync({ version: blank.version, text: 'x'.repeat(120001) })).status).toBe(400)
})

it('offers sync to paired clients and refuses agent access and archived threads', async () => {
  const f = await setupBotRuntime()
  const task = f.draft()
  const store = f.runtime.services.store
  store.update((w) => ({ ...w, tasks: [task] }))
  const snapshot = await f.request('/api/snapshot?scope=overview', undefined, 'GET')
  expect(await snapshot.json()).toMatchObject({
    draftTextSyncSupported: true,
    draftSyncSendSupported: true,
  })
  const url = 'http://127.0.0.1:' + f.runtime.port + '/api/tasks/draft-sync'
  expect((await fetch(url, { method: 'POST' })).status).toBe(401)
  const agent = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + botTestToken,
      'x-dovo-agent-access': '1',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ id: task.id }),
  })
  expect(agent.status).toBe(403)
  store.updateTask(task.id, (t) => ({ ...t, archived: true }))
  expect((await f.request('/api/tasks/draft-sync', { id: task.id })).status).toBe(409)
})

it('admits only one send from a shared draft version while preserving same-message retries', async () => {
  const f = await setupBotRuntime()
  const task = { ...f.draft(), draft: 'shared message' }
  const { id } = task
  f.runtime.services.store.update((w) => ({ ...w, tasks: [task] }))
  const state = decode(
    draftSyncStateSchema,
    await (await f.request('/api/tasks/draft-sync', { id })).json(),
  )
  const send = (messageId: string) =>
    f.request('/api/tasks/message', {
      id,
      messageId,
      text: state.text,
      draftSyncVersion: state.version,
      queueOnly: true,
    })
  const attempts = await Promise.all(['desktop', 'phone'].map(send))
  expect(attempts.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 409])
  const winner = attempts[0].ok ? 'desktop' : 'phone'
  expect(await attempts.find((r) => !r.ok)!.json()).toMatchObject({ mutationRejected: true })
  await f.restart()
  expect((await send(winner)).status).toBe(200)
  const store = f.runtime.services.store
  expect(store.taskSummary(id).queue?.map((m) => m.id)).toEqual([winner])
  store.patch({
    collection: 'tasks',
    id,
    changes: { draft: { before: '', after: 'new desktop text' } },
  })
  const reset = vi.spyOn(f.runtime.services.tasks, 'resetSpendLimit')
  expect((await send('late')).status).toBe(409)
  expect(reset).not.toHaveBeenCalled()
  expect(store.taskSummary(id).draft).toBe('new desktop text')
  const legacy = await f.request('/api/tasks/message', {
    id,
    messageId: 'intentional repeat',
    text: state.text,
    queueOnly: true,
  })
  expect(legacy.status).toBe(200)
  expect(store.taskSummary(id).queue?.map((m) => m.id)).toEqual([winner, 'intentional repeat'])
})
