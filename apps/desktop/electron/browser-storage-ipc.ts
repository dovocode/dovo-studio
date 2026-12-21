import { ipcMain } from 'electron'
import { join } from 'node:path'
import { trustedRendererUrl } from './renderer-trust.js'
import {
  createCoalescingStorageWriter,
  openBrowserStorage,
  type StoredBrowserBookmark,
  type StoredBrowserTab,
} from './browser-storage.js'

export type BrowserStorageIpcCommand =
  | { action: 'boot'; activeWindowId?: string }
  | { action: 'load-full' }
  | {
      action: 'save-window'
      windowId: string
      activeTabId: string | null
      tabs: StoredBrowserTab[]
      markActiveWindow?: boolean
    }
  | { action: 'save-bookmarks'; bookmarks: StoredBrowserBookmark[] }
  | { action: 'record-visit'; url: string; title?: string }
  | { action: 'search-history'; query: string; limit?: number }
  | { action: 'flush' }
  | { action: 'stats' }

/** Register the `browser:storage` IPC channel backed by SQLite WAL + coalescing writer. */
export function registerBrowserStorageIpc(rendererTarget: string, dataDirectory: string) {
  const store = openBrowserStorage(join(dataDirectory, 'browser-workspace.sqlite'))
  const logFlushError = (error: unknown) => {
    console.error('[browser-storage-ipc] Failed to flush queued writes:', error)
  }
  const writer = createCoalescingStorageWriter(store, { onError: logFlushError })

  ipcMain.handle('browser:storage', (event, raw: unknown) => {
    const senderUrl = event.senderFrame?.url ?? ''
    if (!trustedRendererUrl(senderUrl, rendererTarget)) {
      throw new Error('Untrusted browser storage caller.')
    }
    if (!raw || typeof raw !== 'object' || !('action' in raw)) {
      throw new Error('Invalid browser storage request.')
    }
    const command = raw as BrowserStorageIpcCommand
    switch (command.action) {
      case 'boot':
        return store.loadTieredSnapshot(command.activeWindowId)
      case 'load-full':
        return store.loadFullSnapshot()
      case 'save-window':
        writer.enqueueWindowTabs(command.windowId, command.activeTabId, command.tabs, {
          markActiveWindow: command.markActiveWindow,
        })
        return { ok: true, writer: writer.stats() }
      case 'save-bookmarks':
        writer.enqueueBookmarks(command.bookmarks)
        return { ok: true, writer: writer.stats() }
      case 'record-visit':
        return store.recordVisit(command.url, command.title ?? '')
      case 'search-history':
        return store.searchHistory(command.query, command.limit)
      case 'flush':
        return { appliedSeq: writer.flush(), writer: writer.stats() }
      case 'stats':
        return { storage: store.stats(), writer: writer.stats() }
      default:
        throw new Error('Unsupported browser storage action.')
    }
  })

  return {
    store,
    writer,
    dispose: () => {
      try {
        writer.flush()
      } catch (error) {
        logFlushError(error)
      } finally {
        ipcMain.removeHandler('browser:storage')
        store.close()
      }
    },
  }
}
