import { afterEach, expect, it, vi } from 'vite-plus/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { changeWebApp, manifestApp, webApps } from './browser-web-apps'

const root = vi.hoisted(() => ({ path: '' }))
vi.mock('electron', () => ({ app: { getPath: () => root.path } }))
afterEach(() => {
  if (root.path) rmSync(root.path, { recursive: true, force: true })
  root.path = ''
})

const page = 'https://example.test/work'
const manifest = 'https://example.test/assets/manifest.json'
const local = { name: 'Demo', url: 'https://example.test/start' }
const system = { ...local, manifestId: 'https://example.test/id' }

it('resolves the manifest id against the origin, drops its fragment and never accepts another site', () => {
  const data = { name: 'Demo', display: 'standalone', start_url: '../start' }
  expect(manifestApp(page, manifest, { ...data, id: 'id#section' })).toEqual(system)
  expect(manifestApp(page, manifest, data)).toEqual({ ...local, manifestId: local.url })
  expect(() => manifestApp(page, manifest, { ...data, id: '//example.org/' })).toThrow('identity')
  expect(() => manifestApp(page, manifest, { ...data, start_url: '//example.org/' })).toThrow(
    'start',
  )
})

it('preserves a previous Dovo-only entry when Chrome installs and uninstalls the same site', async () => {
  root.path = mkdtempSync(join(tmpdir(), 'dovo-apps-'))
  writeFileSync(
    join(root.path, 'browser-web-apps.json'),
    JSON.stringify([{ profileId: 'work', ...local }]),
  )
  expect(await changeWebApp('work', 'install', system)).toEqual([local, system])
  expect(await changeWebApp('work', 'install', system)).toEqual([local, system])
  expect(webApps('personal')).toEqual([])
  expect(await changeWebApp('work', 'remove', system)).toEqual([local])
})

it('keeps the existing record after an interrupted operation and rejects simultaneous writes', async () => {
  root.path = mkdtempSync(join(tmpdir(), 'dovo-apps-'))
  await changeWebApp('work', 'install', local)
  const pending = Promise.withResolvers<void>()
  const install = changeWebApp('work', 'install', system, () => pending.promise)
  await expect(changeWebApp('work', 'remove', local)).rejects.toThrow('in progress')
  pending.reject(new Error('Chrome unavailable'))
  await expect(install).rejects.toThrow('Chrome unavailable')
  expect(webApps('work')).toEqual([local])
  expect(await changeWebApp('work', 'remove', local)).toEqual([])
})
