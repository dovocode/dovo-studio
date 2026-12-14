import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { BookmarkManager } from './bookmark-manager'
import type { BookmarkLink, BrowserHistoryEntry, RestorableBrowserLink } from './bookmark-transfer'
import type { BrowserMigrationTab } from './browser-migration'
import { BrowserMigrationPanel } from './browser-migration-panel'
import { BrowserFavicon } from './browser-favicon'
import { useBrowserProfileName } from './browser-profile-label'
import { useWorkspace } from '@dovo/studio-core'
import { runtimeComputerName } from '@dovo/protocol'
import { useState, type ReactNode } from 'react'
import { Trash2 } from 'lucide-react'
import {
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
  const { runtimes } = useWorkspace()
  const profile = useBrowserProfileName(tab)
  const owner = runtimes.find((entry) => entry.profile.id === tab.runtimeId)
  const computer =
    tab.kind === 'web'
      ? 'Local · this device'
      : `Remote · ${owner ? runtimeComputerName(owner) : 'Unavailable computer'}`
  const source = `${computer} · ${profile}`
  if (
    !`${tab.title} ${tab.url} ${source} ${tab.folder ?? ''}`
      .toLowerCase()
      .includes(query.trim().toLowerCase())
  )
    return null
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        className="min-w-0 flex-1 rounded-md px-3 py-2 text-left hover:bg-accent focus-visible:bg-accent"
        onClick={onOpen}
      >
        <span className="flex min-w-0 items-center gap-2 text-sm">
          <BrowserFavicon tab={tab} />
          <span className="truncate">{tab.title || tab.url || 'Untitled page'}</span>
        </span>
        <span className="block truncate text-xs text-muted-foreground">{tab.url}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {tab.folder && tab.folder + ' · '}
          {source}
        </span>
      </button>
      {onMove &&
        (editing ? (
          <form
            className="w-40"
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
              defaultValue={tab.folder}
              maxLength={256}
              placeholder="Folder or leave blank"
            />
            <Button size="sm" variant="ghost" type="submit">
              Save
            </Button>
            <Button size="sm" variant="ghost" type="button" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </form>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            aria-label={'Move bookmark ' + tab.title}
            onClick={() => setEditing(true)}
          >
            Move
          </Button>
        ))}
      {onRemove && (
        <Button
          size="icon"
          variant="ghost"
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
  const { snapshot } = useWorkspace()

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
      <DialogContent className="max-h-[90vh] overflow-y-auto max-w-xl">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          Open a saved page on its original computer and browser profile.
        </DialogDescription>
        <Input
          aria-label={`Search ${title.toLowerCase()}`}
          placeholder="Search pages, computers or profiles…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {view === 'bookmarks' && bookmarkSync}
        {view === 'bookmarks' && (
          <BookmarkManager
            key={JSON.stringify([
              snapshot?.runtimeId,
              snapshot?.browserTransferSupported,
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
        )}
        {view === 'history' && (
          <>
            <div className="flex flex-wrap gap-2">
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
                <SelectTrigger aria-label="History time range" className="w-36">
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
                <p className="w-full text-xs text-muted-foreground">
                  Clear visits saved on this device, including extension history in all local
                  profiles. Bookmarks and recently closed tabs stay available.
                </p>
              )}
              {clearMessage && (
                <p className="w-full text-xs" role="status">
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
          </>
        )}
        <div className="max-h-[55vh] space-y-4 overflow-y-auto">
          {sections.map(({ title, tabs }) => (
            <section key={title} aria-label={title}>
              <h3 className="mb-1 text-sm font-medium">{title}</h3>
              <div>
                {tabs.map((tab, index) => (
                  <BrowserLibraryEntry
                    key={`${browserPageKey(tab)}:${index}`}
                    tab={tab}
                    query={query}
                    onOpen={() => {
                      onOpen(tab)
                      onClose()
                    }}
                    onMove={title === 'Bookmarks' ? (folder) => onMove(tab, folder) : undefined}
                    onRemove={title === 'Bookmarks' ? () => onRemoveBookmark(tab) : undefined}
                  />
                ))}
                {/* Profile catalogs load in each entry; show this only when no entries match. */}
                <p className="hidden px-3 py-2 text-xs text-muted-foreground only:block">
                  {query.trim() ? 'No matching pages.' : `No ${title.toLowerCase()} yet.`}
                </p>
              </div>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
