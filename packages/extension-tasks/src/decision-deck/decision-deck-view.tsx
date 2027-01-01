import { useEffect, useEffectEvent, useMemo, useReducer, useRef, useState } from 'react'
import { Check, HelpCircle, Inbox, Sunrise } from 'lucide-react'
import { randomUUID, responses } from '@dovo/protocol'
import { questionAnswerPayload, useStudioHost, useWorkspace } from '@dovo/studio-core'
import { resolveDecision } from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, ChoicePicker, EmptyState, Kbd, PageHeader, Popover, cn } from '@dovo/studio-ui'
import { taskSources } from '../list/task-collection'
import {
  DECK_UNDO_GRACE_OPTIONS_MS,
  readDeckUndoGraceMs,
  writeDeckUndoGraceMs,
} from '../workspace-surfaces-refinements'
import { DecisionCard, decisionLabels, kindLabels } from './decision-card'
import {
  decisionWasRejected,
  deckEntries,
  deckKeyCommand,
  deckReducer,
  emptyDeck,
  type DeckDecision,
  type DeckEntry,
  type DeckReceipt,
} from './deck-model'
import { MorningBriefDrawer } from './morning-brief'
import { useFleetClients, useFleetDecks } from './use-decision-decks'

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || !!target.closest('input,textarea,select,[role=textbox]'))

const ANSWERS_STORAGE_KEY = 'dovo.decision-deck.answers.v1'

function readStoredAnswers(): Record<string, string> {
  try {
    const raw = localStorage.getItem(ANSWERS_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const result: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string' && value.length > 0) result[key] = value
    }
    return result
  } catch {
    return {}
  }
}

function writeStoredAnswers(answers: Record<string, string>) {
  try {
    const entries = Object.entries(answers).filter(([, value]) => value.length > 0)
    if (!entries.length) localStorage.removeItem(ANSWERS_STORAGE_KEY)
    else localStorage.setItem(ANSWERS_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)))
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

type PendingUndo = {
  entry: DeckEntry
  decision: DeckDecision
  note?: string
}

