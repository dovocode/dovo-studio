import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { BookmarkManager } from './bookmark-manager'
import type { BookmarkLink, BrowserHistoryEntry, RestorableBrowserLink } from './bookmark-transfer'
import type { BrowserMigrationTab } from './browser-migration'
import { BrowserMigrationPanel } from './browser-migration-panel'
import { BrowserFavicon } from './browser-favicon'
import { useBrowserProfileName } from './browser-profile-label'
import { useSelectedWorkspace } from '../workspace-selector'
import { runtimeComputerName } from '@dovo/protocol'
import { useState, type ReactNode } from 'react'
import {
  Bookmark,
  ExternalLink,
  Folder,
  Globe,
  History,
  Laptop,
  Pencil,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import {
  Badge,
  Button,
  Select,
  SelectTrigger,
  SelectValue,
  SelectItem,
  SelectContent,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
} from '@dovo/studio-ui'
import { browserPageKey, type BrowserTab } from './shared-browser-tabs'

function formatBookmarkUrl(url: string): string {
  try {
    const parsed = new URL(url)
    const path = parsed.pathname === '/' && !parsed.search && !parsed.hash ? '' : parsed.pathname
    return `${parsed.host}${path}${parsed.search}${parsed.hash}`
  } catch {
    return url
  }
}

function normalizeBookmarkDedupeUrl(url: string): string {
  try {
    const parsed = new URL(url)
    parsed.hash = ''
    const path = parsed.pathname.replace(/\/+$/, '') || '/'
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${path}${parsed.search}`
  } catch {
    return url.trim()
  }
}

export function collectBookmarkFolders(
  bookmarks: readonly BrowserTab[],
): { name: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const tab of bookmarks) {
    const folder = tab.folder?.trim()
    if (!folder) continue
    counts.set(folder, (counts.get(folder) ?? 0) + 1)
  }
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, count]) => ({ name, count }))
}

export function findDuplicateBookmarks(bookmarks: readonly BrowserTab[]): BrowserTab[] {
  const seen = new Set<string>()
  const duplicates: BrowserTab[] = []
  for (const tab of bookmarks) {
    const key = normalizeBookmarkDedupeUrl(tab.url)
    if (seen.has(key)) duplicates.push(tab)
    else seen.add(key)
  }
  return duplicates
}

export type BrowserLibraryProps = {
  bookmarkSync?: ReactNode
  view: 'bookmarks' | 'history'
  onClose: () => void
  bookmarks: readonly BrowserTab[]
  closed: readonly BrowserTab[]
  visits: readonly BrowserTab[]
  onOpen: (tab: BrowserTab) => void
  target: BrowserTab
  openTabs: readonly BrowserTab[]
  onImport: (links: BookmarkLink[]) => Promise<number>
  onImportHistory?: (entries: BrowserHistoryEntry[]) => Promise<number>
  onImportTabs?: (tabs: BrowserMigrationTab[]) => number
  onOpenLinks: (links: RestorableBrowserLink[]) => number
  onMove: (tab: BrowserTab, folder: string) => void
  onEditBookmark?: (tab: BrowserTab, patch: { title: string; url: string; folder: string }) => void
  onRemoveBookmark: (tab: BrowserTab) => void
  localProfileHistory: boolean
  onClearHistory: (since?: number) => Promise<void>
  onReopen: () => void
}

function BrowserLibraryEntry({
  tab,
  query,
  onOpen,
  onMove,
  onEdit,
  onRemove,
}: {
  tab: BrowserTab
  query: string
  onOpen: () => void
  onMove?: (folder: string) => void
  onEdit?: (patch: { title: string; url: string; folder: string }) => void
  onRemove?: () => void
}) {
  const uiText = useInterfaceText()

  const [editing, setEditing] = useState(false)
  const ownerName = useSelectedWorkspace((store) => {
    if (tab.kind === 'web') return ''
    const owner = store.runtimes.find((entry) => entry.profile.id === tab.runtimeId)
    return owner ? runtimeComputerName(owner) : 'Unavailable computer'
  }, Object.is)
  const profile = useBrowserProfileName(tab)
  const computer = tab.kind === 'web' ? 'Local · this device' : `Remote · ${ownerName}`
  const source = `${computer} · ${profile}`
  if (
    !`${tab.title} ${tab.url} ${source} ${tab.folder ?? ''}`
      .toLowerCase()
      .includes(query.trim().toLowerCase())
  )
    return null
  const displayUrl = formatBookmarkUrl(tab.url)
  return (
    <div className="group flex min-w-0 items-center gap-2.5 px-3 py-2.5 transition-colors hover:bg-surface-l2/75">
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-border-focus/60 focus-visible:rounded-[var(--radius-inner)]"
        onClick={onOpen}
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l1 shadow-2xs transition-colors group-hover:border-border-default">
          <BrowserFavicon tab={tab} />
        </span>
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-control font-medium text-ink-primary">
              {tab.title || displayUrl || 'Untitled page'}
            </span>
            {tab.folder && (
              <Badge variant="secondary" className="shrink-0 px-1.5 py-0 text-micro font-normal">
                <Folder size={10} className="mr-1 inline" />
                {tab.folder}
              </Badge>
            )}
          </span>
          <span className="block truncate font-mono text-micro text-ink-tertiary" title={tab.url}>
            {displayUrl}
          </span>
          <span className="flex min-w-0 items-center gap-1.5 pt-0.5 text-micro text-ink-tertiary">
            {tab.kind === 'web' ? (
              <Laptop size={10} className="shrink-0 opacity-75" aria-hidden="true" />
            ) : (
              <Globe size={10} className="shrink-0 opacity-75" aria-hidden="true" />
            )}
            <span className="truncate">{computer}</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex max-w-36 shrink-0 items-center truncate rounded-md border border-border-hairline bg-surface-l3/80 px-1.5 py-0.5 text-micro font-medium leading-none text-ink-secondary">
              {profile}
            </span>
          </span>
        </span>
      </button>
      {(onEdit || onMove) &&
        (editing ? (
          <form
            className="flex w-56 shrink-0 flex-col gap-1.5 rounded-[var(--radius-inner)] border border-border-default bg-surface-l1 p-2 shadow-xs"
            onSubmit={(event) => {
              event.preventDefault()
              const formData = new FormData(event.currentTarget)
              const folder = String(formData.get('folder') ?? '').trim()
              if (onEdit) {
                const nextTitle = String(formData.get('title') ?? '').trim()
                const nextUrl = String(formData.get('url') ?? '').trim() || tab.url
                onEdit({ title: nextTitle || tab.title, url: nextUrl, folder })
              } else if (onMove) {
                onMove(folder)
              }
              setEditing(false)
            }}
          >
            {onEdit && (
              <>
                <Input
                  autoFocus
                  name="title"
                  aria-label="Bookmark title"
                  className="h-7 text-xs"
                  defaultValue={tab.title}
                  maxLength={256}
                  placeholder="Title"
                />
                <Input
                  name="url"
                  aria-label="Bookmark URL"
                  className="h-7 font-mono text-xs"
                  defaultValue={tab.url}
                  maxLength={2048}
                  placeholder="https://…"
                />
              </>
            )}
            <Input
              autoFocus={!onEdit}
              name="folder"
              aria-label="Bookmark folder"
              className="h-7 text-xs"
              defaultValue={tab.folder}
              maxLength={256}
              placeholder="Folder or leave blank"
            />
            <div className="flex justify-end gap-1">
              <Button
                size="sm"
                variant="ghost"
                type="button"
                className="h-6 px-2 text-micro"
                onClick={() => setEditing(false)}
              >
                {uiText('Cancel')}
              </Button>
              <Button size="sm" type="submit" className="h-6 px-2 text-micro">
                {uiText('Save')}
              </Button>
            </div>
          </form>
        ) : (
          <Button
            size="sm"
            variant="outline"
            className="h-7 shrink-0 gap-1 rounded-[var(--radius-control)] border-border-hairline bg-surface-l2/70 px-2 text-micro text-ink-secondary transition-colors hover:border-border-default hover:bg-surface-l3 hover:text-ink-primary"
            aria-label={'Edit bookmark ' + tab.title}
            onClick={() => setEditing(true)}
          >
            <Pencil size={11} aria-hidden="true" />
            {onEdit ? 'Edit' : 'Move'}
          </Button>
        ))}
      {onRemove && (
        <Button
          size="icon-sm"
          variant="ghost"
          className="shrink-0 text-ink-tertiary hover:bg-status-danger-soft hover:text-status-danger"
          aria-label={`Remove bookmark ${tab.title || tab.url}`}
          onClick={onRemove}
        >
          <Trash2 size={14} />
        </Button>
      )}
    </div>
  )
}

export function BrowserLibrary({
  bookmarkSync,
  view,
  onClose,
  bookmarks,
  closed,
  visits,
  onOpen,
  target,
  openTabs,
  onMove,
  onEditBookmark,
  onImport,
  onImportHistory,
  onImportTabs,
  onOpenLinks,
  onRemoveBookmark,
  localProfileHistory,
  onClearHistory,
  onReopen,
}: BrowserLibraryProps) {
  const uiText = useInterfaceText()
  const { runtimeId, browserTransferSupported } = useSelectedWorkspace((store) => ({
    runtimeId: store.snapshot?.runtimeId,
    browserTransferSupported: store.snapshot?.browserTransferSupported === true,
  }))

  const [query, setQuery] = useState('')
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null)
  const [confirmOpenMany, setConfirmOpenMany] = useState(false)
  const [removedDuplicates, setRemovedDuplicates] = useState<BookmarkLink[]>([])
  const [hours, setHours] = useState(0)
  const [clearing, setClearing] = useState(false)
  const [clearMessage, setClearMessage] = useState('')
  const title = view === 'history' ? 'History' : 'Bookmarks'
  const folders = view === 'bookmarks' ? collectBookmarkFolders(bookmarks) : []
  const uncategorizedCount =
    view === 'bookmarks' ? bookmarks.filter((tab) => !tab.folder?.trim()).length : 0
  const duplicateBookmarks = view === 'bookmarks' ? findDuplicateBookmarks(bookmarks) : []
  const filteredBookmarks =
    view === 'bookmarks'
      ? selectedFolder === null
        ? bookmarks
        : selectedFolder === ''
          ? bookmarks.filter((tab) => !tab.folder?.trim())
          : bookmarks.filter((tab) => (tab.folder?.trim() ?? '') === selectedFolder)
      : bookmarks
  const sections =
    view === 'history'
      ? [
          { title: uiText('History'), tabs: visits },
          { title: 'Recently closed', tabs: closed },
        ]
      : [{ title: 'Bookmarks', tabs: filteredBookmarks }]
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="studio-menu-surface flex max-h-[85dvh] max-w-2xl min-w-0 flex-col gap-0 overflow-hidden rounded-[var(--radius-overlay)] border-border-default bg-[var(--surface-overlay-effective)] p-0 text-ink-primary shadow-[var(--skin-shadow-elevation-4)]">
        <header className="flex shrink-0 items-center gap-3 border-b border-border-hairline bg-surface-l2/60 px-5 py-4 pr-16">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l3 text-ink-accent">
            {view === 'history' ? <History size={15} /> : <Bookmark size={15} />}
          </span>
          <div className="min-w-0 flex-1">
            <DialogTitle className="pr-0 text-sm font-semibold tracking-tight text-ink-primary">
              {title}
            </DialogTitle>
            <DialogDescription className="truncate text-xs text-ink-tertiary">
              {view === 'history'
                ? 'Revisit recent pages or reopen recently closed tabs.'
                : 'Open a saved page on its original computer and browser profile.'}
            </DialogDescription>
          </div>
          <span className="shrink-0 rounded-full border border-border-hairline bg-surface-l3 px-2.5 py-0.5 text-micro font-medium tabular-nums text-ink-secondary">
            {view === 'bookmarks' ? `${bookmarks.length} saved` : `${visits.length} visits`}
          </span>
        </header>
        <div className="shrink-0 border-b border-border-hairline bg-surface-l1/50 px-4 py-3">
          <div className="relative">
            <Search
              size={14}
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-tertiary"
            />
            <Input
              aria-label={`Search ${title.toLowerCase()}`}
              className="h-9 rounded-[var(--radius-control)] border-border-hairline bg-surface-l2/60 pl-9 pr-8 text-xs text-ink-primary placeholder:text-ink-tertiary focus-visible:border-border-default focus-visible:bg-surface-l1"
              placeholder="Search pages, computers or profiles…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            {query && (
              <button
                type="button"
                aria-label={uiText('Clear search')}
                onClick={() => setQuery('')}
                className="absolute right-2 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-md text-ink-tertiary transition-colors hover:bg-surface-l3 hover:text-ink-primary"
              >
                <X size={12} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden p-4 [&>*]:min-w-0">
          {view === 'bookmarks' &&
            (folders.length > 0 ||
              duplicateBookmarks.length > 0 ||
              removedDuplicates.length > 0) && (
              <div className="space-y-2">
                {folders.length > 0 && (
                  <div
                    className="flex flex-wrap items-center gap-1.5"
                    role="group"
                    aria-label="Bookmark folders"
                  >
                    <Button
                      type="button"
                      size="sm"
                      variant={selectedFolder === null ? 'secondary' : 'outline'}
                      className="h-7 rounded-full px-2.5 text-micro"
                      onClick={() => {
                        setSelectedFolder(null)
                        setConfirmOpenMany(false)
                      }}
                    >
                      All ({bookmarks.length})
                    </Button>
                    {folders.map((folder) => (
                      <Button
                        key={folder.name}
                        type="button"
                        size="sm"
                        variant={selectedFolder === folder.name ? 'secondary' : 'outline'}
                        className="h-7 gap-1 rounded-full px-2.5 text-micro"
                        onClick={() => {
                          setSelectedFolder((current) =>
                            current === folder.name ? null : folder.name,
                          )
                          setConfirmOpenMany(false)
                        }}
                      >
                        <Folder size={11} aria-hidden="true" />
                        {folder.name} ({folder.count})
                      </Button>
                    ))}
                    {uncategorizedCount > 0 && (
                      <Button
                        type="button"
                        size="sm"
                        variant={selectedFolder === '' ? 'secondary' : 'outline'}
                        className="h-7 rounded-full px-2.5 text-micro"
                        onClick={() => {
                          setSelectedFolder((current) => (current === '' ? null : ''))
                          setConfirmOpenMany(false)
                        }}
                      >
                        Uncategorized ({uncategorizedCount})
                      </Button>
                    )}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  {selectedFolder !== null &&
                    filteredBookmarks.length > 0 &&
                    (confirmOpenMany ? (
                      <div className="flex items-center gap-1.5 rounded-[var(--radius-control)] border border-border-default bg-surface-l2 px-2.5 py-1 text-micro">
                        <span>Open all {filteredBookmarks.length} bookmarks as tabs?</span>
                        <Button
                          type="button"
                          size="sm"
                          className="h-6 px-2 text-micro"
                          onClick={() => {
                            onOpenLinks(
                              filteredBookmarks.map((tab) => ({ url: tab.url, title: tab.title })),
                            )
                            setConfirmOpenMany(false)
                            onClose()
                          }}
                        >
                          Open all
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-micro"
                          onClick={() => setConfirmOpenMany(false)}
                        >
                          Cancel
                        </Button>
                      </div>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1.5 text-micro"
                        onClick={() => {
                          if (filteredBookmarks.length > 10) {
                            setConfirmOpenMany(true)
                            return
                          }
                          onOpenLinks(
                            filteredBookmarks.map((tab) => ({ url: tab.url, title: tab.title })),
                          )
                          onClose()
                        }}
                      >
                        <ExternalLink size={12} aria-hidden="true" />
                        Open all ({filteredBookmarks.length})
                      </Button>
                    ))}
                  {duplicateBookmarks.length > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 gap-1.5 text-micro"
                      onClick={() => {
                        const backup: BookmarkLink[] = duplicateBookmarks.map((tab) => ({
                          url: tab.url,
                          title: tab.title,
                          ...(tab.folder ? { folder: tab.folder } : {}),
                        }))
                        for (const dup of duplicateBookmarks) onRemoveBookmark(dup)
                        setRemovedDuplicates(backup)
                      }}
                    >
                      <Sparkles size={12} aria-hidden="true" />
                      Remove {duplicateBookmarks.length}{' '}
                      {duplicateBookmarks.length === 1 ? 'duplicate' : 'duplicates'}
                    </Button>
                  )}
                  {removedDuplicates.length > 0 && (
                    <div className="flex items-center gap-1.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2 px-2.5 py-1 text-micro text-ink-secondary">
                      <span>Removed {removedDuplicates.length} duplicate bookmarks.</span>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-5 gap-1 px-1.5 text-micro"
                        onClick={() => {
                          const restore = removedDuplicates
                          setRemovedDuplicates([])
                          void onImport(restore)
                        }}
                      >
                        <RotateCcw size={11} aria-hidden="true" />
                        Undo
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            )}
          {view === 'history' && (
            <div className="space-y-3 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/40 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!closed.length}
                  onClick={() => {
                    onReopen()
                    onClose()
                  }}
                >
                  Reopen last closed tab
                </Button>
                <Select
                  value={String(hours)}
                  onValueChange={(value) => {
                    setHours(Number(value))
                    setClearMessage('')
                  }}
                  disabled={clearing}
                >
                  <SelectTrigger aria-label="History time range" className="h-8 w-36 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">All time</SelectItem>
                    <SelectItem value="1">Last hour</SelectItem>
                    <SelectItem value="24">Last 24 hours</SelectItem>
                    <SelectItem value="168">Last 7 days</SelectItem>
                    <SelectItem value="672">Last 4 weeks</SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={clearing || (!localProfileHistory && !visits.length)}
                  onClick={async () => {
                    setClearing(true)
                    setClearMessage('')
                    try {
                      await onClearHistory(hours ? Date.now() - hours * 3600000 : undefined)
                      setClearMessage('History cleared.')
                    } catch (error) {
                      setClearMessage(
                        `Could not clear history. ${error instanceof Error ? error.message : String(error)}`,
                      )
                    } finally {
                      setClearing(false)
                    }
                  }}
                >
                  Clear history
                </Button>
                {localProfileHistory && (
                  <p className="w-full text-micro text-ink-tertiary">
                    Clear visits saved on this device, including extension history in all local
                    profiles. Bookmarks and recently closed tabs stay available.
                  </p>
                )}
                {clearMessage && (
                  <p className="w-full text-xs text-ink-secondary" role="status">
                    {clearMessage}
                  </p>
                )}
              </div>
              {target && (
                <BrowserMigrationPanel
                  key={JSON.stringify([target.id, target.kind, target.runtimeId, target.profileId])}
                  target={target}
                  bookmarks={bookmarks}
                  visits={visits}
                  tabs={openTabs}
                  onImportBookmarks={onImport}
                  onImportHistory={onImportHistory}
                  onImportTabs={onImportTabs ?? onOpenLinks}
                />
              )}
            </div>
          )}
          <div className="space-y-4">
            {sections.map(({ title: sectionTitle, tabs }) => (
              <section key={sectionTitle} aria-label={sectionTitle}>
                {sections.length > 1 && (
                  <h3 className="mb-1.5 px-1 text-xs font-medium text-ink-tertiary">
                    {sectionTitle}
                  </h3>
                )}
                <div className="divide-y divide-border-hairline overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/30">
                  {tabs.map((tab, index) => (
                    <BrowserLibraryEntry
                      key={`${browserPageKey(tab)}:${index}`}
                      tab={tab}
                      query={query}
                      onOpen={() => {
                        onOpen(tab)
                        onClose()
                      }}
                      onMove={
                        sectionTitle === 'Bookmarks' ? (folder) => onMove(tab, folder) : undefined
                      }
                      onEdit={
                        sectionTitle === 'Bookmarks' && onEditBookmark
                          ? (patch) => onEditBookmark(tab, patch)
                          : undefined
                      }
                      onRemove={
                        sectionTitle === 'Bookmarks' ? () => onRemoveBookmark(tab) : undefined
                      }
                    />
                  ))}
                  {/* Profile catalogs load in each entry; show this only when no entries match. */}
                  <p className="hidden px-4 py-8 text-center text-xs text-ink-tertiary only:block">
                    {query.trim() ? 'No matching pages.' : `No ${sectionTitle.toLowerCase()} yet.`}
                  </p>
                </div>
              </section>
            ))}
          </div>
          {view === 'bookmarks' && (
            <div className="space-y-1.5 pt-2">
              <p className="px-1 text-xs font-medium text-ink-tertiary">Sync & Manage</p>
              <div className="divide-y divide-border-hairline overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/40">
                {bookmarkSync}
                <BookmarkManager
                  key={JSON.stringify([
                    runtimeId,
                    browserTransferSupported,
                    target.id,
                    target.kind,
                    target.runtimeId,
                    target.profileId,
                  ])}
                  target={target}
                  bookmarks={bookmarks}
                  visits={visits}
                  tabs={openTabs}
                  onImport={onImport}
                  onImportHistory={onImportHistory}
                  onOpenLinks={onImportTabs ?? onOpenLinks}
                />
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
