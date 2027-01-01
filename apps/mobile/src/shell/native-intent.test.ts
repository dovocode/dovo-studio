import { expect, it, vi } from 'vite-plus/test'
import { redirectSystemPath } from '../app/+native-intent'
import { threadReferenceLink } from '@dovo/protocol'
import OpenThreadRoute from '../app/(tabs)/(tasks)/open-thread'
import { elements, hooks } from '../tasks/test-hooks'
import { drafts, saveRuntimeDraft } from '../tasks/draft/runtime-drafts'

const params = { current: {} }
let rejectSave = false
vi.mock('expo-router', () => ({
  Redirect: 'Redirect',
  router: {},
  useLocalSearchParams: () => params.current,
}))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...(await import('../tasks/test-hooks')).hooks,
}))
vi.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'sha256' },
  digestStringAsync: async () => 'digest',
}))
vi.mock('react-native', () => ({ View: 'View', ActivityIndicator: 'Spinner' }))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('../ui/theme', () => ({ useTheme: () => ({ styles: {} }) }))
vi.mock('../ui/content/empty-state', () => ({ EmptyState: 'EmptyState' }))
vi.mock('../ui/controls/action', () => ({ Action: 'Action' }))
vi.mock('../runtime/connection/provider', () => ({
  useRuntime: () => ({
    ready: true,
    overviews: [
      {
        profile: { id: 'profile', connection: { runtimeId: 'computer' } },
        snapshot: { workspace: { tasks: [{ id: 'task', draft: 'Older' }] } },
      },
    ],
  }),
}))
vi.mock('@react-native-async-storage/async-storage', () => {
  const values = new Map<string, string>()
  return {
    default: {
      getItem: async (key: string) => values.get(key) ?? null,
      setItem: async (key: string, value: string) => {
        if (rejectSave) throw new Error('Disk full')
        values.set(key, value)
      },
      removeItem: async (key: string) => {
        values.delete(key)
      },
    },
  }
})

it('waits for the saved profile draft and appends the same Open Recent Thread handoff only once', async () => {
  await saveRuntimeDraft('profile', 'task', 'Unsent')
  const render = () => hooks.render(OpenThreadRoute)
  const open = (initial: boolean) => {
    hooks.reset()
    const path = redirectSystemPath({
      path: 'dovo://thread?id=task&runtimeId=computer&draft=Review&receipt=abc',
      initial,
    })
    params.current = Object.fromEntries(new URL(path, 'dovo://app').searchParams)
    expect(params.current).toMatchObject({ receipt: 'abc' })
    expect(elements(render()).some((item) => item.component === 'Spinner')).toBe(true)
  }
  rejectSave = true
  open(true)
  await vi.waitFor(() =>
    expect(elements(render()).some((item) => item.component === 'EmptyState')).toBe(true),
  )
  const failure = elements(render()).find((item) => item.component === 'EmptyState')!
  rejectSave = false
  ;(failure.action as { props: { onPress: () => void } }).props.onPress()
  await vi.waitFor(() => expect(render().type).toBe('Redirect'))
  expect(render().props.href.params.runtimeId).toBe('profile')
  open(false)
  await vi.waitFor(() => expect(render().type).toBe('Redirect'))
  expect(await drafts.read('dovo.draft.profile.task')).toBe('Unsent\n\nReview')
})

it('deduplicates replayed drafts from older shortcuts without a receipt', async () => {
  await saveRuntimeDraft('profile', 'task', 'Unsent')
  for (const initial of [true, false]) {
    hooks.reset()
    const path = redirectSystemPath({ path: 'dovo://thread?id=task&draft=Legacy', initial })
    params.current = Object.fromEntries(new URL(path, 'dovo://app').searchParams)
    await vi.waitFor(() => expect(hooks.render(OpenThreadRoute).type).toBe('Redirect'))
  }
  expect(await drafts.read('dovo.draft.profile.task')).toBe('Unsent\n\nLegacy')
})

