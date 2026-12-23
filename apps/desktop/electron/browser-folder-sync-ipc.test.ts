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

import { registerBrowserFolderSyncIpc } from './browser-folder-sync-ipc.js'

const tempDirs: string[] = []
afterEach(() => {
  mocks.handle.mockClear()
  mocks.removeHandler.mockClear()
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

describe('browser-folder-sync IPC', () => {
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
    const ipcB = registerBrowserFolderSyncIpc('/app/dist/index.html', dataB)
    const callB = mocks.handle.mock.calls.at(-1)![1]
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

    // Device B edits the bookmark and syncs; Device A still has the old unchanged bookmark
    // and must receive Device B's edit rather than clobbering it with a freshly ticked HLC.
    await callB(trustedEvent, {
      action: 'sync-now',
      bookmarks: [
        {
          id: 'bm-secret',
          payload: {
            id: 'bm-secret',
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
    expect(syncedAAfterEdit.merged.bookmarks[0]!.payload.url).toBe(
      'https://private.internal/secret-roadmap-v2',
    )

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
          id: 'bm-secret',
          payload: {
            id: 'bm-secret',
            url: 'https://private.internal/secret-roadmap-v2',
            title: 'Roadmap v2',
          },
          updatedAt: 2000,
        },
      ],
      pins: [],
    })) as { merged: { bookmarks: Array<{ id: string; deleted: boolean }> } }
    expect(syncedBAfterDelete.merged.bookmarks.find((b) => b.id === 'bm-secret')?.deleted).toBe(
      true,
    )

    // Reversible disable
    const paused = (await callA(trustedEvent, { action: 'disable' })) as { enabled: boolean }
    expect(paused.enabled).toBe(false)

    ipcA.dispose()
    ipcB.dispose()
  })
})
