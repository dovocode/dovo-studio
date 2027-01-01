import { Effect } from 'effect'
import type { ReactNode } from 'react'
import { expect, it, vi } from 'vite-plus/test'
import { elements, hooks } from '../test-hooks'
import type { ShortcutInput } from '../../shell/shortcuts'
import type { ShareEdit } from '../../shell/shared-inbox'
import { ShareInboxSheet } from './share-inbox-sheet'

const computer = (id: string, connected: boolean) => ({
  connected,
  profile: { id, name: id, connection: { address: 'http://' + id } },
  snapshot: {
    workspace: {
      repositories: [{ id: 'repo', name: 'Project' }],
      tasks: [
        {
          id: 'thread',
          title: 'Review',
          status: 'review',
          messages: [],
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
    },
    directMessageSupported: true,
    promptQueueStagingSupported: true,
  },
})
const send = vi.fn<(...args: unknown[]) => Effect.Effect<never, Error>>(() =>
  Effect.fail(new Error('Retry')),
)
const runtime = {
  overviews: [computer('mac', true), computer('pc', true)],
  readRuntimeEffect: send,
}
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...(await import('../test-hooks')).hooks,
}))
vi.mock('react-native', () => ({
  Image: 'Image',
  Pressable: 'Pressable',
  View: 'View',
  TextInput: 'TextInput',
  useWindowDimensions: () => ({ height: 640 }),
}))
vi.mock('expo-crypto', () => ({ randomUUID: () => 'message-id' }))
vi.mock('expo-file-system', () => ({ File: 'File' }))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('../../runtime/connection/provider', () => ({
  useRuntime: () => runtime,
  useRuntimeRef: () => ({ current: runtime }),
}))
vi.mock('../../runtime/connection/creation-target', () => ({ CreationTarget: 'CreationTarget' }))
vi.mock('../../runtime/state/application-state', async () => ({
  useApplicationState: (await import('react')).useState,
}))
vi.mock('../../ui/layout/scroll', () => ({ AppScrollView: 'ScrollView' }))
vi.mock('../../ui/layout/sheet', () => ({ Sheet: 'Sheet' }))
vi.mock('../../ui/controls/action', () => ({ Action: 'Action' }))
vi.mock('../../ui/controls/field', () => ({ SearchField: 'SearchField' }))
vi.mock('../../ui/controls/icon', () => ({ Icon: 'Icon' }))
vi.mock('../../ui/theme', () => ({ useTheme: () => ({ colors: {}, styles: {} }) }))
vi.mock('../../ui/content/text', () => ({ Text: 'Text' }))
vi.mock('../composer/optimize-attachment-image', () => ({}))
vi.mock('./new-task', () => ({ NewTask: 'NewTask' }))

const initial: ShortcutInput = {
  source: 'share',
  id: 'share',
  text: 'Start fix:\nCrash',
  title: 'Shared',
  agentId: '',
  repositoryId: '',
  shareIntent: 'start_fix',
  destination: { kind: 'existing', runtimeId: 'mac', threadId: 'thread' },
}
const saveShare = vi.fn<(id: string, edit: ShareEdit) => Promise<void>>()
const render = (input = initial) => {
  const view = hooks.render(() =>
    ShareInboxSheet({
      initial: input,
      preferredThread: null,
      saveShare,
      onDone: () => {},
      onCancel: () => {},
      onRetryShare: () => {},
    }),
  )
  const footer = elements(view.props.footer)
  const controls = elements(view)
  return {
    footer,
    controls,
    send: footer.find((element) => element.label === 'Send to thread'),
    change: (component: string, value: string) => {
      const field = controls.find((element) => element.component === component)!
      ;(field.onChangeText as (next: string) => void)(value)
    },
  }
}

it('keeps new-thread shares on New thread even when a recent thread is available', () => {
  hooks.reset()
  const view = render({ ...initial, destination: { kind: 'new' } })
  expect(view.footer.some((element) => element.label === 'Continue')).toBe(true)
  expect(view.send).toBeUndefined()
})

