import {
  notificationQuestion,
  RuntimeRequestError,
  sortDecisionDeckItems,
  type DecisionDeckItem,
  type DecisionDeckResolution,
  type NotificationQuestion,
  type RuntimeSnapshot,
} from '@dovo/protocol'

export type DeckDecision = DecisionDeckResolution['decision']

export type DeckEntry = {
  /** Unique across computers, because each computer issues its own item IDs. */
  key: string
  runtimeId: string
  runtimeName: string
  online: boolean
  threadTitle?: string
  item: DecisionDeckItem
  decisions: DeckDecision[]
  /** Present when the deck can answer. Other questions need their form in the thread. */
  question?: NotificationQuestion
  /** `deck` returns a receipt. `snapshot` uses the approval and answer calls of older computers. */
  via: 'deck' | 'snapshot'
}

export type DeckSource = {
  runtimeId: string
  runtimeName: string
  online: boolean
  snapshot: RuntimeSnapshot | null | undefined
  /** The computer's own list. Undefined on older computers, or before the first answer. */
  items?: readonly DecisionDeckItem[]
}

const deckDecisions: Record<DecisionDeckItem['kind'], readonly DeckDecision[]> = {
  approval: ['approve', 'deny', 'snooze'],
  question: ['answer', 'deny', 'snooze'],
  bot_takeover: ['takeover', 'deny', 'snooze'],
  captcha: ['takeover', 'deny', 'snooze'],
  merge_conflict: ['snooze'],
  promotion: ['approve', 'deny', 'snooze'],
  budget_pause: ['approve', 'deny', 'snooze'],
  egress_prompt: ['approve', 'deny', 'snooze'],
  lesson_proposal: ['approve', 'deny', 'snooze'],
  operation_approval: ['approve', 'deny', 'snooze'],
}

/** Offer a decision only when both the item kind and the computer accept it. */
const allowedDecisions = (item: DecisionDeckItem) =>
  deckDecisions[item.kind].filter(
    (decision) =>
      !item.actionChoices.length || item.actionChoices.some(({ id }) => id === decision),
  )

function snapshotItems({ runtimeId, runtimeName, snapshot }: DeckSource): DecisionDeckItem[] {
  const shared = { runtimeId, runtimeName, actionChoices: [] }
  return [
    ...(snapshot?.approvals ?? []).map((approval) => ({
      ...shared,
      kind: 'approval' as const,
      id: approval.id,
      taskId: approval.taskId,
      title: approval.title,
      summary: approval.detail,
      urgency: 'high' as const,
      createdAt: approval.createdAt,
    })),
    ...(snapshot?.questions ?? [])
      .filter((question) => question.routing !== 'parent')
      .map((question) => ({
        ...shared,
        kind: 'question' as const,
        id: question.id,
        taskId: question.taskId,
        title: question.prompt.title || question.prompt.questions[0]?.question || '',
        summary: question.prompt.questions.map((entry) => entry.question).join('\n'),
        urgency: 'normal' as const,
        createdAt: question.createdAt,
      })),
  ]
}

function sourceEntries(source: DeckSource): DeckEntry[] {
  const { runtimeId, runtimeName, online, snapshot, items } = source
  const via = items ? 'deck' : 'snapshot'
  return (items ?? snapshotItems(source)).map((item): DeckEntry => {
    const approval = snapshot?.approvals?.find((entry) => entry.id === item.id)
    const prompt = snapshot?.questions?.find((entry) => entry.id === item.id)?.prompt
    const question = prompt && notificationQuestion(prompt)
    const needsThread =
      (item.kind === 'approval' && approval?.scopes?.once === false) ||
      (item.kind === 'question' && !question)
    const decisions = allowedDecisions(item).filter(
      (decision) =>
        !(needsThread && (decision === 'approve' || decision === 'answer')) &&
        // Older computers have no snooze, and skip questions only from the thread.
        (via === 'deck' ||
          (item.kind === 'approval' ? decision !== 'snooze' : decision === 'answer')),
    )
    return {
      key: JSON.stringify([runtimeId, item.id]),
      runtimeId,
      runtimeName,
      online,
      threadTitle: snapshot?.workspace.tasks.find((task) => task.id === item.taskId)?.title,
      item,
      decisions,
      question,
      via,
    }
  })
}

/** Most urgent first across every computer, then oldest first. */
export function deckEntries(sources: readonly DeckSource[]): DeckEntry[] {
  const entries = new Map(
    sources.flatMap(sourceEntries).map((entry) => [entry.key, entry] as const),
  )
  const ranked = sortDecisionDeckItems(
    [...entries.values()].map((entry) => ({ ...entry.item, id: entry.key })),
  )
  return ranked.flatMap(({ id }) => entries.get(id) ?? [])
}

/** One decision keeps its request ID, so sending it again cannot apply it twice. */
export type DeckAttempt = {
  requestId: string
  decision: DeckDecision
  note?: string
  phase: 'sending' | 'unconfirmed'
}

export type DeckReceipt = {
  key: string
  requestId: string
  decision: DeckDecision
  title: string
  runtimeName: string
  threadTitle?: string
  resolvedAt: string
}

export type DeckState = {
  /** Undefined until something is selected, and after another device resolved the open item. */
  activeKey?: string
  /** The known order, used to find the next item after one leaves the deck. */
  order: string[]
  attempts: Record<string, DeckAttempt>
  errors: Record<string, string>
  receipts: DeckReceipt[]
  /** Resolved here and hidden until the computer reports a list without them. */
  settled: string[]
  removedElsewhere: boolean
}