export default function DecisionDeckView() {
  const uiText = useInterfaceText()
  const store = useWorkspace()
  const host = useStudioHost()
  const { workspace, snapshot, activeRuntimeId, connected, runtimes, connection } = store
  const sources = useMemo(
    () => taskSources({ workspace, snapshot, activeRuntimeId, connected, runtimes, connection }),
    [workspace, snapshot, activeRuntimeId, connected, runtimes, connection],
  )
  const clients = useFleetClients(sources)
  const { deckSources, notices, reload } = useFleetDecks(sources, clients)
  const allEntries = useMemo(() => deckEntries(deckSources), [deckSources])
  const [kindFilter, setKindFilter] = useState<string>('all')
  const [computerFilter, setComputerFilter] = useState<string>('all')
  const [pendingUndo, setPendingUndo] = useState<PendingUndo | null>(null)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const getStorage = () => {
    try {
      return typeof localStorage !== 'undefined' ? localStorage : undefined
    } catch {
      return undefined
    }
  }
  const [undoGraceMs, setUndoGraceMsState] = useState<number>(() =>
    readDeckUndoGraceMs(getStorage()),
  )
  const setUndoGraceMs = (ms: number) => {
    setUndoGraceMsState(ms)
    writeDeckUndoGraceMs(getStorage(), ms)
  }
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const entries = useMemo(
    () =>
      allEntries.filter(
        (entry) =>
          (kindFilter === 'all' || entry.item.kind === kindFilter) &&
          (computerFilter === 'all' || entry.runtimeId === computerFilter) &&
          entry.key !== pendingUndo?.entry.key,
      ),
    [allEntries, kindFilter, computerFilter, pendingUndo],
  )
  const availableKinds = useMemo(
    () => [...new Set(allEntries.map((entry) => entry.item.kind))],
    [allEntries],
  )
  const availableComputers = useMemo(() => {
    const map = new Map<string, string>()
    for (const entry of allEntries) map.set(entry.runtimeId, entry.runtimeName)
    return [...map.entries()]
  }, [allEntries])

  const [state, dispatch] = useReducer(deckReducer, emptyDeck)
  /** Unsent answers persist locally so drafts survive reloads and reconnects. */
  const [answers, setAnswers] = useState<Record<string, string>>(() => readStoredAnswers())
  const [briefOpen, setBriefOpen] = useState(false)
  const answerField = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    writeStoredAnswers(answers)
  }, [answers])

  const listed = JSON.stringify(entries.map((entry) => entry.key))
  useEffect(() => dispatch({ type: 'listed', keys: JSON.parse(listed) as string[] }), [listed])
  const shownAt = useRef(0)
  useEffect(() => {
    shownAt.current = Date.now()
  }, [state.activeKey])

  const byKey = new Map(entries.map((entry) => [entry.key, entry]))
  const queue = state.order.flatMap((key) => byKey.get(key) ?? [])
  const active = state.activeKey ? byKey.get(state.activeKey) : undefined

  const sendNow = async (entry: DeckEntry, decision: DeckDecision, note?: string) => {
    const previous = state.attempts[entry.key]
    if (previous?.phase === 'sending' || (previous && previous.decision !== decision)) return
    const requestId = previous?.requestId ?? randomUUID()
    const text = previous ? previous.note : note
    dispatch({ type: 'decided', key: entry.key, decision, note: text, requestId })
    const client = clients.get(entry.runtimeId)
    try {
      if (!client) throw new Error('This computer is no longer connected.')
      const resolvedAt = await apply(client, entry, { decision, note: text, requestId })
      dispatch({
        type: 'resolved',
        receipt: {
          key: entry.key,
          requestId,
          decision,
          title: entry.item.title,
          runtimeName: entry.runtimeName,
          threadTitle: entry.threadTitle,
          resolvedAt,
        },
      })
      setAnswers(({ [entry.key]: _sent, ...rest }) => rest)
      reload()
      // The decision is saved. The connection banner reports a failed refresh.
      void client.refresh().catch(() => undefined)
      if (decision === 'takeover') void openThread(entry)
    } catch (cause) {
      dispatch({
        type: 'failed',
        key: entry.key,
        error: cause instanceof Error ? cause.message : String(cause),
        rejected: decisionWasRejected(cause),
      })
    }
  }

  const sendNowRef = useRef(sendNow)
  sendNowRef.current = sendNow
  const pendingUndoRef = useRef<PendingUndo | null>(null)
  pendingUndoRef.current = pendingUndo

  const flushPendingUndo = () => {
    const current = pendingUndoRef.current
    if (!current) return
    if (undoTimerRef.current !== null) {
      clearTimeout(undoTimerRef.current)
      undoTimerRef.current = null
    }
    pendingUndoRef.current = null
    setPendingUndo(null)
    void sendNowRef.current(current.entry, current.decision, current.note)
  }

  const cancelPendingUndo = () => {
    const current = pendingUndoRef.current
    if (!current) return
    if (undoTimerRef.current !== null) {
      clearTimeout(undoTimerRef.current)
      undoTimerRef.current = null
    }
    pendingUndoRef.current = null
    setPendingUndo(null)
    dispatch({ type: 'selected', key: current.entry.key })
  }

  useEffect(() => {
    return () => {
      const current = pendingUndoRef.current
      if (!current) return
      if (undoTimerRef.current !== null) {
        clearTimeout(undoTimerRef.current)
        undoTimerRef.current = null
      }
      void sendNowRef.current(current.entry, current.decision, current.note)
    }
  }, [])

  const send = async (entry: DeckEntry, decision: DeckDecision, note?: string) => {
    if (decision === 'snooze' || decision === 'deny') {
      flushPendingUndo()
      const queued: PendingUndo = { entry, decision, note }
      pendingUndoRef.current = queued
      setPendingUndo(queued)
      undoTimerRef.current = setTimeout(() => {
        undoTimerRef.current = null
        const current = pendingUndoRef.current
        if (!current || current.entry.key !== entry.key) return
        pendingUndoRef.current = null
        setPendingUndo(null)
        void sendNowRef.current(current.entry, current.decision, current.note)
      }, undoGraceMs)
      return
    }
    await sendNow(entry, decision, note)
  }

  const openThread = async (entry: DeckEntry) => {
    const { taskId, botId } = entry.item
    if (!taskId && !botId) return
    if (entry.runtimeId !== (activeRuntimeId ?? 'local')) await store.switchRuntime(entry.runtimeId)
    host.navigate(
      botId ? { viewId: 'bots', entityId: botId } : { viewId: 'tasks', entityId: taskId },
    )
  }

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || typing(event.target)) return
    if (document.querySelector('[role=dialog][data-open],[role=alertdialog][data-open]')) return
    if (event.key === '?') {
      event.preventDefault()
      setShortcutsOpen((prev) => !prev)
      return
    }
    const command = deckKeyCommand(event, active, Date.now() - shownAt.current)
    if (!command) return
    event.preventDefault()
    if (command.kind === 'move') dispatch({ type: 'moved', step: command.step })
    else if (command.kind === 'focus-answer')
      (answerField.current ?? list.current?.querySelector<HTMLElement>('[data-answer]'))?.focus()
    else if (active) void send(active, command.decision)
  })
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  return (
    <section
      aria-label={uiText('Decision deck')}
      className="studio-page-pane studio-page-surface flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <PageHeader title={uiText('Needs you')}>
        <ChoicePicker
          aria-label={uiText('Undo grace delay')}
          className="h-7 w-auto text-xs"
          value={String(undoGraceMs)}
          onValueChange={(value) => {
            const parsed = Number(value)
            if (Number.isFinite(parsed)) setUndoGraceMs(parsed)
          }}
        >
          {DECK_UNDO_GRACE_OPTIONS_MS.map((ms) => (
            <option key={ms} value={String(ms)}>
              Undo {ms / 1000}s
            </option>
          ))}
        </ChoicePicker>
        <Popover.Root open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
          <Popover.Trigger asChild>
            <Button
              size="sm"
              variant="ghost"
              aria-label={uiText('Keyboard shortcuts')}
              title={uiText('Keyboard shortcuts (?)')}
            >
              <HelpCircle aria-hidden="true" className="size-3.5" />
            </Button>
          </Popover.Trigger>
          <Popover.Content
            align="end"
            sideOffset={6}
            className="studio-menu-surface z-50 w-64 rounded-[var(--radius-overlay)] border border-border-hairline p-3 text-xs"
          >
            <p className="mb-2 font-medium text-foreground">{uiText('Decision Deck shortcuts')}</p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-muted-foreground">
              <dt>
                <Kbd>J</Kbd>
              </dt>
              <dd>{uiText('Next decision')}</dd>
              <dt>
                <Kbd>K</Kbd>
              </dt>
              <dd>{uiText('Previous decision')}</dd>
              <dt>
                <Kbd>A</Kbd>
              </dt>
              <dd>{uiText('Approve or focus answer')}</dd>
              <dt>
                <Kbd>R</Kbd>
              </dt>
              <dd>{uiText('Reject (with undo grace)')}</dd>
              <dt>
                <Kbd>S</Kbd>
              </dt>
              <dd>{uiText('Snooze for 1 hour')}</dd>
              <dt>
                <Kbd>?</Kbd>
              </dt>
              <dd>{uiText('Toggle this shortcuts guide')}</dd>
            </dl>
          </Popover.Content>
        </Popover.Root>
        <Button size="sm" variant="ghost" onClick={() => setBriefOpen(true)}>
          <Sunrise aria-hidden="true" className="size-3.5" />
          {uiText('Morning brief')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => host.navigate({ viewId: 'activity-inbox' })}
        >
          <Inbox aria-hidden="true" className="size-3.5" />
          {uiText('Inbox')}
        </Button>
      </PageHeader>
      <div ref={list} className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-3 md:px-6">
        <div className="mx-auto grid w-full max-w-3xl gap-4">
          {pendingUndo && (
            <div
              role="status"
              aria-live="polite"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/60 px-3 py-2 text-xs"
            >
              <span className="min-w-0 flex-1 truncate">
                {pendingUndo.decision === 'snooze'
                  ? `Snoozing "${pendingUndo.entry.item.title}" in ${undoGraceMs / 1000}s.`
                  : `Skipping "${pendingUndo.entry.item.title}" in ${undoGraceMs / 1000}s.`}
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  onClick={cancelPendingUndo}
                >
                  {uiText('Undo')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={flushPendingUndo}
                >
                  {uiText('Apply now')}
                </Button>
              </div>
            </div>
          )}
          {(availableKinds.length > 1 ||
            availableComputers.length > 1 ||
            kindFilter !== 'all' ||
            computerFilter !== 'all') && (
            <div
              role="group"
              aria-label={uiText('Filter decisions')}
              className="flex flex-wrap items-center gap-1.5 text-xs"
            >
              {(availableKinds.length > 1 || kindFilter !== 'all') && (
                <>
                  <button
                    type="button"
                    aria-pressed={kindFilter === 'all'}
                    onClick={() => setKindFilter('all')}
                    className={cn(
                      'rounded-full border px-2.5 py-0.5 text-micro transition-colors',
                      kindFilter === 'all'
                        ? 'border-primary/50 bg-primary/10 font-medium text-foreground'
                        : 'border-border text-muted-foreground hover:bg-control-hover hover:text-foreground',
                    )}
                  >
                    {uiText('All kinds')}
                  </button>
                  {availableKinds.map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      aria-pressed={kindFilter === kind}
                      onClick={() => setKindFilter(kindFilter === kind ? 'all' : kind)}
                      className={cn(
                        'rounded-full border px-2.5 py-0.5 text-micro transition-colors',
                        kindFilter === kind
                          ? 'border-primary/50 bg-primary/10 font-medium text-foreground'
                          : 'border-border text-muted-foreground hover:bg-control-hover hover:text-foreground',
                      )}
                    >
                      {uiText(kindLabels[kind])}
                    </button>
                  ))}
                </>
              )}
              {(availableComputers.length > 1 || computerFilter !== 'all') && (
                <>
                  <span aria-hidden="true" className="mx-1 text-border">
                    |
                  </span>
                  <button
                    type="button"
                    aria-pressed={computerFilter === 'all'}
                    onClick={() => setComputerFilter('all')}
                    className={cn(
                      'rounded-full border px-2.5 py-0.5 text-micro transition-colors',
                      computerFilter === 'all'
                        ? 'border-primary/50 bg-primary/10 font-medium text-foreground'
                        : 'border-border text-muted-foreground hover:bg-control-hover hover:text-foreground',
                    )}
                  >
                    {uiText('All computers')}
                  </button>
                  {availableComputers.map(([runtimeId, runtimeName]) => (
                    <button
                      key={runtimeId}
                      type="button"
                      aria-pressed={computerFilter === runtimeId}
                      onClick={() =>
                        setComputerFilter(computerFilter === runtimeId ? 'all' : runtimeId)
                      }
                      className={cn(
                        'rounded-full border px-2.5 py-0.5 text-micro transition-colors',
                        computerFilter === runtimeId
                          ? 'border-primary/50 bg-primary/10 font-medium text-foreground'
                          : 'border-border text-muted-foreground hover:bg-control-hover hover:text-foreground',
                      )}
                    >
                      {runtimeName}
                    </button>
                  ))}
                </>
              )}
            </div>
          )}
          {notices.map((notice) => (
            <p key={notice.runtimeId} role="status" className="text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{notice.name}</span> · {notice.text}
            </p>
          ))}
          {active ? (
            <DecisionCard
              key={active.key}
              entry={active}
              attempt={state.attempts[active.key]}
              error={state.errors[active.key]}
              answer={answers[active.key] ?? ''}
              answerField={answerField}
              onAnswerChange={(value) =>
                setAnswers((previous) => ({ ...previous, [active.key]: value }))
              }
              onDecide={(decision, note) => void send(active, decision, note)}
              onOpenThread={
                active.item.taskId || active.item.botId ? () => void openThread(active) : undefined
              }
            />
          ) : queue.length > 0 ? (
            <p role="status" className="text-xs text-muted-foreground">
              {state.removedElsewhere
                ? uiText('Another device resolved this item. Press J to continue.')
                : uiText('Press J to open the first item.')}
            </p>
          ) : allEntries.length > 0 && (kindFilter !== 'all' || computerFilter !== 'all') ? (
            <EmptyState
              icon={<Check aria-hidden="true" />}
              title={uiText('No matching decisions')}
              description={uiText(
                'Clear the active kind or computer filters to see the rest of the queue.',
              )}
              action={
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setKindFilter('all')
                    setComputerFilter('all')
                  }}
                >
                  {uiText('Clear filters')}
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={<Check aria-hidden="true" />}
              title={uiText('Nothing needs you')}
              description={uiText(
                'Approvals, questions and Bot requests from every computer appear here.',
              )}
            />
          )}
          {queue.length > 0 && (
            <>
              <DeckKeys />
              <ol aria-label={uiText('Decision queue')} className="grid gap-px">
                {queue.map((entry) => (
                  <li key={entry.key}>
                    <button
                      type="button"
                      aria-current={entry.key === state.activeKey || undefined}
                      onClick={() => dispatch({ type: 'selected', key: entry.key })}
                      className={cn(
                        'flex h-8 w-full items-center gap-2 px-3 text-left text-xs focus-visible:outline-2 focus-visible:outline-ring',
                        entry.key === state.activeKey
                          ? 'studio-nav-selected'
                          : 'rounded-[var(--radius-control)] hover:bg-control-hover',
                      )}
                    >
                      <span
                        className={cn(
                          'w-20 shrink-0 truncate',
                          entry.item.urgency === 'critical'
                            ? 'text-status-danger'
                            : 'text-muted-foreground',
                        )}
                      >
                        {uiText(kindLabels[entry.item.kind])}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-medium">
                        {entry.item.title}
                      </span>
                      <span className="shrink-0 text-muted-foreground">{entry.runtimeName}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </>
          )}
          <DeckReceipts receipts={state.receipts} />
        </div>
      </div>
      {briefOpen && (
        <MorningBriefDrawer
          sources={sources}
          clients={clients}
          onClose={() => setBriefOpen(false)}
        />
      )}
    </section>
  )
}

async function apply(
  client: Parameters<typeof resolveDecision>[0],
  entry: DeckEntry,
  { decision, note, requestId }: { decision: DeckDecision; note?: string; requestId: string },
) {
  const itemId = entry.item.id
  if (entry.via === 'deck') {
    const result = await resolveDecision(client, {
      itemId,
      requestId,
      decision,
      ...(note ? { note } : {}),
    })
    if (result.status === 'unavailable') throw new Error(result.message)
    return result.data.resolution.resolvedAt
  }
  if (decision === 'answer') {
    const payload = questionAnswerPayload(
      { requestId: itemId, question: entry.question },
      note ?? '',
    )
    if (!payload) throw new Error('This question is no longer available.')
    await client.request('/api/tasks/answer', payload, responses.ok)
  } else {
    await client.request(
      '/api/approvals',
      { id: itemId, allow: decision === 'approve', decision },
      responses.ok,
    )
  }
  return new Date().toISOString()
}

function DeckKeys() {
  const uiText = useInterfaceText()
  const keys = [
    ['J', uiText('Next')],
    ['K', uiText('Previous')],
    ['A', uiText('Approve or answer')],
    ['R', uiText('Reject')],
  ]
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1 text-micro text-muted-foreground">
      {keys.map(([key, label]) => (
        <span key={key} className="inline-flex items-center gap-1">
          <Kbd>{key}</Kbd> {label}
        </span>
      ))}
    </p>
  )
}

function DeckReceipts({ receipts }: { receipts: readonly DeckReceipt[] }) {
  const uiText = useInterfaceText()
  if (!receipts.length) return null
  return (
    <section aria-label={uiText('Decided just now')} className="grid gap-1">
      <h2 className="text-xs font-medium text-muted-foreground">{uiText('Decided just now')}</h2>
      <ul className="grid gap-1 text-xs">
        {receipts.map((receipt) => (
          <li key={receipt.requestId} className="flex flex-wrap items-baseline gap-x-2 px-3 py-1">
            <span className="font-medium">{uiText(decisionLabels[receipt.decision].done)}</span>
            <span className="min-w-0 flex-1 truncate">
              {[receipt.title, receipt.threadTitle].filter(Boolean).join(' · ')}
            </span>
            <span className="text-muted-foreground">
              {receipt.runtimeName} · {new Date(receipt.resolvedAt).toLocaleTimeString()}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
