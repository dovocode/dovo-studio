import { createElement } from 'react'
import type { PreviewDevice } from '@dovo/studio-core'
import { mount } from '@dovo/extension-runtime/testing'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { PhysicalControls } from './physical-controls'

type Reply = { resolve: (value: object) => void; reject: (error: Error) => void }
let replies: Record<string, Reply>
const request = (_path: string, input: { id: string }) =>
  new Promise((resolve, reject) => {
    replies[input.id] = { resolve, reject }
  })
let store: object
vi.mock('../workspace-selector', () => ({
  useSelectedWorkspace: (select: (value: object) => unknown) => select(store),
}))
vi.mock('@dovo/studio-core', async (original) => ({
  ...(await original<typeof import('@dovo/studio-core')>()),
  useConfirmation: () => async () => true,
}))
vi.mock('@dovo/studio-core/state', async () => ({
  useApplicationState: (await import('react')).useState,
}))
vi.mock('@dovo/studio-ui', () => ({
  Button: 'button',
  ChoicePicker: 'select',
  IconButton: 'button',
  Input: 'input',
  Popover: {},
  Select: 'div',
  SelectContent: 'div',
  SelectItem: 'option',
  SelectTrigger: 'button',
  SelectValue: ({ placeholder }: { placeholder: string }) => placeholder,
  Toggle: 'input',
}))

const controls = (id: string, readinessState?: PreviewDevice['readinessState']) =>
  createElement(PhysicalControls, {
    taskId: 'thread',
    inline: true,
    device: { id, name: id, platform: 'ios', kind: 'physical', readinessState } as PreviewDevice,
  })
const label = (screen: ReturnType<typeof mount>) => screen.get('Installed app').text
beforeEach(() => {
  replies = {}
  store = { request, connected: true, connection: null, snapshot: {} }
})

it('says that no apps were found only after the device reports none', async () => {
  const screen = mount(controls('iphone'))
  expect(label(screen)).toBe('Loading apps…')
  replies.iphone!.resolve({ ok: true, apps: [] })
  await vi.waitFor(() => expect(label(screen)).toBe('No apps found'))
})

it('reports a failed read and recovers with Refresh', async () => {
  const screen = mount(controls('iphone'))
  replies.iphone!.reject(new Error('The device is locked.'))
  await vi.waitFor(() => expect(label(screen)).toBe('Could not load apps'))
  expect(screen.text()).toContain('The device is locked.')
  screen.click('Refresh installed apps')
  expect(label(screen)).toBe('Loading apps…')
  replies.iphone!.resolve({ ok: true, apps: [] })
  await vi.waitFor(() => expect(label(screen)).toBe('No apps found'))
})

it('shows that the computer is offline instead of an empty device', () => {
  store = { ...store, connected: false }
  expect(label(mount(controls('iphone')))).toBe('Computer offline')
})

it('keeps a pending read when only the readiness of the device changes', async () => {
  const screen = mount(controls('iphone', 'locked'))
  screen.update(controls('iphone', 'ready'))
  replies.iphone!.resolve({ ok: true, apps: [] })
  await vi.waitFor(() => expect(label(screen)).toBe('No apps found'))
})

it('does not fill the next device with the apps of the previous one', async () => {
  const screen = mount(controls('iphone'))
  screen.update(controls('ipad'))
  replies.iphone!.resolve({ ok: true, apps: [{ name: 'Mail', bundleId: 'com.mail' }] })
  await new Promise((resolve) => setImmediate(resolve))
  expect(screen.find('Mail')).toBeUndefined()
  expect(label(screen)).toBe('Loading apps…')
})
