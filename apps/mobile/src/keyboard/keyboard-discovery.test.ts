import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { KeyboardDiscovery } from './keyboard-discovery'

beforeEach(() => vi.useFakeTimers({ now: 0 }))
afterEach(() => vi.useRealTimers())

it('keeps in-flight work when a dependency change starts a second pass', async () => {
  const discovery = new KeyboardDiscovery<string[]>()
  let finish: (models: string[]) => void = () => {}
  const request = vi.fn<() => Promise<string[]>>(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const replacedPass = discovery.load('mac', request)
  const currentPass = discovery.load('mac', request)
  finish(['fast', 'large'])
  await Promise.all([replacedPass, currentPass])
  await discovery.load('mac', request)
  expect(request).toHaveBeenCalledOnce()
  expect(discovery.values.get('mac')).toEqual(['fast', 'large'])
})

it.each([
  ['a failure', () => Promise.reject(new Error('Offline'))],
  ['an empty result', () => Promise.resolve(undefined)],
])('waits five minutes before retrying %s', async (_name, result) => {
  const discovery = new KeyboardDiscovery<string[]>()
  const request = vi
    .fn<() => Promise<string[] | undefined>>()
    .mockImplementationOnce(result)
    .mockResolvedValue(['fast'])
  await discovery.load('mac', request)
  vi.setSystemTime(5 * 60_000 - 1)
  await discovery.load('mac', request)
  expect(request).toHaveBeenCalledOnce()
  expect(discovery.values.has('mac')).toBe(false)

  vi.setSystemTime(5 * 60_000)
  await discovery.load('mac', request)
  expect(discovery.values.get('mac')).toEqual(['fast'])
})
