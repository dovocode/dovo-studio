import { createElement, type ComponentProps } from 'react'
import { renderToString } from 'react-dom/server'
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import type { Workbench } from '@dovo/studio-shell'
import { getRouter } from './router'
import { pullHash, pullLocation, type PullLocation } from './pull-location'

type WebHistory = NonNullable<ComponentProps<typeof Workbench>['webHistory']>
const capture = vi.hoisted(() => vi.fn<(history: WebHistory) => void>())
vi.mock('./routes/__root', async () => {
  const { createRootRoute } = await import('@tanstack/react-router')
  return { Route: createRootRoute() }
})
vi.mock('@dovo/studio-shell', () => ({
  Workbench: ({ webHistory }: { webHistory: WebHistory }) => {
    capture(webHistory)
    return null
  },
}))
vi.mock('@dovo/extension-tasks', () => ({ tasksExtension: { views: [{ id: 'tasks' }] } }))
vi.mock('@dovo/extension-scm', () => ({ scmExtension: { views: [{ id: 'pulls' }] } }))
vi.mock('@dovo/extension-agents', () => ({ agentsExtension: { views: [] } }))
vi.mock('@dovo/extension-jobs', () => ({ jobsExtension: { views: [] } }))
vi.mock('@dovo/extension-runtime', () => ({ runtimeExtension: { views: [] } }))

afterEach(() => vi.unstubAllGlobals())

async function open(url: string) {
  const router = getRouter()
  const history = createMemoryHistory({ initialEntries: [url] })
  router.update({ history })
  await router.load()
  capture.mockClear()
  renderToString(createElement(RouterProvider, { router }))
  const workbench = capture.mock.lastCall?.[0]
  if (!workbench) throw new Error('Workbench was not rendered')
  // Server rendering has no history commits. Run the same URL builder with the navigation options.
  const navigate = vi.spyOn(router, 'navigate')
  return { workbench, router, navigate }
}

it('routes appearance to settings while rejecting unknown pages and preserving thread links', async () => {
  expect((await open('/?settings=appearance')).workbench.initial).toEqual({
    kind: 'section',
    viewId: 'appearance',
    settings: 'appearance',
  })
  expect((await open('/?settings=unknown')).workbench.initial).toBeUndefined()
  expect(
    (await open('/?thread=task&computer=desktop&settings=appearance')).workbench.initial,
  ).toEqual({
    kind: 'thread',
    threadId: 'task',
    runtimeIdentity: 'desktop',
  })
})

const pull: PullLocation = {
  kind: 'pull',
  ownerScope: 'a'.repeat(64),
  pullTarget: {
    number: 42,
    runtimeId: 'desktop',
    repositoryId: 'project',
    connectionId: 'account',
    url: 'http://forge.lan/owner/project/pull/42',
    tab: 'changes',
  },
}

function linkStorage() {
  const records: Record<string, string> = {}
  const store = Object.assign(records, {
    getItem: (key: string) => records[key] ?? null,
    setItem: (key: string, value: string) => {
      records[key] = value
    },
    removeItem: (key: string) => {
      delete records[key]
    },
  })
  vi.stubGlobal('localStorage', store)
  return store
}

it('keeps links when another tab saves its selection during a write', () => {
  const store = linkStorage()
  let otherHash = ''
  const other = { ...pull, pullTarget: { ...pull.pullTarget, number: 43, url: undefined } }
  const save = store.setItem
  store.setItem = (key, value) => {
    store.setItem = save
    otherHash = pullHash(other)
    save(key, value)
  }
  const hash = pullHash(pull)
  expect(pullLocation({}, hash)).toEqual(pull)
  expect(pullLocation({}, otherHash)).toEqual(other)
})

it('reopens a PR in this browser without putting the pairing scope or forge address in the URL', async () => {
  const store = linkStorage()
  const { router, navigate, workbench } = await open('/')
  workbench.write(pull, false)
  const options = navigate.mock.calls[0][0]
  const { href: url, hash } = router.buildLocation(options)
  expect(url).toMatch(/^\/\?section=pulls#pull=42&tab=changes&view=[a-f0-9]{32}$/)
  expect(pullHash({ ...pull, pullTarget: { ...pull.pullTarget, tab: 'checks' } })).toBe(
    hash.replace('changes', 'checks'),
  )
  const withQuery = {
    ...pull,
    pullTarget: { ...pull.pullTarget, url: pull.pullTarget.url + '?private=value' },
  }
  expect(pullHash(withQuery)).toBe('pull=42&tab=changes')
  expect(JSON.stringify(store)).not.toContain('private=value')
  expect((await open(url)).workbench.initial).toEqual(pull)
  expect((await open(url.replace('changes', 'artifacts&artifact=3'))).workbench.initial).toEqual({
    ...pull,
    pullTarget: { ...pull.pullTarget, tab: 'artifacts', artifactNumber: 3 },
  })
  const stale = { ...pull, ownerScope: '0'.repeat(64) }
  expect(pullLocation({ dovoPull: stale }, hash)).toEqual(stale)
  expect(pullLocation({ dovoPull: { ...pull, ownerScope: 'bad' } }, hash)).toBeUndefined()
  linkStorage()
  expect((await open(url)).workbench.initial).toEqual({ kind: 'section', viewId: 'pulls' })
})

it('validates PR view fields and restores older history without browser storage', () => {
  vi.stubGlobal('localStorage', undefined)
  const state = { dovoPull: pull }
  expect(pullLocation(state)).toEqual(pull)
  expect(pullLocation(state, pullHash(pull))).toEqual(pull)
  for (const hash of [
    'pull=41',
    'pull=42&tab=invalid',
    'pull=42&artifact=-1',
    'pull=42&artifact=1.5',
  ]) {
    expect(pullLocation(state, hash)).toBeUndefined()
  }
})

it('bounds saved links without discarding history or unrelated preferences', () => {
  const store = linkStorage()
  store.setItem('preference', 'keep')
  vi.useFakeTimers()
  try {
    vi.setSystemTime(0)
    const first = pullHash(pull)
    for (let number = 1; number <= 50; number++) {
      vi.setSystemTime(number)
      pullHash({ ...pull, pullTarget: { ...pull.pullTarget, number, url: undefined } })
    }
    expect(pullLocation({}, first)).toBeUndefined()
    expect(pullLocation({ dovoPull: pull }, first)).toEqual(pull)
    expect(store.getItem('preference')).toBe('keep')
  } finally {
    vi.useRealTimers()
  }
})
