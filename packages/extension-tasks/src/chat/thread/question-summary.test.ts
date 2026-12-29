import { expect, it } from 'vite-plus/test'
import { questionSummary, readAnswer } from './question-summary'

const input = { questions: [{ question: 'Which sign-in?', options: [{ label: 'OAuth' }] }] }
const start = JSON.stringify({
  event: { message: { content: [{ type: 'tool_use', name: 'AskUserQuestion', input }] } },
})

it('shows the question and the chosen answer', () => {
  const payload = JSON.stringify({
    event: {
      message: {
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'q',
            content: 'User has answered your questions: "Which sign-in?"="OAuth". Continue.',
          },
        ],
      },
    },
  })
  expect(questionSummary({ payload, inputPayload: start, summary: 'Question' })).toEqual({
    questions: ['Which sign-in?'],
    answer: 'OAuth',
  })
})

it('shows an open question without an answer', () => {
  expect(questionSummary({ payload: start, summary: 'Question' })).toEqual({
    questions: ['Which sign-in?'],
  })
})

it('reads structured answers in any harness wrapper', () => {
  const payload = JSON.stringify({
    event: { item: { tool: 'ask_question', arguments: JSON.stringify(input) } },
  })
  expect(questionSummary({ payload, summary: 'Question' })?.questions).toEqual(['Which sign-in?'])
  expect(readAnswer('{"answers":{"a":{"answers":["OAuth"]},"b":["Yes"]}}', [])).toBe('OAuth, Yes')
})

it('leaves other tools alone', () => {
  const payload = JSON.stringify({ event: { item: { tool: 'read', arguments: input } } })
  expect(questionSummary({ payload, summary: 'Read' })).toBeUndefined()
  expect(questionSummary({ payload: 'plain "questions" text', summary: 'x' })).toBeUndefined()
})
