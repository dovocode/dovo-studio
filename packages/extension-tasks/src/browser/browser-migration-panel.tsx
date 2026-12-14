import { useRef, useState } from 'react'
import { isPrivateBrowserProfile, type BrowserTabGroupColor } from '@dovo/protocol'
import { Checkbox, Button, Input } from '@dovo/studio-ui'
import { useBrowserProfileName } from './browser-profile-label'
import {
  assertSafeMigrationFileName,
  buildDovoMigrationBundle,
  MAX_MIGRATION_BATCH_BYTES,
  MAX_MIGRATION_FILE_BYTES,
  migrationSourceLabel,
  parseMigrationFiles,
  serializeDovoMigrationBundle,
  type BookmarkLink,
  type BrowserHistoryEntry,
  type BrowserMigrationImport,
  type BrowserMigrationTab,
} from './browser-migration'
import type { BrowserTab } from './shared-browser-tabs'

const GROUP_DOT_COLORS: Record<BrowserTabGroupColor, string> = {
  blue: 'bg-blue-500',
  green: 'bg-green-500',
  purple: 'bg-purple-500',
  orange: 'bg-orange-500',
}

export async function readChosenMigrationFiles(
  fileList: FileList | readonly File[],
): Promise<BrowserMigrationImport> {
  const files = Array.from(fileList)
  if (!files.length) throw new Error('Choose at least one Chrome export or Dovo migration file.')
  let totalBytes = 0
  for (const file of files) {
    assertSafeMigrationFileName(file.name)
    const isHtml = /\.html?$/i.test(file.name)
    if (isHtml && file.size > 5 * 1024 * 1024) {
      throw new Error('Choose a bookmark file up to 5 MB.')
    }
    if (file.size > MAX_MIGRATION_FILE_BYTES) {
      throw new Error('Choose export files up to 15 MB each.')
    }
    totalBytes += file.size
    if (totalBytes > MAX_MIGRATION_BATCH_BYTES) {
      throw new Error('Choose up to 25 MB of export files at once.')
    }
  }
  const inputs = await Promise.all(
    files.map(async (file) => ({
      name: file.name,
      text: await file.text(),
    })),
  )
  return parseMigrationFiles(inputs)
}

export function downloadDovoMigrationBackup({
  bookmarks,
  visits,
  tabs,
  target,
  profileName,
}: {
  bookmarks: readonly BrowserTab[]
  visits: readonly BrowserTab[]
  tabs: readonly BrowserTab[]
  target: BrowserTab
  profileName: string
}) {
  const bundle = buildDovoMigrationBundle({
    bookmarks,
    visits,
    tabs,
    target,
    profileName,
  })
  const link = document.createElement('a')
  link.download = 'dovo-browser-migration.json'
  link.href = URL.createObjectURL(
    new Blob([serializeDovoMigrationBundle(bundle)], { type: 'application/json' }),
  )
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  return bundle
}

