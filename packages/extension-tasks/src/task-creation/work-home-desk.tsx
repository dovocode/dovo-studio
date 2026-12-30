import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock3,
  Columns2,
  FileCode2,
  GitPullRequest,
  HelpCircle,
  Inbox,
  KeyRound,
  ListChecks,
  MessagesSquare,
  Play,
  Send,
  ShieldAlert,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react'
import {
  IMPLEMENT_PLAN_PROMPT,
  randomUUID,
  threadWaitBarrierListResponseSchema,
  threadWaitBarrierSingleResponseSchema,
  type ThreadWaitBarrier,
} from '@dovo/protocol'
import { responses, useStudioHost, useWorkspace } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { attentionFixChecksPrompt, questionAnswerPayload } from '@dovo/studio-core/needs-you'
import {
  buildWorkHomeSnapshot,
  type WorkHomeActiveItem,
  type WorkHomeAttentionItem,
  type WorkHomeAttentionKind,
  type WorkHomeBarrierItem,
  type WorkHomeReadyItem,
  type WorkHomeSource,
} from '@dovo/studio-core/work-home'
import { Button, Input } from '@dovo/studio-ui'
import { taskSources, type TaskSource } from '../list/task-collection'
import { settleInboxThread, taskActionClient } from '../list/task-row-actions'

const joinClasses = (...parts: Array<string | false | null | undefined>) =>
  parts.filter(Boolean).join(' ')

const COLLAPSED_STORAGE_KEY = 'dovo:work-home-collapsed'

type SectionTab = 'all' | 'needs-you' | 'working' | 'waiting' | 'ready'

const ATTENTION_META: Record<
  WorkHomeAttentionKind,
  {
    label: string
    icon: typeof ShieldAlert
    toneClass: string
  }
> = {
  approval: {
    label: 'Approval',
    icon: ShieldAlert,
    toneClass: 'text-status-warning',
  },
  question: {
    label: 'Question',
    icon: HelpCircle,
    toneClass: 'text-status-warning',
  },
  'secure-input': {
    label: 'Secure input',
    icon: KeyRound,
    toneClass: 'text-status-warning',
  },
  'ci-failure': {
    label: 'CI failed',
    icon: AlertTriangle,
    toneClass: 'text-status-error',
  },
  plan: {
    label: 'Plan ready',
    icon: Sparkles,
    toneClass: 'text-ink-accent',
  },
  'run-failed': {
    label: 'Run failed',
    icon: AlertTriangle,
    toneClass: 'text-status-error',
  },
  'waiting-feedback': {
    label: 'Waiting',
    icon: MessagesSquare,
    toneClass: 'text-status-warning',
  },
}

function readCollapsedPreference(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSED_STORAGE_KEY) !== '0'
  } catch {
    return true
  }
}

function writeCollapsedPreference(collapsed: boolean) {
  try {
    window.localStorage.setItem(COLLAPSED_STORAGE_KEY, collapsed ? '1' : '0')
  } catch {
    // Ignore storage failures in restricted browser contexts.
  }
}

function safeTaskSources(store: ReturnType<typeof useWorkspace>): TaskSource[] {
  if (!store?.workspace) return []
  return taskSources({
    workspace: store.workspace,
    snapshot: store.snapshot ?? null,
    activeRuntimeId: store.activeRuntimeId ?? null,
    connected: Boolean(store.connected),
    runtimes: Array.isArray(store.runtimes) ? store.runtimes : [],
    connection: store.connection,
  })
}

