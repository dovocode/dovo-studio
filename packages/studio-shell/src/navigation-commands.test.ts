import { expect, it, vi } from 'vite-plus/test'
import { threadCommands, type StudioCommand, type StudioHostApi } from '@dovo/studio-core'
import { tasksExtension } from '../../extension-tasks/src/index'
import { readWorkspaceTabs } from '../../extension-tasks/src/unified/workspace-tabs'
import { appSettingsExtension } from './app-extension'
import { createExtensionCatalog } from './extension-catalog'
import {
  navigationViewVisible,
  paletteCommands,
  paletteThreadDestination,
  serializeUnifiedWorkspaceHandoff,
  threadCommandDestination,
  UNIFIED_WORKSPACE_TABS_KEY,
  type NavigationAvailability,
  type SidebarPaletteCommand,
} from './navigation-commands'

const availability: NavigationAvailability = {
  botsOverviewEnabled: false,
  browserWorkspaceEnabled: true,
  unifiedWorkspaceEnabled: false,
  artifactsEnabled: false,
  showIssues: false,
  showJira: false,
}

/** The shipped Threads and app settings views, with every registration the extensions make. */
async function shippedCatalog() {
  const registered = new Map<string, StudioCommand>()
  const api: StudioHostApi = {
    navigate: vi.fn<StudioHostApi['navigate']>(),
    registerCommand: (command) => {
      registered.set(command.id, command)
      return () => registered.delete(command.id)
    },
  }
  const catalog = createExtensionCatalog([appSettingsExtension, tasksExtension], api)
  await catalog.host.activate(appSettingsExtension.manifest.id)
  await catalog.host.activate(tasksExtension.manifest.id)
  return { catalog, registered, api }
}

function palette(
  catalog: Awaited<ReturnType<typeof shippedCatalog>>['catalog'],
  registered: Iterable<StudioCommand>,
  options: Partial<NavigationAvailability> = {},
  extras: {
    openWorkspaceHome?: () => void
    toggleSidebar?: SidebarPaletteCommand
  } = {},
) {
  const openSection = vi.fn<(viewId: string) => void>()
  const openThreadCommand = vi.fn<(id: string) => void>()
  const commands = paletteCommands({
    views: catalog.views,
    availability: { ...availability, ...options },
    openSection,
    openWorkspaceHome: extras.openWorkspaceHome,
    toggleSidebar: extras.toggleSidebar,
    threadCommands: Object.values(threadCommands),
    openThreadCommand,
    extra: [],
    registered,
  })
  return { commands, openSection, openThreadCommand }
}

it('offers one Open Browser entry that uses the sidebar action', async () => {
  const { catalog, registered, api } = await shippedCatalog()
  const { commands, openSection } = palette(catalog, registered.values())
  expect(commands.filter((command) => command.title === 'Open Browser')).toHaveLength(1)
  expect(commands.map((command) => command.title)).toContain('Open Browser settings')
  commands.find((command) => command.title === 'Open Browser')!.run()
  // The sidebar action focuses a detached browser window before it navigates.
  expect(openSection).toHaveBeenCalledWith('browser')
  expect(api.navigate).not.toHaveBeenCalled()
  await catalog.host.dispose()
})

it('offers Bots only while the sidebar shows Bots', async () => {
  const { catalog, registered } = await shippedCatalog()
  expect(
    palette(catalog, registered.values()).commands.some((command) => command.title === 'Open Bots'),
  ).toBe(false)
  expect(
    palette(catalog, registered.values(), { botsOverviewEnabled: true }).commands.some(
      (command) => command.title === 'Open Bots',
    ),
  ).toBe(true)
  await catalog.host.dispose()
})

