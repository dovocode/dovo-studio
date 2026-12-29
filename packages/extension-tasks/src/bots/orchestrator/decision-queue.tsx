import { useState } from 'react'
import { responses } from '@dovo/protocol'
import { questionAnswerPayload } from '@dovo/studio-core/needs-you'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Input } from '@dovo/studio-ui'
import type { Orchestrator } from './use-orchestrator'
import type { WorkerDecision } from './workers'

/** Answer or approve in place. The request goes to the computer that owns the thread. */
export function DecisionQueue({
  decisions,
  clientFor,
  onOpen,
}: {
  decisions: readonly WorkerDecision[]
  clientFor: Orchestrator['clientFor']
  onOpen: (decision: WorkerDecision) => void
}) {
  const uiText = useInterfaceText()
  if (!decisions.length) return null
  return (
    <section aria-label={uiText('Worker decisions')} className="space-y-1.5">
      <h4 className="font-medium text-foreground">
        {uiText('Decisions waiting for you')} · {decisions.length}
      </h4>
      <ul className="space-y-1.5">
        {decisions.map((decision) => (
          <DecisionCard
            key={decision.key}
            decision={decision}
            clientFor={clientFor}
            onOpen={() => onOpen(decision)}
          />
        ))}
      </ul>
    </section>
  )
}

function DecisionCard({
  decision,
  clientFor,
  onOpen,
}: {
  decision: WorkerDecision
  clientFor: Orchestrator['clientFor']
  onOpen: () => void
}) {
  const uiText = useInterfaceText()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [answer, setAnswer] = useState('')
  const send = async (path: string, input: unknown) => {
    if (busy) return
    setBusy(true)
    setError('')
    const client = clientFor(decision.source)
    try {
      await client.request(path, input, responses.ok)
      // The answer is saved. The connection banner reports a failed refresh.
      await client.refresh().catch(() => undefined)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  const decide = (choice: 'approve' | 'deny') =>
    void send('/api/approvals', {
      id: decision.requestId,
      allow: choice === 'approve',
      decision: choice,
    })
  const reply = (value: string) => {
    const payload =
      decision.kind === 'question' &&
      questionAnswerPayload({ requestId: decision.requestId, question: decision.quick }, value)
    if (payload) void send('/api/tasks/answer', payload)
  }
  const quick = decision.kind === 'question' ? decision.quick : undefined
  return (
    <li
      data-worker-decision={decision.requestId}
      className="space-y-1.5 rounded-md border border-status-warning-border bg-status-warning-soft/40 p-2"
    >
      <p className="truncate text-micro text-muted-foreground">
        {[decision.taskTitle, decision.projectName, decision.source.name]
          .filter(Boolean)
          .join(' · ')}
      </p>
      <p className="font-medium text-foreground">
        {decision.kind === 'secure-input' ? uiText('Secure input requested') : decision.title}
      </p>
      {decision.detail && decision.detail !== decision.title && (
        <p className="line-clamp-4 whitespace-pre-wrap break-words text-muted-foreground">
          {decision.detail}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {decision.kind === 'approval' && (
          <>
            {decision.allowOnce && (
              <Button size="sm" disabled={busy} onClick={() => decide('approve')}>
                {uiText('Approve once')}
              </Button>
            )}
            <Button size="sm" variant="outline" disabled={busy} onClick={() => decide('deny')}>
              {uiText('Deny')}
            </Button>
          </>
        )}
        {quick?.mode === 'choice' &&
          quick.choices.map((choice) => (
            <Button
              key={choice.value}
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => reply(choice.value)}
            >
              {choice.label}
            </Button>
          ))}
        {quick?.mode === 'text' && (
          <form
            className="flex min-w-0 flex-1 gap-1.5"
            onSubmit={(event) => {
              event.preventDefault()
              reply(answer)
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
        <Button size="sm" variant="ghost" onClick={onOpen}>
          {uiText('Open thread')}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </li>
  )
}