function safeHost(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

export function MigrationPreview({
  migration,
  busy,
  onRun,
  onImportBookmarks,
  onImportHistory,
  onImportTabs,
  onDone,
  onCancel,
}: {
  migration: BrowserMigrationImport
  busy: boolean
  onRun: (action: () => Promise<void>) => Promise<void>
  onImportBookmarks: (links: BookmarkLink[]) => Promise<number>
  onImportHistory?: (entries: BrowserHistoryEntry[]) => Promise<number>
  onImportTabs: (tabs: BrowserMigrationTab[]) => number
  onDone: (status: string) => void
  onCancel: () => void
}) {
  const [includeBookmarks, setIncludeBookmarks] = useState(migration.bookmarks.length > 0)
  const [includeHistory, setIncludeHistory] = useState(
    migration.history.length > 0 && Boolean(onImportHistory),
  )
  const [includeTabs, setIncludeTabs] = useState(migration.tabs.length > 0)
  const [folder, setFolder] = useState('')

  const pinnedCount = migration.tabs.filter((tab) => tab.pinned).length
  const groupedCount = migration.tabs.filter((tab) => !tab.pinned && tab.groupName).length
  const nothingSelected =
    (!includeBookmarks || !migration.bookmarks.length) &&
    (!includeHistory || !migration.history.length || !onImportHistory) &&
    (!includeTabs || !migration.tabs.length)
  const totalSkipped =
    migration.skipped.bookmarks + migration.skipped.history + migration.skipped.tabs

  const runImport = () =>
    onRun(async () => {
      const parts: string[] = []
      if (includeBookmarks && migration.bookmarks.length) {
        const prefix = folder.trim()
        const count = await onImportBookmarks(
          migration.bookmarks.map((link) => ({
            ...link,
            folder: [prefix, link.folder].filter(Boolean).join('/'),
          })),
        )
        parts.push(`Added ${count} ${count === 1 ? 'bookmark' : 'bookmarks'}`)
      }
      if (includeHistory && migration.history.length && onImportHistory) {
        const count = await onImportHistory(migration.history)
        parts.push(`Added ${count} history ${count === 1 ? 'visit' : 'visits'}`)
      }
      if (includeTabs && migration.tabs.length) {
        const count = onImportTabs(migration.tabs)
        const tabDetails =
          count === migration.tabs.length
            ? [
                pinnedCount ? `${pinnedCount} pinned` : '',
                groupedCount ? `${groupedCount} grouped` : '',
              ].filter(Boolean)
            : []
        parts.push(
          count === 0
            ? 'All selected tabs are already open'
            : `Opened ${count} ${count === 1 ? 'tab' : 'tabs'}${tabDetails.length ? ` (${tabDetails.join(', ')})` : ''}`,
        )
      }
      onDone(parts.length ? `${parts.join(' · ')}.` : 'Nothing was selected to import.')
    })

  return (
    <div className="space-y-2 rounded-md border bg-muted/20 p-2">
      <p className="font-medium">
        Ready to import · {migration.sources.map(migrationSourceLabel).join(', ')}
      </p>
      <p className="text-muted-foreground">
        Duplicates are skipped.
        {totalSkipped > 0 ? ` ${totalSkipped} unsupported or non-web items skipped.` : ''}
      </p>
      <div className="space-y-1">
        {migration.bookmarks.length > 0 && (
          <label className="flex cursor-pointer items-center gap-2">
            <Checkbox
              checked={includeBookmarks}
              disabled={busy}
              onCheckedChange={(checked) => setIncludeBookmarks(checked === true)}
            />
            <span>
              Bookmarks: {migration.bookmarks.length}{' '}
              {migration.bookmarks.length === 1 ? 'link' : 'links'}
              {migration.skipped.bookmarks > 0
                ? ` (${migration.skipped.bookmarks} unsupported)`
                : ''}
            </span>
          </label>
        )}
        {migration.history.length > 0 && (
          <label className="flex cursor-pointer items-center gap-2">
            <Checkbox
              checked={includeHistory && Boolean(onImportHistory)}
              disabled={busy || !onImportHistory}
              onCheckedChange={(checked) => setIncludeHistory(checked === true)}
            />
            <span>
              History: {migration.history.length}{' '}
              {migration.history.length === 1 ? 'visit' : 'visits'}
              {migration.skipped.history > 0 ? ` (${migration.skipped.history} unsupported)` : ''}
              {!onImportHistory ? ' · History import is unavailable in this view' : ''}
            </span>
          </label>
        )}
        {migration.tabs.length > 0 && (
          <label className="flex cursor-pointer items-center gap-2">
            <Checkbox
              checked={includeTabs}
              disabled={busy}
              onCheckedChange={(checked) => setIncludeTabs(checked === true)}
            />
            <span>
              Open tabs: {migration.tabs.length} {migration.tabs.length === 1 ? 'tab' : 'tabs'}
              {pinnedCount > 0 ? ` · ${pinnedCount} pinned` : ''}
              {groupedCount > 0 ? ` · ${groupedCount} grouped` : ''}
              {migration.skipped.tabs > 0 ? ` (${migration.skipped.tabs} unsupported)` : ''}
            </span>
          </label>
        )}
      </div>
      {migration.warnings.map((warning) => (
        <p key={warning} className="text-muted-foreground">
          {warning}
        </p>
      ))}
      <div className="max-h-28 space-y-0.5 overflow-y-auto">
        {migration.bookmarks.slice(0, 8).map((link, index) => (
          <p key={`b:${index}`} className="truncate" title={link.url}>
            Bookmark · {link.folder ? `${link.folder} / ` : ''}
            {link.title} · {safeHost(link.url)}
          </p>
        ))}
        {migration.history.slice(0, 8).map((entry, index) => (
          <p key={`h:${index}`} className="truncate" title={entry.url}>
            History · {entry.title} · {safeHost(entry.url)}
          </p>
        ))}
        {migration.tabs.slice(0, 8).map((tab, index) => (
          <p key={`t:${index}`} className="truncate" title={tab.url}>
            Tab ·{' '}
            {tab.pinned
              ? 'Pinned · '
              : tab.groupName && (
                  <>
                    <span
                      className={
                        'mr-1 inline-block size-2 rounded-full ' +
                        GROUP_DOT_COLORS[tab.groupColor ?? 'blue']
                      }
                    />
                    {tab.groupName} ·{' '}
                  </>
                )}
            {tab.title} · {safeHost(tab.url)}
          </p>
        ))}
      </div>
      {includeBookmarks && migration.bookmarks.length > 0 && (
        <Input
          aria-label="Destination folder"
          maxLength={120}
          value={folder}
          placeholder="Optional bookmark folder, e.g. Chrome"
          onChange={(event) => setFolder(event.target.value)}
        />
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy || nothingSelected} onClick={() => void runImport()}>
          Import selected
        </Button>
        {!onImportHistory && migration.history.length > 0 && !migration.bookmarks.length && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void onRun(async () => {
                const count = await onImportBookmarks(
                  migration.history.map((entry) => ({
                    url: entry.url,
                    title: entry.title,
                    folder: folder.trim() || 'Chrome History',
                  })),
                )
                onDone(`Added ${count} ${count === 1 ? 'bookmark' : 'bookmarks'} from history.`)
              })
            }
          >
            Save history as bookmarks
          </Button>
        )}
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  )
}