export function WorkHomeDesk({
  onOpenThread,
  onReviewThread,
  onSplitThread,
}: {
  onOpenThread?: (runtimeId: string, taskId: string, isBot?: boolean) => void
  onReviewThread?: (runtimeId: string, taskId: string) => void
  onSplitThread?: (runtimeId: string, taskId: string) => void
}) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const store = useWorkspace()

  const [collapsed, setCollapsed] = useState(readCollapsedPreference)
  const [sectionTab, setSectionTab] = useState<SectionTab>('all')
  const [showAllNeeds, setShowAllNeeds] = useState(false)
  const [showAllWorking, setShowAllWorking] = useState(false)
  const [showAllReady, setShowAllReady] = useState(false)
  const [busyKey, setBusyKey] = useState('')
  const [error, setError] = useState('')
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({})
  const [barriersByRuntime, setBarriersByRuntime] = useState<
    Record<string, readonly ThreadWaitBarrier[]>
  >({})
  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])

  const rawSources = useMemo(
    () => safeTaskSources(store),
    [
      store?.workspace,
      store?.snapshot,
      store?.activeRuntimeId,
      store?.connected,
      store?.runtimes,
      store?.connection,
    ],
  )

  const sourceByRuntimeId = useMemo(
    () => new Map(rawSources.map((source) => [source.runtimeId ?? 'local', source])),
    [rawSources],
  )

  const sourcesRef = useRef(rawSources)
  sourcesRef.current = rawSources
  const storeRef = useRef(store)
  storeRef.current = store

  const barrierSourcesKey = rawSources
    .filter((source) => source.online && source.snapshot?.threadBarriersSupported === true)
    .map((source) => source.runtimeId ?? 'local')
    .sort()
    .join('|')

  useEffect(() => {
    if (!barrierSourcesKey || !storeRef.current?.runtimeRegistry) {
      setBarriersByRuntime({})
      return
    }
    let active = true
    const load = () => {
      const supported = sourcesRef.current.filter(
        (source) => source.online && source.snapshot?.threadBarriersSupported === true,
      )
      if (!supported.length || !storeRef.current?.runtimeRegistry) return
      void Promise.all(
        supported.map((source) => {
          const id = source.runtimeId ?? 'local'
          return taskActionClient(storeRef.current, source)
            .request(
              '/api/tasks/barriers/list',
              { status: 'waiting' },
              threadWaitBarrierListResponseSchema,
            )
            .then((result) => [id, result.barriers.filter((b) => b.status === 'waiting')] as const)
            .catch(() => [id, [] as readonly ThreadWaitBarrier[]] as const)
        }),
      ).then((entries) => {
        if (!active) return
        setBarriersByRuntime(Object.fromEntries(entries))
      })
    }
    load()
    window.addEventListener('dovo:barriers-changed', load)
    return () => {
      active = false
      window.removeEventListener('dovo:barriers-changed', load)
    }
  }, [barrierSourcesKey])

  const homeSources = useMemo<WorkHomeSource[]>(
    () =>
      rawSources.map((source) => {
        const runtimeId = source.runtimeId ?? 'local'
        return {
          runtimeId,
          runtimeName: source.name,
          runtimeIdentity: source.snapshot?.runtimeId,
          online: source.online,
          tasks: source.workspace?.tasks ?? [],
          repositories: source.workspace?.repositories ?? [],
          agents: source.workspace?.agents ?? [],
          approvals: source.snapshot?.approvals ?? [],
          questions: source.snapshot?.questions ?? [],
          secureInputs: source.snapshot?.secureInputs ?? [],
          activeBarriers: barriersByRuntime[runtimeId] ?? [],
        }
      }),
    [rawSources, barriersByRuntime],
  )

  const snapshot = useMemo(() => buildWorkHomeSnapshot(homeSources, { now }), [homeSources, now])
  const { pulse, needsYou, inFlight, readyToReview, barriers } = snapshot

  // Reset active tab automatically if that category finishes and becomes empty.
  useEffect(() => {
    if (sectionTab === 'needs-you' && needsYou.length === 0) setSectionTab('all')
    else if (sectionTab === 'working' && inFlight.length === 0) setSectionTab('all')
    else if (sectionTab === 'waiting' && barriers.length === 0) setSectionTab('all')
    else if (sectionTab === 'ready' && readyToReview.length === 0) setSectionTab('all')
  }, [sectionTab, needsYou.length, inFlight.length, barriers.length, readyToReview.length])

  const openThread = useCallback(
    async (runtimeId: string, taskId: string, isBot = false) => {
      if (onOpenThread) {
        onOpenThread(runtimeId, taskId, isBot)
        return
      }
      const targetRuntimeId = runtimeId === 'local' ? store.activeRuntimeId : runtimeId
      if (targetRuntimeId && targetRuntimeId !== store.activeRuntimeId) {
        await store.switchRuntime(targetRuntimeId)
      }
      host.navigate({ viewId: isBot ? 'bots' : 'tasks', entityId: taskId })
    },
    [host, onOpenThread, store],
  )

  const reviewThread = useCallback(
    async (runtimeId: string, taskId: string) => {
      if (onReviewThread) {
        onReviewThread(runtimeId, taskId)
        return
      }
      const targetRuntimeId = runtimeId === 'local' ? store.activeRuntimeId : runtimeId
      if (targetRuntimeId && targetRuntimeId !== store.activeRuntimeId) {
        await store.switchRuntime(targetRuntimeId)
      }
      window.dispatchEvent(
        new CustomEvent('dovo:open-thread-surface', {
          detail: { taskId, surface: 'changes' },
        }),
      )
      host.navigate({ viewId: 'tasks', entityId: taskId })
    },
    [host, onReviewThread, store],
  )

  const splitThread = useCallback(
    (runtimeId: string, taskId: string) => {
      if (onSplitThread) {
        onSplitThread(runtimeId, taskId)
        return
      }
      const targetRuntimeId = runtimeId === 'local' ? store.activeRuntimeId : runtimeId
      window.dispatchEvent(
        new CustomEvent('dovo:open-split-thread', {
          detail: { taskId, runtimeId: targetRuntimeId },
        }),
      )
    },
    [onSplitThread, store.activeRuntimeId],
  )

  const runAction = useCallback(async (key: string, fn: () => Promise<void>) => {
    setBusyKey(key)
    setError('')
    try {
      await fn()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyKey('')
    }
  }, [])

  const decideApproval = useCallback(
    (item: WorkHomeAttentionItem, decision: 'approve' | 'deny') => {
      if (!item.approvalId) return
      const source = sourceByRuntimeId.get(item.runtimeId)
      if (!source) return
      void runAction(item.key, async () => {
        const client = taskActionClient(store, source)
        await client.request(
          '/api/approvals',
          { id: item.approvalId, allow: decision !== 'deny', decision },
          responses.ok,
        )
        await client.refresh().catch(() => undefined)
      })
    },
    [store, runAction, sourceByRuntimeId],
  )

  const answerQuestion = useCallback(
    (item: WorkHomeAttentionItem, value: string) => {
      const source = sourceByRuntimeId.get(item.runtimeId)
      const payload = questionAnswerPayload(item, value)
      if (!source || !payload) return
      void runAction(item.key, async () => {
        const client = taskActionClient(store, source)
        await client.request('/api/tasks/answer', payload, responses.ok)
        setReplyDrafts((prev) => {
          if (!(item.key in prev)) return prev
          const next = { ...prev }
          delete next[item.key]
          return next
        })
        await client.refresh().catch(() => undefined)
      })
    },
    [store, runAction, sourceByRuntimeId],
  )

  const sendMessage = useCallback(
    (item: WorkHomeAttentionItem, text: string) => {
      const source = sourceByRuntimeId.get(item.runtimeId)
      const trimmed = text.trim()
      if (!source || !trimmed) return
      void runAction(item.key, async () => {
        const client = taskActionClient(store, source)
        await client.request(
          '/api/tasks/message',
          { id: item.taskId, messageId: randomUUID(), text: trimmed, attachmentIds: [] },
          responses.ok,
        )
        await client.refresh().catch(() => undefined)
      })
    },
    [store, runAction, sourceByRuntimeId],
  )

  const settleReady = useCallback(
    (item: WorkHomeReadyItem) => {
      const source = sourceByRuntimeId.get(item.runtimeId)
      const task = source?.workspace?.tasks.find((entry) => entry.id === item.taskId)
      if (!source || !task) return
      void runAction(item.key, async () => {
        await settleInboxThread(store, source, task)
      })
    },
    [store, runAction, sourceByRuntimeId],
  )

  const triggerBarrier = useCallback(
    (item: WorkHomeBarrierItem) => {
      const source = sourceByRuntimeId.get(item.runtimeId)
      if (!source?.online) return
      void runAction(item.key, async () => {
        await taskActionClient(store, source).request(
          '/api/tasks/barriers/trigger-now',
          { barrierId: item.barrierId },
          threadWaitBarrierSingleResponseSchema,
        )
        window.dispatchEvent(new CustomEvent('dovo:barriers-changed'))
      })
    },
    [store, runAction, sourceByRuntimeId],
  )

  if (!pulse.hasActivity) return null

  const showComputerBadge = pulse.totalComputers > 1
  const disclose = (expanded: boolean, tab: SectionTab = 'all') => {
    setSectionTab(tab)
    setCollapsed(!expanded)
    writeCollapsedPreference(!expanded)
  }
  const status = (tab: Exclude<SectionTab, 'all'>, label: string, dot: string) => (
    <button
      type="button"
      aria-pressed={sectionTab === tab}
      onClick={() => disclose(true, sectionTab === tab ? 'all' : tab)}
      className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-[var(--radius-control)] px-1.5 text-xs tabular-nums hover:bg-control-hover hover:text-foreground aria-pressed:bg-surface-selection aria-pressed:text-foreground"
    >
      <span className={joinClasses('size-1.5 rounded-full', dot)} aria-hidden="true" />
      {label}
    </button>
  )

  const visibleNeeds = showAllNeeds || sectionTab === 'needs-you' ? needsYou : needsYou.slice(0, 3)
  const visibleNeedsThreadKeys = new Set<string>()
  for (const item of visibleNeeds) {
    visibleNeedsThreadKeys.add(`${item.runtimeId}:${item.taskId}`)
    visibleNeedsThreadKeys.add(`${item.runtimeId}:${item.subjectTaskId}`)
  }
  const workingPool =
    sectionTab === 'all'
      ? inFlight.filter((item) => !visibleNeedsThreadKeys.has(`${item.runtimeId}:${item.taskId}`))
      : inFlight
  const visibleWorking =
    showAllWorking || sectionTab === 'working' ? workingPool : workingPool.slice(0, 4)
  const visibleReady =
    showAllReady || sectionTab === 'ready' ? readyToReview : readyToReview.slice(0, 4)

  const showNeedsSection =
    needsYou.length > 0 && (sectionTab === 'all' || sectionTab === 'needs-you')
  const showWorkingSection =
    workingPool.length > 0 && (sectionTab === 'all' || sectionTab === 'working')
  const showWaitingSection =
    barriers.length > 0 && (sectionTab === 'all' || sectionTab === 'waiting')
  const showReadySection =
    readyToReview.length > 0 && (sectionTab === 'all' || sectionTab === 'ready')

  const disclosureLabel = collapsed ? uiText('Expand') : uiText('Collapse')

  return (
    <section
      aria-label={uiText('Live work home')}
      data-work-home=""
      className="mx-auto mt-5 w-full max-w-[calc(var(--chat-max)+2*var(--studio-chat-gutter))] px-[var(--studio-chat-gutter)] text-left"
    >
      <div className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l1/45">
        <div
          className={joinClasses(
            'flex h-8 items-center justify-between gap-1 px-2.5 whitespace-nowrap text-muted-foreground',
            !collapsed && 'border-b border-border-hairline',
          )}
        >
          <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
            {pulse.needsYouCount > 0 &&
              status(
                'needs-you',
                pulse.needsYouCount === 1
                  ? uiText('1 needs you')
                  : uiText('{count} need you', { count: pulse.needsYouCount }),
                'bg-status-warning',
              )}
            {pulse.workingAgentCount > 0 &&
              status(
                'working',
                uiText('{count} working', { count: pulse.workingAgentCount }),
                'bg-ink-accent',
              )}
            {pulse.activeBarriersCount > 0 &&
              status(
                'waiting',
                uiText('{count} waiting', { count: pulse.activeBarriersCount }),
                'bg-muted-foreground',
              )}
            {pulse.readyCount > 0 &&
              status(
                'ready',
                uiText('{count} ready', { count: pulse.readyCount }),
                'bg-status-success',
              )}
            {showComputerBadge && (
              <span className="work-home-computers pl-2 text-micro tabular-nums">
                {uiText('{online}/{total} computers', {
                  online: pulse.onlineComputers,
                  total: pulse.totalComputers,
                })}
              </span>
            )}
          </div>

          <div className="work-home-actions flex shrink-0 items-center gap-0.5">
            {pulse.needsYouCount >= 2 && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 gap-1 px-2 text-micro text-muted-foreground hover:text-foreground"
                aria-label={uiText('Decide')}
                title={uiText('Decide')}
                onClick={() => host.navigate({ viewId: 'decision-deck' })}
              >
                <ListChecks className="size-3" aria-hidden="true" />
                <span>{uiText('Decide')}</span>
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 gap-1 px-2 text-micro text-muted-foreground hover:text-foreground"
              aria-label={uiText('Inbox')}
              title={uiText('Inbox')}
              onClick={() => host.navigate({ viewId: 'inbox' })}
            >
              <Inbox className="size-3" aria-hidden="true" />
              <span>{uiText('Inbox')}</span>
            </Button>
            <button
              type="button"
              onClick={() => disclose(collapsed)}
              aria-expanded={!collapsed}
              aria-label={disclosureLabel}
              title={disclosureLabel}
              className="inline-flex size-6 items-center justify-center rounded-[var(--radius-control)] hover:bg-control-hover hover:text-foreground"
            >
              {collapsed ? (
                <ChevronDown className="size-3.5" />
              ) : (
                <ChevronUp className="size-3.5" />
              )}
            </button>
          </div>
        </div>

        {!collapsed && (
          <div className="divide-y divide-border-hairline px-1">
            {error && (
              <p role="alert" className="py-2 text-xs text-destructive">
                {error}
              </p>
            )}

            {showNeedsSection && (
              <div data-work-home-section="needs-you">
                <div className="flex items-center justify-between px-2 pt-2">
                  <h2 className="text-micro font-medium uppercase tracking-wide text-muted-foreground">
                    {uiText('Needs you')}
                  </h2>
                  {needsYou.length > 3 && sectionTab === 'all' && (
                    <button
                      type="button"
                      onClick={() => setShowAllNeeds((v) => !v)}
                      className="text-micro text-muted-foreground hover:text-foreground"
                    >
                      {showAllNeeds
                        ? uiText('Show fewer')
                        : uiText('Show all {count}', { count: needsYou.length })}
                    </button>
                  )}
                </div>
                <div className="divide-y divide-border-hairline border-l-2 border-l-status-warning">
                  {visibleNeeds.map((item) => {
                    const meta = ATTENTION_META[item.kind]
                    const Icon = meta.icon
                    const busy = busyKey === item.key
                    const draft = replyDrafts[item.key] ?? ''
                    return (
                      <article
                        key={item.key}
                        data-work-home-attention={item.kind}
                        className="px-2.5 py-2 hover:bg-accent/40"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-auto basis-52 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Icon
                                className={joinClasses('size-3.5 shrink-0', meta.toneClass)}
                                aria-hidden="true"
                              />
                              <span
                                className={joinClasses('text-micro font-medium', meta.toneClass)}
                              >
                                {uiText(meta.label)}
                              </span>
                              <button
                                type="button"
                                onClick={() => void openThread(item.runtimeId, item.taskId)}
                                className="min-w-0 truncate text-left text-xs font-medium text-foreground hover:underline"
                              >
                                {item.title}
                              </button>
                              {item.childLabel && (
                                <span className="inline-flex max-w-40 items-center gap-1 truncate text-micro text-muted-foreground">
                                  <Bot className="size-2.5 shrink-0" aria-hidden="true" />
                                  <span className="truncate">{item.childLabel}</span>
                                </span>
                              )}
                            </div>
                            {item.detail && (
                              <p
                                className={joinClasses(
                                  'line-clamp-2 break-words text-xs leading-relaxed text-muted-foreground',
                                  (item.kind === 'approval' || item.kind === 'ci-failure') &&
                                    'font-mono',
                                )}
                              >
                                {item.detail}
                              </p>
                            )}
                            <div className="flex flex-wrap items-center gap-1.5 text-micro text-muted-foreground">
                              <span>{item.projectName}</span>
                              {item.branch && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="max-w-40 truncate font-mono">{item.branch}</span>
                                </>
                              )}
                              {showComputerBadge && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{item.runtimeName}</span>
                                </>
                              )}
                              {item.offline && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-status-warning">{uiText('Offline')}</span>
                                </>
                              )}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            {item.kind === 'approval' && !item.offline && (
                              <>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="default"
                                  disabled={busy}
                                  aria-label={uiText('Approve {title}', { title: item.title })}
                                  className="h-7 gap-1 px-2.5 text-xs"
                                  onClick={() => decideApproval(item, 'approve')}
                                >
                                  <Check className="size-3" aria-hidden="true" />
                                  {uiText('Approve')}
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={busy}
                                  aria-label={uiText('Deny {title}', { title: item.title })}
                                  className="h-7 gap-1 px-2 text-xs"
                                  onClick={() => decideApproval(item, 'deny')}
                                >
                                  <X className="size-3" aria-hidden="true" />
                                  {uiText('Deny')}
                                </Button>
                              </>
                            )}
                            {item.kind === 'ci-failure' && !item.offline && (
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                disabled={busy}
                                className="h-7 gap-1 px-2.5 text-xs"
                                onClick={() => sendMessage(item, attentionFixChecksPrompt(item))}
                              >
                                <Wrench className="size-3" aria-hidden="true" />
                                {uiText('Fix checks')}
                              </Button>
                            )}
                            {item.kind === 'plan' && !item.offline && (
                              <Button
                                type="button"
                                size="sm"
                                variant="default"
                                disabled={busy}
                                className="h-7 gap-1 px-2.5 text-xs"
                                onClick={() => sendMessage(item, IMPLEMENT_PLAN_PROMPT)}
                              >
                                <Check className="size-3" aria-hidden="true" />
                                {uiText('Approve plan')}
                              </Button>
                            )}
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              aria-label={uiText('Open {title}', { title: item.title })}
                              className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                              onClick={() => void openThread(item.runtimeId, item.taskId)}
                            >
                              {uiText('Open')}
                              <ArrowUpRight className="size-3" aria-hidden="true" />
                            </Button>
                          </div>
                        </div>

                        {/* Inline question choices or reply input */}
                        {item.kind === 'question' && !item.offline && item.question && (
                          <div className="mt-2 border-t border-border-hairline/70 pt-2">
                            {item.question.mode === 'choice' && item.question.choices.length > 0 ? (
                              <div className="flex flex-wrap items-center gap-1.5">
                                {item.question.choices.slice(0, 4).map((choice) => (
                                  <Button
                                    key={choice.value}
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={busy}
                                    className="h-7 px-2.5 text-xs"
                                    onClick={() => answerQuestion(item, choice.value)}
                                  >
                                    {choice.label}
                                  </Button>
                                ))}
                              </div>
                            ) : (
                              <form
                                className="flex items-center gap-1.5"
                                onSubmit={(event) => {
                                  event.preventDefault()
                                  if (!draft.trim()) return
                                  answerQuestion(item, draft)
                                }}
                              >
                                <Input
                                  value={draft}
                                  disabled={busy}
                                  placeholder={uiText('Reply directly from home…')}
                                  aria-label={uiText('Reply to {title}', { title: item.title })}
                                  className="h-7 flex-1 text-xs"
                                  onChange={(event) =>
                                    setReplyDrafts((prev) => ({
                                      ...prev,
                                      [item.key]: event.target.value,
                                    }))
                                  }
                                />
                                <Button
                                  type="submit"
                                  size="sm"
                                  variant="secondary"
                                  disabled={busy || !draft.trim()}
                                  aria-label={uiText('Reply to {title}', { title: item.title })}
                                  className="h-7 gap-1 px-2.5 text-xs"
                                >
                                  <Send className="size-3" aria-hidden="true" />
                                  {uiText('Reply')}
                                </Button>
                              </form>
                            )}
                          </div>
                        )}
                      </article>
                    )
                  })}
                </div>
              </div>
            )}

            {showWorkingSection && (
              <div data-work-home-section="working">
                <div className="flex items-center justify-between px-2 pt-2">
                  <h2 className="text-micro font-medium uppercase tracking-wide text-muted-foreground">
                    {pulse.workingAgentCount > pulse.workingThreadsCount
                      ? uiText('Working now · {agents} agents across {threads} threads', {
                          agents: pulse.workingAgentCount,
                          threads: pulse.workingThreadsCount,
                        })
                      : uiText('Working now')}
                  </h2>
                  {workingPool.length > 4 && sectionTab === 'all' && (
                    <button
                      type="button"
                      onClick={() => setShowAllWorking((v) => !v)}
                      className="text-micro text-muted-foreground hover:text-foreground"
                    >
                      {showAllWorking
                        ? uiText('Show fewer')
                        : uiText('Show all {count}', { count: workingPool.length })}
                    </button>
                  )}
                </div>

                <div className="divide-y divide-border-hairline">
                  {visibleWorking.map((item: WorkHomeActiveItem) => (
                    <div
                      key={item.key}
                      data-work-home-active=""
                      className="flex flex-wrap items-center justify-between gap-x-3 px-2 py-2 hover:bg-accent/40"
                    >
                      <div className="min-w-0 flex-1 basis-52 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span
                            className="size-1.5 shrink-0 rounded-full bg-status-success"
                            aria-hidden="true"
                          />
                          <button
                            type="button"
                            onClick={() => void openThread(item.runtimeId, item.taskId, item.isBot)}
                            className="min-w-0 flex-1 truncate text-left text-xs font-medium text-foreground hover:underline"
                          >
                            {item.title}
                          </button>
                          {item.activeSubagentCount > 0 && (
                            <span className="shrink-0 text-micro font-medium tabular-nums text-muted-foreground">
                              {item.activeSubagentCount === 1
                                ? uiText('1 worker')
                                : uiText('{count} workers', { count: item.activeSubagentCount })}
                            </span>
                          )}
                        </div>
                        <p className="truncate pl-3.5 text-xs leading-relaxed text-muted-foreground">
                          {item.activity}
                        </p>
                      </div>
                      <div className="flex min-w-0 flex-1 basis-52 items-center justify-between gap-2 pl-3.5 text-micro text-muted-foreground">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <span className="truncate font-medium text-foreground/80">
                            {item.projectName}
                          </span>
                          {item.branch && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="max-w-36 truncate font-mono">{item.branch}</span>
                            </>
                          )}
                          {item.agentLabel && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="truncate">{item.agentLabel}</span>
                            </>
                          )}
                          {showComputerBadge && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="truncate">{item.runtimeName}</span>
                            </>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {onSplitThread && !item.isBot && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-6 gap-1 px-1.5 text-micro text-muted-foreground hover:text-foreground"
                              aria-label={uiText('Open side by side')}
                              onClick={() => splitThread(item.runtimeId, item.taskId)}
                            >
                              <Columns2 className="size-3" aria-hidden="true" />
                              {uiText('Split')}
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            aria-label={uiText('Open {title}', { title: item.title })}
                            className="h-6 gap-1 px-1.5 text-micro text-muted-foreground hover:text-foreground"
                            onClick={() => void openThread(item.runtimeId, item.taskId, item.isBot)}
                          >
                            {uiText('Open')}
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {showWaitingSection && (
              <div data-work-home-section="waiting">
                <h2 className="px-2 pt-2 text-micro font-medium uppercase tracking-wide text-muted-foreground">
                  {uiText('Waiting')}
                </h2>
                <div className="divide-y divide-border-hairline">
                  {barriers.map((barrier) => (
                    <div
                      key={barrier.key}
                      className="flex flex-wrap items-center justify-between gap-2 px-2 py-2 text-xs hover:bg-accent/40"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <Clock3 className="size-3.5 shrink-0 text-ink-accent" aria-hidden="true" />
                        <span className="truncate font-medium text-foreground">
                          {barrier.title}
                        </span>
                        <span className="shrink-0 text-micro tabular-nums text-muted-foreground">
                          {uiText('Queued · {done}/{total} ready', {
                            done: barrier.doneCount,
                            total: barrier.totalCount,
                          })}
                        </span>
                      </div>
                      {!barrier.offline && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busyKey === barrier.key}
                          className="h-6 gap-1 px-2 text-micro"
                          onClick={() => triggerBarrier(barrier)}
                        >
                          <Play className="size-2.5" aria-hidden="true" />
                          {uiText('Run now')}
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {showReadySection && (
              <div data-work-home-section="ready">
                <div className="flex items-center justify-between px-2 pt-2">
                  <h2 className="text-micro font-medium uppercase tracking-wide text-muted-foreground">
                    {uiText('Ready to review')}
                  </h2>
                  {readyToReview.length > 4 && sectionTab === 'all' && (
                    <button
                      type="button"
                      onClick={() => setShowAllReady((v) => !v)}
                      className="text-micro text-muted-foreground hover:text-foreground"
                    >
                      {showAllReady
                        ? uiText('Show fewer')
                        : uiText('Show all {count}', { count: readyToReview.length })}
                    </button>
                  )}
                </div>
                <div className="divide-y divide-border-hairline">
                  {visibleReady.map((item) => {
                    const busy = busyKey === item.key
                    return (
                      <div
                        key={item.key}
                        data-work-home-ready=""
                        className="flex flex-wrap items-center justify-between gap-2 px-2 py-2 hover:bg-accent/40"
                      >
                        <div className="flex min-w-0 flex-1 items-start gap-2">
                          {item.pull?.state === 'open' ? (
                            <GitPullRequest
                              className="mt-0.5 size-3.5 shrink-0 text-status-success"
                              aria-hidden="true"
                            />
                          ) : (
                            <CheckCircle2
                              className="mt-0.5 size-3.5 shrink-0 text-status-success"
                              aria-hidden="true"
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  void (item.hasDiff
                                    ? reviewThread(item.runtimeId, item.taskId)
                                    : openThread(item.runtimeId, item.taskId, item.isBot))
                                }
                                className="min-w-0 truncate text-left text-xs font-medium text-foreground hover:underline"
                              >
                                {item.title}
                              </button>
                              {item.hasDiff && (item.additions > 0 || item.deletions > 0) && (
                                <span className="inline-flex items-center gap-1 font-mono text-micro tabular-nums">
                                  <span className="text-status-success">+{item.additions}</span>
                                  <span className="text-status-error">-{item.deletions}</span>
                                </span>
                              )}
                            </div>
                            <p className="truncate text-micro text-muted-foreground">
                              {item.projectName}
                              {item.branch ? ` · ${item.branch}` : ''}
                              {` · ${item.summary}`}
                              {showComputerBadge ? ` · ${item.runtimeName}` : ''}
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          {item.hasDiff && (
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              className="h-7 gap-1 px-2.5 text-xs"
                              onClick={() => void reviewThread(item.runtimeId, item.taskId)}
                            >
                              <FileCode2 className="size-3" aria-hidden="true" />
                              {uiText('Review')}
                            </Button>
                          )}
                          {!item.hasDiff && (
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              aria-label={uiText('Open {title}', { title: item.title })}
                              className="h-7 gap-1 px-2.5 text-xs"
                              onClick={() =>
                                void openThread(item.runtimeId, item.taskId, item.isBot)
                              }
                            >
                              {uiText('Open')}
                            </Button>
                          )}
                          {item.canSettle && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                              onClick={() => settleReady(item)}
                            >
                              {uiText('Settle')}
                            </Button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
