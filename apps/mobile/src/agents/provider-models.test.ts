import { defaultTaskHarness, type ModelCatalog } from '@dovo/protocol'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { elements, hooks } from '../tasks/test-hooks'
import { ProviderModels } from './provider-models'

const test = vi.hoisted(() => ({ connected: true, state: {} as Record<string, unknown> }))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...(await import('../tasks/test-hooks')).hooks,
}))
vi.mock('react-native', () => ({ Pressable: 'Pressable', View: 'View' }))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('../runtime/connection/provider', () => ({
  useRuntimeSelector: (select: (runtime: unknown) => unknown) =>
    select({ connected: test.connected }),
}))
vi.mock('./use-model-catalog', () => ({
  useModelCatalog: () => ({ refresh: () => {}, canDiscover: test.connected, ...test.state }),
}))
vi.mock('./harness-icon', () => ({ HarnessIcon: 'HarnessIcon' }))
vi.mock('../ui/controls/icon', () => ({ Icon: 'Icon' }))
vi.mock('../ui/content/text', () => ({ Text: 'Text' }))
vi.mock('../ui/theme', () => ({ useTheme: () => ({ colors: {}, styles: {} }) }))

const empty: ModelCatalog = { models: [], reasoning: [] }
const offersDefault = (
  state: { catalog?: ModelCatalog; loading?: boolean; error?: string },
  connected = true,
) => {
  hooks.reset()
  test.connected = connected
  test.state = { catalog: null, loading: false, error: '', ...state }
  const list = hooks.render(() =>
    ProviderModels({
      choice: { id: 'harness:codex', name: 'Codex', provider: 'codex' },
      candidate: { ...defaultTaskHarness('codex'), model: '', id: 'agent', name: 'Codex' },
      selected: true,
      heading: false,
      query: '',
      favoritesOnly: false,
      preferences: { of: () => undefined, favoriteIds: () => [] } as never,
      disabled: false,
      manageHidden: false,
      showLegacy: false,
      onChoose: () => {},
      onResults: () => {},
      onStatus: () => {},
    }),
  )
  return elements(list).some((item) => item.name === 'Provider default')
}

beforeEach(() => hooks.reset())

it('offers only the provider default after the provider reports that it has no models', () => {
  expect(offersDefault({ catalog: empty })).toBe(true)
  expect(offersDefault({ loading: true })).toBe(false)
  expect(offersDefault({ error: 'Timed out' })).toBe(false)
  expect(offersDefault({}, false)).toBe(false)
  // A saved empty list still is an answer from the provider.
  expect(offersDefault({ catalog: empty, error: 'Timed out' })).toBe(true)
  expect(offersDefault({ catalog: empty }, false)).toBe(true)
})