it('keeps thread actions in views that do not register them, and prefers the mounted view', async () => {
  const { catalog, registered } = await shippedCatalog()
  // The Terminals view registers no thread commands.
  const terminal = palette(catalog, registered.values())
  const titles = terminal.commands.map((command) => command.title)
  expect(titles.filter((title) => title === 'New thread')).toHaveLength(1)
  expect(titles).toContain('Search conversations…')
  expect(titles).toContain('Go to thread…')
  terminal.commands.find((command) => command.title === 'Search conversations…')!.run()
  expect(terminal.openThreadCommand).toHaveBeenCalledWith('tasks.search')

  // The Threads view registers the same IDs. Its own action replaces the fallback.
  const run = vi.fn<() => void>()
  const threads = palette(catalog, [{ ...threadCommands.newThread, run }])
  const newThread = threads.commands.filter((command) => command.id === 'tasks.new')
  expect(newThread).toHaveLength(1)
  newThread[0].run()
  expect(run).toHaveBeenCalledOnce()
  expect(threads.openThreadCommand).not.toHaveBeenCalled()

  // Unified hides duplicate standalone sections while keeping thread actions and aliases.
  const openWorkspaceHome = vi.fn<() => void>()
  const unified = palette(
    catalog,
    registered.values(),
    { unifiedWorkspaceEnabled: true },
    { openWorkspaceHome },
  )
  const openWorkspace = unified.commands.find((command) => command.title === 'Open Workspace')
  expect(openWorkspace?.aliases).toEqual([
    'unified workspace',
    'threads',
    'browser',
    'terminals',
    'tabs',
  ])
  openWorkspace?.run()
  expect(unified.openSection).toHaveBeenCalledWith('workspace')
  const homeCommand = unified.commands.find((command) => command.id === 'workspace.home')
  expect(homeCommand?.title).toBe('Workspace home')
  homeCommand?.run()
  expect(openWorkspaceHome).toHaveBeenCalledOnce()
  expect(unified.commands.some((command) => command.title === 'Open Threads')).toBe(false)
  expect(unified.commands.some((command) => command.title === 'Open Browser')).toBe(false)
  expect(unified.commands.some((command) => command.title === 'Open Terminals')).toBe(false)
  expect(unified.commands.some((command) => command.title === 'Open Browser settings')).toBe(true)
  expect(unified.commands.some((command) => command.id === 'tasks.new')).toBe(true)
  expect(unified.commands.some((command) => command.id === 'tasks.switch')).toBe(true)
  expect(unified.commands.some((command) => command.id === 'tasks.search')).toBe(true)
  await catalog.host.dispose()
})

it('includes Toggle sidebar only when a sidebar is present and omits Workspace home in Separate mode', async () => {
  const { catalog, registered } = await shippedCatalog()
  const openWorkspaceHome = vi.fn<() => void>()
  const withoutSidebar = palette(catalog, registered.values(), {}, { openWorkspaceHome })
  expect(
    withoutSidebar.commands.some((command) => command.id === 'dovo.layout.toggle-sidebar'),
  ).toBe(false)
  expect(withoutSidebar.commands.some((command) => command.id === 'workspace.home')).toBe(false)

  const toggle = vi.fn<() => void>()
  const withSidebar = palette(
    catalog,
    registered.values(),
    { unifiedWorkspaceEnabled: true },
    {
      openWorkspaceHome,
      toggleSidebar: { shortcut: '⌘+b', run: toggle },
    },
  )
  const sidebarCmd = withSidebar.commands.find(
    (command) => command.id === 'dovo.layout.toggle-sidebar',
  )
  expect(sidebarCmd).toMatchObject({
    title: 'Toggle sidebar',
    category: 'Layout',
    shortcut: '⌘+b',
  })
  expect(sidebarCmd?.aliases).toContain('show sidebar')
  expect(sidebarCmd?.aliases).toContain('hide sidebar')
  sidebarCmd?.run()
  expect(toggle).toHaveBeenCalledOnce()
  await catalog.host.dispose()
})

