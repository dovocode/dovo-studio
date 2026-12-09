import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bot,
  Check,
  CheckCheck,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  Eye,
  EyeOff,
  HelpCircle,
  Inbox,
  MessagesSquare,
  PauseCircle,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldAlert,
  Sparkles,
  Trash2,
  UserCheck,
  Workflow,
  X,
} from 'lucide-react'
import {
  planAttentionBulkAction,
  projectAttentionInbox,
  type AttentionBulkAction,
  type AttentionEntry,
  type AttentionKind,
  type AttentionRuntimeSource,
} from '@dovo/protocol'
import { formatDateTime, useStudioHost, useWorkspace } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Checkbox, ChoicePicker, PageHeader, cn } from '@dovo/studio-ui'
import { SearchField } from '@dovo/studio-ui/search-field'
import { ToggleButton } from '@dovo/studio-ui/toggle-button'

type InboxFilter = 'all' | 'needs-you' | 'approvals' | 'bots' | 'finished' | 'failed'

type KindMeta = {
  label: string
  icon: typeof ShieldAlert
  tone: 'accent' | 'danger' | 'warning' | 'positive' | 'neutral'
  urgent: boolean
}

const KIND_META: Record<AttentionKind, KindMeta> = {
  approval: { label: 'Approval', icon: ShieldAlert, tone: 'accent', urgent: true },
  question: { label: 'Question', icon: HelpCircle, tone: 'accent', urgent: true },
  'access-request': { label: 'Access request', icon: UserCheck, tone: 'warning', urgent: true },
  'bot-item-decision': { label: 'Bot decision', icon: Bot, tone: 'accent', urgent: true },
  'spend-limit-hold': { label: 'Spend limit', icon: PauseCircle, tone: 'warning', urgent: true },
  'routine-review': {
    label: 'Routine review',
    icon: ClipboardCheck,
    tone: 'warning',
    urgent: true,
  },
  'reviewed-action-card': {
    label: 'Action ready',
    icon: Sparkles,
    tone: 'accent',
    urgent: true,
  },
  'routine-failure': {
    label: 'Routine failed',
    icon: AlertTriangle,
    tone: 'danger',
    urgent: false,
  },
  'finished-turn': { label: 'Finished', icon: CheckCircle2, tone: 'positive', urgent: false },
}

const ICON_TONE: Record<KindMeta['tone'], string> = {
  accent: 'border-ink-accent/30 bg-surface-selection text-ink-accent',
  danger: 'border-status-error/30 bg-status-error/10 text-status-error',
  warning: 'border-status-warning/30 bg-status-warning/10 text-status-warning',
  positive: 'border-status-success/30 bg-status-success/10 text-status-success',
  neutral: 'border-border-hairline bg-surface-l2 text-ink-secondary',
}

const BADGE_TONE: Record<KindMeta['tone'], string> = {
  accent: 'border-ink-accent/25 bg-surface-selection/70 text-ink-accent',
  danger: 'border-status-error/25 bg-status-error/10 text-status-error',
  warning: 'border-status-warning/25 bg-status-warning/10 text-status-warning',
  positive: 'border-status-success/25 bg-status-success/10 text-status-success',
  neutral: 'border-border-hairline bg-surface-l2 text-ink-secondary',
}

function isNeedsYouKind(kind: AttentionKind): boolean {
  return (
    kind === 'approval' ||
    kind === 'question' ||
    kind === 'bot-item-decision' ||
    kind === 'access-request' ||
    kind === 'spend-limit-hold' ||
    kind === 'routine-review' ||
    kind === 'reviewed-action-card'
  )
}

function matchesInboxFilter(entry: AttentionEntry, filter: InboxFilter): boolean {
  switch (filter) {
    case 'needs-you':
      return isNeedsYouKind(entry.kind)
    case 'approvals':
      return (
        entry.kind === 'approval' ||
        entry.kind === 'question' ||
        entry.kind === 'reviewed-action-card'
      )
    case 'bots':
      return entry.isBot || Boolean(entry.botFamilyId)
    case 'finished':
      return entry.kind === 'finished-turn'
    case 'failed':
      return entry.kind === 'routine-failure'
    default:
      return true
  }
}

