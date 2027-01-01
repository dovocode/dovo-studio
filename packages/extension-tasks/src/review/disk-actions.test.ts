import { createElement } from 'react'
import { ConfirmationContext, createTask, type ConfirmationOptions } from '@dovo/studio-core'
import { mount } from '@dovo/extension-runtime/testing'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { DiskActions } from './disk-actions'

const request = vi.fn(async (_path: string, _input: object) => ({ ok: true, revision: 1 }))
const store = { connected: true, request, workspace: { tasks: [], repositories: [] }, snapshot: {} }
vi.mock('@dovo/studio-core', async (original) => ({
  ...(await original<typeof import('@dovo/studio-core')>()),
  useWorkspace: () => store,
  useStudioHost: () => ({}),
}))
// useConfirmation reads the workspace through its own module.
vi.mock('../../../studio-core/src/workspace/context', async (original) => ({
  ...(await original<object>()),
  useWorkspace: () => store,
}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText:
    () =>
    (text: string, values: Record<string, unknown> = {}) =>
      text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key])),
}))
vi.mock('@dovo/studio-ui', () => ({ Button: 'button' }))

const task = createTask({ repositoryId: 'repo', title: 'Thread', agentId: '', objective: '' })
const file = (path: string) => ({ path, before: 'a', after: 'b', viewed: false })
let asked: { options: ConfirmationOptions; signal: AbortSignal; answer: (yes: boolean) => void }[]
const actions = (path: string, taskId = task.id) =>
  createElement(
    ConfirmationContext.Provider,
    {
      value: (options, signal) =>
        // StudioConfirmationProvider also closes the dialog and answers no when it is withdrawn.
        new Promise((answer) => {
          signal.addEventListener('abort', () => answer(false))
          asked.push({ options, signal, answer })
        }),
    },
    createElement(DiskActions, { task: { ...task, id: taskId }, file: file(path) }),
  )
beforeEach(() => {
  asked = []
  request.mockClear()
})

it('names the full path and discards only after the confirmation', async () => {
  const screen = mount(actions('packages/web/src/index.ts'))
  screen.click('Discard file changes')
  await vi.waitFor(() => expect(asked).toHaveLength(1))
  expect(asked[0]!.options.title).toBe('Discard changes to packages/web/src/index.ts?')
  expect(request).not.toHaveBeenCalled()
  asked[0]!.answer(true)
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce())
  expect(request.mock.calls[0]!.slice(0, 2)).toEqual([
    '/api/tasks/file/restore',
    { id: task.id, path: 'packages/web/src/index.ts' },
  ])
})

it.each([
  ['file', 'packages/api/src/index.ts', task.id],
  ['thread', 'packages/web/src/index.ts', 'other-thread'],
])('withdraws the confirmation when another %s is selected', async (_, path, taskId) => {
  const screen = mount(actions('packages/web/src/index.ts'))
  screen.click('Discard file changes')
  await vi.waitFor(() => expect(asked).toHaveLength(1))
  screen.update(actions(path, taskId))
  expect(asked[0]!.signal.aborted).toBe(true)
  // A late "yes" and a return to the first file must both discard nothing.
  asked[0]!.answer(true)
  screen.update(actions('packages/web/src/index.ts'))
  await new Promise((resolve) => setImmediate(resolve))
  expect(request).not.toHaveBeenCalled()
  expect(asked).toHaveLength(1)
})