it('opens pairing in Computers without making an automatic trust decision', () => {
  const params = new URLSearchParams({
    address: 'http://100.90.80.70:8787',
    code: '00112233',
    expiresAt: new Date(Date.now() + 120000).toISOString(),
  })
  for (const path of [`dovo://pair?${params}`, `/pair?${params}`]) {
    expect(redirectSystemPath({ path, initial: true })).toBe(`/settings/devices?${params}`)
  }
  expect(redirectSystemPath({ path: 'dovo://pair?code=expired', initial: false })).toContain(
    '/settings/devices?pairingError=',
  )
  expect(redirectSystemPath({ path: 'dovo://task?text=hello', initial: true })).toBe('/')
})

it('opens the launcher from cold and warm shortcuts and preserves an encoded prompt', () => {
  for (const initial of [true, false]) {
    for (const path of ['dovo://launch', '/launch']) {
      expect(redirectSystemPath({ path, initial })).toBe('/launch')
    }
    const query = new URLSearchParams({ text: 'Fix login & keep favorites' }).toString()
    expect(redirectSystemPath({ path: 'dovo://launch?' + query, initial })).toBe('/launch?' + query)
    expect(redirectSystemPath({ path: '/launch?' + query, initial })).toBe('/launch?' + query)
    expect(redirectSystemPath({ path: 'dovo://launcher', initial })).toBe('dovo://launcher')
  }
})

it('opens the normal workbench for cold and warm share-sheet launches', () => {
  for (const initial of [true, false]) {
    for (const path of ['dovo://expo-sharing', '/expo-sharing']) {
      expect(redirectSystemPath({ path, initial })).toBe('/')
    }
  }
})

it('routes cold and warm thread links through paired-computer resolution', () => {
  const query = new URLSearchParams({ runtimeId: 'work-computer', threadId: 'thread / one & two' })
  for (const initial of [true, false]) {
    for (const path of [
      threadReferenceLink('work-computer', 'thread / one & two'),
      `/thread?${query}`,
    ]) {
      expect(redirectSystemPath({ path, initial })).toBe(`/open-thread?${query}`)
    }
    expect(redirectSystemPath({ path: '/thread/profile/ordinary', initial })).toBe(
      '/thread/profile/ordinary',
    )
  }
})

it('routes cold and warm Quick AI and launcher Search deep links to the workbench', () => {
  const aiQuery = new URLSearchParams({ question: 'Summarize changes', context: 'diff' }).toString()
  const searchQuery = new URLSearchParams({ query: 'deploy' }).toString()
  for (const initial of [true, false]) {
    for (const path of [
      'dovo://quick-ai',
      '/quick-ai',
      `dovo://quick-ai?${aiQuery}`,
      `/quick-ai?${aiQuery}`,
      'dovo://search',
      '/search',
      `dovo://search?${searchQuery}`,
      `/search?${searchQuery}`,
    ]) {
      expect(redirectSystemPath({ path, initial })).toBe('/')
    }
    expect(redirectSystemPath({ path: 'dovo://quick-ai/sub', initial })).toBe('dovo://quick-ai/sub')
    expect(redirectSystemPath({ path: 'dovo://search-other', initial })).toBe('dovo://search-other')
  }
})

it('routes Siri Shortcut deep links for agents, automations, new threads, and id-based threads', () => {
  for (const initial of [true, false]) {
    expect(redirectSystemPath({ path: 'dovo://agents', initial })).toBe('/')
    expect(redirectSystemPath({ path: '/agents', initial })).toBe('/')
    expect(redirectSystemPath({ path: 'dovo://automation?id=flow-1', initial })).toBe(
      '/settings/automations?id=flow-1',
    )
    expect(redirectSystemPath({ path: 'dovo://new?project=dovo&draft=hello', initial })).toBe(
      '/new?project=dovo&draft=hello',
    )
    expect(redirectSystemPath({ path: 'dovo://thread?id=task-9&draft=hi', initial })).toBe(
      '/open-thread?threadId=task-9&draft=hi',
    )
    expect(redirectSystemPath({ path: 'dovo://keyboard-dictate', initial })).toBe('/')
    expect(
      redirectSystemPath({
        path: 'dovo://keyboard-thread?runtimeId=mac-1&taskId=task-42',
        initial,
      }),
    ).toBe('/')
  }
})
