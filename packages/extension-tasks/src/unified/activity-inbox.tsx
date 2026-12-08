import { useMemo, useState } from 'react'
import { CheckCheck, CheckCircle2, Inbox, Trash2 } from 'lucide-react'
import {
  planAttentionBulkAction,
  projectAttentionInbox,
  type AttentionBulkAction,
  type AttentionEntry,
  type AttentionRuntimeSource,
} from '@dovo/protocol'
import { useStudioHost, useWorkspace } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'

type InboxFilter = 'all' | 'needs-you' | 'approvals' | 'bots' | 'finished' | 'failed'

export function UnifiedActivityInbox({
  sources,
  onSettleTask,
}: {
  sources: readonly AttentionRuntimeSource[]
  onSettleTask?: (runtimeId: string, taskId: string) => Promise<void>
}) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const { switchRuntime, activeRuntimeId } = useWorkspace()
  const [filter, setFilter] = useState<InboxFilter>('all')
  const [readKeys, setReadKeys] = useState<string[]>([])
  const [dismissedKeys, setDismissedKeys] = useState<string[]>([])
  const [selectedKeys, setSelectedKeys] = useState<string[]>([])
  const [lastSelectedIdx, setLastSelectedIdx] = useState<number | null>(null)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  const allEntries = useMemo(
    () =>
      projectAttentionInbox({
        sources,
        readKeys,
        dismissedKeys,
      }),
    [sources, readKeys, dismissedKeys],
  )

  const visibleEntries = useMemo(() => {
    switch (filter) {
      case 'needs-you':
        return allEntries.filter(
          (e) =>
            e.kind === 'approval' ||
            e.kind === 'question' ||
            e.kind === 'bot-item-decision' ||
            e.kind === 'access-request' ||
            e.kind === 'spend-limit-hold' ||
            e.kind === 'routine-review',
        )
      case 'approvals':
        return allEntries.filter(
          (e) =>
            e.kind === 'approval' || e.kind === 'question' || e.kind === 'reviewed-action-card',
        )
      case 'bots':
        return allEntries.filter((e) => e.isBot || Boolean(e.botFamilyId))
      case 'finished':
        return allEntries.filter((e) => e.kind === 'finished-turn')
      case 'failed':
        return allEntries.filter((e) => e.kind === 'routine-failure')
      default:
        return allEntries
    }
  }, [allEntries, filter])

  const openEntry = async (entry: AttentionEntry) => {
    setReadKeys((prev) => (prev.includes(entry.key) ? prev : [...prev, entry.key]))
    if (entry.runtimeId && entry.runtimeId !== activeRuntimeId) {
      await switchRuntime(entry.runtimeId)
    }
    if (entry.taskId) {
      host.navigate({ viewId: entry.isBot ? 'bots' : 'tasks', entityId: entry.taskId })
    }
  }

  const handleRowClick = (
    entry: AttentionEntry,
    index: number,
    event: React.MouseEvent<HTMLElement>,
  ) => {
    if (event.metaKey || event.ctrlKey) {
      event.preventDefault()
      setSelectedKeys((prev) =>
        prev.includes(entry.key) ? prev.filter((k) => k !== entry.key) : [...prev, entry.key],
      )
      setLastSelectedIdx(index)
      return
    }
    if (event.shiftKey && lastSelectedIdx !== null) {
      event.preventDefault()
      const start = Math.min(lastSelectedIdx, index)
      const end = Math.max(lastSelectedIdx, index)
      const range = visibleEntries.slice(start, end + 1).map((e) => e.key)
      setSelectedKeys((prev) => Array.from(new Set([...prev, ...range])))
      return
    }
    void openEntry(entry)
  }

  const runBulk = async (action: AttentionBulkAction) => {
    if (!selectedKeys.length) return
    const plan = planAttentionBulkAction(visibleEntries, selectedKeys, action)
    setBusy(true)
    setNotice('')
    try {
      if (action === 'mark-read') {
        setReadKeys((prev) => Array.from(new Set([...prev, ...plan.appliedKeys])))
      } else if (action === 'dismiss') {
        setDismissedKeys((prev) => Array.from(new Set([...prev, ...plan.appliedKeys])))
      } else if (action === 'settle' && onSettleTask) {
        for (const key of plan.appliedKeys) {
          const entry = visibleEntries.find((item) => item.key === key)
          if (entry?.taskId) await onSettleTask(entry.runtimeId, entry.taskId)
        }
      }
      setSelectedKeys([])
      if (plan.skippedKeys.length) {
        const firstReason = Object.values(plan.skippedReasons)[0] ?? ''
        setNotice(
          `${plan.appliedKeys.length} updated · ${plan.skippedKeys.length} skipped (${firstReason})`,
        )
      }
    } finally {
      setBusy(false)
    }
  }

  const filters: { id: InboxFilter; label: string }[] = [
    { id: 'all', label: uiText('All') },
    { id: 'needs-you', label: uiText('Needs you') },
    { id: 'approvals', label: uiText('Approvals') },
    { id: 'bots', label: uiText('Bots') },
    { id: 'finished', label: uiText('Finished') },
    { id: 'failed', label: uiText('Failed') },
  ]

  return (
    <section aria-label={uiText('Activity Inbox')} className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Inbox className="size-4 text-primary" />
          <h2 className="text-sm font-semibold">{uiText('Activity Inbox')}</h2>
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums">
            {visibleEntries.length}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {filters.map((item) => (
            <Button
              key={item.id}
              size="sm"
              variant={filter === item.id ? 'default' : 'outline'}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
            </Button>
          ))}
        </div>
      </div>

      {selectedKeys.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-xs">
          <span className="font-medium">
            {selectedKeys.length} {uiText('selected')}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void runBulk('mark-read')}
          >
            <CheckCheck className="mr-1 size-3.5" />
            {uiText('Mark read')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void runBulk('dismiss')}
          >
            <Trash2 className="mr-1 size-3.5" />
            {uiText('Dismiss')}
          </Button>
          {onSettleTask && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void runBulk('settle')}
            >
              <CheckCircle2 className="mr-1 size-3.5" />
              {uiText('Settle')}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setSelectedKeys([])}>
            {uiText('Clear')}
          </Button>
        </div>
      )}

      {!!notice && <div className="text-xs text-muted-foreground">{notice}</div>}

      <div className="flex flex-col gap-1.5">
        {visibleEntries.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
            {uiText('All caught up. Approvals, Bot decisions, and finished threads appear here.')}
          </div>
        ) : (
          visibleEntries.map((entry, idx) => {
            const selected = selectedKeys.includes(entry.key)
            return (
              <div
                key={entry.key}
                role="button"
                tabIndex={0}
                onClick={(event) => handleRowClick(entry, idx, event)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    void openEntry(entry)
                  }
                }}
                className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2 text-xs transition-colors ${
                  selected
                    ? 'border-primary bg-primary/10'
                    : entry.read
                      ? 'border-border bg-card/50 opacity-75'
                      : 'border-border bg-card hover:bg-muted/40'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                      {entry.kind.replace(/-/g, ' ')}
                    </span>
                    <span className="truncate font-medium text-foreground">{entry.title}</span>
                  </div>
                  <div className="mt-0.5 truncate text-muted-foreground">{entry.subtitle}</div>
                </div>
                <div className="shrink-0 text-right text-[11px] text-muted-foreground">
                  <div>{entry.runtimeName}</div>
                  {entry.offline && <div>{uiText('Last saved state')}</div>}
                </div>
              </div>
            )
          })
        )}
      </div>
    </section>
  )
}
