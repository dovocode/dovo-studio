import { AgentActionInfo } from '../agent-action-info'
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
  approvalDecisionPayload,
  attentionFixChecksPrompt,
  questionAnswerPayload,
  quickMessagePayload,
  useNeedsYouState,
} from '@dovo/studio-core'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@dovo/studio-ui'
import type { TaskEntry, TaskSource } from './task-collection'
import { settleInboxThread, taskActionClient, useTaskActionStore } from './task-row-actions'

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

  const [busyId, setBusyId] = useState('')
  const [actionError, setActionError] = useState('')
  const [draftAnswers, setDraftAnswers] = useState<Record<string, string>>({})
  const activeSource = sources.find(
    (source) => (source.runtimeId ?? 'local') === (store.activeRuntimeId ?? 'local'),
  )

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
  const { standup, counts, blockingItems, otherItems, ordered } = useNeedsYouState(overviews)

  useEffect(() => {
    const handleOpen = () => setOpen(true)
    window.addEventListener('dovo:open-needs-you', handleOpen)
    return () => window.removeEventListener('dovo:open-needs-you', handleOpen)
  }, [])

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
    if (!entry?.source.online) throw new Error(uiText('Computer is offline.'))
    const client = taskActionClient(store, entry.source)
    await action(client, entry)
    try {
      await client.refresh()
    } catch {
      // Refresh error is surfaced by the connection banner; the write already succeeded.
    }
  }

  const decideApproval = (item: GroupedAttentionInboxItem, decision: 'approve' | 'deny') => {
    const payload = approvalDecisionPayload(item, decision)
    if (busyId || !payload) return
    setBusyId(item.id)
    setActionError('')
    void runOnOwner(item, (client) => client.request('/api/approvals', payload, responses.ok))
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
    void runOnOwner(item, (client) => client.request('/api/tasks/answer', payload, responses.ok))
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

  const settleThread = (item: AttentionInboxItem) => {
    if (busyId) return
    const entry = entryFor(item)
    if (!entry) return
    setBusyId(item.id)
    setActionError('')
    void settleInboxThread(store, entry.source, entry.task)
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

  if (!open) return null

  const renderRow = (item: GroupedAttentionInboxItem): React.ReactNode => {
    if (item.groupedMembers)
      return (
        <details key={item.id} className="rounded-md border p-2 text-xs">
          <summary className="cursor-pointer break-words">
            {item.runtimeName} ·{' '}
            {uiText('{count} approval requests', { count: item.groupedMembers.length })} ·{' '}
            {item.summary}
          </summary>
          <div className="mt-2 grid gap-2">{item.groupedMembers.map(renderRow)}</div>
        </details>
      )
    const Icon = KIND_ICON[item.kind]
    const entry = entryFor(item)
    const busy = Boolean(busyId)
    const offline = !entry?.source.online
    return (
      <div
        key={item.id}
        className="flex flex-col gap-1.5 rounded-md border border-border/70 px-2.5 py-2 focus-within:bg-card/60"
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
              <span className="truncate text-xs font-medium text-foreground">{item.title}</span>
              <span className="shrink-0 text-[10px] text-muted-foreground">
                {item.runtimeName} · {uiText(ATTENTION_INBOX_LABELS[item.kind])}
              </span>
            </span>
            <span className="mt-0.5 block whitespace-pre-wrap break-words text-xs text-muted-foreground">
              {item.summary}
            </span>
          </span>
        </button>

        {item.requestedBy && (
          <p className="pl-6 text-xs">
            {uiText('Requested by {agent}', { agent: item.requestedBy })}
          </p>
        )}
        {item.detail && item.detail !== item.summary && (
          <pre className="whitespace-pre-wrap break-all pl-6 text-xs">{item.detail}</pre>
        )}
        {offline ? (
          <p className="pl-6 text-xs">{uiText('Computer is offline.')}</p>
        ) : (
          <>
            {(item.kind === 'plan' || item.kind === 'ci_failure') && (
              <AgentActionInfo
                overview={overviews.find((o) => o.profile.id === item.runtimeId)}
                taskId={item.taskId}
              />
            )}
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
                    onClick={() =>
                      item.allowOnce === false ? openItem(item) : decideApproval(item, 'approve')
                    }
                  >
                    <Check className="h-3 w-3" />
                    {item.allowOnce === false
                      ? uiText('Open thread for permissions')
                      : uiText('Allow once')}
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
                  {uiText('Start implementing plan')}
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
                >
                  <Wrench className="h-3 w-3" />
                  {uiText('Ask agent to fix checks')}
                </Button>
              )}
              {item.kind === 'review' && !item.isBot && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 gap-1 px-2 text-[11px]"
                  disabled={busy}
                  onClick={() => settleThread(item)}
                >
                  <CheckCircle2 className="h-3 w-3" />
                  {uiText('Settle thread')}
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 gap-1 px-2 text-[11px] text-muted-foreground"
                disabled={busy}
                onClick={() => snoozeItem(item)}
              >
                <Clock className="h-3 w-3" />
                {uiText('Snooze for 1 hour')}
              </Button>
            </div>
          </>
        )}
      </div>
    )
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        data-surface="solid"
        aria-label={uiText('Needs you')}
        className="max-w-lg gap-0 p-4 [&_[data-dialog-close]]:hidden"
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
              {activeSource?.online && (
                <ComputerRules key={activeSource.runtimeId ?? 'local'} source={activeSource} />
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
                  {blockingItems.map(renderRow)}
                </div>
              )}
              {otherItems.length > 0 && (
                <div className="flex flex-col gap-1">
                  <p className="px-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                    {uiText('Everything else')} ({otherItems.length})
                  </p>
                  {otherItems.map(renderRow)}
                </div>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function ComputerRules({ source }: { source: TaskSource }) {
  const uiText = useInterfaceText()
  const { request } = useTaskActionStore()
  const [precedents, setPrecedents] = useState<PrecedentRule[]>([])
  const [treaties, setTreaties] = useState<ThreadTreaty[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const showPrecedents = source.snapshot?.precedentsSupported === true
  const showTreaties = source.snapshot?.treatiesSupported === true
  useEffect(() => {
    let current = true
    function report(cause: unknown) {
      if (current) setError(cause instanceof Error ? cause.message : String(cause))
    }
    if (showPrecedents)
      void request(
        '/api/trust-ledger/precedents',
        undefined,
        mutableStruct({ precedents: mutableArray(precedentRuleSchema) }),
        'GET',
      )
        .then((result) => {
          if (current) setPrecedents(result.precedents)
        })
        .catch(report)
    if (showTreaties)
      void request(
        '/api/tasks/treaties',
        undefined,
        mutableStruct({ treaties: mutableArray(threadTreatySchema) }),
        'GET',
      )
        .then((result) => {
          if (current) setTreaties(result.treaties)
        })
        .catch(report)
    return () => {
      current = false
    }
  }, [request, showPrecedents, showTreaties])

  async function update(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  async function decide(id: string, status: 'signed' | 'declined') {
    const { treaty } = await request(
      '/api/tasks/treaties/decide',
      { id, status },
      mutableStruct({ treaty: threadTreatySchema }),
    )
    setTreaties((prev) => prev.map((t) => (t.id === id ? treaty : t)))
  }
  async function revoke(id: string) {
    await request('/api/trust-ledger/precedents/revoke', { id }, responses.ok)
    setPrecedents((prev) => prev.filter((p) => p.id !== id))
  }
  const title = (label: string, count: number) => (
    <p className="px-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
      {label} ({count}) · {source.name}
    </p>
  )
  return (
    <>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {showTreaties && treaties.length > 0 && (
        <div className="flex flex-col gap-1">
          {title(uiText('Treaties'), treaties.length)}
          {treaties.map((treaty) => (
            <div
              key={treaty.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 px-2.5 py-1.5 text-xs"
            >
              <div className="min-w-0 flex-1 break-words">
                {treaty.summary} · <span className="text-muted-foreground">{treaty.status}</span>
                <div className="font-mono">{treaty.filePath}</div>
                {[
                  { id: treaty.threadAId, paths: treaty.threadAOwnedPaths },
                  { id: treaty.threadBId, paths: treaty.threadBOwnedPaths },
                ].map(({ id, paths }) => (
                  <div key={id}>
                    {source.workspace.tasks.find((t) => t.id === id)?.title ?? id} ·{' '}
                    {paths.join(', ') || '—'}
                  </div>
                ))}
              </div>
              {treaty.status === 'proposed' && (
                <div className="flex shrink-0 gap-1">
                  <Button
                    type="button"
                    disabled={busy}
                    size="sm"
                    variant="secondary"
                    onClick={() => void update(() => decide(treaty.id, 'signed'))}
                  >
                    {uiText('Sign')}
                  </Button>
                  <Button
                    type="button"
                    disabled={busy}
                    size="sm"
                    variant="ghost"
                    onClick={() => void update(() => decide(treaty.id, 'declined'))}
                  >
                    {uiText('Decline')}
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {showPrecedents && precedents.length > 0 && (
        <div className="flex flex-col gap-1">
          {title(uiText('Precedents (deny-only)'), precedents.length)}
          {precedents.map((rule) => (
            <div
              key={rule.id}
              className="flex items-center justify-between gap-2 rounded-md border border-border/70 px-2.5 py-1.5 text-xs"
            >
              <span className="min-w-0 flex-1 break-words">
                [{rule.category}] {rule.rationale}
              </span>
              <Button
                type="button"
                disabled={busy}
                size="sm"
                variant="ghost"
                onClick={() => void update(() => revoke(rule.id))}
              >
                {uiText('Revoke')}
              </Button>
            </div>
          ))}
        </div>
      )}
    </>
  )
}
