/// <reference lib="es2024" />
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { Children, createElement, isValidElement, type ReactNode, type SetStateAction } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  decode,
  defaultTaskHarness,
  resolveScopedAgents,
  runtimeProfile,
  runtimeDefaultsSchema,
  type LauncherRequest,
  snapshotSchema,
  type HarnessAvailability,
  type RuntimeOverview,
} from '@dovo/protocol'
import { useStartableProviders } from './use-startable-providers'
import { UsageStorage } from './usage-storage'
import { RemoteDictationModelSettings, runtimeOverviewToDictationCandidate } from './runtime-speech'

const profile = runtimeProfile({
  address: 'http://host:8787',
  token: 'test-token-at-least-twenty-characters',
})
const snapshot = decode(snapshotSchema, {
  revision: 1,
  owner: true,
  runtimeDictationSupported: true,
  workspace: {
    version: 1,
    runtimeAddress: '',
    agents: [],
    automations: [],
    repositories: [],
    tasks: [],
  },
  approvals: [],
  questions: [],
  terminals: [],
  runs: [],
  devices: [],
  pendingDevices: [],
})
const host: RuntimeOverview = {
  profile,
  connected: true,
  snapshot,
  lastSeen: null,
  error: null,
  pulls: null,
  pullError: null,
}
const readRuntime = vi.fn<LauncherRequest>()
const store = { runtimes: [host], readRuntime }

let slot = 0
const values: unknown[] = []
const effects = new Map<number, { deps: readonly unknown[]; cleanup?: () => void }>()
function useState<T>(initial: T) {
  const i = slot++
  if (!(i in values)) values[i] = initial
  return [
    values[i] as T,
    (next: SetStateAction<T>) => {
      values[i] = typeof next === 'function' ? (next as (previous: T) => T)(values[i] as T) : next
    },
  ] as const
}
vi.mock('react', async (load) => ({
  ...(await load<typeof import('react')>()),
  useState,
  useRef: <T>(current: T) => useState({ current })[0],
  useMemo: <T>(compute: () => T) => compute(),
  useCallback: <T>(callback: T) => callback,
  useEffect: (run: () => void | (() => void), deps: readonly unknown[]) => {
    const i = slot++
    const previous = effects.get(i)
    if (previous && deps.every((item, index) => item === previous.deps[index])) return
    previous?.cleanup?.()
    effects.set(i, { deps, cleanup: run() || undefined })
  },
}))
vi.mock('../workspace-selector', () => {
  const select = (fn: (value: typeof store) => unknown) => fn(store)
  return { useSelectedWorkspace: select, useSelectedWorkspaceExact: select }
})
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('@dovo/studio-core', () => ({ useAppPreferences: () => ({}) }))
vi.mock('@dovo/studio-ui', () => ({ Button: 'button', SettingRow: 'section' }))

afterEach(() => {
  for (const effect of effects.values()) effect.cleanup?.()
  effects.clear()
  values.length = 0
  slot = 0
  store.runtimes = [host]
  readRuntime.mockReset()
})

it('counts built-in and scoped agents, forces refresh and drops late availability results', async () => {
  const builtIn = resolveScopedAgents(undefined, undefined, [])[0]!
  const agent = { ...defaultTaskHarness('acp'), id: 'team', name: 'Team' }
  const render = (boot = 'first', acpMode = 'default') => {
    slot = 0
    const defaults = decode(runtimeDefaultsSchema, {
      scopedSettings: {
        environment: { agents: [{ ...agent, acpMode }] },
        shared: [],
      },
    })
    return useStartableProviders(
      [{ ...host, snapshot: { ...snapshot, runtimeInstanceId: boot, defaults } }],
      true,
    )
  }
  const old = Promise.withResolvers<HarnessAvailability>()
  readRuntime.mockReturnValueOnce(old.promise).mockResolvedValue([
    { id: `agent:${builtIn.id}`, available: true },
    { id: 'agent:team', available: true },
  ])
  render().refresh()
  expect(render().providers[0]).toBeUndefined()
  expect(readRuntime.mock.calls[1][2]).toEqual({ refresh: true })
  await Promise.resolve()
  expect(render().providers[0]).toEqual(new Set([builtIn.provider, 'acp']))
  old.resolve([])
  await old.promise
  expect(render().providers[0]).toContain('acp')
  expect(render('second').providers[0]).toBeUndefined()
  expect(readRuntime.mock.calls[2][2]).toEqual({})
  await Promise.resolve()
  expect(render('second').providers[0]).toContain('acp')
  expect(render('second', 'plan').providers[0]).toBeUndefined()
  expect(readRuntime).toHaveBeenCalledTimes(4)
})

it('waits for the first snapshot before asking to update usage storage', () => {
  const render = () => renderToStaticMarkup(createElement(UsageStorage, { computer: 'all' }))
  store.runtimes = [{ ...host, snapshot: null }]
  expect(render()).not.toContain('Update this computer')
  store.runtimes = [host]
  expect(render()).toContain('Update this computer')
})

it.each(['success', 'failure'])(
  'ignores a late dictation install %s after re-pairing',
  async (outcome) => {
    const first = Promise.withResolvers<{ model: boolean; engine: boolean }>()
    const second = Promise.withResolvers<{ model: boolean; engine: boolean }>()
    const replacement = { ...profile, connection: { ...profile.connection, token: 'new-token' } }
    readRuntime.mockImplementation((owner, path) =>
      path.endsWith('/install')
        ? owner === profile
          ? first.promise
          : second.promise
        : Promise.resolve({ engine: true, model: false }),
    )
    const render = (owner = profile) => {
      slot = 0
      const tree = RemoteDictationModelSettings({
        candidate: runtimeOverviewToDictationCandidate({ ...host, profile: owner }),
        profile: owner,
        readRuntime,
        canUseLocalDevice: false,
      })
      let start: (() => void) | undefined
      const visit = (node: ReactNode) =>
        Children.forEach(node, (child) => {
          if (!isValidElement<{ children?: ReactNode; onClick?: () => void }>(child)) return
          if (child.props.children === 'Download model on computer') start = child.props.onClick
          visit(child.props.children)
        })
      visit(tree)
      return { start, html: renderToStaticMarkup(tree) }
    }
    render()
    await Promise.resolve()
    render().start!()
    render(replacement)
    await Promise.resolve()
    render(replacement).start!()
    if (outcome === 'success') first.resolve({ engine: true, model: true })
    else first.reject(new Error('Old failure'))
    await Promise.resolve()
    const pending = render(replacement).html
    expect(pending).toContain('Cancel download')
    expect(pending).not.toContain('Old failure')
    expect(pending).not.toContain('ready on')
    second.resolve({ engine: true, model: true })
    await second.promise
    expect(render(replacement).html).toContain('ready on')
  },
)