export const emptyDeck: DeckState = {
  order: [],
  attempts: {},
  errors: {},
  receipts: [],
  settled: [],
  removedElsewhere: false,
}

export type DeckEvent =
  | { type: 'listed'; keys: readonly string[] }
  | { type: 'selected'; key: string }
  | { type: 'moved'; step: 1 | -1 }
  | { type: 'decided'; key: string; decision: DeckDecision; note?: string; requestId: string }
  | { type: 'resolved'; receipt: DeckReceipt }
  | { type: 'failed'; key: string; error: string; rejected: boolean }

/** The item that takes the place of `key`, or the last one. */
const following = (order: readonly string[], key: string, left: readonly string[]) =>
  order.slice(order.indexOf(key) + 1).find((entry) => left.includes(entry)) ?? left.at(-1)

const omit = <T>(record: Record<string, T>, key: string) =>
  Object.fromEntries(Object.entries(record).filter(([entry]) => entry !== key))

export function deckReducer(state: DeckState, event: DeckEvent): DeckState {
  switch (event.type) {
    case 'listed': {
      const listed = new Set(event.keys)
      const settled = state.settled.filter((key) => listed.has(key))
      const order = event.keys.filter((key) => !settled.includes(key))
      const { activeKey } = state
      const decidedHere = !!activeKey && !!state.attempts[activeKey]
      const lost = !!activeKey && !order.includes(activeKey)
      const lostElsewhere = lost && !decidedHere
      const next = () => {
        if (!activeKey) return state.order.length || state.removedElsewhere ? undefined : order[0]
        if (!lost) return activeKey
        return decidedHere ? following(state.order, activeKey, order) : undefined
      }
      return {
        ...state,
        order,
        settled,
        // The list can lose an item before its receipt arrives.
        attempts: Object.fromEntries(
          Object.entries(state.attempts).filter(
            ([key, attempt]) => listed.has(key) || attempt.phase === 'sending',
          ),
        ),
        errors: Object.fromEntries(Object.entries(state.errors).filter(([key]) => listed.has(key))),
        activeKey: next(),
        removedElsewhere: order.length > 0 && (lostElsewhere || state.removedElsewhere),
      }
    }
    case 'selected':
      return state.order.includes(event.key)
        ? { ...state, activeKey: event.key, removedElsewhere: false }
        : state
    case 'moved': {
      if (!state.order.length) return state
      const current = state.activeKey ? state.order.indexOf(state.activeKey) : -1
      const next =
        current < 0 ? 0 : Math.max(0, Math.min(state.order.length - 1, current + event.step))
      return { ...state, activeKey: state.order[next], removedElsewhere: false }
    }
    case 'decided': {
      const { key, decision, note, requestId } = event
      const previous = state.attempts[key]
      if (previous?.phase === 'sending' || !state.order.includes(key)) return state
      // The first try may have worked. Only that same decision can be sent again.
      if (previous && previous.decision !== decision) return state
      const attempt: DeckAttempt = previous
        ? { ...previous, phase: 'sending' }
        : { requestId, decision, ...(note ? { note } : {}), phase: 'sending' }
      return {
        ...state,
        attempts: { ...state.attempts, [key]: attempt },
        errors: omit(state.errors, key),
      }
    }
    case 'resolved': {
      const { key } = event.receipt
      const order = state.order.filter((entry) => entry !== key)
      return {
        ...state,
        order,
        activeKey: state.activeKey === key ? following(state.order, key, order) : state.activeKey,
        attempts: omit(state.attempts, key),
        errors: omit(state.errors, key),
        settled: [...state.settled, key],
        receipts: [
          event.receipt,
          ...state.receipts.filter(({ requestId }) => requestId !== event.receipt.requestId),
        ].slice(0, 20),
      }
    }
    case 'failed': {
      const attempt = state.attempts[event.key]
      if (!attempt) return state
      return {
        ...state,
        attempts: event.rejected
          ? omit(state.attempts, event.key)
          : { ...state.attempts, [event.key]: { ...attempt, phase: 'unconfirmed' } },
        errors: { ...state.errors, [event.key]: event.error },
      }
    }
  }
}

/** A client error means nothing changed. A lost connection or server error leaves the result open. */
export const decisionWasRejected = (cause: unknown) =>
  cause instanceof RuntimeRequestError &&
  cause.status !== undefined &&
  cause.status >= 400 &&
  cause.status < 500 &&
  cause.status !== 408

/** Time to notice that a new item took the place of the resolved one. */
export const decisionKeyDelay = 400

export type DeckKeyCommand =
  | { kind: 'move'; step: 1 | -1 }
  | { kind: 'decide'; decision: DeckDecision }
  | { kind: 'focus-answer' }

export function deckKeyCommand(
  event: Pick<KeyboardEvent, 'key' | 'repeat' | 'metaKey' | 'ctrlKey' | 'altKey'>,
  entry: DeckEntry | undefined,
  shownForMs: number,
): DeckKeyCommand | undefined {
  if (event.metaKey || event.ctrlKey || event.altKey) return
  const key = event.key.toLowerCase()
  if (key === 'j') return { kind: 'move', step: 1 }
  if (key === 'k') return { kind: 'move', step: -1 }
  if (!entry?.online || event.repeat || shownForMs < decisionKeyDelay) return
  if (key === 'a') {
    if (entry.decisions.includes('answer')) return { kind: 'focus-answer' }
    const decision = entry.decisions.find((value) => value === 'approve' || value === 'takeover')
    return decision && { kind: 'decide', decision }
  }
  if (key === 'r' && entry.decisions.includes('deny')) return { kind: 'decide', decision: 'deny' }
}
