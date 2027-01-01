import { afterEach, expect, it, vi } from 'vite-plus/test'
import { Children, isValidElement, type ComponentProps, type ReactNode } from 'react'
import { defaultTaskHarness, modelDiscoveryInput } from '@dovo/protocol'
import { ModelSettings } from './model-settings'

let snapshot = { runtimeInstanceId: 'first', catalogGenerations: { 'acp:work': '1', codex: '1' } }
let deps: readonly unknown[] | undefined
let cleanup: (() => void) | undefined
const state: unknown[] = []
let index = 0
const requested = { current: 0 }

vi.mock('react', async (load) => ({
  ...(await load<typeof import('react')>()),
  useRef: () => requested,
  useEffect: (run: () => (() => void) | undefined, next: readonly unknown[]) => {
    if (deps && next.every((value, i) => value === deps?.[i])) return
    cleanup?.()
    deps = next
    cleanup = run()
  },
}))
vi.mock('@dovo/studio-core/state', () => ({
  useApplicationState: <T>(initial: T) => {
    const slot = index++
    if (!(slot in state)) state[slot] = initial
    return [
      state[slot],
      (value: T) => {
        state[slot] = typeof value === 'function' ? value(state[slot]) : value
      },
    ]
  },
}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('./workspace-selector', () => ({
  useSelectedWorkspaceExact: (select: (store: { snapshot: typeof snapshot }) => unknown) =>
    select({ snapshot }),
}))

afterEach(() => {
  cleanup?.()
  vi.useRealTimers()
})

it('discovers with secret references and scopes forced refresh to one request', async () => {
  vi.useFakeTimers()
  const agent = {
    ...defaultTaskHarness('acp'),
    id: 'work',
    name: 'Work',
    acpInstallationId: 'work',
    envSecrets: { TOKEN: { provider: 'environment' as const, reference: 'WORK_TOKEN' } },
  }
  const loadModels = vi.fn<ComponentProps<typeof ModelSettings>['loadModels']>(async () => ({
    models: [],
    reasoning: [],
  }))
  let refresh: (() => void) | undefined
  function render(connected = true) {
    index = 0
    const text: string[] = []
    const visit = (tree: ReactNode) =>
      Children.forEach(tree, (child) => {
        if (typeof child === 'string') text.push(child)
        if (
          !isValidElement<{ children?: ReactNode; 'aria-label'?: string; onClick?: () => void }>(
            child,
          )
        )
          return
        if (child.props['aria-label'] === 'Refresh models') refresh = child.props.onClick
        visit(child.props.children)
      })
    visit(
      ModelSettings({
        agent,
        onChange: () => {},
        loadModels,
        connected,
        onPreference: async () => {},
      }),
    )
    return text.join(' ')
  }
  async function discover() {
    render()
    await vi.runAllTimersAsync()
  }
  const emptyMessage = 'No models reported by this provider yet.'
  expect(render(false)).not.toContain(emptyMessage)
  expect(render()).not.toContain(emptyMessage)
  await discover()
  expect(render()).toContain(emptyMessage)
  expect(loadModels).toHaveBeenCalledWith(modelDiscoveryInput(agent))
  loadModels.mockRejectedValueOnce(new Error('Offline'))
  refresh?.()
  await discover()
  expect(render()).toContain('Offline')
  expect(render()).not.toContain(emptyMessage)
  expect(loadModels).toHaveBeenLastCalledWith({ ...modelDiscoveryInput(agent), refresh: true })
  snapshot = { ...snapshot, catalogGenerations: { 'acp:work': '1', codex: '2' } }
  await discover()
  expect(loadModels).toHaveBeenCalledTimes(2)
  snapshot = { ...snapshot, catalogGenerations: { 'acp:work': '2', codex: '2' } }
  await discover()
  expect(loadModels).toHaveBeenCalledTimes(3)
  snapshot = { ...snapshot, runtimeInstanceId: 'second' }
  await discover()
  expect(loadModels).toHaveBeenCalledTimes(4)
  expect(loadModels).toHaveBeenLastCalledWith(modelDiscoveryInput(agent))
})
