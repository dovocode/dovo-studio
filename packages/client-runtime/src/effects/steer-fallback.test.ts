import { expect, it } from 'vite-plus/test'
import { isFinishedTurnSteerError } from './steer-fallback.js'

function conflict(message: string, status = 409) {
  return Object.assign(new Error(message), { status })
}

it('detects finished-turn steer rejections so clients can fall back to a follow-up send', () => {
  expect(
    isFinishedTurnSteerError(conflict('The turn finished. Send this as a follow-up instead.')),
  ).toBe(true)
  expect(
    isFinishedTurnSteerError(
      conflict('This run ended. Send your instruction as a follow-up instead.'),
    ),
  ).toBe(true)
  expect(
    isFinishedTurnSteerError(
      conflict('The Claude turn finished. Send this as a follow-up instead.'),
    ),
  ).toBe(true)
})

it('does not treat other steering rejections or non-409 errors as finished turns', () => {
  expect(
    isFinishedTurnSteerError(
      conflict('The agent is planning read-only. Queue this message instead.'),
    ),
  ).toBe(false)
  expect(
    isFinishedTurnSteerError(conflict('The turn is stopping. Queue this message instead.')),
  ).toBe(false)
  expect(isFinishedTurnSteerError(conflict('A steering request is already being applied'))).toBe(
    false,
  )
  expect(isFinishedTurnSteerError(conflict('The turn finished.', 500))).toBe(false)
  expect(isFinishedTurnSteerError(null)).toBe(false)
})
