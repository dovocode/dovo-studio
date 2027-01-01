import { useRef } from 'react'
import { CircleCheck, CircleDot, FolderGit2, Monitor, User } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@dovo/studio-ui'
import { formatDateTime, issueLabel, type ForgeIssue } from '@dovo/studio-core'
import type { WorkSource } from './work-sources'
import { jiraWorkflowStatuses } from '@dovo/protocol'
import { formatDate } from './format-date'
import {
  issuePriorityPillClass,
  issueStatusDotClass,
  issueStatusPillClass,
  issueTypePillClass,
  resolveIssueStatusTone,
} from './issue-badges'

type Row = { source: WorkSource; item: ForgeIssue; stale?: boolean; cachedAt?: string }
export const jiraIssueRowKey = (source: WorkSource, id: string) => JSON.stringify([source.key, id])

export function JiraIssueList({
  rows,
  layout = 'list',
  selected,
  opening,
  onOpen,
  compact = false,
}: {
  rows: Row[]
  layout?: 'list' | 'board'
  selected: { source: WorkSource; id: string } | null
  opening: boolean
  onOpen: (source: WorkSource, id: string, url: string) => Promise<void>
  compact?: boolean
}) {
  const buttons = useRef(new Map<string, HTMLButtonElement>())

  const focusStep = (ordered: Row[], key: string, delta: number) => {
    const current = ordered.findIndex((row) => jiraIssueRowKey(row.source, row.item.id) === key)
    const next = ordered[Math.max(0, Math.min(ordered.length - 1, current + delta))]
    if (!next) return
    void onOpen(next.source, next.item.id, next.item.url).then(() => {
      buttons.current
        .get(jiraIssueRowKey(next.source, next.item.id))
        ?.focus({ preventScroll: false })
    })
  }

  if (layout === 'board') {
    const statuses = jiraWorkflowStatuses(rows.map((row) => row.item))
    const distinctSources = new Set(rows.map((row) => row.source.key)).size
    return (
      <div className="space-y-3" aria-label="Jira status board">
        <p className="text-xs text-ink-tertiary">
          Columns follow Jira workflow categories. Open an issue to change its status.
        </p>
        <div className="flex items-start gap-3.5 overflow-x-auto pb-4">
          {statuses.map((status) => {
            const issues = rows.filter((row) => row.item.state === status)
            const tone = resolveIssueStatusTone(status, issues[0]?.item.statusCategory)
            return (
              <section
                key={status}
                aria-label={`${status} column`}
                className="flex w-80 min-w-72 shrink-0 flex-col overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/70"
              >
                <h2 className="flex items-center justify-between gap-2 border-b border-border-hairline px-3.5 py-2.5 text-xs font-semibold text-ink-primary">
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      aria-hidden="true"
                      className={`size-2 shrink-0 rounded-full ${issueStatusDotClass(tone)}`}
                    />
                    <span className="truncate">{status}</span>
                  </span>
                  <span className="shrink-0 rounded-full bg-surface-l3 px-2 py-0.5 text-micro font-medium tabular-nums text-ink-secondary">
                    {issues.length}
                  </span>
                </h2>
                <div className="space-y-2 p-2.5">
                  {issues.map(({ source, item }) => {
                    const key = jiraIssueRowKey(source, item.id)
                    const active =
                      selected?.source.scope === source.scope && selected.id === item.id
                    const assignee =
                      (item.assigneeNames ?? item.assignees).join(', ') || 'Unassigned'
                    const assigned = !!(item.assigneeNames ?? item.assignees).length
                    const linkedProject = source.projectLinks?.[item.id]
                    const dateLabel =
                      item.updatedAt && !Number.isNaN(Date.parse(item.updatedAt))
                        ? formatDateTime(item.updatedAt, { dateStyle: 'medium' })
                        : ''
                    return (
                      <button
                        type="button"
                        key={key}
                        ref={(button) => {
                          if (button) buttons.current.set(key, button)
                          else buttons.current.delete(key)
                        }}
                        data-work-item={key}
                        aria-label={`${issueLabel(item.id)} · ${item.title} · ${item.state} · ${item.priority ? `${item.priority} priority` : 'No priority'} · ${assignee}`}
                        aria-current={active ? 'true' : undefined}
                        disabled={opening}
                        className={`group flex w-full flex-col gap-2 rounded-[var(--radius-control)] border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary disabled:opacity-60 ${active ? 'border-border-focus/50 bg-surface-selection shadow-xs' : 'border-border-hairline bg-surface-l3 hover:border-border-default hover:bg-control-hover/60'}`}
                        onClick={() => void onOpen(source, item.id, item.url)}
                        onKeyDown={(event) => {
                          if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return
                          event.preventDefault()
                          focusStep(issues, key, event.key === 'ArrowDown' ? 1 : -1)
                        }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5 text-micro">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="font-mono font-medium text-ink-secondary">
                              {issueLabel(item.id)}
                            </span>
                            {item.type && (
                              <span
                                className={`inline-flex items-center rounded border px-1.5 py-0 text-micro font-medium ${issueTypePillClass(item.type)}`}
                              >
                                {item.type}
                              </span>
                            )}
                          </div>
                          {item.priority && (
                            <span
                              className={`inline-flex shrink-0 items-center rounded border px-1.5 py-0 text-micro font-medium ${issuePriorityPillClass(item.priority)}`}
                            >
                              {item.priority}
                            </span>
                          )}
                        </div>
                        <span className="break-words text-control font-medium leading-snug text-ink-primary">
                          {item.title}
                        </span>
                        {!!item.labels.length && (
                          <div className="flex flex-wrap gap-1">
                            {item.labels.slice(0, 3).map((label) => (
                              <span
                                key={label}
                                className="max-w-36 truncate rounded-full border border-border-hairline bg-surface-l2 px-2 py-0 text-micro text-ink-secondary"
                              >
                                {label}
                              </span>
                            ))}
                            {item.labels.length > 3 && (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <span className="text-micro text-ink-tertiary">
                                    +{item.labels.length - 3}
                                  </span>
                                </TooltipTrigger>
                                <TooltipContent>{item.labels.slice(3).join(', ')}</TooltipContent>
                              </Tooltip>
                            )}
                          </div>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-hairline/70 pt-2 text-micro text-ink-tertiary">
                          <span
                            className={`inline-flex min-w-0 items-center gap-1 truncate ${assigned ? 'text-ink-secondary' : 'text-ink-tertiary'}`}
                          >
                            <User aria-hidden="true" className="size-3 shrink-0" />
                            <span className="truncate">{assignee}</span>
                          </span>
                          <div className="flex shrink-0 items-center gap-2">
                            {linkedProject && (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <span className="inline-flex max-w-28 items-center gap-1 truncate text-ink-secondary">
                                    <FolderGit2 aria-hidden="true" className="size-3 shrink-0" />
                                    <span className="truncate">{linkedProject}</span>
                                  </span>
                                </TooltipTrigger>
                                <TooltipContent>{`Linked project: ${linkedProject}`}</TooltipContent>
                              </Tooltip>
                            )}
                            {distinctSources > 1 && !linkedProject && (
                              <span className="max-w-24 truncate font-mono text-micro">
                                {source.jira?.project || source.name}
                              </span>
                            )}
                            {dateLabel && (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <time className="tabular-nums" dateTime={item.updatedAt}>
                                    {dateLabel}
                                  </time>
                                </TooltipTrigger>
                                <TooltipContent>{formatDate(item.updatedAt)}</TooltipContent>
                              </Tooltip>
                            )}
                          </div>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </section>
            )
          })}
        </div>
        {!!rows.length && (
          <p className="text-micro text-ink-tertiary">
            ↑ ↓ browse column · Enter to preview · Esc to close
          </p>
        )}
      </div>
    )
  }

  const groups = new Map<string, Row[]>()
  for (const row of rows) {
    const group = groups.get(row.source.key) ?? []
    group.push(row)
    groups.set(row.source.key, group)
  }
  const ordered = [...groups.values()].flat()
  return (
    <div role="region" className="@container/jira-list space-y-4" aria-label="Jira issue results">
      {[...groups.entries()].map(([groupKey, group]) => {
        const { source, stale, cachedAt } = group[0]!
        return (
          <section
            key={groupKey}
            aria-label={`${source.name} · ${source.runtimeName}`}
            className={
              compact
                ? 'space-y-1'
                : 'overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3'
            }
          >
            <h2
              className={
                compact
                  ? 'flex items-center justify-between gap-2 px-2 pb-1 pt-1.5 text-micro font-medium text-ink-tertiary'
                  : 'flex flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-border-hairline bg-surface-l2/60 px-4 py-2.5 text-xs font-medium text-ink-secondary'
              }
            >
              {compact ? (
                <>
                  <span className="flex min-w-0 items-center gap-1.5">
                    {source.jira?.project && (
                      <span className="shrink-0 rounded border border-border-hairline bg-surface-l3 px-1.5 py-0.5 font-mono text-micro font-semibold text-ink-primary">
                        {source.jira.project}
                      </span>
                    )}
                    <span className="truncate font-semibold text-ink-secondary">{source.name}</span>
                  </span>
                  <span className="shrink-0 rounded-full bg-surface-l3 px-1.5 py-0.5 text-micro font-normal tabular-nums text-ink-tertiary">
                    {group.length}
                    {!source.connected ? ' · Offline' : stale ? ' · Cached' : ''}
                  </span>
                </>
              ) : (
                <>
                  {source.jira?.project && (
                    <span className="rounded border border-border-hairline bg-surface-l3 px-1.5 py-0.5 font-mono text-micro font-semibold text-ink-primary">
                      {source.jira.project}
                    </span>
                  )}
                  <span className="min-w-0 break-words font-semibold text-ink-primary">
                    {source.name}
                  </span>
                  <span className="inline-flex items-center gap-1 font-normal text-ink-tertiary">
                    <Monitor aria-hidden="true" className="size-3 shrink-0" />
                    {source.runtimeName}
                  </span>
                  <span className="rounded-full bg-surface-l3 px-2 py-0.5 text-micro font-normal tabular-nums text-ink-secondary">
                    {group.length} loaded
                    {!source.connected ? ' · Offline' : stale ? ' · Cached' : ''}
                  </span>
                  {cachedAt && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="ml-auto font-normal text-ink-tertiary">
                          Synced {formatDate(cachedAt)}
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>Oldest fetch time among the loaded pages</TooltipContent>
                    </Tooltip>
                  )}
                </>
              )}
            </h2>
            <div className={compact ? 'space-y-1' : 'divide-y divide-border-hairline'}>
              {group.map(({ source, item }) => {
                const key = jiraIssueRowKey(source, item.id)
                const active = selected?.source.scope === source.scope && selected.id === item.id
                const assignee = (item.assigneeNames ?? item.assignees).join(', ') || 'Unassigned'
                const assigned = !!(item.assigneeNames ?? item.assignees).length
                const priority = item.priority || '-'
                const tone = resolveIssueStatusTone(item.state, item.statusCategory)
                const linkedProject = source.projectLinks?.[item.id]
                if (compact) {
                  return (
                    <button
                      type="button"
                      key={key}
                      ref={(button) => {
                        if (button) buttons.current.set(key, button)
                        else buttons.current.delete(key)
                      }}
                      data-work-item={key}
                      aria-label={`${issueLabel(item.id)} · ${item.title} · ${item.state} · ${item.priority ? `${item.priority} priority` : 'No priority'} · ${assignee}`}
                      aria-current={active ? 'true' : undefined}
                      disabled={opening}
                      className={`group flex w-full min-w-0 flex-col gap-1.5 rounded-[var(--radius-control)] border px-2.5 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary disabled:opacity-60 ${active ? 'studio-nav-selected border-border-focus/40' : 'border-transparent hover:bg-control-hover/70'}`}
                      onClick={() => void onOpen(source, item.id, item.url)}
                      onKeyDown={(event) => {
                        if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return
                        event.preventDefault()
                        focusStep(ordered, key, event.key === 'ArrowDown' ? 1 : -1)
                      }}
                    >
                      <span className="flex min-w-0 items-center justify-between gap-2 text-micro">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span
                            aria-hidden="true"
                            className={`size-2 shrink-0 rounded-full ${issueStatusDotClass(tone)}`}
                          />
                          <span className="shrink-0 font-mono font-medium text-ink-secondary">
                            {issueLabel(item.id)}
                          </span>
                          <span className="truncate text-ink-tertiary">{item.state}</span>
                        </span>
                        {item.priority && (
                          <span
                            className={`shrink-0 rounded border px-1.5 py-0 text-micro font-medium leading-4 ${issuePriorityPillClass(priority)}`}
                          >
                            {priority}
                          </span>
                        )}
                      </span>
                      <span className="line-clamp-2 break-words text-control font-medium leading-snug text-ink-primary">
                        {item.title}
                      </span>
                      <span className="flex min-w-0 items-center justify-between gap-2 text-micro text-ink-tertiary">
                        <span
                          className={`inline-flex min-w-0 items-center gap-1 truncate ${assigned ? 'text-ink-secondary' : 'text-ink-tertiary'}`}
                        >
                          <User aria-hidden="true" className="size-3 shrink-0" />
                          <span className="truncate">{assignee}</span>
                        </span>
                        {item.type && (
                          <span className="shrink-0 text-micro text-ink-tertiary">{item.type}</span>
                        )}
                      </span>
                    </button>
                  )
                }
                return (
                  <button
                    type="button"
                    key={key}
                    ref={(button) => {
                      if (button) buttons.current.set(key, button)
                      else buttons.current.delete(key)
                    }}
                    data-work-item={key}
                    aria-label={`${issueLabel(item.id)} · ${item.title} · ${item.state} · ${item.priority ? `${item.priority} priority` : 'No priority'} · ${assignee}`}
                    aria-current={active ? 'true' : undefined}
                    disabled={opening}
                    className={`studio-collection-row w-full text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary disabled:opacity-60 ${compact ? 'rounded-[var(--radius-control)] py-2 pl-3.5 pr-2.5' : 'rounded-none px-4 py-3'} ${active ? 'studio-nav-selected' : ''}`}
                    onClick={() => void onOpen(source, item.id, item.url)}
                    onKeyDown={(event) => {
                      if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return
                      event.preventDefault()
                      focusStep(ordered, key, event.key === 'ArrowDown' ? 1 : -1)
                    }}
                  >
                    <span className="studio-collection-body space-y-1">
                      <span className="studio-collection-meta">
                        <span
                          className={`studio-collection-status rounded-full border px-2 py-0.5 ${issueStatusPillClass(tone)}`}
                        >
                          {tone === 'done' ? (
                            <CircleCheck aria-hidden="true" className="size-3 shrink-0" />
                          ) : (
                            <CircleDot aria-hidden="true" className="size-3 shrink-0" />
                          )}
                          {item.state}
                        </span>
                        <span className="font-mono font-medium text-ink-secondary">
                          {issueLabel(item.id)}
                        </span>
                        {item.type && (
                          <span
                            className={`inline-flex items-center rounded border px-1.5 py-0 text-micro font-medium ${issueTypePillClass(item.type)}`}
                          >
                            {item.type}
                          </span>
                        )}
                      </span>
                      <span className="studio-collection-title">{item.title}</span>
                      <span className="studio-collection-context">
                        <span
                          className={`inline-flex items-center gap-1 ${assigned ? 'text-ink-secondary' : 'text-ink-tertiary'}`}
                        >
                          <User aria-hidden="true" className="size-3 shrink-0" />
                          {assignee}
                        </span>
                        {item.priority && (
                          <span
                            className={`inline-flex items-center rounded border px-1.5 py-0.5 text-micro font-medium leading-none ${issuePriorityPillClass(priority)}`}
                          >
                            {priority}
                          </span>
                        )}
                        {linkedProject && (
                          <span className="inline-flex items-center gap-1 rounded border border-border-hairline bg-surface-l2 px-1.5 py-0.5 text-micro text-ink-secondary">
                            <FolderGit2 aria-hidden="true" className="size-3 shrink-0" />
                            {linkedProject}
                          </span>
                        )}
                        {item.labels.slice(0, 3).map((label) => (
                          <span
                            key={label}
                            className="max-w-44 truncate rounded-full border border-border-hairline bg-surface-l2 px-2 py-0.5 text-micro leading-none text-ink-secondary"
                          >
                            {label}
                          </span>
                        ))}
                        {item.labels.length > 3 && (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span className="text-ink-tertiary">
                                +{item.labels.length - 3} labels
                              </span>
                            </TooltipTrigger>
                            <TooltipContent>{item.labels.slice(3).join(', ')}</TooltipContent>
                          </Tooltip>
                        )}
                      </span>
                    </span>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <time className="studio-collection-date" dateTime={item.updatedAt}>
                          {item.updatedAt && !Number.isNaN(Date.parse(item.updatedAt))
                            ? formatDateTime(item.updatedAt, { dateStyle: 'medium' })
                            : ''}
                        </time>
                      </TooltipTrigger>
                      <TooltipContent>{formatDate(item.updatedAt)}</TooltipContent>
                    </Tooltip>
                  </button>
                )
              })}
            </div>
          </section>
        )
      })}
      {!!rows.length && (
        <p className="truncate px-1 pt-1 text-micro text-ink-tertiary">
          {compact
            ? '↑ ↓ navigate · Esc to close'
            : '↑ ↓ browse issues · Enter to preview · Esc to close'}
        </p>
      )}
    </div>
  )
}
