import { useState, type Ref } from 'react'
import { ArrowUpRight, RotateCw } from 'lucide-react'
import type { DecisionDeckItem } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Badge, Button, Input } from '@dovo/studio-ui'
import { ExtensionPlacement } from '../studio-extensions/placement'
import { DECISION_QUICK_NOTES } from '../workspace-surfaces-refinements'
import type { DeckAttempt, DeckDecision, DeckEntry } from './deck-model'

export const kindLabels = {
  approval: 'Approval',
  question: 'Question',
  bot_takeover: 'Bot takeover',
  captcha: 'Captcha',
  merge_conflict: 'Merge conflict',
  promotion: 'Promotion',
  budget_pause: 'Budget pause',
  egress_prompt: 'Network request',
  lesson_proposal: 'Proposed lesson',
  operation_approval: 'Operation approval',
} as const satisfies Record<DecisionDeckItem['kind'], string>

export const decisionLabels = {
  approve: { action: 'Approve', done: 'Approved' },
  deny: { action: 'Reject', done: 'Rejected' },
  snooze: { action: 'Snooze for 1 hour', done: 'Snoozed' },
  answer: { action: 'Send answer', done: 'Answered' },
  takeover: { action: 'Take over', done: 'Taken over' },
  pause_all: { action: 'Pause all', done: 'Paused all' },
} as const satisfies Record<DeckDecision, { action: string; done: string }>

/** Say what Approve does where the plain word leaves room for doubt. */
const approveLabels: Partial<Record<DecisionDeckItem['kind'], string>> = {
  approval: 'Allow once',
  budget_pause: 'Continue work',
  egress_prompt: 'Allow host',
  lesson_proposal: 'Save lesson',
  operation_approval: 'Approve action',
}

export function DecisionCard({
  entry,
  attempt,
  error,
  answer,
  answerField,
  onAnswerChange,
  onDecide,
  onOpenThread,
}: {
  entry: DeckEntry
  attempt?: DeckAttempt
  error?: string
  answer: string
  answerField?: Ref<HTMLInputElement>
  onAnswerChange: (value: string) => void
  onDecide: (decision: DeckDecision, note?: string) => void
  onOpenThread?: () => void
}) {
  const uiText = useInterfaceText()
  const [previewExpanded, setPreviewExpanded] = useState(false)
  const { item, decisions, question, online } = entry
  const previewLines = item.previewCode ? item.previewCode.split(/\r?\n/) : []
  const previewTruncated = previewLines.length > 16
  const visiblePreview =
    previewTruncated && !previewExpanded ? previewLines.slice(0, 16).join('\n') : item.previewCode
  const locked = !online || !!attempt
  const label = (decision: DeckDecision) =>
    uiText((decision === 'approve' && approveLabels[item.kind]) || decisionLabels[decision].action)
  return (
    <article
      aria-label={item.title}
      data-decision={item.kind}
      className="grid min-w-0 gap-3 rounded-xl border border-border bg-card p-4"
    >
      <header className="grid gap-1.5">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant={item.urgency === 'critical' ? 'danger' : 'secondary'}>
            {uiText(kindLabels[item.kind])}
          </Badge>
          <span>{[entry.threadTitle, entry.runtimeName].filter(Boolean).join(' · ')}</span>
        </div>
        <h2 className="break-words text-base font-semibold">{item.title}</h2>
      </header>
      {item.summary && item.summary !== item.title && (
        <p className="whitespace-pre-wrap break-words text-sm">{item.summary}</p>
      )}
      {item.previewCode && (
        <div className="space-y-1.5">
          <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs">
            {visiblePreview}
          </pre>
          {previewTruncated && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-micro"
              onClick={() => setPreviewExpanded((value) => !value)}
            >
              {previewExpanded
                ? uiText('Show less')
                : uiText('Show all {count} lines', { count: previewLines.length })}
            </Button>
          )}
        </div>
      )}
      {decisions.includes('answer') && question?.mode === 'choice' && (
        <div role="group" aria-label={uiText('Answers')} className="flex flex-wrap gap-2">
          {question.choices.map((choice, index) => (
            <Button
              key={choice.value}
              size="sm"
              variant="outline"
              data-answer={index === 0 || undefined}
              disabled={locked}
              onClick={() => onDecide('answer', choice.value)}
            >
              {choice.label}
            </Button>
          ))}
        </div>
      )}
      {decisions.includes('answer') && question?.mode === 'text' && (
        <div className="grid gap-1.5">
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              if (!locked && answer.trim()) onDecide('answer', answer.trim())
            }}
          >
            <Input
              ref={answerField}
              value={answer}
              onChange={(event) => onAnswerChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') event.currentTarget.blur()
              }}
              aria-label={uiText('Your answer')}
              placeholder={uiText('Your answer')}
              className="min-w-48 flex-1"
            />
            <Button type="submit" size="sm" disabled={locked || !answer.trim()}>
              {label('answer')}
            </Button>
          </form>
          <div
            className="flex flex-wrap items-center gap-1"
            role="group"
            aria-label={uiText('Quick notes')}
          >
            {DECISION_QUICK_NOTES.map((chip) => (
              <Button
                key={chip}
                type="button"
                size="xs"
                variant="ghost"
                disabled={locked}
                className="rounded-full border border-border-hairline text-micro text-muted-foreground hover:text-foreground"
                onClick={() => onAnswerChange(answer.trim() ? `${answer.trim()}. ${chip}` : chip)}
              >
                + {uiText(chip)}
              </Button>
            ))}
          </div>
        </div>
      )}
      <ExtensionPlacement placement="decision-card" runtimeId={entry.runtimeId} />
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {attempt?.phase === 'unconfirmed' ? (
        <div className="grid gap-2">
          <p role="status" className="text-xs text-muted-foreground">
            {uiText('The computer did not confirm this. Sending it again cannot apply it twice.')}
          </p>
          <Button
            size="sm"
            className="justify-self-start"
            disabled={!online}
            onClick={() => onDecide(attempt.decision, attempt.note)}
          >
            <RotateCw aria-hidden="true" className="size-3.5" />
            {uiText('Send again')}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {decisions
            .filter((decision) => decision !== 'answer')
            .map((decision) => (
              <Button
                key={decision}
                size="sm"
                variant={
                  decision === 'approve' || decision === 'takeover'
                    ? 'default'
                    : decision === 'deny'
                      ? 'outline'
                      : 'ghost'
                }
                loading={attempt?.decision === decision}
                disabled={locked}
                onClick={() => onDecide(decision)}
              >
                {label(decision)}
              </Button>
            ))}
          {onOpenThread && (
            <Button size="sm" variant="ghost" className="ml-auto" onClick={onOpenThread}>
              {uiText(item.botId ? 'Open Bot' : 'Open thread')}
              <ArrowUpRight aria-hidden="true" className="size-3.5" />
            </Button>
          )}
        </div>
      )}
    </article>
  )
}
