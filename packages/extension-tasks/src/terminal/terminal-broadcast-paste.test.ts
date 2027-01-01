import { createElement } from 'react'
import { mount } from '@dovo/extension-runtime/testing'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import type { TerminalPeer } from './terminal-paste'
import { TerminalSession } from './terminal-session'

/** Stands in for the canvas terminal and records what reaches the program. */
class FakeTerminal {
  static current: FakeTerminal
  pasted: string[] = []
  onUserInput: (text: string, paste: boolean) => void = () => {}
  onBeforePaste: (text: string) => boolean = () => true
  constructor() {
    FakeTerminal.current = this
  }
  connect = (_url: string, _signal: AbortSignal, onOpen: () => void) => {
    onOpen()
    return new Promise<void>((resolve) => {
      this.disconnect = resolve
    })
  }
  disconnect = () => {}
  hasBracketedPaste = () => false
  onSelectionChange = () => ({ dispose() {} })
  paste(text: string) {
    this.pasted.push(text)
    this.onUserInput(text, true)
  }
  open() {}
  focus() {}
  dispose() {}
  configure() {}
  setVisible() {}
  setInputEnabled() {}
}

const store = {
  connection: { address: 'http://desk.lan:51464', token: 'device' },
  connected: true,
  activeRuntimeId: 'desk',
  request: async () => ({ ticket: 'ticket' }),
  snapshot: { terminals: [] },
}
let workspace: object
vi.mock('@dovo/terminal', () => ({
  BrowserTerminal: class {
    constructor() {
      return new FakeTerminal()
    }
  },
  openElectronTerminalPort: async () => undefined,
  terminalDropPaths: () => [],
}))
vi.mock('@dovo/studio-core', async (original) => ({
  ...(await original<typeof import('@dovo/studio-core')>()),
  useStudioTheme: () => ({}),
  useResolvedTheme: () => 'dark',
  useAppPreferences: () => ({ terminalFontFamily: '', terminalFontSize: 12 }),
}))
vi.mock('../workspace-selector', () => ({
  useSelectedWorkspace: (select: (value: object) => unknown) => select(workspace),
}))
vi.mock('../use-foreground-completion', () => ({ useForegroundCompletion: () => ({ error: '' }) }))
vi.mock('@dovo/studio-core/state', async () => ({
  useApplicationState: (await import('react')).useState,
}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText:
    () =>
    (text: string, values: Record<string, unknown> = {}) =>
      text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key])),
}))
vi.mock('@dovo/studio-ui/terminal-fonts', () => ({ terminalFontSources: [] }))
vi.mock('@dovo/studio-ui/clipboard', () => ({
  copyTextToClipboard: async () => {},
  readTextFromClipboard: async () => '',
}))
vi.mock('./terminal-live-pill', () => ({ TerminalLivePill: () => null }))
vi.mock('./terminal-find-bar', () => ({ TerminalFindBar: () => null }))
vi.mock('@dovo/studio-ui', () => ({
  Button: 'button',
  Checkbox: 'input',
  Dialog: 'dialog',
  DialogContent: 'div',
  DialogDescription: 'p',
  DialogTitle: 'h2',
  ContextMenu: {
    Root: 'menu',
    Trigger: 'div',
    Content: 'div',
    Item: 'div',
    CheckboxItem: 'div',
    Separator: 'hr',
    Label: 'div',
    Sub: 'div',
    SubTrigger: 'div',
    SubContent: 'div',
  },
}))

const receiver = () => {
  const received: string[] = []
  const peer = {
    connected: true,
    send: (text: string) => received.push(text),
    hasBracketedPaste: () => false,
    canReceive: () => peer.connected,
  }
  return { peer: peer as TerminalPeer & { connected: boolean }, received }
}
type Session = Partial<Parameters<typeof TerminalSession>[0]>
const session = (props: Session) =>
  createElement(TerminalSession, { id: 'source', active: true, ...props })

beforeEach(() => {
  workspace = store
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setInterval, clearInterval }))
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }))
})

/** Opens the confirmation for two lines that go to the source and one receiver. */
async function confirmBroadcast() {
  const { peer, received } = receiver()
  const broadcast = { broadcastPeers: () => [peer] }
  const screen = mount(session(broadcast), { createNode: () => ({ contains: () => false }) })
  const terminal = FakeTerminal.current
  await vi.waitFor(() => {
    screen.nodes()
    expect(terminal.onBeforePaste('git pull\npnpm install')).toBe(false)
    screen.get('Confirm multi-line paste')
  })
  return { screen, terminal, peer, received, broadcast }
}

it('sends a confirmed paste to the source and the receivers it named', async () => {
  const { screen, terminal, received } = await confirmBroadcast()
  expect(screen.text()).toContain('These 2 lines also go to 1 other terminals.')
  screen.click('Paste anyway')
  expect(terminal.pasted).toEqual(['git pull\npnpm install'])
  expect(received).toEqual(['git pull\npnpm install'])
  expect(screen.find('Confirm multi-line paste')).toBeUndefined()
})

it.each<[string, (open: Awaited<ReturnType<typeof confirmBroadcast>>) => void]>([
  [
    'becomes read-only',
    ({ screen, broadcast }) => screen.update(session({ ...broadcast, readOnly: true })),
  ],
  [
    'loses its computer',
    ({ screen, broadcast }) => {
      workspace = { ...store, connected: false }
      screen.update(session(broadcast))
    },
  ],
  ['disconnects', ({ terminal }) => terminal.disconnect()],
  [
    'gets another receiver',
    ({ screen, peer }) => screen.update(session({ broadcastPeers: () => [peer, receiver().peer] })),
  ],
  ['loses its receiver', ({ screen }) => screen.update(session({ broadcastPeers: () => [] }))],
])('withdraws the confirmation when the source %s', async (_, change) => {
  const open = await confirmBroadcast()
  change(open)
  await vi.waitFor(() => expect(open.screen.find('Confirm multi-line paste')).toBeUndefined())
  expect(open.screen.text()).toContain('Nothing was pasted.')
  expect(open.terminal.pasted).toEqual([])
  expect(open.received).toEqual([])
})

it('checks the receivers again when the paste is sent', async () => {
  const { screen, terminal, peer, received } = await confirmBroadcast()
  peer.connected = false
  screen.click('Paste as single line')
  expect(terminal.pasted).toEqual([])
  expect(received).toEqual([])
  expect(screen.text()).toContain('Nothing was pasted.')
})
