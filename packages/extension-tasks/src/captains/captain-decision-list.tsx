import { useState } from 'react'
import {
  approvalRequestText,
  notificationQuestion,
  questionRequestText,
  responses,
  type CaptainCrewDecision,
} from '@dovo/protocol'
import { questionAnswerPayload } from '@dovo/studio-core/needs-you'
import { useStudioHost } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Input } from '@dovo/studio-ui'
import { Eye, Lock, MessageCircleQuestion, Shield, Users } from 'lucide-react'
import type { TaskSource } from '../list/task-collection'
import { taskActionClient, useTaskActionStore } from '../list/task-row-actions'
import { SecureInputCard } from '../chat/thread/task-secure-inputs'
import { openCaptainThread } from './captain-actions'

function findOwnerSource(
  sources: readonly TaskSource[],
  decision: CaptainCrewDecision,
): TaskSource | undefined {
  return sources.find(
    (source) =>
      (decision.profileId && source.runtimeId === decision.profileId) ||
      source.snapshot?.runtimeId === decision.runtimeId ||
      source.runtimeId === decision.runtimeId,
  )
}

/** Inline Crew and Watching decision cards routed directly to each owning computer. */
export function CaptainDecisionList({
  decisions,
  sources,
  embedded = false,
}: {
  decisions: readonly CaptainCrewDecision[]
  sources: readonly TaskSource[]
  embedded?: boolean
}) {
  const uiText = useInterfaceText()
  if (!decisions.length) return null
  return (
    <section
      aria-label={uiText('Crew decisions')}
      data-captain-decisions=""
      className={embedded ? 'space-y-2' : 'space-y-2 px-4 pb-3'}
    >
      {!embedded && (
        <div className="flex items-center justify-between gap-2 text-xs">
          <h4 className="font-medium text-foreground">
            {uiText('Needs you')} · {decisions.length}
          </h4>
        </div>
      )}
      <ul className="space-y-2">
        {decisions.map((decision) => (
          <CaptainDecisionCard
            key={decision.key}
            decision={decision}
            source={findOwnerSource(sources, decision)}
          />
        ))}
      </ul>
    </section>
  )
}

function CaptainDecisionCard({
  decision,
  source,
}: {
  decision: CaptainCrewDecision
  source: TaskSource | undefined
}) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const store = useTaskActionStore()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [answer, setAnswer] = useState('')

  const openThread = () =>
    openCaptainThread(host, {
      runtimeId: decision.runtimeId,
      profileId: decision.profileId ?? source?.runtimeId ?? undefined,
      threadId: decision.threadId,
      title: decision.threadTitle,
      local: decision.local,
    })

  const sendToOwner = async (path: string, input: unknown) => {
    if (busy) return
    if (!source) {
      setError(uiText('Connect the owning computer to answer this request.'))
      return
    }
    setBusy(true)
    setError('')
    const client = taskActionClient(store, source)
    try {
      await client.request(path, input, responses.ok)
      await client.refresh().catch(() => undefined)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const tierBadge = (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border-hairline bg-background/80 px-1.5 py-0.5 text-micro font-medium text-muted-foreground">
      {decision.tier === 'watching' ? (
        <Eye className="size-2.5" aria-hidden="true" />
      ) : (
        <Users className="size-2.5" aria-hidden="true" />
      )}
      {decision.tier === 'watching' ? uiText('Watching') : uiText('Crew')}
    </span>
  )

  if (decision.kind === 'secure-input' && decision.secureInput && source?.connection) {
    return (
      <li
        data-captain-decision={decision.requestId}
        className="space-y-1.5 rounded-lg border border-status-warning-border bg-status-warning-soft/35 p-2.5 text-xs"
      >
        <div className="flex items-center gap-1.5 text-micro text-muted-foreground">
          {tierBadge}
          <span className="min-w-0 flex-1 truncate">
            {decision.threadTitle} · {decision.computerName}
          </span>
          <Button size="sm" variant="ghost" className="h-6 px-1.5 text-micro" onClick={openThread}>
            {uiText('Open')}
          </Button>
        </div>
        <SecureInputCard
          input={decision.secureInput}
          connection={source.connection}
          connected={source.online}
          embedded
        />
      </li>
    )
  }

  const quick = decision.question ? notificationQuestion(decision.question.prompt) : undefined
  const detail = decision.approval
    ? approvalRequestText(decision.approval)
    : decision.question
      ? questionRequestText(decision.question)
      : undefined
  const allowOnce = decision.approval ? decision.approval.scopes?.once !== false : false

  const submitApproval = (choice: 'approve' | 'deny') =>
    void sendToOwner('/api/approvals', {
      id: decision.requestId,
      allow: choice === 'approve',
      decision: choice,
    })

  const submitAnswer = (value: string) => {
    const payload =
      decision.kind === 'question' &&
      questionAnswerPayload({ requestId: decision.requestId, question: quick }, value)
    if (payload) void sendToOwner('/api/tasks/answer', payload)
  }

  const KindIcon =
    decision.kind === 'approval'
      ? Shield
      : decision.kind === 'secure-input'
        ? Lock
        : MessageCircleQuestion

  return (
    <li
      data-captain-decision={decision.requestId}
      className="space-y-1.5 rounded-lg border border-status-warning-border bg-status-warning-soft/35 p-2.5 text-xs"
    >
      <div className="flex items-center gap-1.5 text-micro text-muted-foreground">
        {tierBadge}
        <KindIcon className="size-3 shrink-0 text-status-warning" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">
          {decision.threadTitle} · {decision.computerName}
        </span>
      </div>
      <p className="font-medium text-foreground">
        {decision.kind === 'secure-input' ? uiText('Secure input requested') : decision.title}
      </p>
      {detail && detail !== decision.title && (
        <p className="line-clamp-4 whitespace-pre-wrap break-words text-muted-foreground">
          {detail}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {decision.kind === 'approval' && source?.online && (
          <>
            {allowOnce && (
              <Button size="sm" disabled={busy} onClick={() => submitApproval('approve')}>
                {uiText('Approve once')}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => submitApproval('deny')}
            >
              {uiText('Deny')}
            </Button>
          </>
        )}
        {quick?.mode === 'choice' &&
          source?.online &&
          quick.choices.map((choice) => (
            <Button
              key={choice.value}
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => submitAnswer(choice.value)}
            >
              {choice.label}
            </Button>
          ))}
        {quick?.mode === 'text' && source?.online && (
          <form
            className="flex min-w-0 flex-1 gap-1.5"
            onSubmit={(event) => {
              event.preventDefault()
              submitAnswer(answer)
            }}
          >
            <Input
              aria-label={uiText('Answer {value0}', { value0: decision.title })}
              className="h-7 min-w-32 flex-1 text-xs"
              value={answer}
              disabled={busy}
              onChange={(event) => setAnswer(event.target.value)}
            />
            <Button size="sm" type="submit" disabled={busy || !answer.trim()}>
              {uiText('Send answer')}
            </Button>
          </form>
        )}
        <Button size="sm" variant="ghost" onClick={openThread}>
          {uiText('Open thread')}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-micro text-destructive">
          {error}
        </p>
      )}
    </li>
  )
}
