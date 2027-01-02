import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import {
  approvalActions,
  approvalSummary,
  approvalVisibleText,
  formatApprovalCountdown,
  isDirector,
  responses,
  type Approval,
  type DirectorCrewRefInput,
} from '@dovo/protocol'
import { useStudioHost, type Task } from '@dovo/studio-core'
import {
  collectDirectorRequests,
  deckPosition,
  directorIsAnswering,
  directorRequestBlock,
  type DirectorRequest,
} from '@dovo/studio-core/directors'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'
import { approvalShortcutKeys, useApprovalShortcuts } from '@dovo/studio-ui/human-input-shortcuts'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Lock,
  MessageCircleQuestion,
  RotateCcw,
  Shield,
  WifiOff,
} from 'lucide-react'
import { useNow } from '../bots/use-now'
import { openCaptainThread, wakeCaptain } from '../captains/captain-actions'
import { ApprovalButtons, ApprovalDetails } from '../chat/actions/approval-details'
import { QuestionCard } from '../chat/thread/question-card'
import { SecureInputCard } from '../chat/thread/task-secure-inputs'
import type { TaskSource } from '../list/task-collection'
import { taskActionClient, useTaskActionStore } from '../list/task-row-actions'
import { useAskedDirector } from './ask-director'
import { useRequestDeck } from './request-deck'
import { useRequestFocus } from './request-focus'
import { ownerSource, useDirectorCrew } from './use-director-crew'

const errorText = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

/**
 * What the Director's threads need from the user, one request at a time above the composer. Every
 * form stays mounted, so moving between pages or folding the deck keeps what the user typed.
 */
export function DirectorRequests({ task, requestId }: { task: Task; requestId?: string }) {
  useAskedDirector(task.id)
  return isDirector(task) ? <RequestDeck key={task.id} task={task} requestId={requestId} /> : null
}

