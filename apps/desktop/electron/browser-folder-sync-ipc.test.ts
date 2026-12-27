import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const mocks = vi.hoisted(() => ({
  handle:
    vi.fn<
      (channel: string, listener: (event: unknown, cmd: unknown) => Promise<unknown>) => void
    >(),
  removeHandler: vi.fn<(channel: string) => void>(),
  showOpenDialog: vi.fn<() => Promise<{ canceled: boolean; filePaths: string[] }>>(async () => ({
    canceled: false,
    filePaths: ['/tmp/picked'],
  })),
}))

vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: () => null },
  dialog: { showOpenDialog: mocks.showOpenDialog },
  ipcMain: {
    handle: mocks.handle,
    removeHandler: mocks.removeHandler,
  },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value, 'utf8'),
    decryptString: (value: Buffer) => value.toString('utf8'),
  },
}))

import { registerBrowserStorageIpc } from './browser-storage-ipc.js'
import { registerBrowserFolderSyncIpc } from './browser-folder-sync-ipc.js'

const tempDirs: string[] = []
afterEach(() => {
  vi.unstubAllEnvs()
  mocks.handle.mockClear()
  mocks.removeHandler.mockClear()
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

describe('browser-folder-sync IPC', () => {
  it('allows only the configured dev server origin', async () => {
    vi.stubEnv('VITE_DEV_SERVER_URL', 'http://localhost:5173/')
    const data = mkdtempSync(join(tmpdir(), 'dovo-sync-dev-'))
    tempDirs.push(data)
    const storage = registerBrowserStorageIpc('/app/dist/index.html', data)
    const storageCall = mocks.handle.mock.calls.at(-1)![1]
    const stats = (url: string) => storageCall({ senderFrame: { url } }, { action: 'stats' })
    try {
      expect(stats('http://localhost:5173/')).toHaveProperty('storage')
      expect(() => stats('http://localhost:5174/')).toThrow('Untrusted')
    } finally {
      storage.dispose()
    }
    const ipc = registerBrowserFolderSyncIpc('/app/dist/index.html', data)
    const call = mocks.handle.mock.calls.at(-1)![1]
    const status = (url: string) => call({ senderFrame: { url } }, { action: 'status' })
    await expect(status('http://localhost:5173/#browser')).resolves.toMatchObject({
      enabled: false,
    })
    await expect(status('http://localhost:5174/')).rejects.toThrow('Untrusted')
    ipc.dispose()
  })

  it('enforces trusted renderer origin, syncs encrypted folder records without plaintext leaks, and pauses reversibly', async () => {
    const dataA = mkdtempSync(join(tmpdir(), 'dovo-sync-ipc-a-'))
    const dataB = mkdtempSync(join(tmpdir(), 'dovo-sync-ipc-b-'))
    const syncFolder = mkdtempSync(join(tmpdir(), 'dovo-sync-shared-'))
    tempDirs.push(dataA, dataB, syncFolder)

    const ipcA = registerBrowserFolderSyncIpc('/app/dist/index.html', dataA)
    const callA = mocks.handle.mock.calls.at(-1)![1]
    const trustedEvent = { senderFrame: { url: 'file:///app/dist/index.html' }, sender: {} }
    const untrustedEvent = { senderFrame: { url: 'https://evil.example/page' }, sender: {} }

    await expect(callA(untrustedEvent, { action: 'status' })).rejects.toThrow(/Untrusted/)

    const { phrase } = (await callA(trustedEvent, { action: 'generate-phrase' })) as {
      phrase: string
    }
    const configuredA = (await callA(trustedEvent, {
      action: 'configure',
      folderPath: syncFolder,
      phrase,
      enabled: true,
    })) as { enabled: boolean; hasPhrase: boolean }
    expect(configuredA.enabled).toBe(true)
    expect(configuredA.hasPhrase).toBe(true)

    const syncedA = (await callA(trustedEvent, {
      action: 'sync-now',
      bookmarks: [
        {
          id: 'bm-secret',
          payload: {
            id: 'bm-secret',
            profileId: 'Work',
            url: 'https://private.internal/secret-roadmap',
            title: 'Roadmap',
          },
          updatedAt: 1000,
        },
      ],
      pins: [],
    })) as { ok: boolean }
    expect(syncedA.ok).toBe(true)

    const files = readdirSync(syncFolder).filter((name) => name.endsWith('.dovo-sync'))
    expect(files).toHaveLength(1)
    expect(files[0]).not.toContain('bm-secret')
    const rawOnDisk = readFileSync(join(syncFolder, files[0]!), 'utf8')
    expect(rawOnDisk).not.toContain('secret-roadmap')

    // Second device configures with the same recovery phrase + folder and pulls the bookmark.
    let ipcB = registerBrowserFolderSyncIpc('/app/dist/index.html', dataB)
    let callB = mocks.handle.mock.calls.at(-1)![1]
    await callB(trustedEvent, {
      action: 'configure',
      folderPath: syncFolder,
      phrase,
      enabled: true,
    })
    const syncedB = (await callB(trustedEvent, {
      action: 'sync-now',
      bookmarks: [],
      pins: [],
    })) as { merged: { bookmarks: Array<{ payload: { url: string } }> } }
    expect(syncedB.merged.bookmarks).toHaveLength(1)
    expect(syncedB.merged.bookmarks[0]!.payload.url).toBe('https://private.internal/secret-roadmap')

    // A skipped import is not a deletion.
    await callB(trustedEvent, { action: 'sync-now', bookmarks: [], pins: [] })
    const imported = {
      ...syncedB.merged.bookmarks[0]!.payload,
      id: 'local-id',
      profileId: 'Personal',
    }
    for (let round = 0; round < 2; round++) {
      const result = await callB(trustedEvent, {
        action: 'sync-now',
        bookmarks: [{ id: imported.id, payload: imported }],
        pins: [],
      })
      expect(result).toMatchObject({ merged: { bookmarks: [] } })
      expect(readdirSync(syncFolder).filter((name) => name.endsWith('.dovo-sync'))).toEqual(files)
    }

    ipcB.dispose()
    ipcB = registerBrowserFolderSyncIpc('/app/dist/index.html', dataB)
    callB = mocks.handle.mock.calls.at(-1)![1]
    // Device B edits the bookmark and syncs; Device A still has the old unchanged bookmark
    // and must receive Device B's edit rather than clobbering it with a freshly ticked HLC.
    await callB(trustedEvent, {
      action: 'sync-now',
      bookmarks: [
        {
          id: 'local-id',
          payload: {
            id: 'local-id',
            url: 'https://private.internal/secret-roadmap-v2',
            title: 'Roadmap v2',
          },
          updatedAt: 2000,
        },
      ],
      pins: [],
    })
    const syncedAAfterEdit = (await callA(trustedEvent, {
      action: 'sync-now',
      bookmarks: [
        {
          id: 'bm-secret',
          payload: {
            id: 'bm-secret',
            profileId: 'Work',
            url: 'https://private.internal/secret-roadmap',
            title: 'Roadmap',
          },
          updatedAt: 1000,
        },
      ],
      pins: [],
    })) as {
      merged: { bookmarks: Array<{ id: string; deleted: boolean; payload: { url: string } }> }
    }
    expect(syncedAAfterEdit.merged.bookmarks.find((entry) => !entry.deleted)).toMatchObject({
      id: 'bm-secret',
      payload: {
        id: 'bm-secret',
        profileId: 'Work',
        url: 'https://private.internal/secret-roadmap-v2',
      },
    })

    // Device A removes the bookmark locally and syncs; Device B receives the tombstone.
    await callA(trustedEvent, {
      action: 'sync-now',
      bookmarks: [],
      pins: [],
    })
    const syncedBAfterDelete = (await callB(trustedEvent, {
      action: 'sync-now',
      bookmarks: [
        {
          id: 'local-id',
          payload: {
            id: 'local-id',
            url: 'https://private.internal/secret-roadmap-v2',
            title: 'Roadmap v2',
          },
          updatedAt: 2000,
        },
      ],
      pins: [],
    })) as { merged: { bookmarks: Array<{ id: string; deleted: boolean }> } }
    expect(syncedBAfterDelete.merged.bookmarks.find((b) => b.id === 'local-id')?.deleted).toBe(true)

    // Reversible disable
    const paused = (await callA(trustedEvent, { action: 'disable' })) as { enabled: boolean }
    expect(paused.enabled).toBe(false)

    ipcA.dispose()
    ipcB.dispose()
  })
})
