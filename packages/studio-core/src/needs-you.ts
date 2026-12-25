import type { AttentionInboxItem, Task } from '@dovo/protocol'

/** Shared prompt text for the 1-click "Fix checks" action across Desktop and Mobile. */
export function attentionFixChecksPrompt(item: { pull?: Task['pullStatus'] }): string {
  const failed = item.pull?.failedChecks?.filter(Boolean).join(', ')
  return failed
    ? `Fix the failing CI checks (${failed}) on this branch and verify they pass.`
    : 'Fix the failing CI checks on this pull request and verify they pass.'
}

export function questionAnswerPayload(
  item: Pick<AttentionInboxItem, 'requestId' | 'question'>,
  value: string,
) {
  if (!item.requestId || !item.question || !value.trim()) return null
  const answer = item.question.mode === 'choice' ? value : value.trim()
  return { id: item.requestId, answers: { [item.question.fieldId]: [answer] } }
}
