import { expect, it } from 'vite-plus/test'
import { nextStep, asThreadDraft, recentTurns, regenerate, switchReply } from './quick-ai-session'

const turn = { question: 'First', context: 'quoted', answer: 'Original', modelName: 'Fast' }
it('only sends the selected answer to a follow-up or draft', () => {
  const next = regenerate(turn, { answer: 'Alternative', modelName: 'Deep' })
  const previous = switchReply(next, 'previous')
  expect(recentTurns([previous])).toEqual([
    { question: 'First', context: 'quoted', answer: 'Original' },
  ])
  expect(recentTurns([switchReply(previous, 'next')])).toEqual([
    { question: 'First', context: 'quoted', answer: 'Alternative' },
  ])
  expect(asThreadDraft({ turns: [previous], question: 'Continue', context: 'notes' })).toBe(
    'Me: First\n\nQuoted context:\nquoted\n\nQuick AI (Fast): Original\n\nQuoted context:\nnotes\n\nContinue',
  )
})
it('includes only the last six complete exchanges in order, within the character budget', () => {
  const turns = Array.from({ length: 8 }, (_, i) => ({ ...turn, question: String(i) }))
  expect(recentTurns(turns).map((t) => t.question)).toEqual(['2', '3', '4', '5', '6', '7'])
  const max = 'a'.repeat(16000)
  const full = { question: max, context: max, answer: max }
  expect(recentTurns([...turns, { ...full, modelName: 'Test' }])).toEqual([full])
})
it('offers a reviewed follow-up only on the matching first answer, on the selected model', () => {
  const chat = {
    turns: [turn],
    model: 'local',
    workflow: { followUp: 'Write a test', contains: 'original' },
  }
  const step = nextStep(chat)
  expect(step).toEqual({ model: 'local', context: 'Original', question: 'Write a test' })
  expect(nextStep({ ...chat, turns: [{ ...turn, answer: 'No issue' }] })).toBeUndefined()
  expect(nextStep({ ...chat, turns: [turn, turn] })).toBeUndefined()
  expect(nextStep({ ...chat, workflow: { followUp: 'Summarize' } })?.question).toBe('Summarize')
})
