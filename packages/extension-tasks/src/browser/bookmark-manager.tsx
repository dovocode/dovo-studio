import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRef, useState } from 'react'
import { ChevronDown, FolderCog } from 'lucide-react'
import { useStudioHost } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { BrowserLinkTransfer } from './browser-link-transfer'
import { Button, Input } from '@dovo/studio-ui'
import { isPrivateBrowserProfile, browserWebLink as bookmarkLink } from '@dovo/protocol'
import { useBrowserProfileName } from './browser-profile-label'
import {
  bookmarkHtml,
  profileLinks,
  type BookmarkLink,
  type BrowserHistoryEntry,
  type RestorableBrowserLink,
} from './bookmark-transfer'
import { migrationSourceLabel, type BrowserMigrationImport } from './browser-migration'
import {
  downloadDovoMigrationBackup,
  MigrationPreview,
  readChosenMigrationFiles,
} from './browser-migration-panel'
import type { BrowserTab } from './shared-browser-tabs'

type BookmarkManagerPreview =
  | {
      kind: 'links'
      links: BookmarkLink[]
      skipped: number
      encrypted?: boolean
      sourceLabel?: string
      warnings?: string[]
    }
  | {
      kind: 'migration'
      migration: BrowserMigrationImport
    }

export function BookmarkManager({
  target,
  bookmarks,
  visits = [],
  tabs,
  onImport,
  onImportHistory,
  onOpenLinks,
}: {
  target: BrowserTab
  bookmarks: readonly BrowserTab[]
  visits?: readonly BrowserTab[]
  tabs: readonly BrowserTab[]
  onImport: (links: BookmarkLink[]) => Promise<number>
  onImportHistory?: (entries: BrowserHistoryEntry[]) => Promise<number>
  onOpenLinks: (links: RestorableBrowserLink[]) => number
}) {
  const uiText = useInterfaceText()

  const { browser } = useStudioHost()
  const { runtimeId, browserTransferSupported } = useSelectedWorkspace((store) => ({
    runtimeId: store.snapshot?.runtimeId,
    browserTransferSupported: store.snapshot?.browserTransferSupported === true,
  }))
  const name = useBrowserProfileName(target)
  const input = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<BookmarkManagerPreview>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [folder, setFolder] = useState('')
  if (isPrivateBrowserProfile(target.profileId)) return null
  const saved = profileLinks(bookmarks, target)
  const pages = profileLinks(tabs, target)
  const hasExportableBackup =
    saved.length > 0 ||
    pages.length > 0 ||
    visits.some(
      (visit) =>
        !visit.previewOf &&
        visit.profileId === target.profileId &&
        visit.kind === target.kind &&
        (target.kind !== 'remote' || visit.runtimeId === target.runtimeId),
    )
  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setMessage('')
    try {
      await action()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <details className="studio-browser-disclosure text-xs">
      <summary className="flex cursor-pointer items-center gap-2.5 px-3.5 py-2.5 font-medium text-ink-primary transition-colors hover:bg-surface-l2/70">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-md border border-border-hairline bg-surface-l1 text-ink-secondary">
          <FolderCog size={12} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1 truncate">Manage bookmarks</span>
        <span className="max-w-32 shrink-0 truncate rounded-md border border-border-hairline bg-surface-l3/80 px-2 py-0.5 text-micro font-medium leading-none text-ink-secondary">
          {name}
        </span>
        <ChevronDown
          size={13}
          className="studio-browser-disclosure-chevron shrink-0 text-ink-tertiary"
          aria-hidden="true"
        />
      </summary>
      <div className="space-y-2.5 border-t border-border-hairline/70 bg-surface-l1/40 px-3.5 py-3">
        <p className="text-micro leading-relaxed text-ink-tertiary">
          Only the current profile on this {target.kind === 'remote' ? 'remote computer' : 'device'}
          . Supports HTML bookmarks, Chrome Bookmarks JSON, exported history JSON/CSV, open tabs
          JSON, and Dovo backups. Login data, passwords, cookies, and secret files are never
          imported.
        </p>
        <input
          ref={input}
          hidden
          multiple
          type="file"
          aria-label="Bookmark or browser export file"
          onChange={(event) => {
            const files = event.target.files
            const selected = files ? Array.from(files) : []
            event.target.value = ''
            if (selected.length)
              void run(async () => {
                setPreview(undefined)
                const parsed = await readChosenMigrationFiles(selected)
                const bookmarksOnly =
                  parsed.history.length === 0 &&
                  parsed.tabs.length === 0 &&
                  !parsed.sources.includes('dovo-migration')
                if (bookmarksOnly) {
                  setPreview({
                    kind: 'links',
                    links: parsed.bookmarks,
                    skipped: parsed.skipped.bookmarks,
                    sourceLabel: parsed.sources.includes('bookmark-html')
                      ? undefined
                      : parsed.sources.map(migrationSourceLabel).join(', '),
                    warnings: parsed.warnings,
                  })
                } else {
                  setPreview({ kind: 'migration', migration: parsed })
                }
              })
          }}
        />
        <div className="flex flex-wrap gap-1">
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => {
              if (!input.current) return
              input.current.accept = '.htm,.html,text/html'
              input.current.click()
            }}
          >
            Import HTML
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => {
              if (!input.current) return
              input.current.removeAttribute('accept')
              input.current.click()
            }}
          >
            Import Chrome / Dovo
          </Button>
          {browser && target.kind === 'web' && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const result = await browser({
                    action: 'save-chrome-helper',
                    key: target.id,
                    profileId: target.profileId,
                  })
                  if (result?.chromeHelperFolder)
                    setMessage(
                      'In Chrome, open chrome://extensions, enable Developer mode and choose Load unpacked. Select ' +
                        result.chromeHelperFolder +
                        '. Open Dovo Chrome Tab Export, review the tabs and export JSON. Choose Import Chrome / Dovo here. Remove the helper in Chrome when finished.',
                    )
                })
              }
            >
              Save Chrome tab export helper
            </Button>
          )}
          {browser && target.kind === 'web' && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  setPreview(undefined)
                  const result = await browser({
                    action: 'import-chrome',
                    key: target.id,
                    profileId: target.profileId,
                  })
                  const imported = result?.importedChrome
                  if (imported)
                    setPreview({ kind: 'migration', migration: { ...imported, bookmarks: [] } })
                })
              }
            >
              Choose Chrome History or Session files
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={!saved.length || busy}
            onClick={() => {
              const link = document.createElement('a')
              link.download = 'bookmarks.html'
              link.href = URL.createObjectURL(
                new Blob([bookmarkHtml(saved)], { type: 'text/html' }),
              )
              link.click()
              setTimeout(() => URL.revokeObjectURL(link.href), 1000)
            }}
          >
            Export HTML
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!hasExportableBackup || busy}
            onClick={() => {
              const bundle = downloadDovoMigrationBackup({
                bookmarks,
                visits,
                tabs,
                target,
                profileName: name,
              })
              setMessage(
                `Exported ${bundle.bookmarks.length} bookmarks, ${bundle.history.length} history visits, and ${bundle.tabs.length} open tabs.`,
              )
            }}
          >
            Export Dovo backup
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !pages.length}
            onClick={() => {
              setPreview({ kind: 'links', links: pages, skipped: 0 })
              setMessage('')
            }}
          >
            Save open tabs
          </Button>
        </div>
        {preview?.kind === 'links' && (
          <div className="space-y-2">
            {preview.sourceLabel && <p className="font-medium">Source: {preview.sourceLabel}</p>}
            <p>
              {preview.links.length} web {preview.links.length === 1 ? 'link' : 'links'} ·{' '}
              {preview.skipped} unsupported · Duplicates will be skipped.
            </p>
            {preview.warnings?.map((warning) => (
              <p key={warning} className="text-muted-foreground">
                {warning}
              </p>
            ))}
            <div className="space-y-0.5">
              {preview.links.slice(0, 8).map((link, index) => (
                <p key={index} className="truncate" title={link.url}>
                  {link.folder && link.folder + ' / '}
                  {link.title} · {new URL(link.url).host}
                </p>
              ))}
              {preview.links.length > 8 && (
                <p className="text-muted-foreground">+{preview.links.length - 8} more</p>
              )}
            </div>
            <Input
              aria-label="Destination folder"
              maxLength={120}
              value={folder}
              placeholder="Optional folder, e.g. Projects/Dovo"
              onChange={(e) => setFolder(e.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={busy || !preview.links.length}
                onClick={() =>
                  void run(async () => {
                    const count = await onImport(
                      preview.links.map((link) => ({
                        ...link,
                        folder: [folder.trim(), link.folder].filter(Boolean).join('/'),
                      })),
                    )
                    setMessage('Added ' + count + (count === 1 ? ' bookmark.' : ' bookmarks.'))
                    setPreview(undefined)
                    setFolder('')
                  })
                }
              >
                Save bookmarks
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !preview.links.length}
                onClick={() =>
                  void run(async () => {
                    const count = onOpenLinks(preview.links)
                    setMessage(
                      count === 0
                        ? 'All pages are already open.'
                        : 'Opened ' +
                            count +
                            (count === 1 ? ' background tab.' : ' background tabs.'),
                    )
                    setPreview(undefined)
                    setFolder('')
                  })
                }
              >
                Open as tabs
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => setPreview(undefined)}
              >
                {uiText('Cancel')}
              </Button>
            </div>
          </div>
        )}
        {preview?.kind === 'migration' && (
          <MigrationPreview
            key={JSON.stringify([
              preview.migration.sources,
              preview.migration.bookmarks.length,
              preview.migration.history.length,
              preview.migration.tabs.length,
            ])}
            migration={preview.migration}
            busy={busy}
            onRun={run}
            onImportBookmarks={onImport}
            onImportHistory={onImportHistory}
            onImportTabs={onOpenLinks}
            onDone={(status) => {
              setMessage(status)
              setPreview(undefined)
              setFolder('')
            }}
            onCancel={() => setPreview(undefined)}
          />
        )}
        {browserTransferSupported && runtimeId && (
          <BrowserLinkTransfer
            runtimeId={runtimeId}
            key={runtimeId}
            bookmarks={saved}
            tabs={pages}
            review={(links) => {
              if (!links) {
                setPreview((current) =>
                  current?.kind === 'links' && current.encrypted ? undefined : current,
                )
                return
              }
              const valid = links.flatMap((link) => bookmarkLink(link) ?? [])
              setPreview({
                kind: 'links',
                links: valid,
                skipped: links.length - valid.length,
                encrypted: true,
              })
              setMessage('')
            }}
          />
        )}
        {message && <p role="status">{message}</p>}
      </div>
    </details>
  )
}
