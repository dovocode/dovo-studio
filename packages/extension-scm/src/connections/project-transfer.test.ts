import { createElement } from 'react'
import type { Repository } from '@dovo/protocol'
import { mount } from '../../../extension-runtime/src/testing'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { ProjectTransferSettings } from './project-transfer'

type Reply = { resolve: (value: object) => void; reject: (error: Error) => void }
let targetReads: Reply[]
const request = (path: string) => {
  if (path === '/api/scm/project-transfer/targets')
    return new Promise((resolve, reject) => {
      targetReads.push({ resolve, reject })
    })
  if (path === '/api/scm/project-transfer/inspect')
    return Promise.resolve({ files: 1, bytes: 1, ignoredFiles: [] })
  return Promise.resolve({ ok: true, worktrees: [] })
}
let store: object
vi.mock('@dovo/studio-core', () => ({
  useWorkspace: () => store,
  useStudioHost: () => ({ navigate: () => {} }),
}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('./thread-move-review', () => ({
  ThreadMoveReviewDetails: () => null,
  useThreadMoveReview: () => undefined,
}))
vi.mock('@dovo/studio-ui', () => ({
  Button: 'button',
  Checkbox: 'input',
  Dialog: () => null,
  DialogContent: 'div',
  DialogTitle: 'h2',
  FormField: 'label',
  Input: 'input',
  SearchField: 'input',
  Select: 'div',
  SelectContent: 'div',
  SelectItem: 'option',
  SelectTrigger: 'button',
  SelectValue: () => null,
}))

const repository: Repository = { id: 'api', name: 'api', path: '/api', branch: 'main' }
const panel = () => createElement(ProjectTransferSettings, { repository, initiallyOpen: true })
const loading = 'Loading computers…'
const pairing = 'Pair another computer'
const update = 'Update this computer to copy projects to another computer.'
const supported = { runtimeId: 'desk', projectTransfersSupported: true }
beforeEach(() => {
  targetReads = []
  store = {
    connected: true,
    syncError: null,
    snapshot: supported,
    request,
    runtimes: [],
    runtimeRegistry: { profiles: [] },
  }
})
const readStarted = () => vi.waitFor(() => expect(targetReads).toHaveLength(1))

it('asks to pair another computer only after the list loads empty', async () => {
  const screen = mount(panel())
  await readStarted()
  expect(screen.text()).toContain(loading)
  expect(screen.text()).not.toContain(pairing)
  targetReads[0]!.resolve([])
  await vi.waitFor(() => expect(screen.text()).toContain(pairing))
  expect(screen.text()).not.toContain(loading)
})

it('lists the paired computers without a pairing prompt', async () => {
  const screen = mount(panel())
  await readStarted()
  targetReads[0]!.resolve([{ id: 'laptop', name: 'Laptop' }])
  await vi.waitFor(() => expect(screen.find('Laptop')).toBeDefined())
  expect(screen.text()).not.toContain(pairing)
  expect(screen.text()).not.toContain(loading)
})

it('reports a failed read instead of asking to pair', async () => {
  const screen = mount(panel())
  await readStarted()
  targetReads[0]!.reject(new Error('The request timed out.'))
  await vi.waitFor(() => expect(screen.text()).toContain('The request timed out.'))
  expect(screen.text()).not.toContain(pairing)
  expect(screen.text()).not.toContain(loading)
})

it.each([
  [
    'offline',
    { connected: false, syncError: 'Connection refused', snapshot: null },
    'This computer is offline. Reconnect it to see the computers it can copy to.',
  ],
  ['waking', { connected: false, snapshot: null }, 'Connecting…'],
  ['outdated', { snapshot: {} }, update],
])('explains a computer that is %s', (_, state, message) => {
  store = { ...store, ...state }
  const text = mount(panel()).text()
  expect(text).toContain(message)
  expect(text.includes(update)).toBe(message === update)
})

it('loads the computers when the snapshot arrives after the panel opens', async () => {
  const ready = store
  store = { ...store, connected: false, snapshot: null }
  const screen = mount(panel())
  expect(targetReads).toHaveLength(0)
  store = ready
  screen.update(panel())
  await readStarted()
  targetReads[0]!.resolve([{ id: 'laptop', name: 'Laptop' }])
  await vi.waitFor(() => expect(screen.find('Laptop')).toBeDefined())
})
