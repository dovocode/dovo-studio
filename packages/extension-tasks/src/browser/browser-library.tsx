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
import { Bookmark, Folder, History, Search, Trash2 } from 'lucide-react'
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
  onRemove,
}: {
  tab: BrowserTab
  query: string
  onOpen: () => void
  onMove?: (folder: string) => void
  onRemove?: () => void
}) {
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
  return (
    <div className="group flex items-center gap-2 rounded-[var(--radius-inner)] border border-transparent px-2.5 py-2 transition-colors hover:border-border-hairline hover:bg-surface-l2/70">
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left outline-none"
        onClick={onOpen}
      >
        <span className="flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l2">
          <BrowserFavicon tab={tab} />
        </span>
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-xs font-medium text-ink-primary">
              {tab.title || tab.url || 'Untitled page'}
            </span>
            {tab.folder && (
              <Badge variant="secondary" className="shrink-0 px-1.5 py-0 text-[10px] font-normal">
                <Folder size={10} className="mr-1 inline" />
                {tab.folder}
              </Badge>
            )}
          </span>
          <span className="block truncate text-[11px] text-ink-tertiary">{tab.url}</span>
          <span className="flex items-center gap-1.5 text-[10px] text-ink-tertiary">
            <span className="truncate">{computer}</span>
            <span>·</span>
            <Badge variant="secondary" className="px-1.5 py-0 text-[10px] font-normal">
              {profile}
            </Badge>
          </span>
        </span>
      </button>
      {onMove &&
        (editing ? (
          <form
            className="flex w-44 flex-col gap-1.5 rounded-[var(--radius-inner)] border border-border-default bg-surface-l1 p-2"
            onSubmit={(event) => {
              event.preventDefault()
              const value = new FormData(event.currentTarget).get('folder')
              if (typeof value === 'string') onMove(value.trim())
              setEditing(false)
            }}
          >
            <Input
              autoFocus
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
                className="h-6 px-2 text-[11px]"
                onClick={() => setEditing(false)}
              >
                Cancel
              </Button>
              <Button size="sm" type="submit" className="h-6 px-2 text-[11px]">
                Save
              </Button>
            </div>
          </form>
        ) : (
          <Button
            size="sm"
            variant="outline"
            className="h-7 shrink-0 rounded-[var(--radius-control)] border-border-hairline bg-surface-l2/60 px-2.5 text-[11px] text-ink-secondary hover:text-ink-primary"
            aria-label={'Move bookmark ' + tab.title}
            onClick={() => setEditing(true)}
          >
            Move
          </Button>
        ))}
      {onRemove && (
        <Button
          size="icon-sm"
          variant="ghost"
          className="shrink-0 text-ink-tertiary hover:text-destructive"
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
  const [hours, setHours] = useState(0)
  const [clearing, setClearing] = useState(false)
  const [clearMessage, setClearMessage] = useState('')
  const title = view === 'history' ? 'History' : 'Bookmarks'
  const sections =
    view === 'history'
      ? [
          { title: uiText('History'), tabs: visits },
          { title: 'Recently closed', tabs: closed },
        ]
      : [{ title: 'Bookmarks', tabs: bookmarks }]
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="studio-menu-surface flex max-h-[85dvh] max-w-2xl flex-col gap-0 overflow-hidden rounded-[var(--radius-overlay)] border-border-default bg-[var(--surface-overlay-effective)] p-0 text-ink-primary shadow-[var(--skin-shadow-elevation-4)]">
        <header className="flex shrink-0 items-center gap-2.5 border-b border-border-hairline bg-surface-l2/60 px-5 py-3.5 pr-12">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l3 text-ink-accent">
            {view === 'history' ? <History size={14} /> : <Bookmark size={14} />}
          </span>
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-sm font-semibold tracking-tight text-ink-primary">
              {title}
            </DialogTitle>
            <DialogDescription className="truncate text-xs text-ink-tertiary">
              Open a saved page on its original computer and browser profile.
            </DialogDescription>
          </div>
          <Badge variant="secondary" className="shrink-0 px-2 py-0.5 text-[11px] font-normal">
            {view === 'bookmarks' ? `${bookmarks.length} saved` : `${visits.length} visits`}
          </Badge>
        </header>
        <div className="shrink-0 border-b border-border-hairline bg-surface-l1/60 px-4 py-2.5">
          <div className="relative">
            <Search
              size={14}
              aria-hidden="true"
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-tertiary"
            />
            <Input
              aria-label={`Search ${title.toLowerCase()}`}
              className="h-8 rounded-[var(--radius-control)] border-border-hairline bg-surface-l0 pl-8 text-xs text-ink-primary placeholder:text-ink-tertiary"
              placeholder="Search pages, computers or profiles…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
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
                  <p className="w-full text-[11px] text-ink-tertiary">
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
                  <h3 className="mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-wider text-ink-tertiary">
                    {sectionTitle}
                  </h3>
                )}
                <div className="space-y-1">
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
                      onRemove={
                        sectionTitle === 'Bookmarks' ? () => onRemoveBookmark(tab) : undefined
                      }
                    />
                  ))}
                  {/* Profile catalogs load in each entry; show this only when no entries match. */}
                  <p className="hidden rounded-[var(--radius-card)] border border-dashed border-border-hairline px-4 py-8 text-center text-xs text-ink-tertiary only:block">
                    {query.trim() ? 'No matching pages.' : `No ${sectionTitle.toLowerCase()} yet.`}
                  </p>
                </div>
              </section>
            ))}
          </div>
          {view === 'bookmarks' && (
            <div className="space-y-1.5 pt-2">
              <p className="px-1 text-[10px] font-semibold uppercase tracking-wider text-ink-tertiary">
                Sync & Manage
              </p>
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
