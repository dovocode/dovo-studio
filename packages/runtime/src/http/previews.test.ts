import { afterEach, expect, it, vi } from 'vite-plus/test'
import { startRuntime } from '../index'
import * as previews from '../previews/devices'
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const cleanup of cleanups.splice(0)) await cleanup()
})
it('authenticates preview controls and requires a task on this runtime before invoking device tools', async () => {
  const list = vi
    .spyOn(previews, 'previewDevices')
    .mockResolvedValue({ host: 'Test host', devices: [], diagnostics: [] })
  const action = vi.spyOn(previews, 'previewDeviceAction').mockResolvedValue({ ok: true })
  const token = 'preview-owner-token-at-least-thirty-two-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  runtime.services.deviceHosts.settings.save({ enabled: true, hosts: [] })
  cleanups.push(() => runtime.close())
  const call = (path: string, body: unknown, credential = token) =>
    fetch(`http://127.0.0.1:${runtime.port}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  expect((await call('/api/previews/devices', { taskId: 'task' }, 'bad')).status).toBe(401)
  expect((await call('/api/previews/devices', { taskId: 'missing' })).status).toBe(404)
  expect(list).not.toHaveBeenCalled()
  runtime.services.store.update((w) => ({
    ...w,
    tasks: [
      {
        id: 'task',
        title: 'Preview',
        repositoryId: 'repo',
        agentId: '',
        status: 'draft',
        createdAt: new Date().toISOString(),
        messages: [],
        files: [],
        draft: '',
        example: false,
      },
    ],
  }))
  expect((await call('/api/previews/devices', { taskId: 'task' })).status).toBe(200)
  expect(list).toHaveBeenCalledOnce()
  expect(
    (await call('/api/previews/action', { taskId: 'task', id: 'ios:test', action: 'unknown' }))
      .status,
  ).toBe(400)
  expect(action).not.toHaveBeenCalled()
  expect(
    (await call('/api/previews/action', { taskId: 'task', id: 'ios:test', action: 'screenshot' }))
      .status,
  ).toBe(200)
  expect(action).toHaveBeenCalledWith(
    { taskId: 'task', id: 'ios:test', action: 'screenshot' },
    undefined,
    expect.any(Function),
  )
})

it('authenticates tab activity checks and scopes them to the exact task, tab and profile', async () => {
  const token = 'browser-activity-owner-token-at-least-thirty-two-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  cleanups.push(() => runtime.close())
  const activeMedia = vi.spyOn(runtime.services.browsers, 'activeMedia').mockResolvedValue(true)
  const call = (taskId: string, credential = token) =>
    fetch(`http://127.0.0.1:${runtime.port}/api/previews/browser/activity`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId, tabId: 'tab', profileId: 'work' }),
    })
  expect((await call('studio:browser', 'bad')).status).toBe(401)
  expect((await call('missing')).status).toBe(404)
  expect(activeMedia).not.toHaveBeenCalled()
  const response = await call('studio:browser')
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ active: true })
  expect(activeMedia).toHaveBeenCalledWith(JSON.stringify(['studio:browser', 'tab', 'work']))
})
