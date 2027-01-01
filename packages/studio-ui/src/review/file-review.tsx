import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useDeferredValue, useId, useMemo, useState } from 'react'
import { pullFileKind, type FileKind, type ReviewGroup, type FileTreeEntry } from '@dovo/protocol'
import { ChevronLeft, ChevronRight, Layers } from 'lucide-react'
import { ChangeTypeFilters } from './change-types'
import { FileBrowserTree } from '../file-tree'
import { Button } from '../components/ui/button'
import { SearchField } from '../search-field'
import { Checkbox } from '../components/ui/checkbox'
export type ReviewListFile = FileTreeEntry & { viewed: boolean }
export function FileReviewControls({
  files,
  selected,
  onSelect,
  onViewed,
  disabled = false,
  busy = false,
  navigationDisabled = false,
  error = '',
  onRetry,
  actionsRef,
}: {
  files: ReviewListFile[]
  selected: string
  onSelect: (path: string) => void
  onViewed: (viewed: boolean) => void
  disabled?: boolean
  busy?: boolean
  navigationDisabled?: boolean
  error?: string
  onRetry: () => void
  actionsRef?: (element: HTMLDivElement | null) => void
}) {
  const uiText = useInterfaceText()

  const index = files.findIndex((file) => file.path === selected)
  const file = files[index]
  const statusId = useId()
  const changed = file?.changedSinceViewed
  const changedFilesCount = files.filter((item) => item.changedSinceViewed).length
  const nextUnviewed = [...files.slice(index + 1), ...files.slice(0, index)].find(
    (file) => !file.viewed,
  )
  const nextChanged =
    [...files.slice(index + 1), ...files.slice(0, index)].find((item) => item.changedSinceViewed) ??
    (file?.changedSinceViewed ? file : undefined)
  const filePath = file?.path
  const slashIndex = filePath ? Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\')) : -1
  const directoryPart = filePath && slashIndex >= 0 ? filePath.slice(0, slashIndex + 1) : ''
  const fileNamePart = filePath ? (slashIndex >= 0 ? filePath.slice(slashIndex + 1) : filePath) : ''
  return (
    <div className="shrink-0 border-b border-border-hairline bg-surface-l2/40 px-3 py-1.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <span className="min-w-0 flex-1 truncate font-mono text-xs" title={filePath}>
          {filePath ? (
            <>
              {directoryPart && <span className="text-ink-tertiary">{directoryPart}</span>}
              <span className="font-medium text-ink-primary">{fileNamePart}</span>
            </>
          ) : (
            <span className="text-ink-secondary">{uiText('Changed files')}</span>
          )}
        </span>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <span className="text-micro text-ink-tertiary tabular-nums">
            {files.filter((file) => file.viewed).length}/{files.length} viewed
          </span>
          <label
            aria-busy={busy}
            title="Mark file viewed (v)"
            className="flex min-h-7 cursor-pointer items-center gap-1.5 text-ink-secondary hover:text-ink-primary"
          >
            <Checkbox
              aria-label={uiText('File viewed')}
              aria-describedby={changed ? statusId : undefined}
              className="border-border-default bg-surface-l3"
              checked={file?.viewed ?? false}
              disabled={disabled || busy || !file}
              onCheckedChange={(checked) => onViewed(checked === true)}
            />
            <span className="inline-grid">
              <span aria-hidden className="invisible col-start-1 row-start-1">
                {uiText('Saving…')}
              </span>
              <span role="status" className="col-start-1 row-start-1">
                {busy ? uiText('Saving…') : uiText('Viewed')}
              </span>
            </span>
          </label>
          <div className="inline-flex items-center overflow-hidden rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/80">
            <Button
              size="sm"
              variant="ghost"
              className="size-6 rounded-none p-0 text-ink-secondary hover:text-ink-primary"
              aria-label={uiText('Previous file')}
              title="Previous file (k)"
              disabled={navigationDisabled || index <= 0}
              onClick={() => {
                const previous = files[index - 1]
                if (previous) onSelect(previous.path)
              }}
            >
              <ChevronLeft aria-hidden="true" className="size-3.5 rtl:rotate-180" />
            </Button>
            <span aria-hidden="true" className="h-3.5 w-px bg-border-hairline" />
            <Button
              size="sm"
              variant="ghost"
              className="size-6 rounded-none p-0 text-ink-secondary hover:text-ink-primary"
              aria-label={uiText('Next file')}
              title="Next file (j)"
              disabled={navigationDisabled || index < 0 || index >= files.length - 1}
              onClick={() => {
                const next = files[index + 1]
                if (next) onSelect(next.path)
              }}
            >
              <ChevronRight aria-hidden="true" className="size-3.5 rtl:rotate-180" />
            </Button>
          </div>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs text-ink-secondary hover:text-ink-primary"
            title="Jump to next unviewed file (n)"
            disabled={navigationDisabled || !nextUnviewed}
            onClick={() => {
              if (nextUnviewed) onSelect(nextUnviewed.path)
            }}
          >
            {uiText('Next unviewed')}
          </Button>
          {changedFilesCount > 0 && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 gap-1 px-2 text-xs text-status-warning hover:text-status-warning"
              title="Jump to next file changed since viewed"
              disabled={navigationDisabled || !nextChanged}
              onClick={() => {
                if (nextChanged) onSelect(nextChanged.path)
              }}
            >
              <span>Next changed</span>
              <span className="rounded-full bg-status-warning/15 px-1.5 py-0.5 text-micro font-medium tabular-nums">
                {changedFilesCount}
              </span>
            </Button>
          )}
          {actionsRef && (
            <div
              ref={actionsRef}
              className="flex shrink-0 items-center gap-1.5 empty:hidden before:mr-0.5 before:h-3.5 before:w-px before:bg-border-hairline before:content-['']"
            />
          )}
        </div>
      </div>
      {changed && (
        <p id={statusId} role="status" className="mt-1 text-xs text-status-warning">
          {uiText('Changed since viewed')}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-1 flex items-center gap-2 text-xs text-destructive">
          {error}
          <Button size="sm" variant="ghost" onClick={onRetry}>
            {uiText('Retry')}
          </Button>
        </p>
      )}
    </div>
  )
}
export function ReviewFiles({
  files,
  groups,
  related,
  onRelatedChange,
  selected,
  onSelect,
  disabled = false,
  showTypeFilters = true,
  showChangeBars = false,
  weightBy = 'files',
  draftBadges,
}: {
  files: ReviewListFile[]
  groups: ReviewGroup[]
  related: boolean
  onRelatedChange: (value: boolean) => void
  selected: string
  onSelect: (path: string) => void
  disabled?: boolean
  showTypeFilters?: boolean
  showChangeBars?: boolean
  weightBy?: 'files' | 'lines'
  draftBadges?: ReadonlyMap<string, 'draft' | 'stale' | 'pending'>
}) {
  const uiText = useInterfaceText()

  const [query, setQuery] = useState(''),
    [unviewed, setUnviewed] = useState(false)
  const [kind, setKind] = useState<FileKind>()
  const categorized = useMemo(
    () => files.map((file) => ({ ...file, changeKind: file.changeKind ?? pullFileKind(file) })),
    [files],
  )
  const filter = useDeferredValue(query.trim().toLowerCase())
  const filtered = useMemo(
    () =>
      categorized.filter(
        (file) =>
          (!kind || file.changeKind === kind) &&
          (!unviewed || !file.viewed) &&
          file.path.toLowerCase().includes(filter),
      ),
    [categorized, filter, unviewed, kind],
  )
  const grouped = useMemo(() => {
    const remaining = new Map(filtered.map((file) => [file.path, file]))
    const sections: {
      label: string
      basis: ReviewGroup['basis']
      summary?: string
      impact?: string
      files: ReviewListFile[]
    }[] = []
    if (related)
      for (const group of groups) {
        if (group.basis !== 'feature') continue
        const members = group.paths.flatMap((path) => {
          const file = remaining.get(path)
          if (!file) return []
          remaining.delete(path)
          return [file]
        })
        if (members.length) sections.push({ ...group, files: members })
      }
    return { sections, remaining: [...remaining.values()] }
  }, [filtered, related, groups])
  return (
    <>
      <div className="shrink-0 space-y-2 border-b bg-sidebar/40 p-2">
        {showTypeFilters && (
          <ChangeTypeFilters files={files} weightBy={weightBy} value={kind} onChange={setKind} />
        )}
        <SearchField
          role="searchbox"
          aria-label={uiText('Search changed files')}
          placeholder={uiText('Search files…')}
          value={query}
          onValueChange={setQuery}
          clearLabel="Clear file search"
          className="text-xs"
        />
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {groups.some((group) => group.basis === 'feature') && (
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={related}
              onClick={() => onRelatedChange(!related)}
            >
              {related ? uiText('Features') : uiText('Folders')}
            </Button>
          )}
          <label className="flex min-h-8 items-center gap-2">
            <Checkbox
              checked={unviewed}
              onCheckedChange={(checked) => setUnviewed(checked === true)}
            />
            {uiText('Unviewed only')}
          </label>
        </div>
      </div>
      <nav
        aria-label={uiText('Changed files')}
        className="min-h-0 flex-1 overflow-auto overscroll-contain p-1.5"
      >
        {!filtered.length && (
          <p className="p-2 text-xs text-muted-foreground">
            {unviewed && !filter && !kind
              ? uiText('All files viewed.')
              : uiText('No matching files.')}
          </p>
        )}
        {grouped.sections.map((section) => (
          <details
            key={`${section.basis}:${section.label}`}
            open
            className="group/review mb-2 rounded-lg border border-border/40 bg-card/20"
          >
            <summary
              className="flex cursor-pointer list-none items-center gap-1.5 px-2 py-2 text-xs font-medium"
              title="Model-proposed feature group; verify against its diffs"
            >
              <ChevronRight
                aria-hidden
                className="size-3 shrink-0 transition-transform rtl:rotate-180 group-open/review:rotate-90 rtl:group-open/review:rotate-90"
              />
              <Layers aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{section.label}</span>
              <span className="text-micro tabular-nums text-muted-foreground">
                {section.files.filter((file) => file.viewed).length}/{section.files.length}
              </span>
            </summary>
            {section.summary && <p className="px-3 pb-2 text-xs">{section.summary}</p>}
            {section.impact && (
              <p className="px-3 pb-2 text-xs text-muted-foreground">
                <span className="font-medium">Linked impact: </span>
                {section.impact}
              </p>
            )}
            <div className="p-1 pt-0">
              <FileBrowserTree
                files={section.files}
                flat
                showChangeBars={showChangeBars}
                draftBadges={draftBadges}
                selected={selected}
                onSelect={onSelect}
                disabled={disabled}
              />
            </div>
          </details>
        ))}
        <FileBrowserTree
          files={grouped.remaining}
          showChangeBars={showChangeBars}
          draftBadges={draftBadges}
          selected={selected}
          onSelect={onSelect}
          disabled={disabled}
          search={filter}
        />
      </nav>
    </>
  )
}
