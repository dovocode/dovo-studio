import { createElement } from 'react'
import { Effect } from 'effect'
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { ActivityLog } from './activity'
import { mount } from './testing'

type PageRequest = { query: string; offset: number }
let requests: PageRequest[]
let failing: (input: PageRequest) => boolean
const requestEffect = (_path: string, input: PageRequest) =>
  Effect.suspend(() => {
    requests.push({ query: input.query, offset: input.offset })
    if (failing(input)) return Effect.fail(new Error('The computer is offline.'))
    return Effect.succeed({
      events: Array.from({ length: 100 }, (_, index) => ({
        id: input.offset + index,
        time: '2027-01-01T10:00:00Z',
        kind: 'command',
        summary: `${input.query || 'entry'} ${input.offset + index + 1}`,
        payload: '',
      })),
    })
  })
const store = { requestEffect, connected: true }

vi.mock('./workspace-selector', () => ({
  useSelectedWorkspace: (select: (value: object) => unknown) => select(store),
}))
vi.mock('@dovo/studio-core', async (original) => ({
  ...(await original<typeof import('@dovo/studio-core')>()),
  useAppPreferences: () => ({ showToolDetails: false }),
}))
vi.mock('@dovo/studio-core/state', async () => ({
  useApplicationState: (await import('react')).useState,
}))
vi.mock('@dovo/studio-ui', () => ({
  Button: 'button',
  Disclosure: 'details',
  SearchField: 'input',
}))

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }))
  requests = []
  failing = () => false
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function openActivity() {
  const screen = mount(createElement(ActivityLog))
  /** Covers the search pause and the delay before the first read, but no automatic refresh. */
  const load = async () => {
    screen.nodes()
    await vi.advanceTimersByTimeAsync(300)
    screen.nodes()
    await vi.advanceTimersByTimeAsync(300)
  }
  await load()
  return { screen, load }
}

it('keeps the loaded position on screen and retries the exact page that failed', async () => {
  const { screen, load } = await openActivity()
  expect(screen.text()).toContain('Entries 1–100')

  failing = ({ offset }) => offset === 100
  screen.click('Older')
  await load()
  expect(screen.text()).toContain('The computer is offline.')
  expect(screen.text()).toContain('Entries 1–100')
  expect(screen.get('Older').props.disabled).toBe(true)

  failing = () => false
  requests = []
  screen.click('Retry')
  await load()
  expect(requests).toEqual([{ query: '', offset: 100 }])
  expect(screen.text()).toContain('Entries 101–200')
  expect(screen.get('Older').props.disabled).toBe(false)
  screen.unmount()
})

it('keeps older entries reachable when only a refresh of the shown page fails', async () => {
  const { screen } = await openActivity()
  failing = () => true
  await vi.advanceTimersByTimeAsync(10_000)
  expect(screen.text()).toContain('The computer is offline.')
  expect(screen.get('Older').props.disabled).toBe(false)
  screen.unmount()
})

it('says which search the entries belong to when a new search fails', async () => {
  const { screen, load } = await openActivity()
  failing = ({ query }) => query === 'deploy'
  const search = screen.get('Search activity').props.onValueChange as (value: string) => void
  search('deploy')
  expect(screen.get('Older').props.disabled).toBe(true)
  await load()
  expect(screen.text()).toContain('Entries 1–100 without a search')
  expect(screen.get('Older').props.disabled).toBe(true)
  screen.unmount()
})
