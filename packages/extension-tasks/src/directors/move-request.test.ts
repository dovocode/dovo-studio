import { expect, it } from 'vite-plus/test'
import { droppedThread } from './move-request'

it('reads the thread that a dropped row names', () => {
  expect(droppedThread('{"taskId":"t1","runtimeId":"linux"}', 'mac')).toEqual({
    taskId: 't1',
    runtimeId: 'linux',
  })
  expect(droppedThread('{"taskId":"t1"}', 'mac')).toEqual({ taskId: 't1', runtimeId: 'mac' })
})

it('ignores a drop that is not a thread', () => {
  for (const text of ['', 'https://example.com', 'null', '{"taskId":""}', '{"runtimeId":"mac"}'])
    expect(droppedThread(text, 'mac')).toBeNull()
})
