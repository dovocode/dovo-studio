import { afterEach, expect, it, vi } from 'vite-plus/test'
import {
  Children,
  isValidElement,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  type SetStateAction,
} from 'react'
import {
  clearRuntimeRequestCache,
  decode,
  defaultTaskHarness,
  runtimeProfile,
  snapshotSchema,
  type LauncherRequest,
  type TaskLauncherBridge,
} from '@dovo/protocol'
import { LauncherWorkspaceProvider, type WorkspaceContextValue } from '@dovo/studio-core'
import {
  Button,
  Select,
  SelectItem,
  ComposerSubmit,
  ComposerSurface,
  ComposerTextarea,
} from '@dovo/studio-ui'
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
function useMemo<T>(create: () => T, deps: readonly unknown[]): T {
  const [saved] = useState<{ value?: T; deps?: readonly unknown[] }>({})
  if (!saved.deps || deps.some((value, i) => !Object.is(value, saved.deps?.[i])))
    Object.assign(saved, { value: create(), deps })
  return saved.value as T
}

vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState,
  useMemo,
  useCallback: <T>(callback: T, deps: readonly unknown[]) => useMemo(() => callback, deps),
  useRef: <T>(initial: T) => useState({ current: initial })[0],
  useSyncExternalStore: <T>(
    _subscribe: (onStoreChange: () => void) => () => void,
    getSnapshot: () => T,
  ) => getSnapshot(),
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
vi.mock('@dovo/studio-core', async (original) => ({
  LauncherWorkspaceProvider: (await original<typeof import('@dovo/studio-core')>())
    .LauncherWorkspaceProvider,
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
  if (path.startsWith('/api/snapshot')) return snapshot
  if (path === '/api/workspace') created(input)
  return decode(schema, path === '/api/workspace' ? { revision: 1 } : { ok: true })
}
const registry = { version: 1 as const, activeId: profile.id, profiles: [profile] }
let workspace: Pick<
  WorkspaceContextValue,
  'runtimeRegistry' | 'activeRuntimeId' | 'readRuntime' | 'runtimes'
> = { runtimeRegistry: registry, activeRuntimeId: profile.id, readRuntime, runtimes: [] }
const launcherBridge = (overrides: Partial<TaskLauncherBridge> = {}): TaskLauncherBridge => ({
  palette: async () => {
    throw new Error('Desktop only')
  },
  showPalette: async () => {},
  paletteTarget: async () => ({ prompt: '' }),
  syncTargets: async () => {},
  configure: async () => ({ registered: true, error: null }),
  sync: async () => {},
  current: async () => registry,
  open: async () => {},
  dismiss: async () => {},
  subscribe: () => () => {},
  ...overrides,
})
afterEach(() => {
  for (const { cleanup } of effects.values()) cleanup?.()
  effects.clear()
  hooks.length = 0
  clearRuntimeRequestCache()
  vi.unstubAllGlobals()
})

function findProps<P extends object>(tree: ReactNode, type: unknown, props?: (props: P) => void) {
  Children.forEach(tree, (child) => {
    if (!isValidElement<{ children?: ReactNode; controls?: ReactNode; actions?: ReactNode }>(child))
      return
    if (child.type === type) props?.(child.props as P)
    findProps(child.props.children, type, props)
    findProps(child.props.controls, type, props)
    findProps(child.props.actions, type, props)
  })
}

it('uses the project default on the next launch after a manual selection is dispatched', async () => {
  let reopen = () => {}
  const dismiss = vi.fn<TaskLauncherBridge['dismiss']>(async () => {})
  const bridge = launcherBridge({
    dismiss,
    subscribe: (listener) => {
      reopen = listener
      return () => {}
    },
  })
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

const history = [{ id: 'message', role: 'user' as const, text: 'A long conversation' }]
/** Answers like the runtime route: complete threads, unless it knows and receives a summary scope. */
function serveSnapshots({ knowsScope }: { knowsScope: boolean }) {
  const task = {
    id: 'thread',
    title: 'Earlier thread',
    agentId: '',
    objective: '',
    repositoryId: 'repo',
    status: 'done',
    createdAt: '2026-12-01T10:00:00.000Z',
    draft: '',
    example: false,
    files: [],
  }
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input) => {
      const { pathname, searchParams } = new URL(input instanceof Request ? input.url : input)
      if (pathname !== '/api/snapshot') return Response.json({}, { status: 404 })
      const summaries = knowsScope && searchParams.get('scope') === 'threads'
      return Response.json({
        ...snapshot,
        workspace: {
          ...snapshot.workspace,
          tasks: [{ ...task, messages: summaries ? [] : history }],
        },
      })
    }),
  )
}
function openLauncher() {
  const bridge = launcherBridge()
  const prefill = { prompt: 'Fix the bug' }
  let canStart = false
  const render = () => {
    slot = 0
    commit = []
    const provider = LauncherWorkspaceProvider({ registry, children: null }) as ReactElement<{
      value: WorkspaceContextValue
    }>
    workspace = provider.props.value
    const tree = TaskLauncherForm({ bridge, prefill })
    for (const effect of commit) effect()
    findProps<ComponentProps<typeof ComposerSurface>>(tree, ComposerSurface, ({ actions }) =>
      findProps<ComponentProps<typeof ComposerSubmit>>(actions, ComposerSubmit, ({ disabled }) => {
        canStart = !disabled
      }),
    )
    return { canStart, value: provider.props.value }
  }
  const ready = () =>
    vi.waitFor(() => {
      const current = render()
      expect(current.canStart).toBe(true)
      return current.value
    })
  return { render, ready }
}
const cachedThreads = (value: WorkspaceContextValue) =>
  value.runtimes[0]?.snapshot?.workspace.tasks.map(({ id, messages }) => ({ id, messages }))

it('enables Start thread without downloading conversations', async () => {
  serveSnapshots({ knowsScope: true })
  const launcher = openLauncher()
  expect(launcher.render().canStart).toBe(false)
  const opened = await launcher.ready()
  expect(cachedThreads(opened)).toEqual([{ id: 'thread', messages: [] }])
  expect(opened.runtimes[0]?.snapshot?.workspace.repositories).toEqual(
    snapshot.workspace.repositories,
  )

  await opened.refreshRuntimes()
  expect(cachedThreads(launcher.render().value)).toEqual([{ id: 'thread', messages: [] }])
})

it('starts threads on an older runtime that ignores the summary scope', async () => {
  serveSnapshots({ knowsScope: false })
  const opened = await openLauncher().ready()
  expect(cachedThreads(opened)).toEqual([{ id: 'thread', messages: history }])
  expect(opened.runtimes[0]?.connected).toBe(true)
})

function quickThread(request: LauncherRequest, profiles = [profile]) {
  const bridge = launcherBridge()
  workspace = {
    runtimeRegistry: { ...registry, profiles },
    activeRuntimeId: profile.id,
    readRuntime: request,
    runtimes: [],
  }
  let prefill: ComponentProps<typeof TaskLauncherForm>['prefill']
  const render = () => {
    slot = 0
    commit = []
    const tree = TaskLauncherForm({ bridge, prefill })
    for (const effect of commit) effect()
    return tree
  }
  function props<T extends React.ElementType>(
    type: T,
    matches: (item: ComponentProps<T>) => boolean = () => true,
  ) {
    let found: ComponentProps<T> | undefined
    findProps<ComponentProps<T>>(render(), type, (item) => {
      if (matches(item)) found = item
    })
    expect(found).toBeDefined()
    return found!
  }
  return {
    props,
    fill: (prompt: string, delegate = false) => {
      prefill = { prompt, delegate }
      render()
    },
    send: () =>
      props(ComposerSurface).onSubmit?.({
        preventDefault() {},
      } as React.SubmitEvent<HTMLFormElement>),
  }
}

it('switches computers without any loaded projects', async () => {
  const other = runtimeProfile({ address: 'http://other:8787', token: profile.connection.token })
  const { props } = quickThread(
    async (target, ...args) => {
      if (target.id === profile.id) throw new Error('Offline')
      return readRuntime(target, ...args)
    },
    [profile, other],
  )
  await vi.waitFor(() => expect(props(ComposerSurface).error).toContain('Offline'))
  expect(props(SelectItem, (item) => item.value === other.id).disabled).toBeFalsy()
  props(Select, (item) => item.value === profile.id).onValueChange?.(other.id)
  await vi.waitFor(() => expect(props(TaskLauncherControls).selection).toBeTruthy())
})

it('swaps separate drafts without losing either prompt', () => {
  const { props, fill } = quickThread(readRuntime)
  fill('Original')
  fill('Incoming', true)
  const click = (label: string) =>
    props(Button, (item) =>
      Children.toArray(item.children).some(
        (child) => typeof child === 'string' && child.startsWith(label),
      ),
    ).onClick?.({} as React.MouseEvent<HTMLButtonElement>)
  click('Start separate draft')
  expect(props(ComposerTextarea).value).toBe('Incoming')
  click('Restore draft')
  expect(props(ComposerTextarea).value).toBe('Original')
  click('Restore draft')
  expect(props(ComposerTextarea).value).toBe('Incoming')
})

it('keeps retry IDs until the failed pairing changes and offers explicit recovery', async () => {
  const messages: unknown[] = []
  const { props, fill, send } = quickThread(async (target, path, input, schema, method) => {
    if (path === '/api/tasks/message') {
      messages.push(input)
      throw new Error('Unconfirmed')
    }
    return readRuntime(target, path, input, schema, method)
  })
  fill('Keep this prompt')
  await vi.waitFor(() => expect(props(ComposerSubmit).disabled).toBe(false))
  send()
  await vi.waitFor(() => expect(props(ComposerSurface).error).toContain('Unconfirmed'))
  send()
  await vi.waitFor(() => expect(messages).toHaveLength(2))
  expect(messages[1]).toEqual(messages[0])
  await vi.waitFor(() => expect(props(ComposerSubmit).busy).toBe(false))
  workspace.runtimeRegistry = {
    ...registry,
    profiles: [{ ...profile, connection: { ...profile.connection, token: 'replacement-token' } }],
  }
  expect(props(ComposerSubmit).disabled).toBe(true)
  props(Button, (item) => item.children === 'Choose another destination').onClick?.(
    {} as React.MouseEvent<HTMLButtonElement>,
  )
  expect(props(ComposerTextarea).value).toBe('Keep this prompt')
  await vi.waitFor(() => expect(props(ComposerSubmit).disabled).toBe(false))
})