function formatRelativeTime(iso: string): string {
  const timestamp = Date.parse(iso)
  if (!Number.isFinite(timestamp)) return ''
  const diffSeconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000))
  if (diffSeconds < 45) return 'Just now'
  if (diffSeconds < 3600) return `${Math.floor(diffSeconds / 60)}m ago`
  if (diffSeconds < 86400) return `${Math.floor(diffSeconds / 3600)}h ago`
  if (diffSeconds < 86400 * 7) return `${Math.floor(diffSeconds / 86400)}d ago`
  return formatDateTime(iso, { month: 'short', day: 'numeric' })
}

export function UnifiedActivityInbox({
  sources,
  runningCount = 0,
  onlineComputersCount,
  refreshing = false,
  onRefresh,
  onDecideApproval,
  onSettleTask,
  onSnoozeTask,
}: {
  sources: readonly AttentionRuntimeSource[]
  runningCount?: number
  onlineComputersCount?: number
  refreshing?: boolean
  onRefresh?: () => Promise<void> | void
  onDecideApproval?: (
    runtimeId: string,
    approvalId: string,
    decision: 'approve' | 'deny',
  ) => Promise<void>
  onSettleTask?: (runtimeId: string, taskId: string) => Promise<void>
  onSnoozeTask?: (runtimeId: string, taskId: string, durationMs: number) => Promise<void>
}) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const { switchRuntime, activeRuntimeId } = useWorkspace()
  const [filter, setFilter] = useState<InboxFilter>('all')
  const [search, setSearch] = useState('')
  const [computerFilter, setComputerFilter] = useState('')
  const [showDismissed, setShowDismissed] = useState(false)
  const [readKeys, setReadKeys] = useState<string[]>([])
  const [dismissedKeys, setDismissedKeys] = useState<string[]>([])
  const [lastDismissed, setLastDismissed] = useState<string[]>([])
  const [selectedKeys, setSelectedKeys] = useState<string[]>([])
  const [lastSelectedIdx, setLastSelectedIdx] = useState<number | null>(null)
  const [activeKey, setActiveKey] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [busyRowKey, setBusyRowKey] = useState('')

  const computers = useMemo(() => {
    const map = new Map<string, { id: string; name: string; offline: boolean }>()
    for (const source of sources) {
      if (!map.has(source.runtimeId)) {
        map.set(source.runtimeId, {
          id: source.runtimeId,
          name: source.runtimeName,
          offline: source.offline,
        })
      }
    }
    return [...map.values()]
  }, [sources])

  const connectedComputers =
    onlineComputersCount ?? computers.filter((computer) => !computer.offline).length

  const projectedAll = useMemo(
    () =>
      projectAttentionInbox({
        sources,
        readKeys,
        dismissedKeys,
        includeDismissed: true,
      }),
    [sources, readKeys, dismissedKeys],
  )

  const dismissedCount = useMemo(
    () => projectedAll.filter((entry) => entry.dismissed).length,
    [projectedAll],
  )

  const activePool = useMemo(
    () => (showDismissed ? projectedAll : projectedAll.filter((entry) => !entry.dismissed)),
    [projectedAll, showDismissed],
  )

  const scopedEntries = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return activePool.filter((entry) => {
      if (computerFilter && entry.runtimeId !== computerFilter) return false
      if (!needle) return true
      const kindLabel = KIND_META[entry.kind].label.toLowerCase()
      return (
        entry.title.toLowerCase().includes(needle) ||
        entry.subtitle.toLowerCase().includes(needle) ||
        entry.runtimeName.toLowerCase().includes(needle) ||
        kindLabel.includes(needle)
      )
    })
  }, [activePool, computerFilter, search])

  const counts = useMemo(
    () => ({
      all: scopedEntries.length,
      'needs-you': scopedEntries.filter((entry) => matchesInboxFilter(entry, 'needs-you')).length,
      approvals: scopedEntries.filter((entry) => matchesInboxFilter(entry, 'approvals')).length,
      bots: scopedEntries.filter((entry) => matchesInboxFilter(entry, 'bots')).length,
      finished: scopedEntries.filter((entry) => matchesInboxFilter(entry, 'finished')).length,
      failed: scopedEntries.filter((entry) => matchesInboxFilter(entry, 'failed')).length,
      unread: scopedEntries.filter((entry) => !entry.read && !entry.dismissed).length,
    }),
    [scopedEntries],
  )

  const visibleEntries = useMemo(
    () => scopedEntries.filter((entry) => matchesInboxFilter(entry, filter)),
    [scopedEntries, filter],
  )

  const urgentEntries = useMemo(
    () => visibleEntries.filter((entry) => KIND_META[entry.kind].urgent),
    [visibleEntries],
  )
  const activityEntries = useMemo(
    () => visibleEntries.filter((entry) => !KIND_META[entry.kind].urgent),
    [visibleEntries],
  )

  const showGrouped = filter === 'all' && urgentEntries.length > 0 && activityEntries.length > 0
  const orderedVisible = useMemo(
    () => (showGrouped ? [...urgentEntries, ...activityEntries] : visibleEntries),
    [showGrouped, urgentEntries, activityEntries, visibleEntries],
  )

  const openEntry = useCallback(
    async (entry: AttentionEntry) => {
      setReadKeys((prev) => (prev.includes(entry.key) ? prev : [...prev, entry.key]))
      if (entry.runtimeId && entry.runtimeId !== activeRuntimeId) {
        await switchRuntime(entry.runtimeId)
      }
      if (
        (entry.kind === 'routine-review' || entry.kind === 'routine-failure') &&
        entry.automationId
      ) {
        host.navigate({
          viewId: 'jobs',
          automationTarget: {
            runtimeId: entry.runtimeId,
            automationId: entry.automationId,
            ...(entry.runId ? { runId: entry.runId } : {}),
          },
        })
        return
      }
      if (entry.taskId) {
        host.navigate({
          viewId: entry.isBot ? 'bots' : 'tasks',
          entityId: entry.taskId,
        })
      }
    },
    [activeRuntimeId, host, switchRuntime],
  )

  const toggleSelect = useCallback(
    (entry: AttentionEntry, index: number, shiftKey: boolean) => {
      if (shiftKey && lastSelectedIdx !== null) {
        const start = Math.min(lastSelectedIdx, index)
        const end = Math.max(lastSelectedIdx, index)
        const range = orderedVisible.slice(start, end + 1).map((item) => item.key)
        setSelectedKeys((prev) => Array.from(new Set([...prev, ...range])))
        return
      }
      setSelectedKeys((prev) =>
        prev.includes(entry.key) ? prev.filter((item) => item !== entry.key) : [...prev, entry.key],
      )
      setLastSelectedIdx(index)
    },
    [lastSelectedIdx, orderedVisible],
  )

  const dismissEntries = useCallback((keys: string[]) => {
    if (!keys.length) return
    setDismissedKeys((prev) => Array.from(new Set([...prev, ...keys])))
    setLastDismissed(keys)
    setSelectedKeys((prev) => prev.filter((key) => !keys.includes(key)))
  }, [])

  const restoreEntries = useCallback((keys: string[]) => {
    if (!keys.length) return
    const keySet = new Set(keys)
    setDismissedKeys((prev) => prev.filter((key) => !keySet.has(key)))
    setLastDismissed((prev) => prev.filter((key) => !keySet.has(key)))
  }, [])

  const runRowAction = useCallback(
    async (entry: AttentionEntry, action: () => Promise<void>, successNotice?: string) => {
      if (busy || busyRowKey) return
      setBusyRowKey(entry.key)
      setError('')
      setNotice('')
      try {
        await action()
        if (successNotice) setNotice(successNotice)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusyRowKey('')
      }
    },
    [busy, busyRowKey],
  )

  const runBulk = useCallback(
    async (action: AttentionBulkAction) => {
      if (!selectedKeys.length) return
      const plan = planAttentionBulkAction(orderedVisible, selectedKeys, action)
      setBusy(true)
      setError('')
      setNotice('')
      try {
        if (action === 'mark-read') {
          setReadKeys((prev) => Array.from(new Set([...prev, ...plan.appliedKeys])))
        } else if (action === 'dismiss') {
          dismissEntries(plan.appliedKeys)
        } else if (action === 'settle' && onSettleTask) {
          for (const key of plan.appliedKeys) {
            const entry = orderedVisible.find((item) => item.key === key)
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
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusy(false)
      }
    },
    [dismissEntries, onSettleTask, orderedVisible, selectedKeys],
  )

  useEffect(() => {
    if (!orderedVisible.length) return
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key === 'Escape' && selectedKeys.length) {
        event.preventDefault()
        setSelectedKeys([])
        return
      }
      const currentIdx = orderedVisible.findIndex((item) => item.key === activeKey)
      if (event.key === 'j' || event.key === 'ArrowDown') {
        event.preventDefault()
        const nextIdx = currentIdx < 0 ? 0 : Math.min(orderedVisible.length - 1, currentIdx + 1)
        setActiveKey(orderedVisible[nextIdx]?.key ?? '')
        return
      }
      if (event.key === 'k' || event.key === 'ArrowUp') {
        event.preventDefault()
        const nextIdx = currentIdx <= 0 ? 0 : currentIdx - 1
        setActiveKey(orderedVisible[nextIdx]?.key ?? '')
        return
      }
      const active = currentIdx >= 0 ? orderedVisible[currentIdx] : undefined
      if (!active) return
      if (event.key === 'Enter') {
        event.preventDefault()
        void openEntry(active)
      } else if (event.key === 'x') {
        event.preventDefault()
        toggleSelect(active, currentIdx, false)
      } else if (event.key === 'e') {
        event.preventDefault()
        if (active.canSettle && !active.offline && active.taskId && onSettleTask) {
          void runRowAction(active, () => onSettleTask(active.runtimeId, active.taskId!))
        } else if (!active.dismissed) {
          dismissEntries([active.key])
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    activeKey,
    dismissEntries,
    onSettleTask,
    openEntry,
    orderedVisible,
    runRowAction,
    selectedKeys.length,
    toggleSelect,
  ])

  const filters: { id: InboxFilter; label: string; count: number }[] = [
    { id: 'all', label: uiText('All'), count: counts.all },
    { id: 'needs-you', label: uiText('Needs you'), count: counts['needs-you'] },
    { id: 'approvals', label: uiText('Approvals'), count: counts.approvals },
    { id: 'bots', label: uiText('Bots'), count: counts.bots },
    { id: 'finished', label: uiText('Finished'), count: counts.finished },
    { id: 'failed', label: uiText('Failed'), count: counts.failed },
  ]

  const allVisibleSelected =
    orderedVisible.length > 0 && orderedVisible.every((entry) => selectedKeys.includes(entry.key))

  const renderRow = (entry: AttentionEntry, index: number) => {
    const meta = KIND_META[entry.kind]
    const Icon = meta.icon
    const selected = selectedKeys.includes(entry.key)
    const active = activeKey === entry.key
    const rowBusy = busyRowKey === entry.key
    const timestamp = formatRelativeTime(entry.updatedAt)

    return (
      <div
        key={entry.key}
        onMouseEnter={() => setActiveKey(entry.key)}
        className={cn(
          'group relative flex flex-col gap-2 px-4 py-3 motion-safe:transition-colors sm:flex-row sm:items-center sm:gap-3',
          selected
            ? 'bg-surface-selection/65'
            : active
              ? 'bg-control-hover/70'
              : 'hover:bg-control-hover/60',
          entry.dismissed && 'opacity-65',
        )}
      >
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <div className="flex shrink-0 items-center gap-2 pt-1">
            <Checkbox
              checked={selected}
              aria-label={`Select ${entry.title}`}
              className={cn(
                'motion-safe:transition-opacity',
                selectedKeys.length > 0 || selected
                  ? 'opacity-100'
                  : 'opacity-40 group-hover:opacity-100 focus-visible:opacity-100',
              )}
              onCheckedChange={() => toggleSelect(entry, index, false)}
            />
            <span
              className={cn(
                'relative flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-control)] border',
                ICON_TONE[meta.tone],
              )}
            >
              <Icon className="size-4" aria-hidden="true" />
              {!entry.read && !entry.dismissed && (
                <span
                  aria-label="Unread"
                  className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-ink-accent ring-2 ring-surface-l3"
                />
              )}
            </span>
          </div>

          <button
            type="button"
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey) {
                event.preventDefault()
                toggleSelect(entry, index, event.shiftKey)
                return
              }
              void openEntry(entry)
            }}
            className="min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-primary"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={cn(
                  'inline-flex items-center rounded-full border px-2 py-px text-[11px] font-medium leading-snug',
                  BADGE_TONE[meta.tone],
                )}
              >
                {uiText(meta.label)}
              </span>
              <span
                className={cn(
                  'min-w-0 truncate text-sm leading-snug',
                  entry.read ? 'font-normal text-ink-secondary' : 'font-medium text-ink-primary',
                )}
                title={entry.title}
              >
                {entry.title}
              </span>
              {entry.dismissed && (
                <span className="rounded-full border border-border-hairline bg-surface-l2 px-1.5 py-px text-[10px] text-ink-tertiary">
                  {uiText('Dismissed')}
                </span>
              )}
            </div>
            {entry.subtitle && (
              <p
                className="mt-1 line-clamp-2 text-xs leading-relaxed text-ink-secondary"
                title={entry.subtitle}
              >
                {entry.subtitle}
              </p>
            )}
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-ink-tertiary">
              <span className="inline-flex items-center gap-1">
                <Server className="size-3 shrink-0" aria-hidden="true" />
                <span>{entry.runtimeName}</span>
              </span>
              {entry.offline && (
                <span className="text-status-warning">{uiText('Offline · last saved')}</span>
              )}
              {timestamp && (
                <time dateTime={entry.updatedAt} title={formatDateTime(entry.updatedAt)}>
                  {timestamp}
                </time>
              )}
            </div>
          </button>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5 pl-11 sm:pl-0">
          {entry.kind === 'approval' && onDecideApproval && !entry.offline && !entry.dismissed && (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || rowBusy}
                className="h-7 gap-1 rounded-[var(--radius-control)] border-status-success/30 bg-status-success/10 px-2.5 text-xs text-status-success hover:bg-status-success/15"
                onClick={() =>
                  void runRowAction(
                    entry,
                    () => onDecideApproval(entry.runtimeId, entry.entityId, 'approve'),
                    `Approved "${entry.title}"`,
                  )
                }
              >
                <Check className="size-3.5" aria-hidden="true" />
                {uiText('Allow once')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy || rowBusy}
                className="h-7 gap-1 rounded-[var(--radius-control)] px-2 text-xs text-ink-secondary hover:text-status-error"
                onClick={() =>
                  void runRowAction(
                    entry,
                    () => onDecideApproval(entry.runtimeId, entry.entityId, 'deny'),
                    `Denied "${entry.title}"`,
                  )
                }
              >
                <X className="size-3.5" aria-hidden="true" />
                {uiText('Deny')}
              </Button>
            </>
          )}

          {entry.canSettle &&
            entry.taskId &&
            onSettleTask &&
            !entry.offline &&
            !entry.dismissed && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || rowBusy}
                className="h-7 gap-1 rounded-[var(--radius-control)] border-border-default bg-surface-l2/80 px-2.5 text-xs hover:bg-control-hover"
                onClick={() =>
                  void runRowAction(
                    entry,
                    () => onSettleTask(entry.runtimeId, entry.taskId!),
                    `Settled "${entry.title}"`,
                  )
                }
              >
                <CheckCircle2 className="size-3.5" aria-hidden="true" />
                {uiText('Settle')}
              </Button>
            )}

          {entry.canSnooze &&
            entry.taskId &&
            onSnoozeTask &&
            !entry.offline &&
            !entry.dismissed && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy || rowBusy}
                title={uiText('Snooze for 1 hour')}
                aria-label={`Snooze ${entry.title} for 1 hour`}
                className="h-7 gap-1 rounded-[var(--radius-control)] px-2 text-xs text-ink-secondary opacity-100 hover:text-ink-primary sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                onClick={() =>
                  void runRowAction(
                    entry,
                    () => onSnoozeTask(entry.runtimeId, entry.taskId!, 60 * 60 * 1000),
                    `Snoozed "${entry.title}" for 1 hour`,
                  )
                }
              >
                <Clock3 className="size-3.5" aria-hidden="true" />
                <span>1h</span>
              </Button>
            )}

          {!entry.dismissed ? (
            <>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={entry.read ? `Mark ${entry.title} unread` : `Mark ${entry.title} read`}
                title={entry.read ? uiText('Mark unread') : uiText('Mark read')}
                className="size-7 text-ink-tertiary opacity-100 hover:text-ink-primary sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                onClick={() =>
                  setReadKeys((prev) =>
                    entry.read
                      ? prev.filter((item) => item !== entry.key)
                      : Array.from(new Set([...prev, entry.key])),
                  )
                }
              >
                {entry.read ? (
                  <EyeOff className="size-3.5" aria-hidden="true" />
                ) : (
                  <Eye className="size-3.5" aria-hidden="true" />
                )}
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={`Dismiss ${entry.title}`}
                title={uiText('Dismiss')}
                className="size-7 text-ink-tertiary opacity-100 hover:text-ink-primary sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                onClick={() => dismissEntries([entry.key])}
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
              </Button>
            </>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 gap-1 rounded-[var(--radius-control)] px-2.5 text-xs"
              onClick={() => restoreEntries([entry.key])}
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              {uiText('Restore')}
            </Button>
          )}

          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label={`Open ${entry.title}`}
            title={uiText('Open')}
            className="size-7 text-ink-tertiary hover:text-ink-primary"
            onClick={() => void openEntry(entry)}
          >
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>
    )
  }

  return (
    <section
      aria-label={uiText('Activity Inbox')}
      className="studio-page-pane studio-page-surface flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <PageHeader title={uiText('Inbox')}>
        {counts.unread > 0 && (
          <Button
            size="sm"
            variant="ghost"
            className="h-8 gap-1.5 text-xs text-ink-secondary hover:text-ink-primary"
            onClick={() =>
              setReadKeys((prev) =>
                Array.from(new Set([...prev, ...scopedEntries.map((entry) => entry.key)])),
              )
            }
          >
            <CheckCheck className="size-3.5" aria-hidden="true" />
            <span>{uiText('Mark all read')}</span>
          </Button>
        )}
        {onRefresh && (
          <Button
            size="icon"
            variant="ghost"
            className="size-8"
            aria-label={uiText('Refresh inbox')}
            title={uiText('Refresh inbox')}
            disabled={refreshing}
            onClick={() => void onRefresh()}
          >
            <RefreshCw className={`size-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </Button>
        )}
      </PageHeader>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-8 pt-4 sm:px-6">
        <div className="mx-auto w-full max-w-5xl space-y-4">
          <div
            aria-label={uiText('Inbox summary')}
            className="grid grid-cols-2 gap-2.5 sm:grid-cols-4"
          >
            <button
              type="button"
              onClick={() => setFilter(filter === 'needs-you' ? 'all' : 'needs-you')}
              className={cn(
                'flex items-center justify-between gap-3 rounded-[var(--radius-card)] border px-3.5 py-2.5 text-left motion-safe:transition-colors',
                filter === 'needs-you'
                  ? 'border-ink-accent/40 bg-surface-selection/60'
                  : 'border-border-hairline bg-surface-l3 hover:bg-control-hover',
              )}
            >
              <div className="min-w-0">
                <p className="text-[11px] font-medium uppercase tracking-wider text-ink-tertiary">
                  {uiText('Needs you')}
                </p>
                <p className="mt-0.5 text-lg font-semibold tabular-nums text-ink-primary">
                  {counts['needs-you']}
                </p>
              </div>
              <span
                className={cn(
                  'flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-control)] border',
                  counts['needs-you'] > 0 ? ICON_TONE.accent : ICON_TONE.neutral,
                )}
              >
                <ShieldAlert className="size-4" aria-hidden="true" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => setFilter(filter === 'failed' ? 'all' : 'failed')}
              className={cn(
                'flex items-center justify-between gap-3 rounded-[var(--radius-card)] border px-3.5 py-2.5 text-left motion-safe:transition-colors',
                filter === 'failed'
                  ? 'border-status-error/40 bg-status-error/10'
                  : 'border-border-hairline bg-surface-l3 hover:bg-control-hover',
              )}
            >
              <div className="min-w-0">
                <p className="text-[11px] font-medium uppercase tracking-wider text-ink-tertiary">
                  {uiText('Failures')}
                </p>
                <p className="mt-0.5 text-lg font-semibold tabular-nums text-ink-primary">
                  {counts.failed}
                </p>
              </div>
              <span
                className={cn(
                  'flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-control)] border',
                  counts.failed > 0 ? ICON_TONE.danger : ICON_TONE.neutral,
                )}
              >
                <AlertTriangle className="size-4" aria-hidden="true" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => setFilter(filter === 'finished' ? 'all' : 'finished')}
              className={cn(
                'flex items-center justify-between gap-3 rounded-[var(--radius-card)] border px-3.5 py-2.5 text-left motion-safe:transition-colors',
                filter === 'finished'
                  ? 'border-status-success/40 bg-status-success/10'
                  : 'border-border-hairline bg-surface-l3 hover:bg-control-hover',
              )}
            >
              <div className="min-w-0">
                <p className="text-[11px] font-medium uppercase tracking-wider text-ink-tertiary">
                  {uiText('Finished')}
                </p>
                <p className="mt-0.5 text-lg font-semibold tabular-nums text-ink-primary">
                  {counts.finished}
                </p>
              </div>
              <span
                className={cn(
                  'flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-control)] border',
                  counts.finished > 0 ? ICON_TONE.positive : ICON_TONE.neutral,
                )}
              >
                <CheckCircle2 className="size-4" aria-hidden="true" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => host.navigate({ viewId: 'tasks' })}
              className="flex items-center justify-between gap-3 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 px-3.5 py-2.5 text-left motion-safe:transition-colors hover:bg-control-hover"
            >
              <div className="min-w-0">
                <p className="text-[11px] font-medium uppercase tracking-wider text-ink-tertiary">
                  {uiText('Running now')}
                </p>
                <p className="mt-0.5 text-lg font-semibold tabular-nums text-ink-primary">
                  {runningCount}
                </p>
              </div>
              <span
                className={cn(
                  'flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-control)] border',
                  runningCount > 0 ? ICON_TONE.accent : ICON_TONE.neutral,
                )}
              >
                <Activity className="size-4" aria-hidden="true" />
              </span>
            </button>
          </div>

          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1 basis-full sm:basis-56">
                <SearchField
                  aria-label={uiText('Search inbox')}
                  clearLabel={uiText('Clear inbox search')}
                  placeholder={uiText('Search approvals, threads, bots, computers…')}
                  value={search}
                  onValueChange={setSearch}
                />
              </div>
              {computers.length > 1 && (
                <ChoicePicker
                  aria-label={uiText('Filter by computer')}
                  className="h-9 w-auto max-w-48 rounded-[var(--radius-control)] border border-border-default bg-surface-l2 px-2.5 text-xs text-ink-primary"
                  value={computerFilter}
                  onValueChange={setComputerFilter}
                >
                  <option value="">{uiText('All computers')}</option>
                  {computers.map((computer) => (
                    <option key={computer.id} value={computer.id}>
                      {computer.name}
                      {computer.offline ? ' · Offline' : ''}
                    </option>
                  ))}
                </ChoicePicker>
              )}
              {dismissedCount > 0 && (
                <ToggleButton
                  size="sm"
                  variant="ghost"
                  pressed={showDismissed}
                  onPressedChange={setShowDismissed}
                  className="studio-list-quick-filter h-9 rounded-[var(--radius-control)] border border-border-default bg-control-bg/50 px-3 text-xs"
                >
                  {uiText('Dismissed')}
                  <span className="studio-list-filter-count">{dismissedCount}</span>
                </ToggleButton>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                className="flex min-w-0 max-w-full items-center gap-1 overflow-x-auto [scrollbar-width:none]"
                aria-label={uiText('Inbox filters')}
              >
                {filters.map((item) => (
                  <ToggleButton
                    key={item.id}
                    size="sm"
                    variant="ghost"
                    pressed={filter === item.id}
                    className="studio-list-quick-filter h-7 shrink-0 px-2.5"
                    onPressedChange={() => setFilter(item.id)}
                  >
                    {item.label}
                    <span aria-hidden="true" className="studio-list-filter-count">
                      {item.count}
                    </span>
                  </ToggleButton>
                ))}
              </div>
              {orderedVisible.length > 0 && (
                <div className="flex items-center gap-2 text-[11px] text-ink-tertiary">
                  <button
                    type="button"
                    className="rounded-[var(--radius-sm)] px-1.5 py-0.5 hover:bg-control-hover hover:text-ink-primary"
                    onClick={() =>
                      setSelectedKeys(
                        allVisibleSelected ? [] : orderedVisible.map((entry) => entry.key),
                      )
                    }
                  >
                    {allVisibleSelected ? uiText('Clear selection') : uiText('Select all')}
                  </button>
                  <span className="hidden sm:inline" aria-hidden="true">
                    ·
                  </span>
                  <span className="hidden sm:inline">↑↓ · Enter · E</span>
                </div>
              )}
            </div>
          </div>

          {selectedKeys.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-[var(--radius-card)] border border-ink-accent/30 bg-surface-selection/65 px-3.5 py-2 text-xs">
              <span className="font-medium text-ink-primary tabular-nums">
                {selectedKeys.length} {uiText('selected')}
              </span>
              <Button
                size="sm"
                variant="outline"
                className="h-7 rounded-[var(--radius-control)]"
                disabled={busy}
                onClick={() => void runBulk('mark-read')}
              >
                <CheckCheck className="mr-1 size-3.5" aria-hidden="true" />
                {uiText('Mark read')}
              </Button>
              {onSettleTask && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 rounded-[var(--radius-control)]"
                  disabled={busy}
                  onClick={() => void runBulk('settle')}
                >
                  <CheckCircle2 className="mr-1 size-3.5" aria-hidden="true" />
                  {uiText('Settle')}
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                className="h-7 rounded-[var(--radius-control)]"
                disabled={busy}
                onClick={() => void runBulk('dismiss')}
              >
                <Trash2 className="mr-1 size-3.5" aria-hidden="true" />
                {uiText('Dismiss')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto h-7"
                onClick={() => setSelectedKeys([])}
              >
                {uiText('Clear')}
              </Button>
            </div>
          )}

          {lastDismissed.length > 0 && !showDismissed && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l3 px-3.5 py-2 text-xs text-ink-secondary"
            >
              <span>
                {lastDismissed.length === 1
                  ? uiText('1 item dismissed from this view.')
                  : `${lastDismissed.length} items dismissed from this view.`}
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 rounded-[var(--radius-control)] text-xs"
                  onClick={() => restoreEntries(lastDismissed)}
                >
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                  {uiText('Undo')}
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={uiText('Close notice')}
                  className="size-7"
                  onClick={() => setLastDismissed([])}
                >
                  <X className="size-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}

          {error && (
            <p
              role="alert"
              className="rounded-[var(--radius-control)] border border-status-error/30 bg-status-error/10 px-3.5 py-2 text-xs text-status-error"
            >
              {error}
            </p>
          )}
          {notice && (
            <p
              role="status"
              className="rounded-[var(--radius-control)] border border-border-hairline bg-surface-l3 px-3.5 py-2 text-xs text-ink-secondary"
            >
              {notice}
            </p>
          )}

          {orderedVisible.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 px-6 py-12 text-center">
              <span className="flex size-11 items-center justify-center rounded-2xl border border-border-hairline bg-surface-l2 text-ink-accent">
                <Inbox className="size-5" aria-hidden="true" />
              </span>
              <div className="space-y-1">
                <h2 className="text-sm font-semibold text-ink-primary">
                  {search || computerFilter || filter !== 'all'
                    ? uiText('No matching inbox items')
                    : uiText('All caught up')}
                </h2>
                <p className="max-w-md text-xs leading-relaxed text-ink-secondary">
                  {search || computerFilter || filter !== 'all'
                    ? uiText(
                        'Try clearing your search or switching back to All to inspect other activity.',
                      )
                    : uiText(
                        'Approvals, questions, Bot decisions, routine reviews, failures, and finished threads appear here as they happen.',
                      )}
                </p>
              </div>
              <p className="text-[11px] text-ink-tertiary tabular-nums">
                {connectedComputers === 1
                  ? '1 computer connected'
                  : `${connectedComputers} computers connected`}
                {' · '}
                {runningCount === 1 ? '1 thread running' : `${runningCount} threads running`}
              </p>
              <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                {(search || computerFilter || filter !== 'all') && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setSearch('')
                      setComputerFilter('')
                      setFilter('all')
                    }}
                  >
                    {uiText('Reset filters')}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5"
                  onClick={() => host.navigate({ viewId: 'tasks' })}
                >
                  <MessagesSquare className="size-3.5" aria-hidden="true" />
                  {uiText('Open Threads')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="gap-1.5"
                  onClick={() => host.navigate({ viewId: 'bots' })}
                >
                  <Bot className="size-3.5" aria-hidden="true" />
                  {uiText('Bots')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="gap-1.5"
                  onClick={() => host.navigate({ viewId: 'jobs' })}
                >
                  <Workflow className="size-3.5" aria-hidden="true" />
                  {uiText('Automations')}
                </Button>
              </div>
            </div>
          ) : showGrouped ? (
            <div className="space-y-5">
              <div className="space-y-2">
                <div className="flex items-center gap-2 px-1">
                  <span className="size-2 rounded-full bg-ink-accent" aria-hidden="true" />
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                    {uiText('Needs your action')}
                  </h2>
                  <span className="text-xs tabular-nums text-ink-tertiary">
                    {urgentEntries.length}
                  </span>
                </div>
                <div className="divide-y divide-border-hairline overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3">
                  {urgentEntries.map((entry, idx) => renderRow(entry, idx))}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center gap-2 px-1">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                    {uiText('Activity & failures')}
                  </h2>
                  <span className="text-xs tabular-nums text-ink-tertiary">
                    {activityEntries.length}
                  </span>
                </div>
                <div className="divide-y divide-border-hairline overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3">
                  {activityEntries.map((entry, idx) =>
                    renderRow(entry, urgentEntries.length + idx),
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-border-hairline overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3">
              {orderedVisible.map((entry, idx) => renderRow(entry, idx))}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
