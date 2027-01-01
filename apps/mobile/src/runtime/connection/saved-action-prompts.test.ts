import { beforeEach, expect, it, vi } from 'vite-plus/test'

type Button = { text: string; style?: string; onPress?: () => void }
const alert = vi.hoisted(() => vi.fn<(title: string, message: string, buttons: Button[]) => void>())
vi.mock('react-native', () => ({ Alert: { alert } }))
import {
  confirmDiscardAllSavedActions,
  confirmDiscardSavedAction,
  retryAllSavedActions,
  retrySavedAction,
} from './saved-action-prompts'

const uiText = (text: string, values: Readonly<Record<string, unknown>> = {}) =>
  text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key]))
const press = (label: string) =>
  alert.mock.lastCall?.[2].find((button) => button.text === label)?.onPress?.()

beforeEach(() => alert.mockClear())

it.each([
  ['one action', confirmDiscardSavedAction, 'Discard action'],
  ['every action', confirmDiscardAllSavedActions, 'Discard'],
] as const)('discards %s only after the user confirms', (_, confirm, label) => {
  const discard = vi.fn<() => void>()
  confirm(uiText, discard)
  press('Cancel')
  expect(discard).not.toHaveBeenCalled()
  press(label)
  expect(discard).toHaveBeenCalledOnce()
})

it('retries at once when nothing can have run already', () => {
  const retry = vi.fn<() => void>()
  retrySavedAction(uiText, { reviewRequired: false, retry })
  retryAllSavedActions(uiText, { computerName: 'Studio', reviewRequired: false, retry })
  expect(alert).not.toHaveBeenCalled()
  expect(retry).toHaveBeenCalledTimes(2)
})

it('asks before a retry that could repeat work on the named computer', () => {
  const retry = vi.fn<() => void>()
  retryAllSavedActions(uiText, { computerName: 'Studio', reviewRequired: true, retry })
  expect(alert.mock.lastCall?.[0]).toBe('Retry saved actions on Studio?')
  expect(retry).not.toHaveBeenCalled()
  press('Retry actions')
  expect(retry).toHaveBeenCalledOnce()
})