function RequestDeck({ task, requestId }: { task: Task; requestId?: string }) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const section = useRef<HTMLElement>(null)
  const { input, sources, connected, activeRuntimeId, active } = useDirectorCrew(task)
  const live = useMemo(
    () => collectDirectorRequests({ ...input, localOnline: connected }),
    [input, connected],
  )
  const facts = useMemo(
    () => ({
      online: (owner: DirectorCrewRefInput) => ownerSource(sources, owner)?.online ?? false,
      stopped: ({ runtimeId, threadId }: DirectorCrewRefInput) => {
        const status = ownerSource(sources, { runtimeId })?.workspace.tasks.find(
          (item) => item.id === threadId,
        )?.status
        return status === 'failed' || status === 'cancelled'
      },
    }),
    [sources],
  )
  const { requests, deck, taken, dispatch, take, settle } = useRequestDeck(
    `${input.localRuntimeId}:${task.id}`,
    live,
    facts,
  )
  const picked = requests.find((request) => request.key === deck.picked)
  const { page, total } = deckPosition(deck)

  const focusComposer = () =>
    window.dispatchEvent(new CustomEvent('dovo:focus-composer', { detail: task.id }))
  const focusPicked = () =>
    requestAnimationFrame(() => {
      const card = section.current?.querySelector<HTMLElement>('[data-picked="true"]')
      card?.scrollIntoView({ block: 'nearest' })
      // An approval takes focus as a whole, so Enter cannot press a button the user did not pick.
      const target =
        card?.querySelector<HTMLElement>('[data-approval-id]') ??
        card?.querySelector<HTMLElement>('[data-question-id] :is(button, input, textarea)')
      ;(target ?? card)?.focus({ preventScroll: true })
    })
  const show = (request: DirectorRequest | undefined) => {
    if (!request) return
    dispatch({ type: 'pick', key: request.key })
    focusPicked()
  }
  const step = (by: 1 | -1) => {
    dispatch({ type: 'step', by })
    // The button turns itself off at either end, which would drop the keyboard focus.
    if (page + by <= 1 || page + by >= total) focusPicked()
  }
  useRequestFocus(task.id, (thread) =>
    show(
      requests.find(
        (request) => request.runtimeId === thread.runtimeId && request.threadId === thread.threadId,
      ),
    ),
  )

  // A notification can link to one request. Follow each link once, when that request arrives.
  const followed = useRef('')
  useEffect(() => {
    if (!requestId || followed.current === requestId) return
    const linked = requests.find((request) => request.requestId === requestId)
    if (!linked) return
    followed.current = requestId
    show(linked)
  })

  // Answering removes the focused card. Keep the keyboard on the next one, or in the composer.
  const answeredKey = useRef<string | null>(null)
  useEffect(() => {
    if (!answeredKey.current || answeredKey.current === deck.picked) return
    answeredKey.current = null
    if (document.activeElement !== document.body) return
    if (requests.length) focusPicked()
    else focusComposer()
  }, [deck.picked, requests.length])

  if (!picked) return null
  const settled = (request: DirectorRequest) => {
    answeredKey.current = request.key
    settle(request)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    if (event.target instanceof Element && event.target.closest('[role="listbox"], [role="menu"]'))
      return
    event.preventDefault()
    event.stopPropagation()
    focusComposer()
  }
  return (
    <section
      ref={section}
      aria-label={uiText('Requests from crew')}
      data-director-requests=""
      data-folded={deck.folded ? 'true' : 'false'}
      className="mx-auto w-full max-w-[var(--chat-max)] shrink-0 px-5 pb-2 text-xs"
      onKeyDown={onKeyDown}
    >
      <div className="overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-card shadow-elevation-1">
        <header className="flex min-w-0 items-center gap-2 px-3 py-1.5">
          <RequestIcon request={picked} />
          <button
            type="button"
            className="min-w-0 flex-1 truncate text-left text-muted-foreground hover:text-foreground"
            onClick={() => openCaptainThread(host, { ...picked, title: picked.threadTitle })}
          >
            <span className="font-medium text-foreground">{picked.threadTitle}</span>
            {' · '}
            {picked.computerName}
          </button>
          {total > 1 && (
            <div className="flex shrink-0 items-center gap-0.5">
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-6"
                aria-label={uiText('Previous request')}
                disabled={page <= 1}
                onClick={() => step(-1)}
              >
                <ChevronLeft className="size-3.5" aria-hidden="true" />
              </Button>
              <span role="status" className="tabular-nums text-muted-foreground">
                {uiText('{value0} of {value1}', { value0: page, value1: total })}
              </span>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-6"
                aria-label={uiText('Next request')}
                disabled={page >= total}
                onClick={() => step(1)}
              >
                <ChevronRight className="size-3.5" aria-hidden="true" />
              </Button>
            </div>
          )}
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-6 shrink-0"
            aria-expanded={!deck.folded}
            aria-label={
              deck.folded ? uiText('Expand crew requests') : uiText('Collapse crew requests')
            }
            onClick={() => dispatch({ type: 'fold', folded: !deck.folded })}
          >
            {deck.folded ? (
              <ChevronUp className="size-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="size-3.5" aria-hidden="true" />
            )}
          </Button>
        </header>
        <div hidden={deck.folded} className="border-t border-border-hairline">
          {requests.map((request) => {
            const shown = request.key === deck.picked
            return (
              <div
                key={request.key}
                hidden={!shown}
                data-picked={shown}
                data-director-request={request.requestId}
                // "Next waiting" focuses the first match, so a hidden page must not match.
                data-request-kind={
                  shown ? (request.kind === 'approval' ? 'approval' : 'input') : undefined
                }
                data-request-id={shown ? request.requestId : undefined}
                tabIndex={-1}
                className="max-h-[min(52cqh,30rem)] overflow-y-auto overscroll-contain"
              >
                <OfflineNotice request={request} />
                <RequestBody
                  task={task}
                  request={request}
                  shown={shown}
                  source={ownerSource(sources, request)}
                  director={active}
                  activeRuntimeId={activeRuntimeId}
                  taken={taken.has(request.key)}
                  onTake={() => {
                    take(request)
                    focusPicked()
                  }}
                  onSettled={() => settled(request)}
                />
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}

function RequestIcon({ request }: { request: DirectorRequest }) {
  const className = 'size-3.5 shrink-0 text-status-warning'
  const kind =
    request.kind === 'elsewhere' || request.kind === 'expired' ? request.requested : request.kind
  if (request.kind === 'expired') return <RotateCcw className={className} aria-hidden="true" />
  if (kind === 'approval') return <Shield className={className} aria-hidden="true" />
  if (kind === 'secure-input') return <Lock className={className} aria-hidden="true" />
  return <MessageCircleQuestion className={className} aria-hidden="true" />
}

function OfflineNotice({ request }: { request: DirectorRequest }) {
  const uiText = useInterfaceText()
  const reason = directorRequestBlock(request, uiText)
  return reason ? (
    <p
      role="status"
      className="flex items-center gap-1.5 px-3 pt-2.5 font-medium text-status-warning"
    >
      <WifiOff className="size-3.5 shrink-0" aria-hidden="true" />
      {reason}
    </p>
  ) : null
}

type RequestBodyProps = {
  task: Task
  request: DirectorRequest
  shown: boolean
  /** The computer that owns the request. */
  source: TaskSource | undefined
  /** The computer that runs the Director. */
  director: TaskSource | undefined
  activeRuntimeId: string | null
  taken: boolean
  onTake: () => void
  onSettled: () => void
}

function RequestBody({
  task,
  request,
  shown,
  source,
  director,
  activeRuntimeId,
  taken,
  onTake,
  onSettled,
}: RequestBodyProps) {
  const store = useTaskActionStore()
  const online = request.online && source?.online === true
  switch (request.kind) {
    case 'approval':
      return source ? (
        <ApprovalRequest
          approval={request.approval}
          shown={shown}
          online={online}
          onDecision={async (decision) => {
            const client = taskActionClient(store, source)
            await client.request(
              '/api/approvals',
              { id: request.requestId, allow: decision !== 'deny', decision },
              responses.ok,
            )
            onSettled()
            await client.refresh().catch(() => undefined)
          }}
        />
      ) : (
        <ElsewhereRequest request={request} />
      )
    case 'question': {
      const remote = source && source.runtimeId !== activeRuntimeId
      if (!source || (remote && !source.connection)) return <ElsewhereRequest request={request} />
      const client = taskActionClient(store, source)
      return (
        <QuestionRequest request={request} taken={taken} onTake={onTake}>
          <QuestionCard
            pending={request.question}
            embedded
            owner={
              remote && source.connection
                ? { connection: source.connection, request: client.request, connected: online }
                : undefined
            }
            onSettled={() => {
              onSettled()
              void client.refresh().catch(() => undefined)
            }}
          />
        </QuestionRequest>
      )
    }
    case 'secure-input':
      // The value is sealed for its owner and sent there. It never passes the Director's computer.
      return source?.connection ? (
        <div className="p-3">
          <SecureInputCard
            key={`${request.requestId}:${request.secureInput.publicKey}`}
            input={request.secureInput}
            connection={source.connection}
            connected={online}
            embedded
          />
        </div>
      ) : (
        <ElsewhereRequest request={request} />
      )
    case 'elsewhere':
      return <ElsewhereRequest request={request} />
    case 'expired':
      return (
        <ExpiredRequest task={task} request={request} director={director} onSettled={onSettled} />
      )
  }
}

function ApprovalRequest({
  approval,
  shown,
  online,
  onDecision,
}: {
  approval: Approval
  shown: boolean
  online: boolean
  onDecision: (decision: ReturnType<typeof approvalActions>[number]['decision']) => Promise<void>
}) {
  const uiText = useInterfaceText()
  const root = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const actions = approvalActions(approval)
  const summary = approvalSummary(approval)
  const decide = async (decision: (typeof actions)[number]['decision']) => {
    if (busy || !online) return
    setBusy(true)
    setError('')
    try {
      await onDecision(decision)
    } catch (cause) {
      setError(errorText(cause))
      setBusy(false)
    }
  }
  useApprovalShortcuts({
    root,
    disabled: !online || busy,
    onAnswer: (_id, allow) => {
      // Y and Enter mean "Allow once". A request without that choice ignores them.
      const decision = allow ? 'approve' : 'deny'
      if (actions.some((action) => action.decision === decision)) return decide(decision)
    },
  })
  return (
    <div ref={root}>
      <div
        data-studio-human-only
        data-approval-id={shown ? approval.id : undefined}
        tabIndex={0}
        aria-label={uiText(summary.heading)}
        aria-keyshortcuts={approvalShortcutKeys(actions)}
        aria-busy={busy}
        className="group/approval focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <div className="px-3 pt-2.5">
          <p className="break-words text-sm font-semibold">
            {approvalVisibleText(uiText(summary.heading))}
          </p>
          <p className="break-words text-muted-foreground">
            {uiText('Permission request')}
            {'host' in summary && ` · ${approvalVisibleText(summary.host)}`}
            {approval.expiresAt && <ApprovalCountdown approval={approval} />}
          </p>
        </div>
        <ApprovalDetails detail={approval.detail} embedded />
        <div className="space-y-2 border-t border-border-hairline bg-surface-inset/50 px-3 py-2.5">
          {error && (
            <p role="alert" className="break-words text-destructive">
              {error}
            </p>
          )}
          <ApprovalButtons
            actions={actions}
            disabled={busy || !online}
            onDecision={(decision) => void decide(decision)}
          />
        </div>
      </div>
    </div>
  )
}

function ApprovalCountdown({ approval }: { approval: Approval }) {
  const countdown = formatApprovalCountdown(approval, useNow(1000))
  return countdown ? (
    <span className={countdown.urgent ? 'font-medium text-status-warning' : undefined}>
      {' · '}
      {countdown.label}
    </span>
  ) : null
}

/** True until the Director's time to answer ends, or until its computer says it stopped. */
function useDirectorAnswering(request: QuestionRequestItem) {
  const [now, setNow] = useState(() => Date.now())
  const answering = directorIsAnswering(request, now)
  const ends = Date.parse(request.question.graceEndsAt ?? '')
  useEffect(() => {
    if (!answering || !Number.isFinite(ends)) return
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, ends - Date.now()) + 50)
    return () => clearTimeout(timer)
  }, [answering, ends])
  return answering
}

type QuestionRequestItem = Extract<DirectorRequest, { kind: 'question' }>

/** The Director gets a short time to answer first. The user can always take the question over. */
function QuestionRequest({
  request,
  taken,
  onTake,
  children,
}: {
  request: QuestionRequestItem
  taken: boolean
  onTake: () => void
  children: ReactNode
}) {
  const uiText = useInterfaceText()
  const waiting = useDirectorAnswering(request) && !taken
  return (
    <>
      {waiting && (
        <div className="flex flex-wrap items-center gap-2 px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium text-foreground">{request.title}</p>
            <p role="status" className="text-muted-foreground">
              {uiText('Director is answering')}
            </p>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={onTake}>
            {uiText('Answer now')}
          </Button>
        </div>
      )}
      <div hidden={waiting}>{children}</div>
    </>
  )
}

function ElsewhereRequest({ request }: { request: DirectorRequest }) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  return (
    <div className="flex flex-wrap items-center gap-2 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="break-words font-medium text-foreground">{request.title}</p>
        <p className="text-muted-foreground">
          {uiText('Connect {value0} here, or answer this on {value0}.', {
            value0: request.computerName,
          })}
        </p>
      </div>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => openCaptainThread(host, { ...request, title: request.threadTitle })}
      >
        {uiText('Open thread')}
      </Button>
    </div>
  )
}