export function BrowserMigrationPanel({
  target,
  bookmarks,
  visits,
  tabs,
  onImportBookmarks,
  onImportHistory,
  onImportTabs,
}: {
  target: BrowserTab
  bookmarks: readonly BrowserTab[]
  visits: readonly BrowserTab[]
  tabs: readonly BrowserTab[]
  onImportBookmarks: (links: BookmarkLink[]) => Promise<number>
  onImportHistory?: (entries: BrowserHistoryEntry[]) => Promise<number>
  onImportTabs: (tabs: BrowserMigrationTab[]) => number
}) {
  const name = useBrowserProfileName(target)
  const input = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<BrowserMigrationImport>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  if (isPrivateBrowserProfile(target.profileId)) return null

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
    <details className="rounded-md border p-2 text-xs">
      <summary className="cursor-pointer font-medium">Import from Chrome or Dovo · {name}</summary>
      <div className="mt-2 space-y-2">
        <p className="text-muted-foreground">
          Choose local Chrome exports (Bookmarks JSON, Bookmark HTML, exported history JSON/CSV,
          open tabs JSON) or a Dovo backup. Login data, passwords, cookies, and secret files are
          never imported.
        </p>
        <input
          ref={input}
          hidden
          multiple
          type="file"
          aria-label="Chrome or Dovo export files"
          onChange={(event) => {
            const files = event.target.files
            if (files?.length) {
              const selected = Array.from(files)
              event.target.value = ''
              void run(async () => {
                setPreview(undefined)
                setPreview(await readChosenMigrationFiles(selected))
              })
            } else {
              event.target.value = ''
            }
          }}
        />
        <div className="flex flex-wrap gap-1">
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            Import Chrome / Dovo
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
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
        </div>
        {preview && (
          <MigrationPreview
            key={JSON.stringify([
              preview.sources,
              preview.bookmarks.length,
              preview.history.length,
              preview.tabs.length,
            ])}
            migration={preview}
            busy={busy}
            onRun={run}
            onImportBookmarks={onImportBookmarks}
            onImportHistory={onImportHistory}
            onImportTabs={onImportTabs}
            onDone={(status) => {
              setMessage(status)
              setPreview(undefined)
            }}
            onCancel={() => setPreview(undefined)}
          />
        )}
        {message && <p role="status">{message}</p>}
      </div>
    </details>
  )
}
