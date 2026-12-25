import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useState } from 'react'
import { ChevronDown, FolderLock } from 'lucide-react'
import type { BrowserFolderSyncBridge, BrowserFolderSyncStatus } from '@dovo/protocol'
import { Button, Input } from '@dovo/studio-ui'
import { useSelectedWorkspace } from '../workspace-selector'
import type { BrowserTab } from './shared-browser-tabs'

type SyncNowResult = {
  ok: boolean
  status: BrowserFolderSyncStatus
  merged: {
    bookmarks: Array<{ id: string; payload: unknown; deleted: boolean }>
    pins: Array<{ id: string; payload: unknown; deleted: boolean }>
  }
  rejectedCount: number
  malformedFiles: string[]
}

export type FolderSyncMergedPayload = {
  bookmarks: BrowserTab[]
  removedBookmarkIds: string[]
  pins: BrowserTab[]
  removedPinIds: string[]
}

export function BrowserFolderSyncPanel({
  bridge,
  bookmarks,
  pins,
  onMergeBookmarks,
  onApplySync,
}: {
  bridge?: BrowserFolderSyncBridge
  bookmarks: readonly BrowserTab[]
  pins: readonly BrowserTab[]
  onMergeBookmarks: (incoming: BrowserTab[]) => void
  onApplySync?: (merged: FolderSyncMergedPayload) => void
}) {
  const uiText = useInterfaceText()

  const browserSyncV2Supported = useSelectedWorkspace(
    (store) => store.snapshot?.browserSyncV2Supported === true,
  )
  const [status, setStatus] = useState<BrowserFolderSyncStatus | null>(null)
  const [folderPath, setFolderPath] = useState('')
  const [phrase, setPhrase] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (!bridge) return
    let active = true
    void bridge({ action: 'status' })
      .then((result) => {
        if (!active || !result || typeof result !== 'object') return
        const next = result as BrowserFolderSyncStatus
        setStatus(next)
        if (next.folderPath) setFolderPath(next.folderPath)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [bridge])

  if (!bridge) return null

  const pickFolder = async () => {
    setError('')
    try {
      const picked = (await bridge({ action: 'pick-folder' })) as { folderPath: string | null }
      if (picked?.folderPath) setFolderPath(picked.folderPath)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const createPhrase = async () => {
    setError('')
    try {
      const generated = (await bridge({ action: 'generate-phrase' })) as { phrase: string }
      if (generated?.phrase) {
        setPhrase(generated.phrase)
        setNotice(
          'Save this recovery phrase offline. It unlocks encrypted sync on your other devices.',
        )
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const enableOrSave = async () => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const next = (await bridge({
        action: 'configure',
        folderPath: folderPath || null,
        ...(phrase.trim() ? { phrase: phrase.trim() } : {}),
        enabled: true,
      })) as BrowserFolderSyncStatus
      setStatus(next)
      setPhrase('')
      setNotice('Encrypted folder sync enabled.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const disable = async () => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const next = (await bridge({ action: 'disable' })) as BrowserFolderSyncStatus
      setStatus(next)
      setNotice('Encrypted folder sync paused. Local bookmarks and folder files remain intact.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const syncNow = async () => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = (await bridge({
        action: 'sync-now',
        bookmarks: bookmarks.map((tab) => ({
          id: tab.id,
          payload: tab,
          updatedAt: tab.visitedAt ?? Date.now(),
        })),
        pins: pins.map((tab) => ({
          id: tab.id,
          payload: tab,
          updatedAt: tab.visitedAt ?? Date.now(),
        })),
      })) as SyncNowResult
      setStatus(result.status)
      const incomingBookmarks = result.merged.bookmarks
        .filter((item) => !item.deleted && item.payload && typeof item.payload === 'object')
        .map((item) => item.payload as BrowserTab)
        .filter((tab) => typeof tab.id === 'string' && typeof tab.url === 'string')
      const removedBookmarkIds = result.merged.bookmarks
        .filter((item) => item.deleted)
        .map((item) => item.id)
      const incomingPins = result.merged.pins
        .filter((item) => !item.deleted && item.payload && typeof item.payload === 'object')
        .map((item) => item.payload as BrowserTab)
        .filter((tab) => typeof tab.id === 'string' && typeof tab.url === 'string')
      const removedPinIds = result.merged.pins.filter((item) => item.deleted).map((item) => item.id)
      if (onApplySync) {
        onApplySync({
          bookmarks: incomingBookmarks,
          removedBookmarkIds,
          pins: incomingPins,
          removedPinIds,
        })
      } else if (incomingBookmarks.length) {
        onMergeBookmarks(incomingBookmarks)
      }
      setNotice(
        `Synced ${result.status.lastMergedCount} encrypted record(s)${
          result.rejectedCount ? ` (${result.rejectedCount} rejected)` : ''
        }.`,
      )
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <details className="studio-browser-disclosure text-xs">
      <summary className="flex cursor-pointer items-center gap-2.5 px-3.5 py-2.5 font-medium text-ink-primary transition-colors hover:bg-surface-l2/70">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-md border border-border-hairline bg-surface-l1 text-ink-secondary">
          <FolderLock size={12} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1 truncate">Encrypted folder sync (v2)</span>
        {status?.enabled && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-status-success-border bg-status-success-soft px-2 py-0.5 text-micro font-medium leading-none text-status-success">
            <span className="size-1.5 rounded-full bg-status-success" aria-hidden="true" />
            {uiText('On')}
          </span>
        )}
        <ChevronDown
          size={13}
          className="studio-browser-disclosure-chevron shrink-0 text-ink-tertiary"
          aria-hidden="true"
        />
      </summary>
      <div className="space-y-2.5 border-t border-border-hairline/70 bg-surface-l1/40 px-3.5 py-3 text-ink-secondary">
        <p className="text-micro leading-relaxed text-ink-tertiary">
          Zero-knowledge AES-256-GCM sync using any synced folder (Syncthing, iCloud Drive,
          Nextcloud, or NAS). No account or server required.
          {!browserSyncV2Supported &&
            ' Connected runtime is older and uses passphrase transfer; desktop folder sync still works locally.'}
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          <Input
            aria-label="Encrypted sync folder path"
            value={folderPath}
            onChange={(event) => setFolderPath(event.target.value)}
            placeholder="Choose a synced folder…"
            className="min-w-0 flex-1 text-xs"
            disabled={busy}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void pickFolder()}
          >
            Choose folder
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Input
            aria-label="Sync recovery phrase"
            value={phrase}
            onChange={(event) => setPhrase(event.target.value)}
            placeholder={
              status?.hasPhrase
                ? 'Recovery phrase saved (enter a new one to replace)'
                : 'Enter or generate a recovery phrase'
            }
            className="min-w-0 flex-1 font-mono text-xs"
            disabled={busy}
          />
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void createPhrase()}
          >
            Generate
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" size="sm" disabled={busy} onClick={() => void enableOrSave()}>
            {status?.enabled ? 'Save settings' : 'Enable sync'}
          </Button>
          {status?.enabled && (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void syncNow()}
              >
                Sync now
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => void disable()}
              >
                {uiText('Pause')}
              </Button>
            </>
          )}
        </div>
        {notice && <p className="text-micro text-status-success">{notice}</p>}
        {error && <p className="text-micro text-status-danger">{error}</p>}
      </div>
    </details>
  )
}
