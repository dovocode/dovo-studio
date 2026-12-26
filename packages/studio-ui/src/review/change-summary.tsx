import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  changeTypeDistribution,
  pullFileKind,
  type ChangeTypeFile,
  type FileKind,
} from '@dovo/protocol'
import { ChevronDown, FileText } from 'lucide-react'
import { useId, useMemo, type ReactNode } from 'react'
import { cn } from '../lib/utils'
import { ChangeCategoryIcon, changeCategories } from './change-types'

const lineCount = (value: number | null | undefined) =>
  value != null && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0

/** The same overview for saved turns and PRs; the caller keeps ownership of file navigation. */
export function ChangeSummary({
  files,
  expanded,
  onExpandedChange,
  value,
  onChange,
  total,
  title,
  children,
  actions,
}: {
  files: readonly ChangeTypeFile[]
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
  value?: FileKind
  onChange: (kind: FileKind | undefined) => void
  total?: number | null
  title?: string
  children?: ReactNode
  actions?: ReactNode
}) {
  const uiText = useInterfaceText()

  const bodyId = useId()
  const { counts, weights, unit } = useMemo(() => changeTypeDistribution(files, 'lines'), [files])
  const stats = useMemo(() => {
    const totals = new Map<FileKind, { additions: number | null; deletions: number | null }>()
    for (const file of files) {
      const kind = file.changeKind ?? pullFileKind(file)
      const previous = totals.get(kind) ?? { additions: null, deletions: null }
      totals.set(kind, {
        additions:
          file.additions == null
            ? previous.additions
            : (previous.additions ?? 0) + lineCount(file.additions),
        deletions:
          file.deletions == null
            ? previous.deletions
            : (previous.deletions ?? 0) + lineCount(file.deletions),
      })
    }
    return totals
  }, [files])
  const totals = [...stats.values()].reduce<{ additions: number | null; deletions: number | null }>(
    (sum, stat) => ({
      additions: stat.additions === null ? sum.additions : (sum.additions ?? 0) + stat.additions,
      deletions: stat.deletions === null ? sum.deletions : (sum.deletions ?? 0) + stat.deletions,
    }),
    { additions: null, deletions: null },
  )
  const categories = changeCategories.filter(({ kind }) => counts.has(kind) || value === kind)
  const multiCategory = categories.length > 1 || !!value
  const singleCategory = !multiCategory && categories.length === 1 ? categories[0] : undefined
  const knownLines = files.some((file) => file.additions != null || file.deletions != null)
  const partialStats =
    files.some((file) => file.additions == null || file.deletions == null) ||
    (total != null && total > files.length)
  const count = total ?? files.length
  const label = title ?? `${count} ${count === 1 ? 'file' : 'files'} changed`
  const amounts = (additions: number | null, deletions: number | null) => (
    <span className="inline-flex items-center gap-1.5 font-mono text-micro font-medium tabular-nums">
      {additions !== null && (
        <span className="text-status-success">+{additions.toLocaleString()}</span>
      )}
      {deletions !== null && (
        <span className="text-status-error">−{deletions.toLocaleString()}</span>
      )}
    </span>
  )
  const renderDistribution = (compactEdge = false) => (
    <span
      role="img"
      aria-label={`${unit === 'lines' ? `${partialStats ? 'Available changed' : 'Changed'} line` : 'File type'} distribution: ${categories.map(({ kind, label }) => `${label} ${weights.get(kind) ?? 0} ${unit}`).join(', ')}`}
      className={cn(
        'flex w-full gap-0.5 overflow-hidden bg-surface-inset',
        compactEdge ? 'h-[2px] opacity-85' : 'h-1 rounded-full',
      )}
    >
      {categories
        .filter(({ kind }) => (weights.get(kind) ?? 0) > 0)
        .map(({ kind, color }) => (
          <span
            key={kind}
            className={cn('min-w-1 bg-current', !compactEdge && 'rounded-full', color)}
            style={{ flexGrow: weights.get(kind), flexBasis: 0 }}
          />
        ))}
    </span>
  )
  return (
    <section
      aria-label="Changed file summary"
      className="studio-change-summary"
      data-expanded={expanded}
    >
      <div className="studio-change-summary-header flex items-center gap-1">
        <button
          type="button"
          aria-label={label}
          aria-description={
            knownLines
              ? `${totals.additions ?? 'Unknown'} additions, ${totals.deletions ?? 'unknown'} deletions${partialStats ? ', available line counts' : ''}`
              : undefined
          }
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={() => onExpandedChange(!expanded)}
          className="studio-change-summary-toggle flex-1"
        >
          <span aria-hidden className="studio-change-summary-icon">
            <FileText className="size-3.5" />
          </span>
          <span className="min-w-0 text-left">
            <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-control font-semibold break-words text-foreground">
                {label}
              </span>
              {singleCategory && (
                <span className="text-micro font-medium text-ink-tertiary">
                  · {singleCategory.label}
                </span>
              )}
              {knownLines && amounts(totals.additions, totals.deletions)}
              {knownLines && partialStats && (
                <span className="text-micro text-ink-tertiary">available stats</span>
              )}
            </span>
            {total != null && total > files.length && (
              <span className="block text-micro text-ink-tertiary">
                {files.length} of {total} files loaded
              </span>
            )}
          </span>
          {!expanded && !!files.length && multiCategory && (
            <span className="studio-change-summary-compact">
              <span className="flex flex-wrap items-center gap-1">
                {categories.map(({ kind, label, color }) => (
                  <span
                    key={kind}
                    title={label}
                    data-selected={value === kind}
                    aria-label={`${label} ${counts.get(kind)}`}
                    className={cn('studio-change-category-chip', color)}
                  >
                    <ChangeCategoryIcon kind={kind} />
                    <span className="text-foreground">{counts.get(kind)}</span>
                  </span>
                ))}
              </span>
            </span>
          )}
          <ChevronDown
            aria-hidden
            className={cn(
              'size-3.5 shrink-0 self-center text-ink-tertiary transition-transform',
              expanded && 'rotate-180',
            )}
          />
        </button>
        {actions && (
          <div className="flex shrink-0 items-center border-l border-border-hairline py-1.5 pl-2 pr-2.5">
            {actions}
          </div>
        )}
      </div>
      {!expanded && !!files.length && multiCategory && (
        <div className="studio-change-summary-edge">{renderDistribution(true)}</div>
      )}
      {expanded && (
        <div id={bodyId}>
          {!!files.length && multiCategory && (
            <div className="space-y-2 px-3 pb-2.5" aria-label="Changed file breakdown">
              {renderDistribution(false)}
              <div
                className="flex flex-wrap items-center gap-1.5"
                aria-label={uiText('Change types')}
              >
                <button
                  type="button"
                  aria-pressed={!value}
                  onClick={() => onChange(undefined)}
                  className={cn(
                    'inline-flex h-7 items-center rounded-full border px-2.5 text-xs font-medium tabular-nums transition-colors',
                    !value
                      ? 'border-primary/50 bg-primary/10 text-ink-primary'
                      : 'border-border-hairline bg-surface-l2 text-ink-secondary hover:border-border-default hover:bg-control-hover hover:text-ink-primary',
                  )}
                >
                  {uiText('All')} {files.length}
                </button>
                {categories.map(({ kind, label, color }) => {
                  const stat = stats.get(kind) ?? { additions: null, deletions: null }
                  const kindCount = counts.get(kind) ?? 0
                  return (
                    <button
                      key={kind}
                      type="button"
                      aria-label={`Filter ${label}: ${kindCount} files`}
                      aria-description={
                        stat.additions !== null || stat.deletions !== null
                          ? `${stat.additions ?? 'Unknown'} additions, ${stat.deletions ?? 'unknown'} deletions${partialStats ? ', available line counts' : ''}`
                          : 'Line counts unavailable'
                      }
                      aria-pressed={value === kind}
                      onClick={() => onChange(value === kind ? undefined : kind)}
                      className={cn('studio-change-category-card', color)}
                    >
                      <ChangeCategoryIcon kind={kind} />
                      <span className="text-foreground">{label}</span>{' '}
                      <span className="text-ink-tertiary tabular-nums">{kindCount}</span>
                      {(stat.additions !== null || stat.deletions !== null) && (
                        <span className="ml-0.5">{amounts(stat.additions, stat.deletions)}</span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
          {!!files.length && !multiCategory && !knownLines && (
            <div className="px-3 pb-2">{renderDistribution(false)}</div>
          )}
          {children}
        </div>
      )}
    </section>
  )
}
