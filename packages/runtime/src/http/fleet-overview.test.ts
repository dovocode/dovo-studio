import { expect, it } from 'vite-plus/test'
import { randomBytes } from 'node:crypto'
import { Effect } from 'effect'
import {
  loadRuntimeOverviewEffect,
  runtimeProfile,
  taskSchema,
  decode,
  type RuntimeOverview,
} from '@dovo/protocol'
import { startRuntime } from '../index.js'

it('syncs changes and removals using the paired client over LAN HTTP', async () => {
  const token = randomBytes(32).toString('hex')
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  try {
    const address = 'http://127.0.0.1:' + runtime.port
    const profile = runtimeProfile({ address, token })
    const read = (previous?: RuntimeOverview) =>
      Effect.runPromise(
        loadRuntimeOverviewEffect(profile, previous, undefined, true, false, { loadPulls: false }),
      )
    const store = runtime.services.store
    store.update((w) => ({
      ...w,
      tasks: Array.from({ length: 100 }, (_, i) =>
        decode(taskSchema, {
          id: String(i),
          title: 'Task ' + i,
          repositoryId: '',
          agentId: '',
          status: 'running',
          createdAt: '',
          messages: [],
          files: [],
          draft: '',
          example: false,
        }),
      ),
    }))
    const before = await read()
    expect(before.snapshot?.fleetOverviewDeltaSupported).toBe(true)
    store.updateTask('3', (task) => ({ ...task, title: 'Updated' }))
    const after = await read(before)
    expect(after.snapshot?.workspace.tasks.find((t) => t.id === '3')?.title).toBe('Updated')
    expect(after.snapshot?.workspace.tasks[0]).toBe(before.snapshot?.workspace.tasks[0])
    store.update((w) => ({ ...w, tasks: w.tasks.filter((t) => t.id !== '3') }))
    const removed = await read(after)
    expect(removed.snapshot?.workspace.tasks).toHaveLength(99)
    expect(removed.snapshot?.workspace.tasks.some((t) => t.id === '3')).toBe(false)
    const headers = { authorization: 'Bearer ' + token, 'accept-encoding': 'identity' }
    const baseline = await fetch(address + '/api/snapshot?scope=overview', { headers })
    const baselineBytes = (await baseline.arrayBuffer()).byteLength
    const tag = baseline.headers.get('etag')
    expect(tag).toBeTruthy()
    store.updateTask('5', (task) => ({ ...task, title: 'A single update' }))
    const delta = await fetch(address + '/api/fleet/overview?after=' + encodeURIComponent(tag!), {
      headers,
    })
    const json = await delta.text()
    expect(JSON.parse(json).kind).toBe('delta')
    expect(Buffer.byteLength(json)).toBeLessThan(baselineBytes / 2)
    const reset = await fetch(address + '/api/fleet/overview?after=unavailable', {
      headers: { authorization: 'Bearer ' + token },
    })
    expect(await reset.json()).toMatchObject({ kind: 'baseline' })
    expect((await fetch(address + '/api/fleet/overview')).status).toBe(401)
  } finally {
    await runtime.close()
  }
})
