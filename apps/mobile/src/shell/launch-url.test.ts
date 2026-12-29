import { expect, it, vi } from 'vite-plus/test'
import { createLaunchUrlReader } from './launch-url'

vi.mock('expo-linking', () => ({
  getLinkingURL: () => null,
  getInitialURL: async () => null,
  clearInitialURL: () => {},
}))

const thread = 'dovo://thread?runtimeId=mac&threadId=one'
/** Keeps the launch link until it is cleared, like iOS does for the life of the process. */
function system(url: string | null) {
  let current = url
  return {
    getLinkingURL: () => current,
    getInitialURL: async () => current,
    clearInitialURL: () => {
      current = null
    },
  }
}
const settled = () => new Promise((resolve) => setTimeout(resolve))

it('follows the launch link once when the reader mounts again after the background', async () => {
  const follow = createLaunchUrlReader(system(thread))
  const opened = vi.fn()
  const unmount = follow('threads', opened)
  await settled()
  unmount()
  follow('threads', opened)
  await settled()
  expect(opened.mock.calls).toEqual([[thread]])
})

it('keeps the link for the next mount when the first one ends before the link is read', async () => {
  const follow = createLaunchUrlReader(system(thread))
  const [first, second] = [vi.fn(), vi.fn()]
  follow('threads', first)()
  follow('threads', second)
  await settled()
  expect(first).not.toHaveBeenCalled()
  expect(second.mock.calls).toEqual([[thread]])
})

it('offers the link to every kind of reader, because each one handles other links', async () => {
  const follow = createLaunchUrlReader(system(thread))
  const [threads, keyboard] = [vi.fn(), vi.fn()]
  follow('threads', threads)
  await settled()
  follow('keyboard', keyboard)
  await settled()
  expect(threads).toHaveBeenCalledOnce()
  expect(keyboard.mock.calls).toEqual([[thread]])
})

it('does not follow the link again after a JavaScript reload in the same process', async () => {
  const ios = system(thread)
  const opened = vi.fn()
  createLaunchUrlReader(ios)('threads', opened)
  await settled()
  createLaunchUrlReader(ios)('threads', opened)
  await settled()
  expect(opened).toHaveBeenCalledOnce()
})

it('follows the same link again when it starts a new process', async () => {
  const opened = vi.fn()
  createLaunchUrlReader(system(thread))('threads', opened)
  createLaunchUrlReader(system(thread))('threads', opened)
  await settled()
  expect(opened).toHaveBeenCalledTimes(2)
})

it('stays quiet when the system cannot read a launch link', async () => {
  const opened = vi.fn()
  createLaunchUrlReader({
    ...system(null),
    getInitialURL: () => Promise.reject(new Error('No activity')),
  })('threads', opened)
  await settled()
  expect(opened).not.toHaveBeenCalled()
})