it('preserves edits across disconnects, rejects hidden targets and saves the retry before sending', async () => {
  hooks.reset()
  render().change('TextInput', 'Edited')
  runtime.overviews = [computer('mac', false), computer('pc', true)]
  expect(render().send).toBeUndefined()
  runtime.overviews = [computer('mac', true), computer('pc', true)]
  const restored = render()
  expect(restored.controls.some((element) => element.value === 'Edited')).toBe(true)
  expect(restored.footer.some((element) => element.children === 'Review · mac')).toBe(true)
  restored.change('SearchField', 'pc')
  const hidden = render()
  expect(hidden.send?.disabled).toBe(true)
  ;(hidden.send!.onPress as () => void)()
  expect(saveShare).not.toHaveBeenCalled()
  hidden.change('SearchField', '')
  saveShare.mockRejectedValueOnce(new Error('Disk full'))
  ;(render().send!.onPress as () => void)()
  await vi.waitFor(() =>
    expect(render().controls.some((el) => el.children === 'Disk full')).toBe(true),
  )
  expect(send).not.toHaveBeenCalled()
  let release!: () => void
  saveShare.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      release = resolve
    }),
  )
  ;(render().send!.onPress as () => void)()
  await vi.waitFor(() => expect(saveShare).toHaveBeenCalledTimes(2))
  expect(saveShare).toHaveBeenLastCalledWith('share', {
    text: 'Edited',
    destination: initial.destination,
    shareAttempt: { intent: 'send', messageId: 'message-id' },
  })
  expect(send).not.toHaveBeenCalled()
  release()
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  expect(send.mock.calls[0]?.[2]).toMatchObject({
    text: 'Edited',
    id: 'thread',
    messageId: 'message-id',
  })
})

it('stops delivery when the target disconnects while the device is saving', async () => {
  hooks.reset()
  send.mockClear()
  runtime.overviews = [computer('mac', true), computer('pc', true)]
  saveShare.mockImplementationOnce(async () => {
    runtime.overviews = [computer('mac', false), computer('pc', true)]
  })
  ;(render().send!.onPress as () => void)()
  await vi.waitFor(() => {
    const view = render()
    expect(view.controls.some((el) => el.children === 'Computer offline')).toBe(true)
    expect(view.send).toBeUndefined()
  })
  expect(send).not.toHaveBeenCalled()
  runtime.overviews = [computer('mac', true), computer('pc', true)]
  expect(render().send?.disabled).toBe(false)
})

it('saves the chosen new thread destination and checks it again before creation', async () => {
  hooks.reset()
  const input: ShortcutInput = { ...initial, destination: { kind: 'new' } }
  render(input).change('TextInput', 'Edited')
  const next = render(input).footer.find((item) => item.label === 'Continue')!
  ;(next.onPress as () => void)()
  const picker = render(input).controls.find((item) => item.component === 'CreationTarget')!
  const create = (picker.children as (runtimeId: string) => ReactNode)('pc')
  const task = elements(create).find((item) => item.component === 'NewTask')!
  const beforeCreate = task.beforeCreate as (repositoryId: string) => Promise<void>
  saveShare.mockImplementationOnce(async () => {
    runtime.overviews = [computer('mac', true), computer('pc', false)]
  })
  await expect(beforeCreate('repo')).rejects.toThrow('Computer offline')
  expect(saveShare).toHaveBeenLastCalledWith('share', {
    text: 'Edited',
    repositoryId: 'repo',
    destination: { kind: 'new', runtimeId: 'pc' },
  })
  runtime.overviews = [computer('mac', true), computer('pc', true)]
  await expect(beforeCreate('gone')).rejects.toThrow('Choose an available project')
  await expect(beforeCreate('repo')).resolves.toBeUndefined()
})
