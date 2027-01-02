import { expect, it, vi } from 'vite-plus/test'
import { createMailbox } from './mailbox'

it('keeps the newest value for each Director until it is taken once', () => {
  const mailbox = createMailbox<string>()
  const listener = vi.fn<() => void>()
  const unsubscribe = mailbox.subscribe(listener)
  mailbox.send('a', 'first')
  mailbox.send('a', 'second')
  mailbox.send('b', 'other')
  expect(listener).toHaveBeenCalledTimes(3)
  expect(mailbox.take('a')).toEqual({ value: 'second' })
  expect(mailbox.take('a')).toBeUndefined()
  expect(mailbox.take('b')).toEqual({ value: 'other' })
  unsubscribe()
  mailbox.send('a', 'third')
  expect(listener).toHaveBeenCalledTimes(3)
})
