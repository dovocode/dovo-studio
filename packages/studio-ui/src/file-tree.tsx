import { useEffect, useMemo, useRef, useState } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { buildFileTree, fileIconKind, type FileTreeEntry, type FileTreeNode } from '@dovo/protocol'
import {
  Check,
  ChevronRight,
  File,
  FileAudio,
  FileCode2,
  FileImage,
  FileJson,
  FileTerminal,
  FileText,
  Folder,
  FolderOpen,
  Settings2,
} from 'lucide-react'
import { changeCategories, ChangeTypeIndicator } from './review/change-types'
import { cn } from './lib/utils'

const icons = {
  code: { icon: FileCode2, color: 'text-[var(--dovo-cat-normal)]' },
  image: { icon: FileImage, color: 'text-[var(--dovo-cat-tests)]' },
  audio: { icon: FileAudio, color: 'text-[var(--dovo-cat-docs)]' },
  data: { icon: FileJson, color: 'text-[var(--dovo-cat-generated)]' },
  config: { icon: Settings2, color: 'text-muted-foreground' },
  terminal: { icon: FileTerminal, color: 'text-[var(--dovo-cat-docs)]' },
  text: { icon: FileText, color: 'text-muted-foreground' },
  file: { icon: File, color: 'text-muted-foreground' },
}
export function FileTypeIcon({ path }: { path: string }) {
  const { icon: Icon, color } = icons[fileIconKind(path)]
  return <Icon aria-hidden className={cn('size-3.5 shrink-0', color)} />
}
function changeCounts(additions?: number, deletions?: number) {
  if (additions === undefined && deletions === undefined) return undefined
  return `${additions ?? 0} additions, ${deletions ?? 0} deletions`
}

