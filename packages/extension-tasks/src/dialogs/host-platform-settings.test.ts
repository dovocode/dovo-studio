import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { Schema } from 'effect'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { HostProfilePanel, OtlpExportPanel } from './competitive-settings-panels'
import { createHostSettings } from './host-settings-requests'

vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText:
    () =>
    (text: string, values: Record<string, string> = {}) =>
      text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key])),
}))

const profilePath = '/api/runtime/user-profile'
const otlpPath = '/api/diagnostics/otlp/config'
const savedProfile = {
  aboutMe: 'Freelance lead',
  globalAgentRules: 'Use pnpm.\nNever force-push.',
  updatedAt: '2026-12-29T10:00:00.000Z',
}
const savedOtlp = {
  enabled: true,
  endpointUrl: 'http://collector.lan:4318',
  source: 'settings',
  includeTokenUsage: false,
  includeToolLatencies: true,
  includePluginErrors: true,
}

let responses: Record<string, unknown>
const sent: { path: string; input: unknown }[] = []
const request = (async (path: string, input: unknown, schema: Schema.Codec<unknown, unknown>) => {
  sent.push({ path, input })
  const response = responses[path]
  if (response instanceof Error) throw response
  return Schema.decodeUnknownSync(schema)(response)
}) as WorkspaceContextValue['request']

const profileHtml = (settings: ReturnType<typeof createHostSettings>, connected = true) =>
  renderToStaticMarkup(createElement(HostProfilePanel, { setting: settings.profile, connected }))
const otlpHtml = (settings: ReturnType<typeof createHostSettings>) =>
  renderToStaticMarkup(createElement(OtlpExportPanel, { setting: settings.otlp, connected: true }))

beforeEach(() => {
  sent.length = 0
  responses = { [profilePath]: { profile: savedProfile }, [otlpPath]: { config: savedOtlp } }
})

it('offers no field or Save button until the saved rules load', async () => {
  const settings = createHostSettings(request)
  expect(profileHtml(settings)).toContain('Loading the host profile')
  expect(profileHtml(settings)).not.toMatch(/<textarea|Save/)
  await settings.profile.load()
  expect(profileHtml(settings)).toContain('Use pnpm.\nNever force-push.')
  expect(profileHtml(settings)).toContain('Save host profile')
})

it('never sends blank defaults when the saved values could not be read', async () => {
  responses = {
    [profilePath]: new Error('The computer is offline.'),
    [otlpPath]: new Error('The computer is offline.'),
  }
  const settings = createHostSettings(request)
  await Promise.all([settings.profile.load(), settings.otlp.load()])
  await settings.profile.save({ aboutMe: '', globalAgentRules: '' })
  await settings.otlp.save({ ...savedOtlp, source: 'settings', enabled: false, endpointUrl: '' })
  expect(sent).toEqual([
    { path: profilePath, input: {} },
    { path: otlpPath, input: {} },
  ])
  for (const html of [profileHtml(settings), otlpHtml(settings)]) {
    expect(html).toContain('The computer is offline.')
    expect(html).toContain('Retry')
    expect(html).not.toMatch(/<textarea|<input|Save/)
  }
})

it('shows the saved values after Retry succeeds', async () => {
  responses[otlpPath] = new Error('Timed out')
  const settings = createHostSettings(request)
  await settings.otlp.load()
  responses[otlpPath] = { config: savedOtlp }
  await settings.otlp.load()
  expect(otlpHtml(settings)).toContain('value="http://collector.lan:4318"')
})

it('treats an unreadable response as a failed load', async () => {
  responses[otlpPath] = { config: { enabled: true } }
  const settings = createHostSettings(request)
  await settings.otlp.load()
  expect(settings.otlp.getState().status).toBe('failed')
})

it('keeps the loaded value and reports the reason when a save fails', async () => {
  const settings = createHostSettings(request)
  await settings.profile.load()
  responses[profilePath] = new Error('Human device required.')
  await settings.profile.save({ aboutMe: 'New', globalAgentRules: 'New' })
  expect(settings.profile.getState()).toEqual({
    status: 'loaded',
    value: savedProfile,
    save: { status: 'failed', error: 'Human device required.' },
  })
  expect(profileHtml(settings)).toContain('Not saved: Human device required.')
  expect(profileHtml(settings)).toContain('Retry save')
})

it('keeps the loaded form after a disconnect and does not read over it', async () => {
  const settings = createHostSettings(request)
  await settings.profile.load()
  expect(profileHtml(settings, false)).toContain('Use pnpm.')
  await settings.profile.load()
  expect(sent).toHaveLength(1)
})
