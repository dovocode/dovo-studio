import type { BrowserTabState } from '@dovo/protocol'
import { TooltipProvider } from '@dovo/studio-ui'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vite-plus/test'
import { BrowserLoadProgress } from './browser-load-progress'
import { BrowserReloadButton } from './browser-reload-button'
import { BrowserTabActivity } from './browser-tab-activity'

const render = (element: ReactElement) =>
  renderToStaticMarkup(createElement(TooltipProvider, null, element))

const noop = () => {}
const reloadButton = (options: { loading: boolean; canStop: boolean; disabled?: boolean }) =>
  render(
    createElement(BrowserReloadButton, {
      label: 'Reload',
      loading: options.loading,
      disabled: options.disabled ?? false,
      hardReload: true,
      onReload: noop,
      onStop: options.canStop ? noop : undefined,
    }),
  )

it('offers Reload while the page rests', () => {
  const html = reloadButton({ loading: false, canStop: true })
  expect(html).toContain('aria-label="Reload"')
  expect(html).not.toContain('Stop loading')
  expect(html).not.toContain('animate-spin')
})

it('offers Stop while the page loads, even when Reload is unavailable', () => {
  const html = reloadButton({ loading: true, canStop: true, disabled: true })
  expect(html).toContain('aria-label="Stop loading"')
  expect(html).toContain('title="Stop loading"')
  expect(html).not.toContain('disabled=""')
})

it('spins Reload when the computer cannot stop a load', () => {
  const html = reloadButton({ loading: true, canStop: false })
  expect(html).toContain('aria-label="Reload"')
  expect(html).toContain('aria-busy="true"')
  expect(html).toContain('motion-safe:animate-spin')
  expect(html).not.toContain('Stop loading')
})

it('announces a load only while it runs', () => {
  const loading = render(createElement(BrowserLoadProgress, { loading: true, progress: 0.55 }))
  expect(loading).toContain('role="progressbar"')
  const resting = render(createElement(BrowserLoadProgress, { loading: false }))
  expect(resting).not.toContain('progressbar')
  expect(resting).toContain('aria-hidden="true"')
})

const quietTab: BrowserTabState = {
  key: 'tab',
  url: 'http://192.168.1.20:3000/',
  title: 'LAN app',
  audible: false,
  muted: false,
  camera: false,
  microphone: false,
  screenSharing: false,
}
const activity = (state: Partial<BrowserTabState>) =>
  render(
    createElement(BrowserTabActivity, {
      title: 'LAN app',
      state: { ...quietTab, ...state },
    }),
  )

it.each([
  ['agent', { agent: true }],
  ['audio', { audible: true }],
  ['microphone', { microphone: true }],
  ['screen', { screenSharing: true }],
  ['camera', { camera: true }],
])('pulses the %s cue while it is live', (cue, state) => {
  const html = activity(state)
  expect(html).toContain(`data-browser-activity="${cue}"`)
  expect(html).toContain('motion-safe:animate-pulse')
})

it('keeps a muted tab still and shows nothing for a quiet one', () => {
  const muted = activity({ audible: true, muted: true })
  expect(muted).toContain('aria-label="Audio muted in LAN app"')
  expect(muted).not.toContain('animate-pulse')
  expect(activity({ loading: true })).not.toContain('Tab activity')
})