function ExpiredRequest({
  task,
  request,
  director,
  onSettled,
}: {
  task: Task
  request: Extract<DirectorRequest, { kind: 'expired' }>
  director: TaskSource | undefined
  onSettled: () => void
}) {
  const uiText = useInterfaceText()
  const store = useTaskActionStore()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const askDirector = async () => {
    if (busy || !director) return
    setBusy(true)
    setError('')
    try {
      await wakeCaptain(taskActionClient(store, director), {
        taskId: task.id,
        ref: { runtimeId: request.runtimeId, threadId: request.threadId },
        prompt: `This thread stopped before the user answered its request "${request.title}". Pick the work up again, and ask again if you still need the answer.`,
      })
      onSettled()
    } catch (cause) {
      setError(errorText(cause))
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2 px-3 py-2.5" data-director-request-expired="">
      <p className="break-words font-medium text-foreground">{request.title}</p>
      <p className="text-muted-foreground">
        {uiText('{value0} stopped before you answered.', { value0: request.threadTitle })}
      </p>
      {error && (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          disabled={busy || !director?.online}
          onClick={() => void askDirector()}
        >
          {busy ? uiText('Asking…') : uiText('Ask the Director to pick it up again')}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onSettled}>
          {uiText('Dismiss')}
        </Button>
      </div>
    </div>
  )
}
