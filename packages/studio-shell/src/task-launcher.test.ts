import { expect, it, vi } from 'vite-plus/test'
import {
  Children,
  isValidElement,
  type ComponentProps,
  type ReactNode,
  type SetStateAction,
} from 'react'
import {
  decode,
  defaultTaskHarness,
  runtimeProfile,
  snapshotSchema,
  type LauncherRequest,
  type TaskLauncherBridge,
} from '@dovo/protocol'
import { ComposerSurface, ComposerTextarea } from '@dovo/studio-ui'
import { TaskLauncherForm } from './task-launcher'
import { TaskLauncherControls } from './task-launcher-controls'

let slot = 0
const hooks: unknown[] = []
const effects = new Map<number, { deps: readonly unknown[]; cleanup?: () => void }>()
let commit: Array<() => void> = []
function useState<T>(initial: T) {
  const index = slot++
  if (!(index in hooks)) hooks[index] = initial
  return [
    hooks[index] as T,
    (next: SetStateAction<T>) => {
      hooks[index] =
        typeof next === 'function' ? (next as (previous: T) => T)(hooks[index] as T) : next
    },
  ] as const
}

vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState,
  useRef: <T>(initial: T) => useState({ current: initial })[0],
  useEffect: (effect: () => void | (() => void), deps: readonly unknown[]) => {
    const index = slot++
    const previous = effects.get(index)
    if (previous && deps.every((value, i) => Object.is(value, previous.deps[i]))) return
    commit.push(() => {
      previous?.cleanup?.()
      effects.set(index, { deps, cleanup: effect() || undefined })
    })
  },
}))

vi.mock('@dovo/studio-ui', () => ({
  Checkbox: () => null,
  ...Object.fromEntries(
    [
      'Dialog',
      'DialogContent',
      'DialogHeader',
      'DialogTitle',
      'DialogDescription',
      'Button',
      'ComposerSurface',
      'ComposerTextarea',
      'ComposerSubmit',
      'ComposerWorkspaceBar',
      'Kbd',
      'Select',
      'SelectContent',
      'SelectGroup',
      'SelectItem',
      'SelectLabel',
      'SelectTrigger',
      'SelectValue',
    ].map((name) => [
      name,
      function component() {
        return null
      },
    ]),
  ),
  permissionPolicyUIIssue: () => undefined,
}))
vi.mock('@dovo/studio-ui/runtime-icon', () => ({ RuntimeIcon: () => null }))
vi.mock('./task-launcher-controls', () => ({ TaskLauncherControls: () => null }))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('@dovo/studio-core', () => ({
  useWorkspace: () => workspace,
  useStudioHost: () => undefined,
  useAppPreferences: () => undefined,
  WorkspaceScope: () => null,
}))

const profile = runtimeProfile({
  address: 'http://host:8787',
  token: 'test-token-at-least-twenty-characters',
})
const snapshot = decode(snapshotSchema, {
  revision: 1,
  owner: true,
  workspace: {
    version: 1,
    runtimeAddress: '',
    agents: [],
    automations: [],
    repositories: [{ id: 'repo', name: 'Project', path: '/repo', branch: 'main' }],
    tasks: [],
  },
  approvals: [],
  questions: [],
  terminals: [],
  runs: [],
  devices: [],
  pendingDevices: [],
})
const created = vi.fn<(input: unknown) => void>()
const readRuntime: LauncherRequest = async (_profile, path, input, schema) => {
  if (path === '/api/snapshot') return snapshot
  if (path === '/api/workspace') created(input)
  return decode(schema, path === '/api/workspace' ? { revision: 1 } : { ok: true })
}
const workspace = {
  runtimeRegistry: { profiles: [profile] },
  activeRuntimeId: profile.id,
  readRuntime,
  runtimes: [],
}

function findProps<P extends object>(tree: ReactNode, type: unknown, props?: (props: P) => void) {
  Children.forEach(tree, (child) => {
    if (!isValidElement<{ children?: ReactNode; controls?: ReactNode }>(child)) return
    if (child.type === type) props?.(child.props as P)
    findProps(child.props.children, type, props)
    findProps(child.props.controls, type, props)
  })
}

it('uses the project default on the next launch after a manual selection is dispatched', async () => {
  let reopen = () => {}
  const dismiss = vi.fn<TaskLauncherBridge['dismiss']>(async () => {})
  const bridge: TaskLauncherBridge = {
    palette: async () => {
      throw new Error('Desktop only')
    },
    showPalette: async () => {},
    paletteTarget: async () => ({ prompt: '' }),
    syncTargets: async () => {},
    configure: async () => ({ registered: true, error: null }),
    sync: async () => {},
    current: async () => ({ version: 1, activeId: profile.id, profiles: [profile] }),
    open: async () => {},
    dismiss,
    subscribe: (listener) => {
      reopen = listener
      return () => {}
    },
  }
  let prefill: { prompt: string } | undefined
  const render = () => {
    slot = 0
    commit = []
    const tree = TaskLauncherForm({ bridge, prefill })
    for (const effect of commit) effect()
    return tree
  }
  const send = async (prompt: string) => {
    findProps<ComponentProps<typeof ComposerTextarea>>(render(), ComposerTextarea, ({ onChange }) =>
      onChange?.({ target: { value: prompt } } as Parameters<NonNullable<typeof onChange>>[0]),
    )
    findProps<ComponentProps<typeof ComposerSurface>>(render(), ComposerSurface, ({ onSubmit }) =>
      onSubmit?.({ preventDefault() {} } as Parameters<NonNullable<typeof onSubmit>>[0]),
    )
  }
  await vi.waitFor(() => {
    let selected = false
    findProps<ComponentProps<typeof TaskLauncherControls>>(
      render(),
      TaskLauncherControls,
      ({ onChange, selection }) => {
        selected = true
        onChange({
          ...selection,
          model: 'manual-model',
          harness: { ...defaultTaskHarness('codex'), model: 'manual-model' },
        })
      },
    )
    expect(selected).toBe(true)
  })
  prefill = { prompt: 'a'.repeat(120001) }
  render()
  let message: unknown
  findProps<ComponentProps<typeof ComposerSurface>>(
    render(),
    ComposerSurface,
    ({ onSubmit, error }) => {
      message = error
      onSubmit?.({ preventDefault() {} } as Parameters<NonNullable<typeof onSubmit>>[0])
    },
  )
  expect(created).not.toHaveBeenCalled()
  expect(message).toContain('120,000')
  await send('First thread')
  await vi.waitFor(() => expect(dismiss).toHaveBeenCalledOnce())
  render()
  reopen()
  render()
  await readRuntime(profile, '/api/snapshot', undefined, snapshotSchema)
  await vi.waitFor(() => {
    let model: string | undefined
    findProps<ComponentProps<typeof TaskLauncherControls>>(
      render(),
      TaskLauncherControls,
      ({ selection }) => {
        model = selection.harness?.model
      },
    )
    expect(model).toBe(defaultTaskHarness('codex').model)
  })
  await send('Second thread')
  await vi.waitFor(() => expect(created).toHaveBeenCalledTimes(2))
  expect(created.mock.calls[0]?.[0]).toMatchObject({
    create: { harnessCustomized: true, harness: { model: 'manual-model' } },
  })
  expect(created.mock.calls[1]?.[0]).toMatchObject({
    create: { harnessCustomized: undefined, harness: { model: defaultTaskHarness('codex').model } },
  })
})
