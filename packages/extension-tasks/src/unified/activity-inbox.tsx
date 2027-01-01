import { AgentActionInfo } from '../agent-action-info'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  BellOff,
  Bot,
  Check,
  CheckCheck,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Clock3,
  ExternalLink,
  Eye,
  EyeOff,
  GitPullRequest,
  HelpCircle,
  Inbox,
  MessagesSquare,
  PauseCircle,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  UserCheck,
  Workflow,
  Wrench,
  X,
} from 'lucide-react'
import {
  IMPLEMENT_PLAN_PROMPT,
  inboxStateSyncSchema,
  mergeInboxState,
  planAttentionBulkAction,
  type AttentionBulkAction,
} from '@dovo/protocol'
import { useWorkDraftText } from '@dovo/extension-scm/work-drafts'
import {
  attentionFixChecksPrompt,
  formatDateTime,
  updateAppPreferences,
  useAppPreferences,
  useStudioHost,
  useWorkspace,
  type AppPreferences,
} from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Checkbox, ChoicePicker, Input, PageHeader, cn } from '@dovo/studio-ui'
import { SearchField } from '@dovo/studio-ui/search-field'
import { ToggleButton } from '@dovo/studio-ui/toggle-button'
import {
  buildWorkspaceInboxModel,
  isInboxUrgentKind,
  matchesInboxItemFilter,
  type InboxFilter,
  type InboxItem,
  type InboxItemKind,
  type InboxRuntimeInput,
} from './inbox-model'

const READ_STORAGE_KEY = 'dovo.inbox.readKeys.v1'
const DISMISSED_STORAGE_KEY = 'dovo.inbox.dismissedKeys.v1'
const MAX_STORED_KEYS = 500

function loadStoredKeys(storageKey: string): string[] {
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((value): value is string => typeof value === 'string')
      .slice(-MAX_STORED_KEYS)
  } catch {
    return []
  }
}

function saveStoredKeys(storageKey: string, keys: readonly string[]) {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(keys.slice(-MAX_STORED_KEYS)))
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

type KindMeta = {
  label: string
  icon: typeof ShieldAlert
  tone: 'accent' | 'danger' | 'warning' | 'positive' | 'neutral'
}

const KIND_META: Record<InboxItemKind, KindMeta> = {
  approval: { label: 'Approval', icon: ShieldAlert, tone: 'warning' },
  question: { label: 'Question', icon: HelpCircle, tone: 'accent' },
  plan: { label: 'Plan ready', icon: ClipboardList, tone: 'accent' },
  'ci-failure': { label: 'CI failed', icon: AlertTriangle, tone: 'danger' },
  'bot-wakeup': { label: 'Bot wake-up', icon: Bot, tone: 'warning' },
  'access-request': { label: 'Access request', icon: UserCheck, tone: 'warning' },
  'bot-item-decision': { label: 'Bot decision', icon: Bot, tone: 'accent' },
  'spend-limit-hold': { label: 'Spend limit', icon: PauseCircle, tone: 'warning' },
  'routine-review': { label: 'Routine review', icon: ClipboardCheck, tone: 'warning' },
  'reviewed-action-card': { label: 'Action ready', icon: Sparkles, tone: 'accent' },
  'thread-failure': { label: 'Run failed', icon: AlertTriangle, tone: 'danger' },
  'routine-failure': { label: 'Routine failed', icon: AlertTriangle, tone: 'danger' },
  'waiting-feedback': { label: 'Needs feedback', icon: MessagesSquare, tone: 'warning' },
  'pr-ready': { label: 'Checks passed', icon: GitPullRequest, tone: 'positive' },
  'finished-turn': { label: 'Finished', icon: CheckCircle2, tone: 'positive' },
}

const TEXT_TONE: Record<KindMeta['tone'], string> = {
  accent: 'text-ink-accent',
  danger: 'text-status-error',
  warning: 'text-status-warning',
  positive: 'text-status-success',
  neutral: 'text-ink-secondary',
}

export type InboxSectionGroup = {
  id: string
  label: string
  items: InboxItem[]
  urgentDot?: boolean
}

export function groupInboxItems(
  items: readonly InboxItem[],
  groupBy: AppPreferences['inboxGroupBy'],
  filter: InboxFilter,
): InboxSectionGroup[] {
  if (!items.length) return []
  if (groupBy === 'priority') {
    const urgent = items.filter((item) => isInboxUrgentKind(item.kind))
    const activity = items.filter((item) => !isInboxUrgentKind(item.kind))
    if (filter === 'all' && urgent.length > 0 && activity.length > 0) {
      return [
        { id: 'urgent', label: 'Needs your action', items: urgent, urgentDot: true },
        { id: 'activity', label: 'Activity & updates', items: activity },
      ]
    }
    return [{ id: 'all', label: '', items: [...items] }]
  }
  const buckets = new Map<string, InboxItem[]>()
  for (const item of items) {
    const key =
      groupBy === 'computer'
        ? item.runtimeName || 'Local computer'
        : item.repositoryName || 'General'
    const list = buckets.get(key)
    if (list) list.push(item)
    else buckets.set(key, [item])
  }
  const entries = [...buckets.entries()].sort(([a], [b]) => {
    if (groupBy === 'project') {
      if (a === 'General') return 1
      if (b === 'General') return -1
    }
    return a.localeCompare(b)
  })
  return entries.map(([label, bucketItems]) => ({
    id: `${groupBy}:${label}`,
    label,
    items: bucketItems,
  }))
}

