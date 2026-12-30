import { useEffect, useEffectEvent, useMemo, useReducer, useRef, useState } from 'react'
import { Check, Inbox, Sunrise } from 'lucide-react'
import { randomUUID, responses } from '@dovo/protocol'
import { questionAnswerPayload, useStudioHost, useWorkspace } from '@dovo/studio-core'
import { resolveDecision } from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, EmptyState, Kbd, PageHeader, cn } from '@dovo/studio-ui'
import { taskSources } from '../list/task-collection'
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
  const entries = useMemo(() => deckEntries(deckSources), [deckSources])
  const [state, dispatch] = useReducer(deckReducer, emptyDeck)
  /** Unsent answers stay with their question while the deck moves or a computer reconnects. */
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [briefOpen, setBriefOpen] = useState(false)
  const answerField = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)

  const listed = JSON.stringify(entries.map((entry) => entry.key))
  useEffect(() => dispatch({ type: 'listed', keys: JSON.parse(listed) as string[] }), [listed])
  const shownAt = useRef(0)
  useEffect(() => {
    shownAt.current = Date.now()
  }, [state.activeKey])

  const byKey = new Map(entries.map((entry) => [entry.key, entry]))
  const queue = state.order.flatMap((key) => byKey.get(key) ?? [])
  const active = state.activeKey ? byKey.get(state.activeKey) : undefined

  const send = async (entry: DeckEntry, decision: DeckDecision, note?: string) => {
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
