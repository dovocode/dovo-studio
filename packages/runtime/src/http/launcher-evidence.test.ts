import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vite-plus/test'
import { fixture } from '../testing/fixture.js'
import { setupBotRuntime, botTestToken } from '../testing/bots.js'
import { decode, launcherEvidenceSchema } from '@dovo/protocol'
it('limits project evidence to paired clients and the selected project without running a model', async () => {
  const repo = await fixture()
  const f = await setupBotRuntime()
  try {
    const s = f.runtime.services
    const task = { ...f.draft(), repositoryId: 'repo', title: 'Checkout' }
    await writeFile(join(repo.directory, '.gitignore'), 'ignored.md\n')
    await writeFile(join(repo.directory, 'ignored.md'), 'Private payments')
    await writeFile(
      join(repo.directory, 'decision.md'),
      'Payments retry policy for duplicate charges',
    )
    s.store.update(() => ({
      ...repo.workspace,
      tasks: [task, { ...f.draft(), title: 'Private payments' }],
    }))
    s.activity.add('task', task.id, 'Payments timed out')
    const url = '/api/desktop/evidence'
    const input = { taskId: task.id, query: 'payments' }
    expect((await f.request(url, input, 'POST', undefined, 'invalid')).ok).toBe(false)
    expect(
      (
        await fetch('http://127.0.0.1:' + f.runtime.port + url, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + botTestToken,
            'X-Dovo-Agent-Access': '1',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(input),
        })
      ).status,
    ).toBe(403)
    expect((await f.request(url, { ...input, root: '/tmp' })).status).toBe(400)
    const token = 'test-paired-phone'
    s.devices.add('Phone', token)
    const response = await f.request(url, input, 'POST', undefined, token)
    expect(response.status).toBe(200)
    const result = decode(launcherEvidenceSchema, await response.json())
    expect(result.hits).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'activity', snippet: 'Payments timed out' }),
        expect.objectContaining({ kind: 'code', title: 'decision.md' }),
      ]),
    )
    expect(JSON.stringify(result)).not.toContain('Private')
    expect(f.inputs).toEqual([])
    s.store.updateTask(task.id, (t) => ({ ...t, archived: true }))
    expect((await f.request(url, input)).status).toBe(404)
  } finally {
    await f.runtime.close()
    await repo.cleanup()
  }
})
