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
  attentionInboxCounts,
  buildAttentionInbox,
  buildBotStandup,
  groupIdenticalApprovals,
  isBlockingAttentionKind,
  precedentRuleSchema,
  randomUUID,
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
import { Button } from '@dovo/studio-ui'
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
  const items = useMemo(() => buildAttentionInbox(overviews), [overviews])
  const standup = useMemo(() => buildBotStandup(overviews), [overviews])
  const counts = useMemo(() => attentionInboxCounts(items), [items])
  const visible = useMemo(() => groupIdenticalApprovals(items), [items])
  const blockingItems = useMemo(
    () => visible.filter((item) => isBlockingAttentionKind(item.kind)),
    [visible],
  )
  const otherItems = useMemo(
    () => visible.filter((item) => !isBlockingAttentionKind(item.kind)),
    [visible],
  )
  const ordered = useMemo(() => [...blockingItems, ...otherItems], [blockingItems, otherItems])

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
        .catch(() => {})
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
        .catch(() => {})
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
    const targets = item.groupedMembers ?? [item]
    if (busyId || !targets.some((member) => member.requestId)) return
    setBusyId(item.id)
    setActionError('')
    void Promise.all(
      targets.map((member) =>
        member.requestId
          ? runOnOwner(member, (client) =>
              client.request(
                '/api/approvals',
                { id: member.requestId, allow: decision !== 'deny', decision },
                responses.ok,
              ),
            )
          : Promise.resolve(),
      ),
    )
      .catch((cause: unknown) =>
        setActionError(cause instanceof Error ? cause.message : String(cause)),
      )
      .finally(() => setBusyId(''))
  }

  const answerQuestion = (item: AttentionInboxItem, value: string) => {
    if (!item.requestId || !item.question || !value.trim() || busyId) return
    setBusyId(item.id)
    setActionError('')
    const fieldId = item.question.fieldId
    void runOnOwner(item, (client) =>
      client.request(
        '/api/questions/answer',
        { taskId: item.taskId, id: item.requestId, answers: { [fieldId]: value.trim() } },
        responses.ok,
      ),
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
      client.request(
        '/api/tasks/message',
        { id: item.taskId, messageId: randomUUID(), text, attachmentIds: [] },
        responses.ok,
      ),
    )
      .catch((cause: unknown) =>
        setActionError(cause instanceof Error ? cause.message : String(cause)),
      )
      .finally(() => setBusyId(''))
  }

  const fixChecks = (item: AttentionInboxItem) => {
    const failed = item.pull?.failedChecks?.filter(Boolean).join(', ')
    const prompt = failed
      ? `Fix the failing CI checks (${failed}) on this branch and verify they pass.`
      : 'Fix the failing CI checks on this pull request and verify they pass.'
    sendQuickMessage(item, prompt)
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
              isBlockingAttentionKind(item.kind)
                ? 'text-[var(--studio-accent)]'
                : item.kind === 'ci_failure'
                  ? 'text-[var(--studio-danger)]'
                  : 'text-[var(--studio-muted)]'
            }`}
          />
          <span className="min-w-0 flex-1">
            <span className="flex items-center justify-between gap-2">
              <span className="truncate text-xs font-medium text-[var(--studio-text)]">
                {groupCount > 1 ? `${item.summary} · ${groupCount} threads waiting` : item.title}
              </span>
              <span className="shrink-0 text-[10px] text-[var(--studio-muted)]">
                {item.runtimeName} · {uiText(ATTENTION_INBOX_LABELS[item.kind])}
              </span>
            </span>
            <span className="mt-0.5 block truncate text-xs text-[var(--studio-muted)]">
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
              className="h-6 min-w-0 flex-1 rounded border border-[var(--studio-border)] bg-[var(--studio-surface)] px-2 text-[11px] text-[var(--studio-text)] outline-none focus:border-[var(--studio-accent)]"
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
  }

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
            className="w-full max-w-lg rounded-lg border border-border bg-card p-4 text-card-foreground shadow-xl outline-none"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                setOpen(false)
                return
              }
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
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="flex items-center gap-2 text-sm font-medium">
                  <Inbox className="h-4 w-4 text-[var(--studio-accent)]" />
                  {uiText('Needs you')}
                  <span className="text-xs font-normal text-[var(--studio-muted)]">
                    ({counts.total})
                  </span>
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
              <p role="alert" className="mt-1 text-xs text-[var(--studio-danger)]">
                {actionError}
              </p>
            )}
            <div className="mt-2 flex max-h-[60vh] flex-col gap-2 overflow-y-auto">
              {tab === 'standup' ? (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-col gap-1">
                    <p className="px-1 text-[10px] font-medium uppercase tracking-wide text-[var(--studio-muted)]">
                      {uiText('Bot standup')} ({standup.length})
                    </p>
                    {!standup.length ? (
                      <p className="px-1 text-xs text-[var(--studio-muted)]">
                        {uiText('No active Bots across paired computers.')}
                      </p>
                    ) : (
                      standup.map((row) => (
                        <div
                          key={`${row.runtimeId}:${row.botId}`}
                          className="flex items-center justify-between gap-2 rounded-md border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2.5 py-1.5 text-xs"
                        >
                          <span className="truncate">{row.line}</span>
                          <span className="shrink-0 text-[10px] text-[var(--studio-muted)]">
                            {row.runtimeName}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                  {treaties.length > 0 && (
                    <div className="flex flex-col gap-1">
                      <p className="px-1 text-[10px] font-medium uppercase tracking-wide text-[var(--studio-muted)]">
                        {uiText('Treaties')} ({treaties.length})
                      </p>
                      {treaties.map((treaty) => (
                        <div
                          key={treaty.id}
                          className="flex items-center justify-between gap-2 rounded-md border border-[var(--studio-border)] px-2.5 py-1.5 text-xs"
                        >
                          <span className="min-w-0 flex-1 truncate">
                            {treaty.summary} ·{' '}
                            <span className="text-[var(--studio-muted)]">{treaty.status}</span>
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
                      <p className="px-1 text-[10px] font-medium uppercase tracking-wide text-[var(--studio-muted)]">
                        {uiText('Precedents (deny-only)')} ({precedents.length})
                      </p>
                      {precedents.map((rule) => (
                        <div
                          key={rule.id}
                          className="flex items-center justify-between gap-2 rounded-md border border-[var(--studio-border)] px-2.5 py-1.5 text-xs"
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
                <p className="py-6 text-center text-xs text-[var(--studio-muted)]">
                  {uiText('Nothing waiting on you right now.')}
                </p>
              ) : (
                <>
                  {blockingItems.length > 0 && (
                    <div className="flex flex-col gap-1">
                      <p className="px-1 text-[10px] font-medium uppercase tracking-wide text-[var(--studio-muted)]">
                        {uiText('Blocking')} ({blockingItems.length})
                      </p>
                      {blockingItems.map((item, idx) => renderRow(item, idx))}
                    </div>
                  )}
                  {otherItems.length > 0 && (
                    <div className="flex flex-col gap-1">
                      <p className="px-1 text-[10px] font-medium uppercase tracking-wide text-[var(--studio-muted)]">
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
          </div>
        </div>
      )}
    </>
  )
}
