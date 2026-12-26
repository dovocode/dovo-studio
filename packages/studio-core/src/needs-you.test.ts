import { expect, it } from 'vite-plus/test'
import { attentionFixChecksPrompt, questionAnswerPayload } from './needs-you'

it('names the failed checks when it asks an agent to fix them', () => {
  const pull = {
    number: 7,
    url: 'https://github.com/acme/app/pull/7',
    state: 'open',
    checks: 'failed',
    failedChecks: ['typecheck', 'lint'],
    checkedAt: '2026-11-03T10:00:00.000Z',
  } as const
  expect(
    attentionFixChecksPrompt({ pull: { ...pull, failedChecks: [...pull.failedChecks] } }),
  ).toBe('Fix the failing CI checks (typecheck, lint) on this branch and verify they pass.')
  expect(attentionFixChecksPrompt({})).toBe(
    'Fix the failing CI checks on this pull request and verify they pass.',
  )
})

it('sends a trimmed text answer and refuses an empty one', () => {
  const item = {
    requestId: 'qreq-1',
    question: { fieldId: 'strategy', mode: 'text' as const, choices: [] },
  }
  expect(questionAnswerPayload(item, '   ')).toBeNull()
  expect(questionAnswerPayload(item, ' Ship it ')).toEqual({
    id: 'qreq-1',
    answers: { strategy: ['Ship it'] },
  })
})
