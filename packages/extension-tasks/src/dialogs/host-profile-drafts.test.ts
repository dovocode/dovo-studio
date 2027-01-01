import { cloneElement, createElement, type ReactElement } from 'react'
import { Schema } from 'effect'
import { mount } from '@dovo/extension-runtime/testing'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { FrontierLabsDialog } from '../detail/frontier-labs-dialog'
import { HostProfilePanel } from './competitive-settings-panels'
import { createHostSettings } from './host-settings-requests'

let store: object
vi.mock('@dovo/studio-core', async (original) => ({
  ...(await original<typeof import('@dovo/studio-core')>()),
  useWorkspaceSelector: (select: (value: object) => unknown) => select(store),
}))
vi.mock('@dovo/studio-core/interface-language', () => {
  const text = (value: string) => value
  return { useInterfaceText: () => text }
})
vi.mock('@dovo/studio-ui', () => ({
  Button: 'button',
  Checkbox: 'input',
  Dialog: 'div',
  DialogContent: 'div',
  DialogDescription: 'p',
  DialogHeader: 'header',
  DialogTitle: 'h2',
  FormField: ({
    label,
    children,
  }: {
    label: string
    children: ReactElement<{ 'aria-label'?: string }>
  }) => cloneElement(children, { 'aria-label': label }),
  Input: 'input',
  Textarea: 'textarea',
}))

/** A computer that, like the runtime, keeps each profile field a request leaves out. */
function computer(name: string) {
  let profile = { aboutMe: name, globalAgentRules: 'Use pnpm.', updatedAt: '2027-01-01T10:00:00Z' }
  const request = (async (path: string, input: object, schema: Schema.Codec<unknown, unknown>) => {
    if (path === '/api/runtime/user-profile') profile = { ...profile, ...input }
    return Schema.decodeUnknownSync(schema)(
      path === '/api/runtime/user-profile' ? { profile } : { scorecard: [] },
    )
  }) as WorkspaceContextValue['request']
  return { request, profile: () => profile }
}

async function openProfile(request: WorkspaceContextValue['request']) {
  const { profile } = createHostSettings(request)
  await profile.load()
  const screen = mount(createElement(HostProfilePanel, { setting: profile, connected: true }))
  const save = async () => {
    screen.click('Save host profile')
    await vi.waitFor(() => expect(screen.text()).toContain('Saved.'))
  }
  return { screen, save }
}

it('keeps the fields two clients edit independently', async () => {
  const host = computer('Freelance lead')
  const [laptop, desktop] = await Promise.all([
    openProfile(host.request),
    openProfile(host.request),
  ])
  laptop.screen.type('About me', 'Works in Utrecht')
  desktop.screen.type('Global agent rules', 'Never force-push.')
  await laptop.save()
  await desktop.save()
  expect(host.profile()).toMatchObject({
    aboutMe: 'Works in Utrecht',
    globalAgentRules: 'Never force-push.',
  })
  expect(desktop.screen.get('About me').props.value).toBe('Works in Utrecht')

  desktop.screen.type('About me', 'Works in Ghent')
  await desktop.save()
  laptop.screen.type('Global agent rules', 'Ask first.')
  await laptop.save()
  expect(host.profile()).toMatchObject({
    aboutMe: 'Works in Ghent',
    globalAgentRules: 'Ask first.',
  })
  expect(laptop.screen.get('About me').props.value).toBe('Works in Ghent')
  expect(laptop.screen.get('Save host profile').props.disabled).toBe(true)
})

const workspaceOf = (runtimeId: string, request: WorkspaceContextValue['request']) => ({
  activeRuntimeId: runtimeId,
  request,
  connected: true,
  workspace: { tasks: [], repositories: [] },
  snapshot: { hostProfileAndAuditExportSupported: true },
})
const dialog = () => createElement(FrontierLabsDialog, { open: true, onOpenChange: () => {} })

beforeEach(() => {
  store = workspaceOf('laptop', computer('Laptop').request)
})

it('keeps unsaved host edits while another tool tab is open', async () => {
  const screen = mount(dialog())
  screen.click('Pairing & Host')
  await vi.waitFor(() => expect(screen.get('About me').props.value).toBe('Laptop'))
  screen.type('About me', 'Unsaved words')
  screen.click('Model scorecard')
  expect(screen.nodes().some((node) => node.props.hidden === true)).toBe(true)
  screen.click('Pairing & Host')
  expect(screen.nodes().some((node) => node.props.hidden === true)).toBe(false)
  expect(screen.get('About me').props.value).toBe('Unsaved words')
})

it('never carries unsaved host edits to another computer', async () => {
  const screen = mount(dialog())
  screen.click('Pairing & Host')
  await vi.waitFor(() => screen.get('About me'))
  screen.type('About me', 'Unsaved words')
  store = workspaceOf('server', computer('Server').request)
  screen.update(dialog())
  await vi.waitFor(() => expect(screen.get('About me').props.value).toBe('Server'))
})
