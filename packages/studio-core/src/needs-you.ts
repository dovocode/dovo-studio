import { useMemo } from 'react'
import {
  attentionInboxCounts,
  buildAttentionInbox,
  buildBotStandup,
  groupIdenticalApprovals,
  isBlockingAttentionKind,
  randomUUID,
  type AttentionInboxItem,
  type GroupedAttentionInboxItem,
  type RuntimeOverview,
} from '@dovo/protocol'

export interface NeedsYouState {
  items: AttentionInboxItem[]
  standup: ReturnType<typeof buildBotStandup>
  counts: ReturnType<typeof attentionInboxCounts>
  grouped: GroupedAttentionInboxItem[]
  blockingItems: GroupedAttentionInboxItem[]
  otherItems: GroupedAttentionInboxItem[]
  ordered: GroupedAttentionInboxItem[]
}

/** Pure projection shared by Desktop and Mobile Needs You triage surfaces. */
export function deriveNeedsYouState(overviews: readonly RuntimeOverview[]): NeedsYouState {
  const items = buildAttentionInbox(overviews)
  const standup = buildBotStandup(overviews)
  const counts = attentionInboxCounts(items)
  const grouped = groupIdenticalApprovals(items)
  const blockingItems = grouped.filter((item) => isBlockingAttentionKind(item.kind))
  const otherItems = grouped.filter((item) => !isBlockingAttentionKind(item.kind))
  return {
    items,
    standup,
    counts,
    grouped,
    blockingItems,
    otherItems,
    ordered: [...blockingItems, ...otherItems],
  }
}

export function useNeedsYouState(overviews: readonly RuntimeOverview[]): NeedsYouState {
  return useMemo(() => deriveNeedsYouState(overviews), [overviews])
}

/** Shared prompt text for the 1-click "Fix checks" action across Desktop and Mobile. */
export function attentionFixChecksPrompt(item: AttentionInboxItem): string {
  const failed = item.pull?.failedChecks?.filter(Boolean).join(', ')
  return failed
    ? `Fix the failing CI checks (${failed}) on this branch and verify they pass.`
    : 'Fix the failing CI checks on this pull request and verify they pass.'
}

export function approvalDecisionPayload(
  item: GroupedAttentionInboxItem,
  decision: 'approve' | 'deny',
) {
  if (
    !item.requestId ||
    item.groupedMembers ||
    (decision === 'approve' && item.allowOnce === false)
  )
    return null
  return { id: item.requestId, allow: decision === 'approve', decision }
}

export function questionAnswerPayload(
  item: Pick<AttentionInboxItem, 'requestId' | 'question'>,
  value: string,
) {
  if (!item.requestId || !item.question || !value.trim()) return null
  const answer = item.question.mode === 'choice' ? value : value.trim()
  return { id: item.requestId, answers: { [item.question.fieldId]: [answer] } }
}

/** Build the `/api/tasks/message` payload for a quick inbox action (Implement plan / Fix checks). */
export function quickMessagePayload(
  item: AttentionInboxItem,
  text: string,
  messageId = randomUUID(),
) {
  return {
    id: item.taskId,
    messageId,
    text,
    attachmentIds: [] as string[],
  }
}
