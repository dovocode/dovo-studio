import { createElement, type ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { PairingClient } from './pairing-client'
import { mount } from './testing'

let scans: string[]
let scanResult: () => Promise<object>
let olderEdits: { owner: string; answer: (edits: string[]) => void }[]
const edit = (id: string) => ({
  id,
  createdAt: '2027-01-01',
  patch: { collection: 'agents', id, changes: {} },
  host: null,
})
const readRuntime = async (profile: { id: string }, path: string) => {
  if (path === '/api/runtime/lan-discover') {
    scans.push(profile.id)
    return scanResult()
  }
  if (path === '/api/workspace/recovered-edits')
    return { edits: [edit(`newest on ${profile.id}`)], nextCursor: '100' }
  if (path.startsWith('/api/workspace/recovered-edits?cursor='))
    return new Promise((resolve) => {
      olderEdits.push({
        owner: profile.id,
        answer: (ids) => resolve({ edits: ids.map(edit) }),
      })
    })
  return {}
}
const computer = (id: string, connected = true) => ({
  profile: { id, name: id, connection: { address: `http://${id}.lan:51464`, token: id } },
  connected,
  snapshot: { lanDiscoverySupported: true },
})
let runtimes: ReturnType<typeof computer>[]

vi.mock('./workspace-selector', () => ({
  useSelectedWorkspace: (select: (value: object) => unknown) =>
    select({
      readRuntime,
      runtimes,
      runtimeRegistry: { profiles: [] },
      mutationStatus: () => ({ pending: 0 }),
    }),
}))
vi.mock('@dovo/studio-core/state', async () => ({
  useApplicationState: (await import('react')).useState,
}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('./computer-updates', () => ({ ComputerUpdates: () => null }))
vi.mock('./linux-setup-guide', () => ({ LinuxSetupGuide: () => null }))
vi.mock('./saved-actions', () => ({ SavedActions: () => null }))
vi.mock('./locked-use/quick-unlock-dialog', () => ({ QuickUnlockDialog: () => null }))
vi.mock('./recovered-edit-details', () => ({ RecoveredEditDetails: () => null }))
vi.mock('@dovo/studio-ui/runtime-icon', () => ({ RuntimeIcon: () => null }))
vi.mock('./runtime-pins', () => ({
  isRuntimePinned: () => false,
  orderRuntimeOverviews: (entries: unknown) => entries,
  togglePinnedRuntime: () => {},
  usePinnedRuntimeOverrides: () => ({}),
}))
vi.mock('@dovo/studio-ui', () => ({
  Button: 'button',
  Dialog: ({ open, children, ...props }: { open: boolean; children: ReactNode }) =>
    open ? createElement('dialog', props, children) : null,
  DialogContent: 'div',
  DialogDescription: 'p',
  DialogTitle: 'h2',
  Disclosure: ({ title }: { title: ReactNode }) => title,
  FormField: 'label',
  Input: 'input',
  DropdownMenu: {
    Root: 'menu',
    Trigger: 'div',
    Content: 'div',
    Item: 'button',
    Separator: 'hr',
  },
  cn: (...names: unknown[]) => names.filter(Boolean).join(' '),
}))

beforeEach(() => {
  scans = []
  olderEdits = []
  scanResult = async () => ({ runtimes: [] })
  runtimes = [computer('desk')]
})
const settled = () => new Promise((resolve) => setTimeout(resolve))
type Screen = ReturnType<typeof mount>
const panel = () => createElement(PairingClient, { onManage: () => {} })
const closeDialog = (screen: Screen) => {
  const dialog = screen.nodes().find((node) => node.type === 'dialog')
  ;(dialog!.props.onOpenChange as (open: boolean) => void)(false)
}
/** Lets every retry an effect could start run before the test looks at the result. */
async function idle(screen: Screen) {
  for (let round = 0; round < 5; round++) {
    screen.nodes()
    await settled()
  }
}

it('tries a failed network scan again only when asked', async () => {
  scanResult = async () => {
    throw new Error('Network discovery is blocked.')
  }
  const screen = mount(panel())
  screen.click('Connect computer')
  await idle(screen)
  expect(scans).toEqual(['desk'])
  expect(screen.text()).toContain('Network discovery is blocked.')

  screen.click('Scan network')
  await idle(screen)
  expect(scans).toEqual(['desk', 'desk'])
})

it('scans once for each opening and each computer that runs the scan', async () => {
  const screen = mount(panel())
  await idle(screen)
  expect(scans).toEqual([])
  screen.click('Connect computer')
  await idle(screen)
  runtimes = [computer('desk', false), computer('server')]
  screen.update(panel())
  await idle(screen)
  expect(scans).toEqual(['desk', 'server'])
  closeDialog(screen)
  await idle(screen)
  screen.click('Connect computer')
  await idle(screen)
  expect(scans).toEqual(['desk', 'server', 'server'])
})

async function loadOlder() {
  const screen = mount(panel())
  screen.click('Recovered edits')
  await idle(screen)
  expect(screen.text()).toContain('agents/newest on desk')
  screen.click('Load older edits')
  await idle(screen)
  expect(olderEdits.map(({ owner }) => owner)).toEqual(['desk'])
  return screen
}

it('adds older edits to the open dialog', async () => {
  const screen = await loadOlder()
  olderEdits[0]!.answer(['older'])
  await idle(screen)
  expect(screen.text()).toContain('agents/newest on desk')
  expect(screen.text()).toContain('agents/older')
  expect(screen.find('Load older edits')).toBeUndefined()
})

it('stays closed when older edits arrive after the dialog was closed', async () => {
  const screen = await loadOlder()
  closeDialog(screen)
  olderEdits[0]!.answer(['older'])
  await idle(screen)
  expect(screen.nodes().some((node) => node.type === 'dialog')).toBe(false)
})
