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

/** Expand a grouped approval card into individual runtime `/api/approvals` requests. */
export function approvalDecisionRequests(
  item: GroupedAttentionInboxItem,
  decision: 'once' | 'deny',
): Array<{
  member: AttentionInboxItem
  payload: { id: string; allow: boolean; decision: 'once' | 'deny' }
}> {
  const targets = item.groupedMembers ?? [item]
  return targets.flatMap((member) =>
    member.requestId
      ? [
          {
            member,
            payload: {
              id: member.requestId,
              allow: decision !== 'deny',
              decision,
            },
          },
        ]
      : [],
  )
}

/** Build the `/api/questions/answer` payload for a single-field inbox question card. */
export function questionAnswerPayload(item: AttentionInboxItem, value: string) {
  const trimmed = value.trim()
  if (!item.requestId || !item.question || !trimmed) return null
  return {
    taskId: item.taskId,
    id: item.requestId,
    answers: { [item.question.fieldId]: trimmed },
  }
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