export function FileChangeCounts({
  additions,
  deletions,
}: {
  additions?: number
  deletions?: number
}) {
  const label = changeCounts(additions, deletions)
  if (!label) return null
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1.5 text-micro font-mono tabular-nums"
      aria-label={label}
    >
      {!!additions && <span className="text-status-success">+{additions.toLocaleString()}</span>}
      {!!deletions && <span className="text-status-error">−{deletions.toLocaleString()}</span>}
    </span>
  )
}
function ancestors(path: string) {
  const parts = path.split('/')
  return parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join('/'))
}
export function FileBrowserTree({
  files,
  selected = '',
  onSelect,
  disabled = false,
  search = '',
  flat = false,
  defaultExpandedDepth = 1,
  showChangeBars = false,
  draftBadges,
}: {
  files: readonly FileTreeEntry[]
  selected?: string
  onSelect: (path: string) => void
  disabled?: boolean
  search?: string
  flat?: boolean
  defaultExpandedDepth?: number
  showChangeBars?: boolean
  draftBadges?: ReadonlyMap<string, 'draft' | 'stale' | 'pending'>
}) {
  const uiText = useInterfaceText()
  const container = useRef<HTMLDivElement>(null)
  const maximumChanges = showChangeBars
    ? files.reduce(
        (maximum, file) => Math.max(maximum, (file.additions ?? 0) + (file.deletions ?? 0)),
        1,
      )
    : 1
  const lastFocused = useRef<HTMLButtonElement | null>(null)
  const [focused, setFocused] = useState(selected)
  const [expanded, setExpanded] = useState(
    () => new Map(ancestors(selected).map((path) => [path, true])),
  )
  const [searchClosed, setSearchClosed] = useState({ query: '', paths: new Set<string>() })
  const nodes = useMemo<FileTreeNode[]>(
    () =>
      flat
        ? files.map((file) => ({
            ...file,
            kind: 'file',
            name: file.path.split('/').at(-1) ?? file.path,
          }))
        : buildFileTree(files),
    [files, flat],
  )
  useEffect(() => {
    setExpanded((previous) => {
      const next = new Map(previous)
      for (const path of ancestors(selected)) next.set(path, true)
      return next
    })
  }, [selected])
  const isOpen = (node: FileTreeNode, depth: number) =>
    search
      ? searchClosed.query !== search || !searchClosed.paths.has(node.path)
      : (expanded.get(node.path) ??
        (depth < defaultExpandedDepth || selected.startsWith(`${node.path}/`)))
  const visible: string[] = []
  const collect = (items: FileTreeNode[], depth = 0) => {
    for (const node of items) {
      if (node.kind === 'directory' || !disabled) visible.push(node.path)
      if (node.kind === 'directory' && isOpen(node, depth)) collect(node.children, depth + 1)
    }
  }
  collect(nodes)
  const tabPath = [focused, ...ancestors(focused).reverse(), selected, visible[0]].find((path) =>
    visible.includes(path),
  )
  useEffect(() => {
    if (
      lastFocused.current &&
      !lastFocused.current.isConnected &&
      document.activeElement === document.body
    )
      container.current
        ?.querySelector<HTMLButtonElement>('[data-file-tree-row][tabindex="0"]')
        ?.focus()
  }, [tabPath, nodes])
  const render = (nodes: FileTreeNode[], depth = 0, parent = '') =>
    nodes.map((node) => {
      if (node.kind === 'directory') {
        const open = isOpen(node, depth)
        const FolderIcon = open ? FolderOpen : Folder
        return (
          <div key={node.path}>
            <button
              type="button"
              data-file-tree-row
              tabIndex={tabPath === node.path ? 0 : -1}
              data-path={node.path}
              data-parent={parent}
              aria-label={
                node.hasStats
                  ? `${node.path}, ${changeCounts(node.additions, node.deletions)}`
                  : node.path
              }
              aria-expanded={open}
              title={node.path}
              onClick={() => {
                if (search)
                  setSearchClosed((previous) => {
                    const paths = new Set(previous.query === search ? previous.paths : [])
                    if (open) paths.add(node.path)
                    else paths.delete(node.path)
                    return { query: search, paths }
                  })
                else setExpanded((previous) => new Map(previous).set(node.path, !open))
              }}
              className="flex min-h-8 w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-start text-xs text-muted-foreground hover:bg-accent/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
            >
              <ChevronRight
                aria-hidden
                className={cn(
                  'size-3 shrink-0 transition-transform',
                  open ? 'rotate-90' : 'rtl:rotate-180',
                )}
              />
              <FolderIcon aria-hidden className="size-3.5 shrink-0 text-status-warning/80" />
              <span className="min-w-0 flex-1 truncate font-medium">{node.name}</span>
              {showChangeBars && (
                <span className="shrink-0 text-micro text-muted-foreground tabular-nums">
                  {node.count} {node.count === 1 ? 'file' : 'files'}
                </span>
              )}
              {node.hasStats && (
                <FileChangeCounts additions={node.additions} deletions={node.deletions} />
              )}
            </button>
            {open && (
              <div className={cn(depth < 4 && 'ms-[13px] border-s border-border/50 ps-1')}>
                {render(node.children, depth + 1, node.path)}
              </div>
            )}
          </div>
        )
      }
      const badge = draftBadges?.get(node.path)
      const badgeLabel = badge && { stale: 'Stale', pending: 'Pending', draft: 'Draft' }[badge]
      const label = [
        node.path,
        changeCategories.find((category) => category.kind === node.changeKind)?.label,
        node.label,
        changeCounts(node.additions, node.deletions),
        badgeLabel,
      ]
        .filter(Boolean)
        .join(', ')
      return (
        <button
          key={node.path}
          type="button"
          data-file-tree-row
          tabIndex={tabPath === node.path ? 0 : -1}
          data-path={node.path}
          data-parent={parent}
          aria-current={selected === node.path ? 'true' : undefined}
          aria-label={`${label}${node.changedSinceViewed ? uiText(', changed since viewed') : node.viewed === undefined ? '' : node.viewed ? ', viewed' : ', unviewed'}`}
          title={node.path}
          disabled={disabled}
          onClick={() => onSelect(node.path)}
          className={cn(
            'relative flex min-h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-start text-xs transition-colors hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50',
            selected === node.path && 'studio-nav-selected',
            node.viewed && selected !== node.path && 'text-muted-foreground',
          )}
        >
          <span className="flex w-3 shrink-0 justify-center">
            {node.changeKind && <ChangeTypeIndicator kind={node.changeKind} />}
          </span>
          <FileTypeIcon path={node.path} />
          <span className="min-w-0 flex-1">
            <span className="block truncate">{node.name}</span>
            {node.changedSinceViewed && (
              <span className="block text-micro text-status-warning">
                {uiText('Changed since viewed')}
              </span>
            )}
            {flat && node.path.includes('/') && (
              <span className="block truncate text-micro text-muted-foreground">
                {node.path.slice(0, node.path.lastIndexOf('/'))}
              </span>
            )}
          </span>
          <FileChangeCounts additions={node.additions} deletions={node.deletions} />
          {showChangeBars && (node.additions !== undefined || node.deletions !== undefined) && (
            <span
              aria-hidden
              className="hidden h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-muted @sm:flex"
            >
              <span
                className="bg-status-success"
                style={{ width: `${(100 * (node.additions ?? 0)) / maximumChanges}%` }}
              />
              <span
                className="bg-status-error"
                style={{ width: `${(100 * (node.deletions ?? 0)) / maximumChanges}%` }}
              />
            </span>
          )}
          {node.label && (
            <span className="max-w-20 truncate text-micro text-muted-foreground" title={node.label}>
              {node.label}
            </span>
          )}
          {badge && (
            <span
              className={cn(
                'shrink-0 rounded px-1 py-0.5 text-micro font-medium leading-none',
                badge === 'stale'
                  ? 'bg-status-warning/20 text-status-warning'
                  : badge === 'pending'
                    ? 'bg-primary/15 text-primary'
                    : 'bg-status-info/15 text-status-info',
              )}
              title={
                badge === 'stale'
                  ? 'Saved draft refers to an earlier revision'
                  : badge === 'pending'
                    ? 'Queued in pending review'
                    : 'Unsent draft comment'
              }
            >
              {badgeLabel}
            </span>
          )}
          {node.viewed && (
            <Check aria-label={uiText('Viewed')} className="size-3 shrink-0 text-status-success" />
          )}
        </button>
      )
    })
  return (
    <div
      ref={container}
      onFocusCapture={(event) => {
        if (event.target instanceof HTMLButtonElement && event.target.dataset.path) {
          lastFocused.current = event.target
          setFocused(event.target.dataset.path)
        }
      }}
      onBlurCapture={(event) => {
        if (
          event.relatedTarget instanceof Node &&
          !container.current?.contains(event.relatedTarget)
        )
          lastFocused.current = null
      }}
      className="min-w-0"
      onKeyDown={(event) => {
        if (
          !(event.target instanceof HTMLButtonElement) ||
          !event.target.hasAttribute('data-file-tree-row')
        )
          return
        const current = event.target
        const rows = [
          ...(container.current?.querySelectorAll<HTMLButtonElement>(
            '[data-file-tree-row]:not(:disabled)',
          ) ?? []),
        ]
        const index = rows.indexOf(event.target)
        let target: HTMLButtonElement | undefined
        if (event.key === 'ArrowDown') target = rows[index + 1]
        else if (event.key === 'ArrowUp') target = rows[index - 1]
        else if (event.key === 'Home') target = rows[0]
        else if (event.key === 'End') target = rows.at(-1)
        else if (
          event.key === 'ArrowRight' &&
          event.target.getAttribute('aria-expanded') === 'false'
        )
          event.target.click()
        else if (event.key === 'ArrowLeft') {
          if (event.target.getAttribute('aria-expanded') === 'true') event.target.click()
          else target = rows.find((row) => row.dataset.path === current.dataset.parent)
        } else return
        event.preventDefault()
        target?.focus()
      }}
    >
      {render(nodes)}
    </div>
  )
}
