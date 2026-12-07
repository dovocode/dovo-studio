import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  GitPullRequest,
  HelpCircle,
  Inbox,
  Play,
  ShieldAlert,
  Wrench,
  X,
} from 'lucide-react'
import {
  ATTENTION_INBOX_LABELS,
  IMPLEMENT_PLAN_PROMPT,
  isBlockingAttentionKind,
  precedentRuleSchema,
  responses,
  threadTreatySchema,
  mutableArray,
  mutableStruct,
  type AttentionInboxItem,
  type AttentionInboxKind,
  type GroupedAttentionInboxItem,
  type PrecedentRule,
  type RuntimeOverview,
  type ThreadTreaty,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  approvalDecisionRequests,
  attentionFixChecksPrompt,
  questionAnswerPayload,
  quickMessagePayload,
  useNeedsYouState,
  useToast,
} from '@dovo/studio-core'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@dovo/studio-ui'
import type { TaskEntry, TaskSource } from './task-collection'
import { taskActionClient, useTaskActionStore } from './task-row-actions'

const KIND_ICON: Record<AttentionInboxKind, typeof ShieldAlert> = {
  approval: ShieldAlert,
  question: HelpCircle,
  plan: ClipboardList,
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
  const toast = useToast()
  const store = useTaskActionStore()
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<'inbox' | 'standup'>('inbox')
  const [activeIndex, setActiveIndex] = useState(0)
  const [busyId, setBusyId] = useState('')
  const [actionError, setActionError] = useState('')
  const [draftAnswers, setDraftAnswers] = useState<Record<string, string>>({})
  const [precedents, setPrecedents] = useState<PrecedentRule[]>([])
  const [treaties, setTreaties] = useState<ThreadTreaty[]>([])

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
  const { items, standup, counts, blockingItems, otherItems, ordered } = useNeedsYouState(overviews)

  useEffect(() => {
    const handleOpen = () => setOpen(true)
    window.addEventListener('dovo:open-needs-you', handleOpen)
    return () => window.removeEventListener('dovo:open-needs-you', handleOpen)
  }, [])

  useEffect(() => {
    if (!open || tab !== 'standup') return
    const activeSource = sources.find(
      (s) => (s.runtimeId ?? 'local') === (store.activeRuntimeId ?? 'local'),
    )
    if (activeSource?.snapshot?.precedentsSupported) {
      void store
        .request(
          '/api/trust-ledger/precedents',
          undefined,
          mutableStruct({ precedents: mutableArray(precedentRuleSchema) }),
          'GET',
        )
        .then((res) => setPrecedents(res.precedents))
        .catch((cause: unknown) =>
          setActionError(cause instanceof Error ? cause.message : String(cause)),
        )
    }
    if (activeSource?.snapshot?.treatiesSupported) {
      void store
        .request(
          '/api/tasks/treaties',
          undefined,
          mutableStruct({ treaties: mutableArray(threadTreatySchema) }),
          'GET',
        )
        .then((res) => setTreaties(res.treaties))
        .catch((cause: unknown) =>
          setActionError(cause instanceof Error ? cause.message : String(cause)),
        )
    }
  }, [open, tab, sources, store])

  useEffect(() => {
    setActiveIndex((current) => (ordered.length ? Math.min(current, ordered.length - 1) : 0))
  }, [ordered.length])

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

  const runOnOwner = async (
    item: AttentionInboxItem,
    action: (client: ReturnType<typeof taskActionClient>, entry: TaskEntry) => Promise<unknown>,
  ) => {
    const entry = entryFor(item)
    if (!entry) return
    const client = taskActionClient(store, entry.source)
    await action(client, entry)
    try {
      await client.refresh()
    } catch {
      // Refresh error is surfaced by the connection banner; the write already succeeded.
    }
  }

  const decideApproval = (item: GroupedAttentionInboxItem, decision: 'once' | 'deny') => {
    const requests = approvalDecisionRequests(item, decision)
    if (busyId || !requests.length) return
    setBusyId(item.id)
    setActionError('')
    void Promise.all(
      requests.map(({ member, payload }) =>
        runOnOwner(member, (client) => client.request('/api/approvals', payload, responses.ok)),
      ),
    )
      .catch((cause: unknown) =>
        setActionError(cause instanceof Error ? cause.message : String(cause)),
      )
      .finally(() => setBusyId(''))
  }

  const answerQuestion = (item: AttentionInboxItem, value: string) => {
    const payload = questionAnswerPayload(item, value)
    if (!payload || busyId) return
    setBusyId(item.id)
    setActionError('')
    void runOnOwner(item, (client) =>
      client.request('/api/questions/answer', payload, responses.ok),
    )
      .then(() =>
        setDraftAnswers((prev) => {
          const next = { ...prev }
          delete next[item.id]
          return next
        }),
      )
      .catch((cause: unknown) =>
        setActionError(cause instanceof Error ? cause.message : String(cause)),
      )
      .finally(() => setBusyId(''))
  }

  const sendQuickMessage = (item: AttentionInboxItem, text: string) => {
    if (busyId) return
    setBusyId(item.id)
    setActionError('')
    void runOnOwner(item, (client) =>
      client.request('/api/tasks/message', quickMessagePayload(item, text), responses.ok),
    )
      .catch((cause: unknown) =>
        setActionError(cause instanceof Error ? cause.message : String(cause)),
      )
      .finally(() => setBusyId(''))
  }

  const fixChecks = (item: AttentionInboxItem) => {
    sendQuickMessage(item, attentionFixChecksPrompt(item))
  }

  const markReviewed = (item: AttentionInboxItem) => {
    if (busyId) return
    const entry = entryFor(item)
    if (!entry) return
    setBusyId(item.id)
    setActionError('')
    void taskActionClient(store, entry.source)
      .patch(entry.task, { archived: true })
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

  const renderRow = (item: GroupedAttentionInboxItem, index: number) => {
    const Icon = KIND_ICON[item.kind]
    const active = index === activeIndex
    const busy = busyId === item.id
    const groupCount = item.groupedMembers?.length ?? 0
    return (
      <div
        key={item.id}
        onMouseEnter={() => setActiveIndex(index)}
        className={`flex flex-col gap-1.5 rounded-md border px-2.5 py-2 transition-colors ${
          active
            ? 'border-border/70 bg-card/60'
            : 'border-transparent hover:border-border/70 hover:bg-card/60'
        }`}
      >
        <button
          type="button"
          onClick={() => openItem(item)}
          className="flex w-full items-start gap-2.5 text-left"
        >
          <Icon
            className={`mt-0.5 h-4 w-4 shrink-0 ${
              isBlockingAttentionKind(item.kind)
                ? 'text-primary'
                : item.kind === 'ci_failure'
                  ? 'text-destructive'
                  : 'text-muted-foreground'
            }`}
          />
          <span className="min-w-0 flex-1">
            <span className="flex items-center justify-between gap-2">
              <span className="truncate text-xs font-medium text-foreground">
                {groupCount > 1 ? `${item.summary} · ${groupCount} threads waiting` : item.title}
              </span>
              <span className="shrink-0 text-[10px] text-muted-foreground">
                {item.runtimeName} · {uiText(ATTENTION_INBOX_LABELS[item.kind])}
              </span>
            </span>
            <span className="mt-0.5 block truncate text-xs text-muted-foreground">
              {groupCount > 1 ? item.groupedMembers!.map((m) => m.title).join(', ') : item.summary}
            </span>
          </span>
        </button>

        {item.kind === 'question' && item.question?.mode === 'choice' && (
          <div className="flex flex-wrap items-center gap-1 pl-6">
            {item.question.choices.map((choice, choiceIndex) => (
              <Button
                key={choice.value}
                type="button"
                size="sm"
                variant="secondary"
                className="h-6 px-2 text-[11px]"
                disabled={busy}
                onClick={() => answerQuestion(item, choice.value)}
              >
                <span className="mr-1 opacity-60">{choiceIndex + 1}</span>
                {choice.label}
              </Button>
            ))}
          </div>
        )}

        {item.kind === 'question' && item.question?.mode === 'text' && (
          <form
            className="flex items-center gap-1.5 pl-6"
            onSubmit={(event) => {
              event.preventDefault()
              answerQuestion(item, draftAnswers[item.id] ?? '')
            }}
          >
            <input
              type="text"
              value={draftAnswers[item.id] ?? ''}
              onChange={(event) =>
                setDraftAnswers((prev) => ({ ...prev, [item.id]: event.target.value }))
              }
              placeholder={uiText('Type a short answer…')}
              className="h-6 min-w-0 flex-1 rounded border border-border/70 bg-background px-2 text-[11px] text-foreground outline-none focus:border-primary"
            />
            <Button
              type="submit"
              size="sm"
              variant="secondary"
              className="h-6 px-2 text-[11px]"
              disabled={busy || !(draftAnswers[item.id] ?? '').trim()}
            >
              {uiText('Reply')}
            </Button>
          </form>
        )}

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
                title="Allow once (A)"
              >
                <Check className="h-3 w-3" />
                {groupCount > 1 ? uiText('Allow all once') : uiText('Allow once')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 gap-1 px-2 text-[11px]"
                disabled={busy}
                onClick={() => decideApproval(item, 'deny')}
                title="Deny (D)"
              >
                <X className="h-3 w-3" />
                {groupCount > 1 ? uiText('Deny all') : uiText('Deny')}
              </Button>
            </>
          )}
          {item.kind === 'plan' && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="h-6 gap-1 px-2 text-[11px]"
              disabled={busy}
              onClick={() => sendQuickMessage(item, IMPLEMENT_PLAN_PROMPT)}
            >
              <Play className="h-3 w-3" />
              {uiText('Implement')}
            </Button>
          )}
          {item.kind === 'ci_failure' && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="h-6 gap-1 px-2 text-[11px]"
              disabled={busy}
              onClick={() => fixChecks(item)}
              title="Fix checks (F)"
            >
              <Wrench className="h-3 w-3" />
              {uiText('Fix checks')}
            </Button>
          )}
          {item.kind === 'review' && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 gap-1 px-2 text-[11px]"
              disabled={busy}
              onClick={() => markReviewed(item)}
              title="Mark reviewed (V)"
            >
              <CheckCircle2 className="h-3 w-3" />
              {uiText('Mark reviewed')}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 gap-1 px-2 text-[11px] text-muted-foreground"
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
  }

  return (
    <>
      {items.length > 0 && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mb-1 flex w-full items-center justify-between gap-2 rounded-md border border-border/70 bg-card/60 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-muted/60"
        >
          <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
            <Inbox className="h-3.5 w-3.5 shrink-0 text-primary" />
            <span className="truncate">{uiText('Needs you')}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
            {counts.blocking > 0 && (
              <span className="rounded-full bg-primary/15 px-1.5 py-0.5 font-medium text-primary">
                {uiText('{value0} blocking', { value0: String(counts.blocking) })}
              </span>
            )}
            <span className="tabular-nums font-medium">{counts.total}</span>
          </span>
        </button>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          data-surface="solid"
          aria-label={uiText('Needs you')}
          className="max-w-lg gap-0 p-4 [&_[data-dialog-close]]:hidden"
          onKeyDown={(event) => {
            const tag = (event.target as HTMLElement | null)?.tagName
            if (tag === 'INPUT' || tag === 'TEXTAREA') return
            if (!ordered.length || event.metaKey || event.ctrlKey || event.altKey) return
            const target = ordered[activeIndex]
            if (event.key === 'j' || event.key === 'ArrowDown') {
              event.preventDefault()
              setActiveIndex((index) => (index + 1) % ordered.length)
            } else if (event.key === 'k' || event.key === 'ArrowUp') {
              event.preventDefault()
              setActiveIndex((index) => (index - 1 + ordered.length) % ordered.length)
            } else if (event.key === 'Enter' && target) {
              event.preventDefault()
              openItem(target)
            } else if (event.key === 'a' && target?.kind === 'approval') {
              event.preventDefault()
              decideApproval(target, 'once')
            } else if (event.key === 'd' && target?.kind === 'approval') {
              event.preventDefault()
              decideApproval(target, 'deny')
            } else if (
              (event.key === '1' || event.key === '2' || event.key === '3') &&
              target?.kind === 'question' &&
              target.question?.mode === 'choice'
            ) {
              const choice = target.question.choices[Number(event.key) - 1]
              if (choice) {
                event.preventDefault()
                answerQuestion(target, choice.value)
              }
            } else if (event.key === 'f' && target?.kind === 'ci_failure') {
              event.preventDefault()
              fixChecks(target)
            } else if (event.key === 'v' && target?.kind === 'review') {
              event.preventDefault()
              markReviewed(target)
            } else if (event.key === 'l' && target) {
              event.preventDefault()
              snoozeItem(target)
            }
          }}
        >
          <DialogTitle className="sr-only">{uiText('Needs you')}</DialogTitle>
          <DialogDescription className="sr-only">
            {uiText('Items waiting for your decision across active threads.')}
          </DialogDescription>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="flex items-center gap-2 text-sm font-medium">
                <Inbox className="h-4 w-4 text-primary" />
                {uiText('Needs you')}
                <span className="text-xs font-normal text-muted-foreground">({counts.total})</span>
              </h2>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant={tab === 'inbox' ? 'secondary' : 'ghost'}
                  className="h-6 px-2 text-[11px]"
                  onClick={() => setTab('inbox')}
                >
                  {uiText('Inbox')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={tab === 'standup' ? 'secondary' : 'ghost'}
                  className="h-6 px-2 text-[11px]"
                  onClick={() => setTab('standup')}
                >
                  {uiText('Standup & rules')}
                </Button>
              </div>
            </div>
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
          {actionError && (
            <p role="alert" className="mt-1 text-xs text-destructive">
              {actionError}
            </p>
          )}
          <div className="mt-2 flex max-h-[60vh] flex-col gap-2 overflow-y-auto">
            {tab === 'standup' ? (
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1">
                  <p className="px-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                    {uiText('Bot standup')} ({standup.length})
                  </p>
                  {!standup.length ? (
                    <p className="px-1 text-xs text-muted-foreground">
                      {uiText('No active Bots across paired computers.')}
                    </p>
                  ) : (
                    standup.map((row) => (
                      <div
                        key={`${row.runtimeId}:${row.botId}`}
                        className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-card/60 px-2.5 py-1.5 text-xs"
                      >
                        <span className="truncate">{row.line}</span>
                        <span className="shrink-0 text-[10px] text-muted-foreground">
                          {row.runtimeName}
                        </span>
                      </div>
                    ))
                  )}
                </div>
                {treaties.length > 0 && (
                  <div className="flex flex-col gap-1">
                    <p className="px-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                      {uiText('Treaties')} ({treaties.length})
                    </p>
                    {treaties.map((treaty) => (
                      <div
                        key={treaty.id}
                        className="flex items-center justify-between gap-2 rounded-md border border-border/70 px-2.5 py-1.5 text-xs"
                      >
                        <span className="min-w-0 flex-1 truncate">
                          {treaty.summary} ·{' '}
                          <span className="text-muted-foreground">{treaty.status}</span>
                        </span>
                        {treaty.status === 'proposed' && (
                          <div className="flex shrink-0 gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              className="h-6 px-2 text-[11px]"
                              onClick={() => {
                                void store
                                  .request(
                                    '/api/tasks/treaties/decide',
                                    { id: treaty.id, status: 'signed' },
                                    responses.ok,
                                  )
                                  .then(() =>
                                    setTreaties((prev) =>
                                      prev.map((t) =>
                                        t.id === treaty.id ? { ...t, status: 'signed' } : t,
                                      ),
                                    ),
                                  )
                                  .catch((cause: unknown) => {
                                    const message =
                                      cause instanceof Error ? cause.message : String(cause)
                                    setActionError(message)
                                    toast.notify({
                                      title: uiText('Could not update treaty'),
                                      description: message,
                                      tone: 'error',
                                    })
                                  })
                              }}
                            >
                              {uiText('Sign')}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-6 px-2 text-[11px]"
                              onClick={() => {
                                void store
                                  .request(
                                    '/api/tasks/treaties/decide',
                                    { id: treaty.id, status: 'declined' },
                                    responses.ok,
                                  )
                                  .then(() =>
                                    setTreaties((prev) =>
                                      prev.map((t) =>
                                        t.id === treaty.id ? { ...t, status: 'declined' } : t,
                                      ),
                                    ),
                                  )
                                  .catch((cause: unknown) => {
                                    const message =
                                      cause instanceof Error ? cause.message : String(cause)
                                    setActionError(message)
                                    toast.notify({
                                      title: uiText('Could not update treaty'),
                                      description: message,
                                      tone: 'error',
                                    })
                                  })
                              }}
                            >
                              {uiText('Let collide')}
                            </Button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {precedents.length > 0 && (
                  <div className="flex flex-col gap-1">
                    <p className="px-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                      {uiText('Precedents (deny-only)')} ({precedents.length})
                    </p>
                    {precedents.map((rule) => (
                      <div
                        key={rule.id}
                        className="flex items-center justify-between gap-2 rounded-md border border-border/70 px-2.5 py-1.5 text-xs"
                      >
                        <span className="min-w-0 flex-1 truncate">
                          [{rule.category}] {rule.rationale}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[11px]"
                          onClick={() => {
                            void store
                              .request(
                                '/api/trust-ledger/precedents/revoke',
                                { id: rule.id },
                                responses.ok,
                              )
                              .then(() =>
                                setPrecedents((prev) => prev.filter((p) => p.id !== rule.id)),
                              )
                              .catch((cause: unknown) => {
                                const message =
                                  cause instanceof Error ? cause.message : String(cause)
                                setActionError(message)
                                toast.notify({
                                  title: uiText('Could not revoke precedent'),
                                  description: message,
                                  tone: 'error',
                                })
                              })
                          }}
                        >
                          {uiText('Revoke')}
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : !ordered.length ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                {uiText('Nothing waiting on you right now.')}
              </p>
            ) : (
              <>
                {blockingItems.length > 0 && (
                  <div className="flex flex-col gap-1">
                    <p className="px-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                      {uiText('Blocking')} ({blockingItems.length})
                    </p>
                    {blockingItems.map((item, idx) => renderRow(item, idx))}
                  </div>
                )}
                {otherItems.length > 0 && (
                  <div className="flex flex-col gap-1">
                    <p className="px-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                      {uiText('Everything else')} ({otherItems.length})
                    </p>
                    {otherItems.map((item, idx) => renderRow(item, blockingItems.length + idx))}
                  </div>
                )}
              </>
            )}
          </div>
          {tab === 'inbox' && ordered.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 text-[10px] text-muted-foreground">
              <span>
                ↑↓ move · ↵ open · a allow · d deny · 1–3 answer · f fix · v reviewed · l snooze
              </span>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
