import { defaultTaskHarness, type RuntimeOverview, type RuntimeSnapshot } from '@dovo/protocol'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { elements, hooks } from '../test-hooks'
import { TaskLauncherScreen } from './task-launcher-screen'

const test = vi.hoisted(() => ({
  overview: {} as unknown,
  readRuntime: vi.fn<() => Promise<unknown>>(),
}))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...(await import('../test-hooks')).hooks,
}))
vi.mock('react-native', () => ({
  ActivityIndicator: 'Spinner',
  Keyboard: {},
  KeyboardAvoidingView: 'Avoid',
  Platform: { OS: 'ios' },
  Pressable: 'Pressable',
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  useWindowDimensions: () => ({ height: 844 }),
  View: 'View',
}))
vi.mock('expo-router', () => ({ router: {}, useLocalSearchParams: () => ({}) }))
vi.mock('expo-crypto', () => ({ randomUUID: () => 'id' }))
vi.mock('@dovo/studio-core/interface-language', () => ({
  InterfaceText: 'InterfaceText',
  useInterfaceText: () => (text: string) => text,
}))
const profile = { id: 'mac', name: 'Mac', connection: { address: 'http://mac', token: 'token' } }
const profiles = [profile]
vi.mock('../../runtime/connection/provider', () => ({
  RuntimeScope: 'RuntimeScope',
  useRuntime: () => ({
    ready: true,
    profiles,
    overviews: [test.overview],
    activeId: 'mac',
    readRuntime: test.readRuntime,
  }),
}))
vi.mock('../../runtime/connection/runtime-icon-name', () => ({ runtimeIconName: () => 'computer' }))
vi.mock('../../runtime/state/application-state', () => ({ useApplicationState: hooks.useState }))
vi.mock('../../agents/permission-policy', () => ({ permissionPolicyUIIssue: () => undefined }))
vi.mock('./folder-picker', () => ({ FolderPicker: 'FolderPicker' }))
vi.mock('./start-thread-details-drawer', () => ({
  SetupRow: 'SetupRow',
  SetupSheet: 'SetupSheet',
  ThreadContextRow: 'ThreadContextRow',
  ThreadScopeMark: 'ThreadScopeMark',
}))
vi.mock('./task-launcher-controls', () => ({ TaskLauncherPicker: 'Picker' }))
vi.mock('../../ui/controls/icon-button', () => ({ IconButton: 'IconButton' }))
vi.mock('../../ui/controls/action', () => ({ Action: 'Action' }))
vi.mock('../../ui/controls/field', () => ({ Field: 'Field' }))
vi.mock('../../ui/controls/icon', () => ({ Icon: 'Icon' }))
vi.mock('../../ui/content/text', () => ({ Text: 'Text' }))
vi.mock('../../ui/layout/screen-header', () => ({ ScreenHeader: 'ScreenHeader' }))
vi.mock('../../ui/layout/scroll', () => ({ AppScrollView: 'Scroll' }))
vi.mock('../../ui/theme', () => ({ useTheme: () => ({ colors: {}, styles: {} }) }))
vi.mock('../../shell/task-route', () => ({ taskHref: String }))

const workspace = (model: string, permissionPolicySupported?: boolean) =>
  ({
    permissionPolicySupported,
    defaults: { harness: { ...defaultTaskHarness('codex'), model }, execution: 'main' },
    workspace: {
      repositories: [{ id: 'scratch', name: 'Scratch', path: '', branch: '', kind: 'scratch' }],
      agents: [{ ...defaultTaskHarness('claude'), id: 'reviewer', name: 'Reviewer' }],
      tasks: [],
    },
  }) as unknown as RuntimeSnapshot
const computer = (connected: boolean, snapshot: RuntimeSnapshot | null) => {
  test.overview = { profile, connected, snapshot, error: null } satisfies Pick<
    RuntimeOverview,
    'profile' | 'connected' | 'snapshot' | 'error'
  >
}
const settle = async () => {
  const input = elements(hooks.render(TaskLauncherScreen)).find((item) => item.onChangeText)
  ;(input?.onChangeText as ((text: string) => void) | undefined)?.('Fix the build')
  hooks.render(TaskLauncherScreen)
  await new Promise(setImmediate)
  const screen = elements(hooks.render(TaskLauncherScreen))
  return {
    picker: screen.find((item) => item.component === 'Picker'),
    alerts: screen
      .filter((item) => item.accessibilityRole === 'alert')
      .map((item) => item.children),
  }
}

beforeEach(() => {
  hooks.reset()
  test.readRuntime.mockReset().mockRejectedValue(new Error('Computer is asleep'))
})

it('uses the live workspace after a sleeping computer wakes', async () => {
  computer(false, workspace('saved'))
  expect((await settle()).picker).toMatchObject({
    selection: { model: 'saved' },
    snapshot: { permissionPolicySupported: undefined },
  })
  computer(true, workspace('live', true))
  expect((await settle()).picker).toMatchObject({
    selection: { model: 'live' },
    snapshot: { permissionPolicySupported: true },
  })
})

it('clears a failed load when the computer connects', async () => {
  computer(false, null)
  expect(await settle()).toMatchObject({ picker: undefined, alerts: ['Computer is asleep'] })
  computer(true, workspace('live'))
  expect(await settle()).toMatchObject({ picker: { selection: { model: 'live' } }, alerts: [] })
})

it('keeps the chosen agent when the workspace updates', async () => {
  computer(true, workspace('first'))
  const { picker } = await settle()
  const reviewer = {
    key: 'agent:reviewer',
    name: 'Reviewer',
    agentId: 'reviewer',
    provider: 'claude',
  }
  ;(picker!.onChange as (agent: unknown) => void)(reviewer)
  computer(true, workspace('second'))
  expect((await settle()).picker?.selection).toBe(reviewer)
})
