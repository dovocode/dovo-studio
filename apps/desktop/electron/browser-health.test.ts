import { EventEmitter } from 'node:events'
import { expect, it } from 'vite-plus/test'
import { pageHealth, browserResourceRows } from './browser-health'

it('records aggregate failures without page data and resets for the next document', () => {
  const contents = new EventEmitter()
  const health = pageHealth(contents as Electron.WebContents)
  contents.emit('console-message', { level: 'error', message: 'sensitive text' })
  contents.emit('console-message', { level: 'warning', message: 'sensitive text' })
  health.response(200)
  health.response(404)
  health.response(404)
  health.failed()
  contents.emit('did-start-navigation', {}, 'https://iframe.test/', false, false)
  expect(health.report()).toEqual({
    errors: 1,
    warnings: 1,
    failedRequests: 1,
    httpErrors: [{ status: 404, count: 2 }],
  })
  const version = health.version
  contents.emit('did-start-navigation', {}, 'http://vpn.test/', false, true)
  expect(health.version).not.toBe(version)
  expect(health.report()).toEqual({ errors: 0, warnings: 0, failedRequests: 0, httpErrors: [] })
})
it('reports only live non-private workspace tabs in the requesting window', () => {
  const tab = {
    windowId: 7,
    key: 'current',
    profileId: 'default',
    workspace: true,
    contents: { isDestroyed: () => false, getOSProcessId: () => 31 } as Electron.WebContents,
  }
  const rows = browserResourceRows(
    [
      tab,
      { ...tab, windowId: 8 },
      { ...tab, workspace: false },
      { ...tab, profileId: 'private-12345678-0000-0000-0000-123456789abc' },
    ],
    7,
    [
      {
        pid: 31,
        cpu: { percentCPUUsage: 12 },
        memory: { workingSetSize: 1024 },
      } as Electron.ProcessMetric,
    ],
  )
  expect(rows).toEqual([{ key: 'current', pid: 31, cpu: 12, workingSetKiB: 1024 }])
})

it('groups only new errors by elapsed second and discards the timeline on clear and navigation', () => {
  const contents = new EventEmitter()
  let time = 741
  const health = pageHealth(contents as Electron.WebContents, () => time)
  health.failed()
  expect(health.report().timeline).toBeUndefined()
  health.track(true)
  contents.emit('console-message', { level: 'error', message: 'private' })
  health.response(503)
  health.response(200)
  expect(health.trackedErrors).toBe(2)
  expect(health.report().timeline).toEqual([
    { second: 0, errors: 1, httpErrors: 1, failedRequests: 0 },
  ])
  for (let i = 1; i <= 22; i++) {
    time += 1000
    health.failed()
  }
  expect(health.report().timeline).toHaveLength(20)
  expect(health.report().timeline?.[0]?.second).toBe(3)
  health.track(false)
  expect(health.report().timeline).toBeUndefined()
  health.track(true)
  contents.emit('did-start-navigation', {}, 'https://new.test/', false, true)
  expect(health.trackedErrors).toBeUndefined()
})
