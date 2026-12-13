import { expect, it } from 'vite-plus/test'
import { requestTaskWaiting } from './task-waiting-reads'
import type { TaskWaiting } from '@dovo/protocol'

it('shares overlapping waiting reads across panels only within one runtime and task', async () => {
  let reject!: (err: Error) => void
  const promise = new Promise<TaskWaiting>((_, fail) => {
    reject = fail
  })
  let calls = 0
  const read = () => {
    calls++
    return promise
  }
  const input = { taskId: 'a' }
  const a = requestTaskWaiting('one/a', input, read)
  expect(requestTaskWaiting('one/a', input, read)).toBe(a)
  const b = requestTaskWaiting('two/a', input, read)
  expect(b).not.toBe(a)
  reject(new Error('offline'))
  await Promise.allSettled([a, b])
  expect(calls).toBe(2)
  await expect(requestTaskWaiting('one/a', input, read)).rejects.toThrow('offline')
  expect(calls).toBe(3)
})
