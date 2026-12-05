import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  GitPullRequest,
  HelpCircle,
  Inbox,
  ShieldAlert,
  X,
} from 'lucide-react'
import {
  ATTENTION_INBOX_LABELS,
  attentionInboxCounts,
  buildAttentionInbox,
  filterAttentionInbox,
  responses,
  type AttentionInboxFilter,
  type AttentionInboxItem,
  type AttentionInboxKind,
  type RuntimeOverview,
} from '@dovo/protocol'
import { useWorkspace } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'
import type { TaskEntry, TaskSource } from './task-collection'
import { taskActionClient } from './task-row-actions'

const KIND_ICON: Record<AttentionInboxKind, typeof ShieldAlert> = {
  approval: ShieldAlert,
  question: HelpCircle,
  ci_failure: AlertTriangle,
  bot_wakeup: Bot,
  pr_ready: GitPullRequest,
  review: CheckCircle2,
}

export function NeedsYouInbox({
  sources,
  entries,
  onSelect,
}: {
  sources: readonly TaskSource[]
  entries: readonly TaskEntry[]
  onSelect: (entry: TaskEntry) => void
}) {
  const uiText = useInterfaceText()
  const store = useWorkspace()
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState<AttentionInboxFilter>('all')
  const [activeIndex, setActiveIndex] = useState(0)
  const [busyId, setBusyId] = useState('')
  const [actionError, setActionError] = useState('')

  const overviews = useMemo<RuntimeOverview[]>(
    () =>
      sources.map(
        (source) =>
          ({
            profile: { id: source.runtimeId ?? 'local', name: source.name },
            connected: source.online,
            snapshot: source.snapshot,
          }) as RuntimeOverview,
      ),
    [sources],
  )
  const items = useMemo(() => buildAttentionInbox(overviews), [overviews])
  const counts = useMemo(() => attentionInboxCounts(items), [items])
  const visible = useMemo(() => filterAttentionInbox(items, filter), [items, filter])

  useEffect(() => {
    const handleOpen = () => setOpen(true)
    window.addEventListener('dovo:open-needs-you', handleOpen)
    return () => window.removeEventListener('dovo:open-needs-you', handleOpen)
  }, [])

  useEffect(() => {
    setActiveIndex((current) => (visible.length ? Math.min(current, visible.length - 1) : 0))
  }, [visible.length])

  const entryFor = (item: AttentionInboxItem) =>
    entries.find(
      (candidate) =>
        candidate.task.id === item.taskId &&
        (candidate.source.runtimeId ?? 'local') === item.runtimeId,
    )

  const openItem = (item: AttentionInboxItem) => {
    setOpen(false)
    const entry = entryFor(item)
    if (entry) onSelect(entry)
  }

  const decideApproval = (item: AttentionInboxItem, decision: 'once' | 'deny') => {
    if (!item.requestId || busyId) return
    const entry = entryFor(item)
    if (!entry) return
    setBusyId(item.id)
    setActionError('')
    const isActive = (entry.source.runtimeId ?? 'local') === (store.activeRuntimeId ?? 'local')
    const run = isActive
      ? store.request(
          '/api/approvals',
          { id: item.requestId, allow: decision !== 'deny', decision },
          responses.ok,
        )
      : Promise.reject(new Error('Switch to this computer to resolve its approval inline.'))
    void run
      .catch((cause: unknown) =>
        setActionError(cause instanceof Error ? cause.message : String(cause)),
      )
      .finally(() => setBusyId(''))
  }

  const snoozeItem = (item: AttentionInboxItem) => {
    if (busyId) return
    const entry = entryFor(item)
    if (!entry) return
    setBusyId(item.id)
    setActionError('')
    const snoozedUntil = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    void taskActionClient(store, entry.source)
      .patch(entry.task, { snoozedUntil })
      .catch((cause: unknown) =>
        setActionError(cause instanceof Error ? cause.message : String(cause)),
      )
      .finally(() => setBusyId(''))
  }

  if (!items.length && !open) return null

  return (
    <>
      {items.length > 0 && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mb-1 flex w-full items-center justify-between gap-2 rounded-md border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[var(--studio-surface-hover)]"
        >
          <span className="flex min-w-0 items-center gap-1.5 font-medium text-[var(--studio-text)]">
            <Inbox className="h-3.5 w-3.5 shrink-0 text-[var(--studio-accent)]" />
            <span className="truncate">{uiText('Needs you')}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-[var(--studio-muted)]">
            {counts.blocking > 0 && (
              <span className="rounded-full bg-[var(--studio-accent-soft)] px-1.5 py-0.5 font-medium text-[var(--studio-accent)]">
                {uiText('{value0} blocking', { value0: String(counts.blocking) })}
              </span>
            )}
            <span className="tabular-nums font-medium">{counts.total}</span>
          </span>
        </button>
      )}

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) setOpen(false)
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={uiText('Needs you')}
            tabIndex={-1}
            className="w-full max-w-lg rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface)] p-4 shadow-lg outline-none"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                setOpen(false)
                return
              }
              if (!visible.length || event.metaKey || event.ctrlKey || event.altKey) return
              if (event.key === 'j' || event.key === 'ArrowDown') {
                event.preventDefault()
                setActiveIndex((index) => (index + 1) % visible.length)
              } else if (event.key === 'k' || event.key === 'ArrowUp') {
                event.preventDefault()
                setActiveIndex((index) => (index - 1 + visible.length) % visible.length)
              } else if (event.key === 'Enter') {
                const target = visible[activeIndex]
                if (target) {
                  event.preventDefault()
                  openItem(target)
                }
              } else if (event.key === 'l') {
                const target = visible[activeIndex]
                if (target) {
                  event.preventDefault()
                  snoozeItem(target)
                }
              }
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-medium">
                <Inbox className="h-4 w-4 text-[var(--studio-accent)]" />
                {uiText('Needs you')}
                <span className="text-xs font-normal text-[var(--studio-muted)]">
                  ({counts.total})
                </span>
              </h2>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label={uiText('Close')}
                className="h-6 w-6 p-0"
                onClick={() => setOpen(false)}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {(
                [
                  ['all', uiText('All'), counts.total],
                  ['blocking', uiText('Blocking'), counts.blocking],
                  ['ci_pr', uiText('CI & PRs'), counts.ciPr],
                  ['bots_threads', uiText('Bots & threads'), counts.botsThreads],
                ] as const
              ).map(([key, label, count]) => (
                <Button
                  key={key}
                  type="button"
                  size="sm"
                  variant={filter === key ? 'secondary' : 'ghost'}
                  onClick={() => setFilter(key)}
                  className="h-7 gap-1 px-2 text-xs"
                >
                  <span>{label}</span>
                  <span className="text-[11px] opacity-70">{count}</span>
                </Button>
              ))}
            </div>
            {actionError && (
              <p role="alert" className="text-xs text-[var(--studio-danger)]">
                {actionError}
              </p>
            )}
            <div className="mt-2 flex max-h-[60vh] flex-col gap-1 overflow-y-auto">
              {!visible.length ? (
                <p className="py-6 text-center text-xs text-[var(--studio-muted)]">
                  {uiText('Nothing waiting on you right now.')}
                </p>
              ) : (
                visible.map((item, index) => {
                  const Icon = KIND_ICON[item.kind]
                  const active = index === activeIndex
                  const busy = busyId === item.id
                  return (
                    <div
                      key={item.id}
                      onMouseEnter={() => setActiveIndex(index)}
                      className={`flex flex-col gap-1.5 rounded-md border px-2.5 py-2 transition-colors ${
                        active
                          ? 'border-[var(--studio-border)] bg-[var(--studio-surface-subtle)]'
                          : 'border-transparent hover:border-[var(--studio-border)] hover:bg-[var(--studio-surface-subtle)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => openItem(item)}
                        className="flex w-full items-start gap-2.5 text-left"
                      >
                        <Icon
                          className={`mt-0.5 h-4 w-4 shrink-0 ${
                            item.kind === 'approval' || item.kind === 'question'
                              ? 'text-[var(--studio-accent)]'
                              : item.kind === 'ci_failure'
                                ? 'text-[var(--studio-danger)]'
                                : 'text-[var(--studio-muted)]'
                          }`}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between gap-2">
                            <span className="truncate text-xs font-medium text-[var(--studio-text)]">
                              {item.title}
                            </span>
                            <span className="shrink-0 text-[10px] text-[var(--studio-muted)]">
                              {uiText(ATTENTION_INBOX_LABELS[item.kind])}
                            </span>
                          </span>
                          <span className="mt-0.5 block truncate text-xs text-[var(--studio-muted)]">
                            {item.summary}
                          </span>
                        </span>
                      </button>
                      <div className="flex items-center justify-end gap-1 pl-6">
                        {item.kind === 'approval' && item.requestId && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              className="h-6 gap-1 px-2 text-[11px]"
                              disabled={busy}
                              onClick={() => decideApproval(item, 'once')}
                            >
                              <Check className="h-3 w-3" />
                              {uiText('Allow once')}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-6 gap-1 px-2 text-[11px]"
                              disabled={busy}
                              onClick={() => decideApproval(item, 'deny')}
                            >
                              <X className="h-3 w-3" />
                              {uiText('Deny')}
                            </Button>
                          </>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-6 gap-1 px-2 text-[11px] text-[var(--studio-muted)]"
                          disabled={busy}
                          onClick={() => snoozeItem(item)}
                          title="Snooze for 1 hour (L)"
                        >
                          <Clock className="h-3 w-3" />
                          {uiText('Snooze')}
                        </Button>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
