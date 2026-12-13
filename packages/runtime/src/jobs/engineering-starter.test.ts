import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vite-plus/test'
import { AUTOMATION_STARTER_EXAMPLES, starterAutomation, nextScheduleTime } from '@dovo/protocol'
import { setupBotRuntime } from '../testing/bots.js'
import { fixture } from '../testing/fixture.js'
import { waitForRuntime } from '../testing/integration.js'

it.each(['overnight-investigation', 'dependency-update', 'maintenance-round', 'product-discovery'])(
  'schedules one isolated %s worker and waits for review',
  async (id) => {
    const repo = await fixture()
    const f = await setupBotRuntime()
    try {
      const s = f.runtime.services
      const starter = AUTOMATION_STARTER_EXAMPLES.find((item) => item.id === id)!
      const flow = starterAutomation(repo.workspace, {
        id,
        starter,
        name: starter.name,
        repositoryId: 'repo',
      })
      vi.useFakeTimers({ toFake: ['Date'] })
      const start = new Date('2031-02-02T00:00:00Z')
      const due = nextScheduleTime(starter.schedule, flow.nodes[0]!.data.timezone, start)
      s.store.update(() => ({ ...repo.workspace, automations: [flow] }))
      s.jobs.tick(start.getTime())
      vi.setSystemTime(due)
      s.jobs.tick(due)
      expect(s.jobs.list()).toHaveLength(0)
      f.runtime.run.mockImplementation(async (run) => {
        await writeFile(join(run.cwd, 'hello.txt'), 'candidate')
        run.onText('Candidate ready for review.')
      })
      s.store.update((workspace) => ({ ...workspace, automations: [{ ...flow, enabled: true }] }))
      s.jobs.tick(start.getTime())
      vi.setSystemTime(due)
      s.jobs.tick(due)
      vi.setSystemTime(due)
      s.jobs.tick(due)
      await waitForRuntime(() => expect(['waiting', 'failed']).toContain(s.jobs.list()[0]?.status))
      expect(s.jobs.list()[0]).toMatchObject({ status: 'waiting' })
      expect(s.jobs.list()).toHaveLength(1)
      expect(f.inputs).toHaveLength(1)
      expect(f.inputs[0]!.cwd).not.toBe(repo.directory)
      expect(await readFile(join(repo.directory, 'hello.txt'), 'utf8')).toBe('original\n')
      expect(await readFile(join(f.inputs[0]!.cwd, 'hello.txt'), 'utf8')).toBe('candidate')
      const run = s.jobs.list()[0]!
      s.jobs.approve(run.id, true)
      await waitForRuntime(() => expect(s.jobs.detail(run.id).status).toBe('completed'))
      expect(f.inputs).toHaveLength(1)
    } finally {
      vi.useRealTimers()
      await f.runtime.close()
      await repo.cleanup()
    }
  },
)
