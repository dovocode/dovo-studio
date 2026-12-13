import { expect, it, vi } from 'vite-plus/test'
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { discoverApplications } from './palette-apps.js'
vi.mock('electron', () => ({ shell: {} }))
it('discovers Mac bundles, nested Windows shortcuts and visible Linux applications only', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'dovo-apps-'))
  try {
    const nested = join(folder, 'Utilities')
    await mkdir(nested)
    await mkdir(join(nested, 'Test.app'))
    await writeFile(join(nested, 'Start.lnk'), '')
    await writeFile(join(nested, 'Other.exe'), '')
    await writeFile(
      join(folder, 'browser.desktop'),
      '[Desktop Entry]\nType=Application\nName=Web\n[Desktop Action Other]\nName=Other',
    )
    await writeFile(
      join(folder, 'hidden.desktop'),
      '[Desktop Entry]\nType=Application\nNoDisplay=true\nName=Hidden',
    )
    await writeFile(join(folder, 'link.desktop'), '[Desktop Entry]\nType=Link\nName=Link')
    expect(await discoverApplications('darwin', [folder])).toEqual([
      { id: join(nested, 'Test.app'), name: 'Test' },
    ])
    expect(await discoverApplications('win32', [folder])).toEqual([
      { id: join(nested, 'Start.lnk'), name: 'Start' },
    ])
    expect(await discoverApplications('linux', [folder])).toEqual([
      { id: join(folder, 'browser.desktop'), name: 'Web' },
    ])
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})
