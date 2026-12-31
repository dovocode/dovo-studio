import { expect, it } from 'vite-plus/test'
import {
  expireRemoteAgents,
  forgetRemotePage,
  recordRemotePage,
  remoteTabState,
  type RemotePages,
} from './browser-remote-pages'
import type { BrowserTab } from './shared-browser-tabs'

const tab: BrowserTab = {
  id: 'tab',
  url: 'http://192.168.1.20:3000/',
  title: 'LAN app',
  kind: 'remote',
  profileId: 'default',
}
const message = {
  type: 'state' as const,
  url: tab.url,
  title: tab.title,
  back: false,
  forward: false,
  loading: false,
  editable: false,
}
const agentShown = (pages: RemotePages) => remoteTabState(tab, pages.tab)?.agent

it('shows loading and sound for a page, and nothing once its connection ends', () => {
  const pages = recordRemotePage(
    {},
    'tab',
    { ...message, loading: true, loadProgress: 0.55, audible: true },
    1_000,
  )
  expect(remoteTabState(tab, pages.tab)).toMatchObject({
    loading: true,
    loadProgress: 0.55,
    audible: true,
    muted: false,
    agent: false,
  })
  expect(remoteTabState(tab, forgetRemotePage(pages, 'tab').tab)).toBeUndefined()
})

it('leaves progress unknown for an older runtime that does not report it', () => {
  const pages = recordRemotePage({}, 'tab', { ...message, loading: true }, 1_000)
  expect(remoteTabState(tab, pages.tab)).toMatchObject({ loading: true, loadProgress: undefined })
})

it('keeps the same pages when a repeated message changes nothing', () => {
  const pages = recordRemotePage({}, 'tab', message, 1_000)
  expect(recordRemotePage(pages, 'tab', { ...message }, 2_000)).toBe(pages)
})

it('shows the agent for five seconds after each action, even when the clocks differ', () => {
  const hourBehind = -3_600_000
  const connected = recordRemotePage({}, 'tab', message, 10_000)
  const acting = recordRemotePage(
    connected,
    'tab',
    { ...message, agentActiveAt: 10_500 + hourBehind },
    10_500,
  )
  expect(agentShown(acting)).toBe(true)
  // The same report arrives again with a later page update. It is not a new action.
  const repeated = recordRemotePage(
    acting,
    'tab',
    { ...message, loading: true, agentActiveAt: 10_500 + hourBehind },
    14_000,
  )
  expect(agentShown(expireRemoteAgents(repeated, 15_499))).toBe(true)
  const idle = expireRemoteAgents(repeated, 15_500)
  expect(agentShown(idle)).toBe(false)
  expect(
    agentShown(
      recordRemotePage(idle, 'tab', { ...message, agentActiveAt: 20_000 + hourBehind }, 20_000),
    ),
  ).toBe(true)
})

it('does not show an agent that finished before this device connected', () => {
  const old = recordRemotePage({}, 'tab', { ...message, agentActiveAt: 1_000 }, 31_000)
  expect(agentShown(old)).toBe(false)
  const recent = recordRemotePage({}, 'tab', { ...message, agentActiveAt: 30_000 }, 31_000)
  expect(agentShown(recent)).toBe(true)
})