/** Keeps an unsent reply when the page closes, until it is sent. */
function InboxReply({
  item,
  disabled,
  onReply,
}: {
  item: InboxItem
  disabled: boolean
  onReply: (text: string) => Promise<boolean>
}) {
  const uiText = useInterfaceText()
  const [draft, setDraft] = useWorkDraftText(
    JSON.stringify(['inbox-reply', item.runtimeId, item.requestId]),
    'body',
    '',
    true,
  )
  return (
    <form
      data-inbox-reply-key={item.key}
      className="flex max-w-lg items-center gap-1.5"
      onSubmit={(event) => {
        event.preventDefault()
        if (!draft.trim()) return
        void onReply(draft).then((sent) => {
          if (sent) setDraft('')
        })
      }}
    >
      <Input
        value={draft}
        disabled={disabled}
        placeholder={uiText('Reply directly from inbox…')}
        aria-label={`Reply to ${item.title}`}
        className="h-7 text-xs"
        onChange={(event) => setDraft(event.target.value)}
      />
      <Button
        type="submit"
        size="sm"
        variant="outline"
        disabled={disabled || !draft.trim()}
        className="h-7 gap-1 px-2.5 text-xs"
      >
        <Send className="size-3" aria-hidden="true" />
        {uiText('Reply')}
      </Button>
    </form>
  )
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

function formatUntilTime(iso: string): string {
  const timestamp = Date.parse(iso)
  if (!Number.isFinite(timestamp)) return ''
  const diffMinutes = Math.max(1, Math.round((timestamp - Date.now()) / 60_000))
  if (diffMinutes < 60) return `Wakes in ${diffMinutes}m`
  if (diffMinutes < 60 * 24) return `Wakes in ${Math.round(diffMinutes / 60)}h`
  return `Until ${formatDateTime(iso, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`
}

export function UnifiedActivityInbox({
  runtimes,
  onlineComputersCount,
  refreshing = false,
  onRefresh,
  onDecideApproval,
  onAnswerQuestion,
  onSendMessage,
  onSettleTask,
  onSnoozeTask,
  onUnsnoozeTask,
  onOpenExternal,
  requestedFilter,
  navigationKey,
  rules,
  actions,
}: {
  /** Filter a link asked for, such as Needs you from its shortcut. */
  requestedFilter?: InboxFilter
  navigationKey?: number
  rules?: ReactNode
  /** Extra page actions, shown before Refresh. */
  actions?: ReactNode
  runtimes: readonly InboxRuntimeInput[]
  onlineComputersCount?: number
  refreshing?: boolean
  onRefresh?: () => Promise<void> | void
  onDecideApproval?: (
    runtimeId: string,
    approvalId: string,
    decision: 'approve' | 'deny',
  ) => Promise<void>
  onAnswerQuestion?: (runtimeId: string, item: InboxItem, value: string) => Promise<void>
  onSendMessage?: (runtimeId: string, taskId: string, text: string) => Promise<void>
  onSettleTask?: (runtimeId: string, taskId: string) => Promise<void>
  onSnoozeTask?: (runtimeId: string, taskId: string, durationMs: number) => Promise<void>
  onUnsnoozeTask?: (runtimeId: string, taskId: string) => Promise<void>
  onOpenExternal?: (url: string) => void
}) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const { inboxGroupBy } = useAppPreferences(['inboxGroupBy'])
  const { switchRuntime, activeRuntimeId, connected, request, snapshot } = useWorkspace()
  const inboxStateSyncSupported = snapshot?.inboxStateSyncSupported === true
  const [filter, setFilter] = useState<InboxFilter>(requestedFilter ?? 'all')
  useEffect(() => {
    if (requestedFilter) setFilter(requestedFilter)
  }, [requestedFilter, navigationKey])
  const [search, setSearch] = useState('')
  const [computerFilter, setComputerFilter] = useState('')
  const [showDismissed, setShowDismissed] = useState(false)
  const [readKeys, setReadKeys] = useState<string[]>(() => loadStoredKeys(READ_STORAGE_KEY))
  const [dismissedKeys, setDismissedKeys] = useState<string[]>(() =>
    loadStoredKeys(DISMISSED_STORAGE_KEY),
  )
  const [lastDismissed, setLastDismissed] = useState<string[]>([])
  const [selection, setSelectedKeys] = useState<string[]>([])
  const [lastSelectedIdx, setLastSelectedIdx] = useState<number | null>(null)
  const [activeKey, setActiveKey] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [runningAction, setRunningAction] = useState(false)

  useEffect(() => {
    saveStoredKeys(READ_STORAGE_KEY, readKeys)
  }, [readKeys])

  useEffect(() => {
    saveStoredKeys(DISMISSED_STORAGE_KEY, dismissedKeys)
  }, [dismissedKeys])

  // #24: Sync Desktop Activity Inbox read/dismissed keys with the active runtime.
  useEffect(() => {
    if (!connected || !inboxStateSyncSupported) return
    let cancelled = false
    const timer = setTimeout(() => {
      void request(
        '/api/inbox/state/sync',
        {
          readKeys,
          dismissedKeys,
          updatedAt: new Date().toISOString(),
        },
        inboxStateSyncSchema,
      )
        .then((remote) => {
          if (cancelled) return
          const merged = mergeInboxState({ readKeys, dismissedKeys, updatedAt: '' }, remote)
          if (
            merged.readKeys.length !== readKeys.length ||
            merged.readKeys.some((k, i) => k !== readKeys[i])
          ) {
            setReadKeys(merged.readKeys)
          }
          if (
            merged.dismissedKeys.length !== dismissedKeys.length ||
            merged.dismissedKeys.some((k, i) => k !== dismissedKeys[i])
          ) {
            setDismissedKeys(merged.dismissedKeys)
          }
        })
        .catch(() => {})
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [connected, inboxStateSyncSupported, request, readKeys, dismissedKeys])

  const computers = useMemo(() => {
    const map = new Map<string, { id: string; name: string; offline: boolean }>()
    for (const rt of runtimes) {
      if (!map.has(rt.source.runtimeId)) {
        map.set(rt.source.runtimeId, {
          id: rt.source.runtimeId,
          name: rt.source.runtimeName,
          offline: rt.source.offline,
        })
      }
    }
    return [...map.values()]
  }, [runtimes])

  const connectedComputers =
    onlineComputersCount ?? computers.filter((computer) => !computer.offline).length

  const model = useMemo(
    () =>
      buildWorkspaceInboxModel({
        runtimes,
        readKeys,
        dismissedKeys,
      }),
    [runtimes, readKeys, dismissedKeys],
  )

  const dismissedCount = useMemo(
    () => model.items.filter((item) => item.dismissed).length,
    [model.items],
  )

  const activePool = useMemo(
    () => (showDismissed ? model.items : model.items.filter((item) => !item.dismissed)),
    [model.items, showDismissed],
  )

  const scopedItems = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return activePool.filter((item) => {
      if (computerFilter && item.runtimeId !== computerFilter) return false
      if (!needle) return true
      const kindLabel = KIND_META[item.kind].label.toLowerCase()
      return (
        item.title.toLowerCase().includes(needle) ||
        item.subtitle.toLowerCase().includes(needle) ||
        item.runtimeName.toLowerCase().includes(needle) ||
        (item.repositoryName?.toLowerCase().includes(needle) ?? false) ||
        (item.branch?.toLowerCase().includes(needle) ?? false) ||
        kindLabel.includes(needle)
      )
    })
  }, [activePool, computerFilter, search])

  const scopedRunning = useMemo(
    () =>
      computerFilter
        ? model.runningWork.filter((item) => item.runtimeId === computerFilter)
        : model.runningWork,
    [model.runningWork, computerFilter],
  )

  const scopedPulls = useMemo(
    () =>
      computerFilter
        ? model.openPulls.filter((item) => item.runtimeId === computerFilter)
        : model.openPulls,
    [model.openPulls, computerFilter],
  )

  const scopedSnoozed = useMemo(
    () =>
      computerFilter
        ? model.snoozedTasks.filter((item) => item.runtimeId === computerFilter)
        : model.snoozedTasks,
    [model.snoozedTasks, computerFilter],
  )

  const scopedStandup = useMemo(
    () =>
      computerFilter
        ? model.standup.filter((item) => item.runtimeId === computerFilter)
        : model.standup,
    [model.standup, computerFilter],
  )

  const scopedRecent = useMemo(
    () =>
      computerFilter
        ? model.recentCompleted.filter((item) => item.runtimeId === computerFilter)
        : model.recentCompleted,
    [model.recentCompleted, computerFilter],
  )

  const counts = useMemo(
    () => ({
      all: scopedItems.length,
      'needs-you': scopedItems.filter((item) => matchesInboxItemFilter(item, 'needs-you')).length,
      'ci-pr': scopedItems.filter((item) => matchesInboxItemFilter(item, 'ci-pr')).length,
      approvals: scopedItems.filter((item) => matchesInboxItemFilter(item, 'approvals')).length,
      bots: scopedItems.filter((item) => matchesInboxItemFilter(item, 'bots')).length,
      failed: scopedItems.filter((item) => matchesInboxItemFilter(item, 'failed')).length,
      finished: scopedItems.filter((item) => matchesInboxItemFilter(item, 'finished')).length,
      unread: scopedItems.filter((item) => !item.read && !item.dismissed).length,
    }),
    [scopedItems],
  )

  const visibleItems = useMemo(
    () => scopedItems.filter((item) => matchesInboxItemFilter(item, filter)),
    [scopedItems, filter],
  )

  const visibleUnread = visibleItems.filter((item) => !item.read && !item.dismissed)
  const groupedSections = useMemo(
    () => groupInboxItems(visibleItems, inboxGroupBy, filter),
    [visibleItems, inboxGroupBy, filter],
  )
  const orderedVisible = useMemo(
    () => groupedSections.flatMap((section) => section.items),
    [groupedSections],
  )

  const selectedKeys = useMemo(() => {
    const visible = new Set(orderedVisible.map((item) => item.key))
    return selection.filter((key) => visible.has(key))
  }, [orderedVisible, selection])
  useEffect(() => {
    if (selectedKeys.length !== selection.length) setSelectedKeys(selectedKeys)
  }, [selectedKeys, selection])
  const navigateToTask = useCallback(
    async (runtimeId: string, taskId: string, isBot = false) => {
      if (runtimeId && runtimeId !== activeRuntimeId) {
        await switchRuntime(runtimeId)
      }
      host.navigate({
        viewId: isBot ? 'bots' : 'tasks',
        entityId: taskId,
      })
    },
    [activeRuntimeId, host, switchRuntime],
  )

  const navigateToAutomation = useCallback(
    async (runtimeId: string, automationId: string, runId?: string) => {
      if (runtimeId && runtimeId !== activeRuntimeId) {
        await switchRuntime(runtimeId)
      }
      host.navigate({
        viewId: 'jobs',
        automationTarget: {
          runtimeId,
          automationId,
          ...(runId ? { runId } : {}),
        },
      })
    },
    [activeRuntimeId, host, switchRuntime],
  )

  const openItem = useCallback(
    async (item: InboxItem) => {
      setReadKeys((prev) => (prev.includes(item.key) ? prev : [...prev, item.key]))
      if (
        (item.kind === 'routine-review' || item.kind === 'routine-failure') &&
        item.automationId
      ) {
        await navigateToAutomation(item.runtimeId, item.automationId, item.runId)
        return
      }
      if (item.taskId) {
        await navigateToTask(item.runtimeId, item.taskId, item.isBot)
      }
    },
    [navigateToAutomation, navigateToTask],
  )

  const toggleSelect = useCallback(
    (item: InboxItem, index: number, shiftKey: boolean) => {
      if (shiftKey && lastSelectedIdx !== null) {
        const start = Math.min(lastSelectedIdx, index)
        const end = Math.max(lastSelectedIdx, index)
        const range = orderedVisible.slice(start, end + 1).map((entry) => entry.key)
        setSelectedKeys((prev) => Array.from(new Set([...prev, ...range])))
        return
      }
      setSelectedKeys((prev) =>
        prev.includes(item.key) ? prev.filter((entry) => entry !== item.key) : [...prev, item.key],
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
    async (action: () => Promise<void>, successNotice?: string) => {
      if (busy || runningAction) return false
      setRunningAction(true)
      setError('')
      setNotice('')
      try {
        await action()
        if (successNotice) setNotice(successNotice)
        return true
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
        return false
      } finally {
        setRunningAction(false)
      }
    },
    [busy, runningAction],
  )

  const runBulk = useCallback(
    async (action: AttentionBulkAction) => {
      if (!selectedKeys.length) return
      setBusy(true)
      setError('')
      setNotice('')
      try {
        if (action === 'mark-read') {
          setReadKeys((prev) => Array.from(new Set([...prev, ...selectedKeys])))
          setSelectedKeys([])
          return
        }
        if (action === 'dismiss') {
          dismissEntries(selectedKeys)
          setSelectedKeys([])
          return
        }
        if (action === 'settle' && onSettleTask) {
          const attentionEntries = orderedVisible
            .map((item) => item.attentionEntry)
            .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
          const plan = planAttentionBulkAction(attentionEntries, selectedKeys, 'settle')
          const appliedKeys = plan.appliedKeys
          for (const key of appliedKeys) {
            const item = orderedVisible.find((entry) => entry.key === key)
            if (item?.taskId) await onSettleTask(item.runtimeId, item.taskId)
          }
          setSelectedKeys([])
          if (plan.skippedKeys.length) {
            const firstReason = Object.values(plan.skippedReasons)[0] ?? ''
            setNotice(
              `${appliedKeys.length} settled · ${plan.skippedKeys.length} skipped (${firstReason})`,
            )
          }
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
        event.defaultPrevented ||
        target?.closest('button,a,[role=button],[role=dialog]') ||
        document.querySelector('[role=dialog][data-open]')
      )
        return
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
        const nextKey = orderedVisible[nextIdx]?.key ?? ''
        setActiveKey(nextKey)
        if (nextKey) {
          document
            .querySelector<HTMLElement>(`[data-inbox-item-key="${CSS.escape(nextKey)}"]`)
            ?.scrollIntoView({ block: 'nearest' })
        }
        return
      }
      if (event.key === 'k' || event.key === 'ArrowUp') {
        event.preventDefault()
        const nextIdx = currentIdx <= 0 ? 0 : currentIdx - 1
        const nextKey = orderedVisible[nextIdx]?.key ?? ''
        setActiveKey(nextKey)
        if (nextKey) {
          document
            .querySelector<HTMLElement>(`[data-inbox-item-key="${CSS.escape(nextKey)}"]`)
            ?.scrollIntoView({ block: 'nearest' })
        }
        return
      }
      const active = currentIdx >= 0 ? orderedVisible[currentIdx] : undefined
      if (!active) return
      if (event.key === 'Enter' || event.key === 'o') {
        event.preventDefault()
        void openItem(active)
      } else if (event.key === 'x') {
        event.preventDefault()
        toggleSelect(active, currentIdx, false)
      } else if (event.key === 'r') {
        event.preventDefault()
        const replyInput = document.querySelector<HTMLInputElement>(
          `[data-inbox-reply-key="${CSS.escape(active.key)}"] input`,
        )
        if (replyInput && !replyInput.disabled) {
          replyInput.focus()
          return
        }
        setReadKeys((prev) =>
          prev.includes(active.key)
            ? prev.filter((key) => key !== active.key)
            : [...prev, active.key],
        )
        setNotice(active.read ? 'Marked unread' : 'Marked read')
      } else if (event.key === 'u') {
        event.preventDefault()
        setReadKeys((prev) =>
          prev.includes(active.key)
            ? prev.filter((key) => key !== active.key)
            : [...prev, active.key],
        )
        setNotice(active.read ? 'Marked unread' : 'Marked read')
      } else if (event.key === 'e') {
        event.preventDefault()
        if (active.taskId && onSettleTask) {
          void runRowAction(
            () => onSettleTask(active.runtimeId, active.taskId!),
            `Settled "${active.title}"`,
          )
        } else {
          dismissEntries([active.key])
        }
      } else if (event.key === 's') {
        if (active.taskId && onSnoozeTask) {
          event.preventDefault()
          void runRowAction(
            () => onSnoozeTask(active.runtimeId, active.taskId!, 60 * 60 * 1000),
            `Snoozed "${active.title}" for 1 hour`,
          )
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    activeKey,
    dismissEntries,
    onSettleTask,
    onSnoozeTask,
    openItem,
    orderedVisible,
    runRowAction,
    selectedKeys.length,
    toggleSelect,
  ])

  const filters: { id: InboxFilter; label: string; count: number }[] = [
    { id: 'all', label: uiText('All'), count: counts.all },
    { id: 'needs-you', label: uiText('Needs you'), count: counts['needs-you'] },
    { id: 'ci-pr', label: uiText('CI & PRs'), count: counts['ci-pr'] },
    { id: 'approvals', label: uiText('Approvals'), count: counts.approvals },
    { id: 'bots', label: uiText('Bots'), count: counts.bots },
    { id: 'failed', label: uiText('Failures'), count: counts.failed },
    { id: 'finished', label: uiText('Finished'), count: counts.finished },
  ]

  const allVisibleSelected =
    orderedVisible.length > 0 && orderedVisible.every((item) => selectedKeys.includes(item.key))

  const renderRow = (item: InboxItem, index: number) => {
    const meta = KIND_META[item.kind]
    const Icon = meta.icon
    const selected = selectedKeys.includes(item.key)
    const active = activeKey === item.key
    const isUrgentPrompt = (item.kind === 'approval' || item.kind === 'question') && !item.dismissed

    const timestamp = formatRelativeTime(item.updatedAt)
    const canInlineReply =
      item.kind === 'question' &&
      Boolean(item.question && item.taskId && item.requestId && onAnswerQuestion) &&
      !item.offline &&
      !item.dismissed

    return (
      <div
        key={item.key}
        data-inbox-item-key={item.key}
        onMouseEnter={() => setActiveKey(item.key)}
        className={cn(
          'group relative flex flex-col gap-1.5 px-3 py-2.5 motion-safe:transition-colors',
          isUrgentPrompt && 'border-l-2 border-l-status-warning',
          selected
            ? 'bg-surface-selection/65'
            : active
              ? isUrgentPrompt
                ? 'bg-status-warning-soft/55'
                : 'bg-control-hover/65'
              : isUrgentPrompt && !item.read
                ? 'bg-status-warning-soft/35 hover:bg-status-warning-soft/55'
                : 'hover:bg-control-hover/45',
          item.dismissed && 'opacity-60',
        )}
      >
        <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:gap-2.5">
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <div className="flex shrink-0 items-center gap-2 pt-0.5">
              <Checkbox
                checked={selected}
                aria-label={`Select ${item.title}`}
                className={cn(
                  'motion-safe:transition-opacity',
                  selectedKeys.length > 0 || selected
                    ? 'opacity-100'
                    : 'opacity-35 group-hover:opacity-100 focus-visible:opacity-100',
                )}
                onCheckedChange={() => toggleSelect(item, index, false)}
              />
              <span className="relative flex size-4 shrink-0 items-center justify-center">
                <Icon className={cn('size-4', TEXT_TONE[meta.tone])} aria-hidden="true" />
                {!item.read && !item.dismissed && (
                  <span
                    aria-label="Unread"
                    className={cn(
                      'absolute -right-1 -top-1 size-1.5 rounded-full',
                      isUrgentPrompt ? 'bg-status-warning' : 'bg-ink-accent',
                    )}
                  />
                )}
              </span>
            </div>

            <button
              type="button"
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey) {
                  event.preventDefault()
                  toggleSelect(item, index, event.shiftKey)
                  return
                }
                void openItem(item)
              }}
              className="min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-primary"
            >
              <div className="flex items-baseline gap-2">
                <span
                  className={cn(
                    'min-w-0 truncate text-control leading-snug',
                    item.read ? 'font-normal text-ink-secondary' : 'font-medium text-ink-primary',
                  )}
                  title={item.title}
                >
                  {item.title}
                </span>
                <span className={cn('shrink-0 text-micro font-medium', TEXT_TONE[meta.tone])}>
                  {uiText(meta.label)}
                </span>
                {item.dismissed && (
                  <span className="shrink-0 text-micro text-ink-tertiary">
                    · {uiText('Dismissed')}
                  </span>
                )}
              </div>

              {item.subtitle && (
                <p
                  className={cn(
                    'mt-0.5 text-xs leading-relaxed text-ink-secondary',
                    item.kind === 'approval' || item.kind === 'question'
                      ? 'whitespace-pre-wrap break-all'
                      : 'line-clamp-1',
                  )}
                  title={item.subtitle}
                >
                  {item.subtitle}
                </p>
              )}

              <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-micro text-ink-tertiary">
                {item.repositoryName && (
                  <span className="max-w-36 truncate font-medium text-ink-secondary">
                    {item.repositoryName}
                  </span>
                )}
                {item.branch && (
                  <>
                    {item.repositoryName && <span aria-hidden="true">·</span>}
                    <span className="max-w-44 truncate font-mono text-micro">{item.branch}</span>
                  </>
                )}
                {item.pull?.number && (
                  <>
                    {(item.repositoryName || item.branch) && <span aria-hidden="true">·</span>}
                    <span
                      className={cn(
                        'font-mono text-micro font-medium',
                        item.pull.checks === 'failed'
                          ? 'text-status-error'
                          : item.pull.checks === 'passed'
                            ? 'text-status-success'
                            : 'text-ink-secondary',
                      )}
                    >
                      #{item.pull.number}
                    </span>
                  </>
                )}
                {item.changedFiles && item.changedFiles > 0 ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {item.changedFiles} {item.changedFiles === 1 ? 'file' : 'files'}
                    </span>
                  </>
                ) : null}
                {item.proofLabel && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      className={cn(
                        'max-w-40 truncate',
                        item.proofStatus === 'passed'
                          ? 'text-status-success'
                          : item.proofStatus === 'failed'
                            ? 'text-status-error'
                            : 'text-ink-tertiary',
                      )}
                    >
                      {item.proofLabel}
                    </span>
                  </>
                )}
                {(item.repositoryName ||
                  item.branch ||
                  item.pull?.number ||
                  (item.changedFiles && item.changedFiles > 0) ||
                  item.proofLabel) && <span aria-hidden="true">·</span>}
                <span>{item.runtimeName}</span>
                {item.offline && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-status-warning">{uiText('Offline · last saved')}</span>
                  </>
                )}
                {timestamp && (
                  <>
                    <span aria-hidden="true">·</span>
                    <time dateTime={item.updatedAt} title={formatDateTime(item.updatedAt)}>
                      {timestamp}
                    </time>
                  </>
                )}
              </div>
            </button>
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1 pl-9 sm:pl-0">
            {item.kind === 'approval' && onDecideApproval && !item.offline && !item.dismissed && (
              <>
                {item.allowOnce === false ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void openItem(item)}
                  >
                    {uiText('Open thread for permissions')}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy || runningAction}
                    className="h-7 gap-1 rounded-[var(--radius-control)] border-status-success/30 bg-status-success/10 px-2.5 text-xs text-status-success hover:bg-status-success/15"
                    onClick={() =>
                      void runRowAction(
                        () => onDecideApproval(item.runtimeId, item.entityId, 'approve'),
                        `Approved "${item.title}"`,
                      )
                    }
                  >
                    <Check className="size-3.5" aria-hidden="true" />
                    {uiText('Allow once')}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy || runningAction}
                  className="h-7 gap-1 rounded-[var(--radius-control)] px-2 text-xs text-ink-secondary hover:text-status-error"
                  onClick={() =>
                    void runRowAction(
                      () => onDecideApproval(item.runtimeId, item.entityId, 'deny'),
                      `Denied "${item.title}"`,
                    )
                  }
                >
                  <X className="size-3.5" aria-hidden="true" />
                  {uiText('Deny')}
                </Button>
              </>
            )}

            {(item.kind === 'plan' || item.kind === 'ci-failure') &&
              !item.offline &&
              !item.dismissed &&
              onSendMessage && (
                <AgentActionInfo
                  overview={runtimes.find((r) => r.source.runtimeId === item.runtimeId)?.overview}
                  taskId={item.taskId}
                />
              )}
            {item.kind === 'plan' &&
              item.taskId &&
              onSendMessage &&
              !item.offline &&
              !item.dismissed && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy || runningAction}
                  className="h-7 gap-1 rounded-[var(--radius-control)] border-ink-accent/35 bg-surface-selection/70 px-2.5 text-xs text-ink-accent hover:bg-surface-selection"
                  onClick={() =>
                    void runRowAction(
                      () => onSendMessage(item.runtimeId, item.taskId!, IMPLEMENT_PLAN_PROMPT),
                      `Started implementing plan in "${item.title}"`,
                    )
                  }
                >
                  <Play className="size-3" aria-hidden="true" />
                  {uiText('Start implementing plan')}
                </Button>
              )}

            {item.kind === 'ci-failure' &&
              item.taskId &&
              onSendMessage &&
              !item.offline &&
              !item.dismissed && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy || runningAction}
                  className="h-7 gap-1 rounded-[var(--radius-control)] border-status-error/30 bg-status-error/10 px-2.5 text-xs text-status-error hover:bg-status-error/15"
                  onClick={() =>
                    void runRowAction(
                      () =>
                        onSendMessage(item.runtimeId, item.taskId!, attentionFixChecksPrompt(item)),
                      `Asked agent to fix failing checks on "${item.title}"`,
                    )
                  }
                >
                  <Wrench className="size-3" aria-hidden="true" />
                  {uiText('Ask agent to fix checks')}
                </Button>
              )}

            {(item.kind === 'ci-failure' || item.kind === 'pr-ready') &&
              item.pull?.url &&
              onOpenExternal && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1 rounded-[var(--radius-control)] px-2 text-xs text-ink-secondary hover:text-ink-primary"
                  onClick={() => onOpenExternal(item.pull!.url!)}
                >
                  <ExternalLink className="size-3" aria-hidden="true" />
                  {uiText('Open PR')}
                </Button>
              )}

            {item.canSettle && item.taskId && onSettleTask && !item.offline && !item.dismissed && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || runningAction}
                className="h-7 gap-1 rounded-[var(--radius-control)] border-border-default bg-surface-l2/80 px-2.5 text-xs hover:bg-control-hover"
                onClick={() =>
                  void runRowAction(
                    () => onSettleTask(item.runtimeId, item.taskId!),
                    `Settled "${item.title}"`,
                  )
                }
              >
                <CheckCircle2 className="size-3.5" aria-hidden="true" />
                {uiText('Settle thread')}
              </Button>
            )}

            {item.canSnooze && item.taskId && onSnoozeTask && !item.offline && !item.dismissed && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy || runningAction}
                title={uiText('Snooze for 1 hour')}
                aria-label={`Snooze ${item.title} for 1 hour`}
                className="h-7 gap-1 rounded-[var(--radius-control)] px-2 text-xs text-ink-secondary opacity-100 hover:text-ink-primary sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                onClick={() =>
                  void runRowAction(
                    () => onSnoozeTask(item.runtimeId, item.taskId!, 60 * 60 * 1000),
                    `Snoozed "${item.title}" for 1 hour`,
                  )
                }
              >
                <Clock3 className="size-3.5" aria-hidden="true" />
                <span>1h</span>
              </Button>
            )}

            {!item.dismissed ? (
              <>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label={item.read ? `Mark ${item.title} unread` : `Mark ${item.title} read`}
                  title={item.read ? uiText('Mark unread') : uiText('Mark read')}
                  className="size-7 text-ink-tertiary opacity-100 hover:text-ink-primary sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                  onClick={() =>
                    setReadKeys((prev) =>
                      item.read
                        ? prev.filter((entry) => entry !== item.key)
                        : Array.from(new Set([...prev, item.key])),
                    )
                  }
                >
                  {item.read ? (
                    <EyeOff className="size-3.5" aria-hidden="true" />
                  ) : (
                    <Eye className="size-3.5" aria-hidden="true" />
                  )}
                </Button>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label={`Dismiss ${item.title}`}
                  title={uiText('Dismiss')}
                  className="size-7 text-ink-tertiary opacity-100 hover:text-ink-primary sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                  onClick={() => dismissEntries([item.key])}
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
                onClick={() => restoreEntries([item.key])}
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
                {uiText('Restore')}
              </Button>
            )}

            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={`Open ${item.title}`}
              title={uiText('Open')}
              className="size-7 text-ink-tertiary hover:text-ink-primary"
              onClick={() => void openItem(item)}
            >
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>

        {canInlineReply && item.question && (
          <div className="space-y-2 pl-11">
            {item.question.mode === 'choice' && item.question.choices.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {item.question.choices.map((choice) => (
                  <Button
                    key={choice.value}
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy || runningAction}
                    className="h-7 rounded-[var(--radius-control)] border-border-default bg-surface-l2/80 px-2.5 text-xs hover:border-ink-accent/40 hover:bg-surface-selection/60"
                    onClick={() =>
                      void runRowAction(
                        () => onAnswerQuestion!(item.runtimeId, item, choice.value),
                        `Sent "${choice.label}" to "${item.title}"`,
                      )
                    }
                  >
                    {choice.label}
                  </Button>
                ))}
              </div>
            )}
            {item.question.mode === 'text' && (
              <InboxReply
                item={item}
                disabled={busy || runningAction}
                onReply={(text) =>
                  runRowAction(
                    () => onAnswerQuestion!(item.runtimeId, item, text),
                    `Replied to "${item.title}"`,
                  )
                }
              />
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <section
      aria-label={uiText('Activity Inbox')}
      className="studio-page-pane studio-page-surface flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <PageHeader title={uiText('Inbox')}>
        {visibleUnread.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            className="h-8 gap-1.5 text-xs text-ink-secondary hover:text-ink-primary"
            onClick={() =>
              setReadKeys((prev) =>
                Array.from(new Set([...prev, ...visibleUnread.map((item) => item.key)])),
              )
            }
          >
            <CheckCheck className="size-3.5" aria-hidden="true" />
            <span>
              {uiText('Mark read')} ({visibleUnread.length})
            </span>
          </Button>
        )}
        {actions}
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

      <div className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-8 pt-3 md:px-6">
        <div className="mx-auto w-full max-w-[96rem] space-y-3.5">
          {/* 2-column command center: Actionable feed + Live Workspace Pulse */}
          <div className="grid grid-cols-1 items-start gap-6 @min-[68rem]:grid-cols-[minmax(0,1fr)_19.5rem]">
            {/* Left / primary column: Filters + Inbox feed */}
            <div className="min-w-0 space-y-3">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-0 flex-1 basis-full sm:basis-56">
                    <SearchField
                      aria-label={uiText('Search inbox')}
                      clearLabel={uiText('Clear inbox search')}
                      placeholder={uiText('Search approvals, plans, PRs, repos, branches, bots…')}
                      value={search}
                      onValueChange={setSearch}
                    />
                  </div>
                  {computers.length > 1 && (
                    <ChoicePicker
                      aria-label={uiText('Filter by computer')}
                      className="h-8 w-auto max-w-48 rounded-[var(--radius-control)] border border-border-hairline bg-transparent px-2 text-xs text-ink-primary"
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
                      className="studio-list-quick-filter h-8 rounded-[var(--radius-control)] px-2.5 text-xs"
                    >
                      {uiText('Dismissed')}
                      <span className="studio-list-filter-count">{dismissedCount}</span>
                    </ToggleButton>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline pb-2">
                  <div
                    className="flex min-w-0 max-w-full flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
                    aria-label={uiText('Inbox filters')}
                  >
                    {filters.map((entry) => (
                      <ToggleButton
                        key={entry.id}
                        size="sm"
                        variant="ghost"
                        pressed={filter === entry.id}
                        className="studio-list-quick-filter h-7 shrink-0 gap-1.5 rounded-[var(--radius-control)] px-2.5 text-xs"
                        onPressedChange={() => setFilter(entry.id)}
                      >
                        {entry.label}
                        {entry.count > 0 && (
                          <span
                            aria-hidden="true"
                            className="studio-list-filter-count tabular-nums"
                          >
                            {entry.count}
                          </span>
                        )}
                      </ToggleButton>
                    ))}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <div
                      role="group"
                      aria-label={uiText('Group inbox items by')}
                      className="inline-flex h-7 items-center rounded-[var(--radius-control)] border border-border-hairline p-0.5 text-micro"
                    >
                      {(
                        [
                          { id: 'priority', label: uiText('Priority') },
                          { id: 'computer', label: uiText('Computer') },
                          { id: 'project', label: uiText('Project') },
                        ] as const
                      ).map((option) => (
                        <button
                          key={option.id}
                          type="button"
                          aria-pressed={inboxGroupBy === option.id}
                          onClick={() => updateAppPreferences({ inboxGroupBy: option.id })}
                          className={cn(
                            'rounded px-1.5 py-0.5 font-medium transition-colors',
                            inboxGroupBy === option.id
                              ? 'bg-accent text-ink-primary'
                              : 'text-ink-tertiary hover:text-ink-primary',
                          )}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                    {orderedVisible.length > 0 && (
                      <button
                        type="button"
                        className="inline-flex h-7 shrink-0 items-center rounded-[var(--radius-control)] px-2 text-micro font-medium text-ink-tertiary transition-colors hover:bg-control-hover hover:text-ink-primary"
                        onClick={() =>
                          setSelectedKeys(
                            allVisibleSelected ? [] : orderedVisible.map((item) => item.key),
                          )
                        }
                      >
                        {allVisibleSelected ? uiText('Clear selection') : uiText('Select all')}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {selectedKeys.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 rounded-[var(--radius-card)] border border-ink-accent/30 bg-surface-selection/65 px-3.5 py-2 text-xs">
                  <span className="font-medium tabular-nums text-ink-primary">
                    {selectedKeys.length} {uiText('selected')}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 rounded-[var(--radius-control)]"
                    disabled={busy || runningAction}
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
                      disabled={busy || runningAction}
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
                    disabled={busy || runningAction}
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
                <div className="space-y-4">
                  <div className="flex flex-col items-center justify-center gap-3 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 px-6 py-10 text-center">
                    <span className="flex size-10 items-center justify-center rounded-xl bg-control-bg text-ink-accent">
                      <Inbox className="size-5" aria-hidden="true" />
                    </span>
                    <div className="space-y-1">
                      <h2 className="text-sm font-semibold text-ink-primary">
                        {search || computerFilter || filter !== 'all'
                          ? uiText('No matching inbox items')
                          : connectedComputers === 0
                            ? uiText('No computer is connected')
                            : uiText('All caught up')}
                      </h2>
                      <p className="max-w-md text-xs leading-relaxed text-ink-secondary">
                        {search || computerFilter || filter !== 'all'
                          ? uiText(
                              'Try clearing your search or switching back to All to inspect other activity.',
                            )
                          : connectedComputers === 0
                            ? uiText(
                                'New approvals, questions and results appear when a computer reconnects.',
                              )
                            : uiText(
                                'No approvals, questions, plans, or failing checks need your attention right now.',
                              )}
                      </p>
                    </div>
                    <p className="text-micro tabular-nums text-ink-tertiary">
                      {connectedComputers === 1
                        ? '1 computer connected'
                        : `${connectedComputers} computers connected`}
                      {' · '}
                      {scopedRunning.length === 1 ? '1 running' : `${scopedRunning.length} running`}
                      {' · '}
                      {scopedPulls.length === 1 ? '1 open PR' : `${scopedPulls.length} open PRs`}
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

                  {!search && filter === 'all' && scopedRecent.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between px-1">
                        <h2 className="text-xs font-medium text-ink-tertiary">
                          {uiText('Recent completed work')}
                        </h2>
                        <span className="text-micro tabular-nums text-ink-tertiary">
                          {scopedRecent.length}
                        </span>
                      </div>
                      <div className="divide-y divide-border-hairline border-y border-border-hairline">
                        {scopedRecent.map((recent) => (
                          <button
                            key={recent.id}
                            type="button"
                            onClick={() =>
                              void navigateToTask(recent.runtimeId, recent.taskId, recent.isBot)
                            }
                            className="flex w-full items-start justify-between gap-3 px-2.5 py-2 text-left motion-safe:transition-colors hover:bg-control-hover/50"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <CheckCircle2
                                  className="size-3.5 shrink-0 text-status-success"
                                  aria-hidden="true"
                                />
                                <span className="truncate text-xs font-medium text-ink-primary">
                                  {recent.title}
                                </span>
                              </div>
                              <p className="mt-0.5 truncate pl-5 text-micro text-ink-secondary">
                                {recent.summary}
                              </p>
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pl-5 text-micro text-ink-tertiary">
                                {recent.repositoryName && <span>{recent.repositoryName}</span>}
                                {recent.branch && (
                                  <span className="font-mono text-micro">· {recent.branch}</span>
                                )}
                                {recent.changedFiles ? (
                                  <span className="tabular-nums">
                                    · {recent.changedFiles}{' '}
                                    {recent.changedFiles === 1 ? 'file' : 'files'}
                                  </span>
                                ) : null}
                                <span>· {formatRelativeTime(recent.updatedAt)}</span>
                              </div>
                            </div>
                            <ArrowUpRight
                              className="mt-0.5 size-3.5 shrink-0 text-ink-tertiary"
                              aria-hidden="true"
                            />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  {(() => {
                    let runningIdx = 0
                    return groupedSections.map((section) => {
                      const startIdx = runningIdx
                      runningIdx += section.items.length
                      return (
                        <div key={section.id} className="space-y-1.5">
                          {section.label && (
                            <div className="flex items-center gap-1.5 px-1">
                              {section.urgentDot && (
                                <span
                                  className="size-1.5 rounded-full bg-status-warning"
                                  aria-hidden="true"
                                />
                              )}
                              <h2 className="text-xs font-medium text-ink-tertiary">
                                {uiText(section.label)}
                              </h2>
                              <span className="text-micro tabular-nums text-ink-tertiary">
                                {section.items.length}
                              </span>
                            </div>
                          )}
                          <div className="divide-y divide-border-hairline border-y border-border-hairline">
                            {section.items.map((item, idx) => renderRow(item, startIdx + idx))}
                          </div>
                        </div>
                      )
                    })
                  })()}
                  <div
                    aria-label={uiText('Keyboard shortcuts')}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 pt-1 text-micro text-ink-tertiary"
                  >
                    <span>
                      <kbd className="rounded border border-border-hairline px-1 font-mono">j</kbd>/
                      <kbd className="rounded border border-border-hairline px-1 font-mono">k</kbd>{' '}
                      {uiText('Navigate')}
                    </span>
                    <span>
                      <kbd className="rounded border border-border-hairline px-1 font-mono">o</kbd>{' '}
                      {uiText('Open')}
                    </span>
                    <span>
                      <kbd className="rounded border border-border-hairline px-1 font-mono">e</kbd>{' '}
                      {uiText('Settle')}
                    </span>
                    <span>
                      <kbd className="rounded border border-border-hairline px-1 font-mono">s</kbd>{' '}
                      {uiText('Snooze 1h')}
                    </span>
                    <span>
                      <kbd className="rounded border border-border-hairline px-1 font-mono">r</kbd>{' '}
                      {uiText('Reply / Read')}
                    </span>
                    <span>
                      <kbd className="rounded border border-border-hairline px-1 font-mono">x</kbd>{' '}
                      {uiText('Select')}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Right column: Lean Live Workspace Pulse */}
            <aside
              aria-label={uiText('Workspace pulse')}
              className="min-w-0 space-y-4 @min-[68rem]:border-l @min-[68rem]:border-border-hairline @min-[68rem]:pl-5"
            >
              {/* Running now */}
              <section>
                <header className="flex items-center justify-between gap-2 pb-1.5">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={cn(
                        'size-1.5 rounded-full',
                        scopedRunning.length > 0 ? 'bg-status-success' : 'bg-ink-tertiary/50',
                      )}
                      aria-hidden="true"
                    />
                    <h2 className="text-xs font-medium text-ink-tertiary">
                      {uiText('Happening now')}
                    </h2>
                  </div>
                  <span className="text-micro tabular-nums text-ink-tertiary">
                    {scopedRunning.length}
                  </span>
                </header>
                {scopedRunning.length > 0 ? (
                  <div className="divide-y divide-border-hairline border-t border-border-hairline">
                    {scopedRunning.slice(0, 6).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          if (item.kind === 'routine' && item.automationId) {
                            void navigateToAutomation(item.runtimeId, item.automationId, item.runId)
                          } else if (item.taskId) {
                            void navigateToTask(item.runtimeId, item.taskId, item.kind === 'bot')
                          }
                        }}
                        className="flex w-full items-start justify-between gap-2 px-1.5 py-2 text-left motion-safe:transition-colors hover:bg-control-hover/50"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-ink-primary">
                            {item.title}
                          </p>
                          <p className="mt-0.5 truncate text-micro text-ink-secondary">
                            {item.activity}
                          </p>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-micro text-ink-tertiary">
                            {item.repositoryName && <span>{item.repositoryName} ·</span>}
                            <span>{item.runtimeName}</span>
                            <span>· {formatRelativeTime(item.startedAt)}</span>
                          </div>
                        </div>
                        <ArrowUpRight
                          className="mt-0.5 size-3.5 shrink-0 text-ink-tertiary"
                          aria-hidden="true"
                        />
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="border-t border-border-hairline py-2.5 text-xs text-ink-tertiary">
                    {uiText('No agents or routines are running right now.')}
                  </p>
                )}
              </section>

              {/* Open Pull Requests & CI */}
              {scopedPulls.length > 0 && (
                <section>
                  <header className="flex items-center justify-between gap-2 pb-1.5">
                    <div className="flex items-center gap-1.5">
                      <GitPullRequest className="size-3 text-ink-tertiary" aria-hidden="true" />
                      <h2 className="text-xs font-medium text-ink-tertiary">
                        {uiText('Pull requests & CI')}
                      </h2>
                    </div>
                    <span className="text-micro tabular-nums text-ink-tertiary">
                      {scopedPulls.length}
                    </span>
                  </header>
                  <div className="divide-y divide-border-hairline border-t border-border-hairline">
                    {scopedPulls.slice(0, 6).map((item) => {
                      const statusTone =
                        item.pull.checks === 'failed'
                          ? 'bg-status-error'
                          : item.pull.checks === 'passed' && !item.pull.draft
                            ? 'bg-status-success'
                            : item.pull.checks === 'running'
                              ? 'bg-status-warning'
                              : 'bg-ink-tertiary'
                      const statusLabel =
                        item.pull.checks === 'failed'
                          ? 'Checks failed'
                          : item.pull.checks === 'passed' && !item.pull.draft
                            ? 'Ready'
                            : item.pull.checks === 'running'
                              ? 'Checks running'
                              : item.pull.draft
                                ? 'Draft'
                                : 'Open'
                      return (
                        <div key={item.id} className="space-y-1 px-1.5 py-2">
                          <button
                            type="button"
                            onClick={() => void navigateToTask(item.runtimeId, item.taskId)}
                            className="block w-full text-left hover:text-ink-accent"
                          >
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`size-1.5 shrink-0 rounded-full ${statusTone}`}
                                aria-hidden="true"
                              />
                              <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink-primary">
                                {item.title}
                              </span>
                              {item.pull.number && (
                                <span className="shrink-0 font-mono text-micro text-ink-tertiary">
                                  #{item.pull.number}
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 pl-3 text-micro text-ink-tertiary">
                              <span>{statusLabel}</span>
                              {item.repositoryName && <span>· {item.repositoryName}</span>}
                            </div>
                          </button>
                          <div className="flex items-center gap-1.5 pl-3">
                            {item.pull.checks === 'failed' &&
                              !item.working &&
                              !item.offline &&
                              onSendMessage && (
                                <>
                                  <AgentActionInfo
                                    overview={
                                      runtimes.find((r) => r.source.runtimeId === item.runtimeId)
                                        ?.overview
                                    }
                                    taskId={item.taskId}
                                  />
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={busy || runningAction}
                                    className="h-6 gap-1 border-status-error/30 bg-status-error/10 px-2 text-micro text-status-error hover:bg-status-error/15"
                                    onClick={() =>
                                      void runRowAction(
                                        () =>
                                          onSendMessage(
                                            item.runtimeId,
                                            item.taskId,
                                            attentionFixChecksPrompt(item),
                                          ),
                                        `Asked agent to fix failing checks on "${item.title}"`,
                                      )
                                    }
                                  >
                                    <Wrench className="size-3" aria-hidden="true" />
                                    {uiText('Ask agent to fix checks')}
                                  </Button>
                                </>
                              )}
                            {item.pull.url && onOpenExternal && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-6 gap-1 px-1.5 text-micro text-ink-secondary hover:text-ink-primary"
                                onClick={() => onOpenExternal(item.pull.url!)}
                              >
                                <ExternalLink className="size-3" aria-hidden="true" />
                                {uiText('Open PR')}
                              </Button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </section>
              )}

              {/* Bot Standup */}
              {scopedStandup.length > 0 && (
                <section>
                  <header className="flex items-center justify-between gap-2 pb-1.5">
                    <div className="flex items-center gap-1.5">
                      <Bot className="size-3 text-ink-tertiary" aria-hidden="true" />
                      <h2 className="text-xs font-medium text-ink-tertiary">
                        {uiText('Bot standup')}
                      </h2>
                    </div>
                    <span className="text-micro tabular-nums text-ink-tertiary">
                      {scopedStandup.length}
                    </span>
                  </header>
                  <div className="divide-y divide-border-hairline border-t border-border-hairline">
                    {scopedStandup.slice(0, 6).map((entry) => (
                      <button
                        key={`${entry.runtimeId}:${entry.botId}`}
                        type="button"
                        onClick={() => void navigateToTask(entry.runtimeId, entry.botId, true)}
                        className="flex w-full items-center justify-between gap-2 px-1.5 py-2 text-left motion-safe:transition-colors hover:bg-control-hover/50"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-ink-primary">
                            {entry.botName}
                          </p>
                          <p className="mt-0.5 truncate text-micro text-ink-secondary">
                            {entry.line}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5 text-micro font-medium tabular-nums">
                          {entry.needsYou > 0 && (
                            <span className="text-status-error">{entry.needsYou}</span>
                          )}
                          {entry.doing > 0 && (
                            <span className="text-ink-accent">{entry.doing}</span>
                          )}
                          {entry.done > 0 && (
                            <span className="text-status-success">{entry.done}</span>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {rules}

              {/* Snoozed threads with 1-click Unsnooze */}
              {scopedSnoozed.length > 0 && (
                <section>
                  <header className="flex items-center justify-between gap-2 pb-1.5">
                    <div className="flex items-center gap-1.5">
                      <BellOff className="size-3 text-ink-tertiary" aria-hidden="true" />
                      <h2 className="text-xs font-medium text-ink-tertiary">{uiText('Snoozed')}</h2>
                    </div>
                    <span className="text-micro tabular-nums text-ink-tertiary">
                      {scopedSnoozed.length}
                    </span>
                  </header>
                  <div className="divide-y divide-border-hairline border-t border-border-hairline">
                    {scopedSnoozed.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 px-1.5 py-2"
                      >
                        <button
                          type="button"
                          onClick={() => void navigateToTask(item.runtimeId, item.taskId)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="truncate text-xs font-medium text-ink-primary">
                            {item.title}
                          </p>
                          <p className="mt-0.5 truncate text-micro text-ink-tertiary">
                            {formatUntilTime(item.snoozedUntil)}
                            {item.repositoryName ? ` · ${item.repositoryName}` : ''}
                          </p>
                        </button>
                        {onUnsnoozeTask && !item.offline && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={busy || runningAction}
                            className="h-6 shrink-0 px-2 text-micro text-ink-secondary hover:text-ink-primary"
                            onClick={() =>
                              void runRowAction(
                                () => onUnsnoozeTask(item.runtimeId, item.taskId),
                                `Unsnoozed "${item.title}"`,
                              )
                            }
                          >
                            {uiText('Unsnooze')}
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </aside>
          </div>
        </div>
      </div>
    </section>
  )
}
