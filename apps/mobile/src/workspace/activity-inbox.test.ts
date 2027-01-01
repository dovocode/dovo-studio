import { responses, type AttentionRuntimeSource, type DecisionDeckItem } from '@dovo/protocol'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { elements, hooks } from '../tasks/test-hooks'
import { MobileActivityInbox } from './activity-inbox'

type Overview = {
  profile: { id: string; name: string }
  connected: boolean
  error: string | null
  snapshot: { decisionDeckSupported?: boolean } | null
}
const test = vi.hoisted(() => ({
  overviews: [] as unknown[],
  dismissed: [] as string[],
  call: vi.fn<() => Promise<unknown>>(async () => ({ ok: true })),
  readRuntime: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ ok: true })),
}))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...(await import('../tasks/test-hooks')).hooks,
}))
vi.mock('react-native', () => ({ Platform: { OS: 'ios' }, Pressable: 'Pressable', View: 'View' }))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('../runtime/connection/provider', () => ({
  useRuntime: () => ({
    // The selected computer is online and supports the deck, but owns none of the cards.
    connected: true,
    snapshot: { decisionDeckSupported: true },
    profile: { id: 'active', name: 'Active' },
    overviews: test.overviews,
    call: test.call,
    readRuntime: test.readRuntime,
  }),
}))
vi.mock('../runtime/preferences/app-preferences', () => {
  const preferences = () => ({ inboxReadKeys: [], inboxDismissedKeys: test.dismissed })
  return {
    readMobilePreferences: preferences,
    useMobilePreferences: preferences,
    updateMobilePreferences: (next: { inboxDismissedKeys?: string[] }) => {
      if (next.inboxDismissedKeys) test.dismissed = next.inboxDismissedKeys
    },
  }
})
vi.mock('./decision-deck-mobile', async () => ({
  MobileCapabilityLeaseBadges: 'Leases',
  MobileDecisionDeck: 'Deck',
  projectDecisionDeckFromAttention: (await import('./decision-deck-logic'))
    .projectDecisionDeckFromAttention,
}))
vi.mock('../ui/layout/scroll', () => ({ AppFlatList: 'List', AppScrollView: 'Scroll' }))
vi.mock('../ui/content/empty-state', () => ({ EmptyState: 'EmptyState' }))
vi.mock('../ui/content/format-date', () => ({ formatShortDate: String }))
vi.mock('../ui/content/text', () => ({ Text: 'Text' }))
vi.mock('../ui/controls/action', () => ({ Action: 'Action' }))
vi.mock('../ui/controls/chip', () => ({ Chip: 'Chip' }))
vi.mock('../ui/controls/icon', () => ({ Icon: 'Icon' }))
vi.mock('../ui/theme', () => ({ useTheme: () => ({ colors: {}, styles: {} }) }))

const overview = (id: string, change: Partial<Overview> = {}): Overview => ({
  profile: { id, name: id },
  connected: true,
  error: null,
  snapshot: { decisionDeckSupported: true },
  ...change,
})
const source = (offline = false): AttentionRuntimeSource => ({
  runtimeId: 'owner',
  runtimeName: 'Owner',
  offline,
  tasks: [
    { id: 'task', title: 'Release', createdAt: '2026-12-01T10:00:00.000Z', status: 'running' },
  ] as unknown as AttentionRuntimeSource['tasks'],
  automations: [],
  runs: [],
  pendingApprovals: [
    { id: 'approval', taskId: 'task', title: 'Deploy', createdAt: '2026-12-01T10:00:00.000Z' },
  ] as AttentionRuntimeSource['pendingApprovals'],
})
const render = (sources: AttentionRuntimeSource[]) =>
  elements(hooks.render(() => MobileActivityInbox({ sources, onOpenEntry: () => {} })))
const openDeck = (sources: AttentionRuntimeSource[]) => {
  const toggle = render(sources).find((item) =>
    /Decision Deck/i.test(String(item.label ?? item.accessibilityLabel)),
  )!
  ;(toggle.onPress as () => void)()
  return render(sources)
}
const resolution = { itemId: 'card', requestId: 'request', decision: 'approve', resolvedAt: '' }
async function approve(sources = [source()]) {
  const deck = openDeck(sources).find((item) => item.component === 'Deck')!
  const [card] = deck.items as DecisionDeckItem[]
  await (deck.onResolve as (item: unknown, value: unknown) => Promise<void>)(card, resolution)
  return { card: card!, texts: render(sources).map((item) => item.children) }
}

beforeEach(() => {
  hooks.reset()
  test.dismissed = []
  test.overviews = [overview('active'), overview('owner')]
  test.call.mockClear()
  test.readRuntime.mockReset().mockResolvedValue({ ok: true })
})

it('sends a decision to the computer that owns the card and then dismisses it', async () => {
  const { card } = await approve()
  expect(test.readRuntime).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ id: 'owner' }),
    '/api/decision-deck/resolve',
    resolution,
    responses.ok,
    'POST',
  )
  expect(test.call).not.toHaveBeenCalled()
  expect(test.dismissed).toEqual([card.id])
})

it.each([
  ['offline', { connected: false, error: 'Timed out' }, 'This computer is offline.'],
  ['still connecting', { connected: false }, 'Connecting…'],
  ['outdated', { snapshot: {} }, 'Decision Deck requires a newer computer runtime'],
])('keeps the card when its computer is %s', async (_name, change, notice) => {
  test.overviews = [overview('active'), overview('owner', change)]
  const { texts } = await approve()
  expect(test.readRuntime).not.toHaveBeenCalled()
  expect(test.dismissed).toEqual([])
  expect(texts).toContain(notice)
})

it('keeps the card when the owner rejects the decision', async () => {
  test.readRuntime.mockRejectedValue(new Error('Decision expired or resolved'))
  const { texts } = await approve()
  expect(test.dismissed).toEqual([])
  expect(texts).toContain('Decision expired or resolved')
})

it('asks for an update only after a connected computer proves that it is outdated', () => {
  const supported = (overviews: Overview[]) => {
    hooks.reset()
    test.overviews = overviews
    return openDeck([source()]).find((item) => item.component === 'Deck')?.supported
  }
  expect(supported([overview('owner', { snapshot: {} })])).toBe(false)
  expect(supported([overview('owner', { connected: false, snapshot: {} })])).toBe(true)
})

it('shows that computers are connecting before it reports that none is connected', () => {
  const title = (error: string | null) => {
    hooks.reset()
    test.overviews = [overview('owner', { connected: false, error, snapshot: null })]
    const empty = { ...source(true), tasks: [], pendingApprovals: [] }
    return openDeck([empty]).find((item) => item.component === 'EmptyState')?.title
  }
  expect(title(null)).toBe('Connecting to your computers.')
  expect(title('Timed out')).toBe('No computer is connected')
})