it('routes Unified thread commands and federated thread jumps inside Unified Workspace', () => {
  expect(
    threadCommandDestination({
      commandId: threadCommands.newThread.id,
      newThreadId: threadCommands.newThread.id,
      unifiedWorkspaceEnabled: true,
      selectedThreadId: 'thread-1',
      runtimeId: 'rt-1',
    }),
  ).toEqual({
    navigation: { viewId: 'workspace' },
    unifiedTab: { kind: 'thread', runtimeId: 'rt-1', id: '' },
  })

  expect(
    threadCommandDestination({
      commandId: threadCommands.goToThread.id,
      newThreadId: threadCommands.newThread.id,
      unifiedWorkspaceEnabled: true,
      selectedThreadId: 'thread-1',
      runtimeId: 'rt-1',
    }),
  ).toEqual({
    navigation: {
      viewId: 'workspace',
      threadConnection: { runtimeId: 'rt-1', threadId: 'thread-1', title: 'Thread' },
    },
    unifiedTab: { kind: 'thread', runtimeId: 'rt-1', id: 'thread-1' },
  })

  expect(
    paletteThreadDestination({
      unifiedWorkspaceEnabled: true,
      runtimeId: 'rt-2',
      threadId: 'thread-9',
      title: 'Fix sidebar',
    }),
  ).toEqual({
    navigation: {
      viewId: 'workspace',
      threadConnection: { runtimeId: 'rt-2', threadId: 'thread-9', title: 'Fix sidebar' },
    },
    unifiedTab: { kind: 'thread', runtimeId: 'rt-2', id: 'thread-9' },
  })

  // Separate mode and standalone windows keep routing directly to tasks.
  expect(
    paletteThreadDestination({
      unifiedWorkspaceEnabled: false,
      runtimeId: 'rt-2',
      threadId: 'thread-9',
    }),
  ).toEqual({
    navigation: { viewId: 'tasks', entityId: 'thread-9' },
  })
  expect(
    threadCommandDestination({
      commandId: threadCommands.goToThread.id,
      newThreadId: threadCommands.newThread.id,
      unifiedWorkspaceEnabled: true,
      standaloneWindow: true,
      selectedThreadId: 'thread-1',
      runtimeId: 'rt-1',
    }),
  ).toEqual({
    navigation: { viewId: 'tasks', entityId: 'thread-1' },
  })
})

it('serializes Unified handoff payloads compatible with readWorkspaceTabs', () => {
  const values = new Map<string, string>()
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  })
  try {
    values.set(
      UNIFIED_WORKSPACE_TABS_KEY,
      serializeUnifiedWorkspaceHandoff({ kind: 'thread', runtimeId: 'rt-1', id: 'thread-42' }),
    )
    expect(readWorkspaceTabs(UNIFIED_WORKSPACE_TABS_KEY)).toEqual({
      state: {
        tabs: [{ kind: 'thread', runtimeId: 'rt-1', id: 'thread-42' }],
        active: '["thread","rt-1","thread-42"]',
      },
    })

    values.set(
      UNIFIED_WORKSPACE_TABS_KEY,
      serializeUnifiedWorkspaceHandoff({ kind: 'thread', runtimeId: 'rt-1', id: '' }),
    )
    expect(readWorkspaceTabs(UNIFIED_WORKSPACE_TABS_KEY)).toEqual({
      state: {
        tabs: [{ kind: 'thread', runtimeId: 'rt-1', id: '' }],
        active: '["thread","rt-1",""]',
      },
    })

    values.set(UNIFIED_WORKSPACE_TABS_KEY, serializeUnifiedWorkspaceHandoff(null))
    expect(readWorkspaceTabs(UNIFIED_WORKSPACE_TABS_KEY)).toEqual({
      state: { tabs: [], active: '' },
    })
  } finally {
    vi.unstubAllGlobals()
  }
})

it('uses one visibility rule for sidebar sections', () => {
  const view = (id: string) => ({ id })
  expect(navigationViewVisible(view('bots'), availability)).toBe(false)
  expect(navigationViewVisible(view('tasks'), availability)).toBe(true)
  expect(navigationViewVisible(view('workspace'), availability)).toBe(false)
  expect(
    navigationViewVisible(view('workspace'), { ...availability, unifiedWorkspaceEnabled: true }),
  ).toBe(true)
  expect(
    navigationViewVisible(view('tasks'), { ...availability, unifiedWorkspaceEnabled: true }),
  ).toBe(false)
  expect(
    navigationViewVisible(view('terminals'), { ...availability, unifiedWorkspaceEnabled: true }),
  ).toBe(false)
  expect(navigationViewVisible({ id: 'pipelines', navigationGroup: 'hidden' }, availability)).toBe(
    false,
  )
  expect(
    navigationViewVisible(view('browser'), { ...availability, browserWorkspaceEnabled: false }),
  ).toBe(false)
})

it('takes the Dashboards sidebar and palette entry from runtime capability', async () => {
  const { catalog, registered } = await shippedCatalog()
  const get = (enabled: boolean) =>
    palette(catalog, registered.values(), { dashboardsEnabled: enabled })
  expect(get(false).commands.some((command) => command.title === 'Open Dashboards')).toBe(false)
  const { commands, openSection } = get(true)
  const dashboard = commands.find((command) => command.title === 'Open Dashboards')
  expect(dashboard).toBeDefined()
  dashboard?.run()
  expect(openSection).toHaveBeenCalledWith('dashboards')
  await catalog.host.dispose()
})
