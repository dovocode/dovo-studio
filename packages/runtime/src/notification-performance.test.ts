import { it, expect, vi } from 'vite-plus/test'
import { openDatabase } from './storage/database.js'
import { createServices } from './services.js'

it('flushes 2,000 threads with three approvals within a 50 ms median budget', async () => {
  const db = openDatabase(':memory:')
  const delivered: string[] = []
  vi.stubEnv('DOVO_NOTIFICATION_RELAY_URL', 'http://relay.test')
  vi.stubEnv('DOVO_NOTIFICATION_RELAY_TOKEN', 'x'.repeat(40))
  vi.stubGlobal('fetch', async (_url: string, options: { body: string }) => {
    delivered.push(JSON.parse(options.body).data.taskId)
    return Response.json({ delivered: true, invalidToken: false })
  })
  const s = createServices(db, 'fixture-notifications-token-at-least-32-characters')
  const controller = new AbortController()
  try {
    s.store.update((w) => ({
      ...w,
      tasks: Array.from({ length: 2000 }, (_, i) => ({
        id: String(i),
        title: 'Thread ' + i,
        repositoryId: '',
        agentId: '',
        status: 'running' as const,
        createdAt: '',
        messages: [],
        files: [],
        draft: '',
        example: false,
      })),
    }))
    const device = s.devices.add('Phone', 'fixture-phone')
    s.pushNotifications.register(device, {
      runtimeId: 'phone-runtime-id',
      platform: 'ios',
      token: 'a'.repeat(64),
      environment: 'sandbox',
    })
    await s.pushNotifications.flush()
    const ids = ['1', '1000', '1999']
    const pending = ids.map((id) => s.approvals.request(id, 'Review', 'Fixture', controller.signal))
    await s.pushNotifications.flush()
    const samples = []
    for (let i = 0; i < 9; i++) {
      const start = performance.now()
      await s.pushNotifications.flush()
      samples.push(performance.now() - start)
    }
    expect(delivered.sort()).toEqual(ids)
    expect(db.prepare('SELECT count(*) FROM push_states').pluck().get()).toBe(2000)
    expect(samples.sort((a, b) => a - b)[4]).toBeLessThan(50)
    controller.abort()
    await Promise.all(pending)
  } finally {
    controller.abort()
    await s.pushNotifications.dispose()
    await s.tasks.dispose()
    db.close()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  }
})
