import { expect, it } from 'vite-plus/test'
import type { AttentionInboxItem, GroupedAttentionInboxItem } from '@dovo/protocol'
import {
  approvalDecisionPayload,
  attentionFixChecksPrompt,
  deriveNeedsYouState,
  questionAnswerPayload,
  quickMessagePayload,
} from './needs-you'

it('derives empty Needs You state cleanly', () => {
  const state = deriveNeedsYouState([])
  expect(state.items).toEqual([])
  expect(state.blockingItems).toEqual([])
  expect(state.otherItems).toEqual([])
  expect(state.ordered).toEqual([])
  expect(state.counts.total).toBe(0)
})

it('builds shared fix-checks, approval, question, and quick-message payloads cleanly', () => {
  const ciItem = {
    id: 'ci-1',
    kind: 'ci_failure',
    runtimeId: 'local',
    runtimeName: 'Mac',
    taskId: 't1',
    title: 'Fix build',
    summary: 'CI failed',
    pull: { failedChecks: ['typecheck', 'lint'] },
  } as unknown as AttentionInboxItem
  expect(attentionFixChecksPrompt(ciItem)).toContain('typecheck, lint')
  expect(attentionFixChecksPrompt({ ...ciItem, pull: undefined })).toBe(
    'Fix the failing CI checks on this pull request and verify they pass.',
  )

  const groupedApproval = {
    id: 'a-group',
    kind: 'approval',
    runtimeId: 'local',
    runtimeName: 'Mac',
    taskId: 't1',
    requestId: 'req-1',
    title: 'Run pnpm test',
    summary: 'pnpm test',
    groupedMembers: [
      { id: 'a-1', kind: 'approval', taskId: 't1', requestId: 'req-1' },
      { id: 'a-2', kind: 'approval', taskId: 't2', requestId: 'req-2' },
    ],
  } as unknown as GroupedAttentionInboxItem
  expect(approvalDecisionPayload(groupedApproval, 'approve')).toBeNull()
  const member = groupedApproval.groupedMembers![0]!
  expect(approvalDecisionPayload(member, 'approve')).toEqual({
    id: 'req-1',
    allow: true,
    decision: 'approve',
  })
  expect(approvalDecisionPayload({ ...member, allowOnce: false }, 'approve')).toBeNull()
  expect(approvalDecisionPayload({ ...member, allowOnce: false }, 'deny')).toEqual({
    id: 'req-1',
    allow: false,
    decision: 'deny',
  })

  const questionItem = {
    id: 'q-1',
    kind: 'question',
    taskId: 't1',
    requestId: 'qreq-1',
    question: { fieldId: 'strategy', mode: 'text', choices: [] },
  } as unknown as AttentionInboxItem
  expect(questionAnswerPayload(questionItem, '   ')).toBeNull()
  expect(questionAnswerPayload(questionItem, ' Ship it ')).toEqual({
    id: 'qreq-1',
    answers: { strategy: ['Ship it'] },
  })

  expect(quickMessagePayload(ciItem, 'Implement plan', 'msg-fixed')).toEqual({
    id: 't1',
    messageId: 'msg-fixed',
    text: 'Implement plan',
    attachmentIds: [],
  })
})
