import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ThreadCompletionWatch } from '@dovo/protocol'
import { createTask, type Task } from '@dovo/studio-core'
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { retainTaskOwner } from '../list/task-collection'
import { TaskContextMenu } from './task-context-menu'
import { TaskHeader } from './task-header'
import { TaskProjectPanel } from './task-project-panel'
import { TaskTools } from './task-tools'
import { ConversationToolsMenu } from './thread-tools-menu'
import type { ConversationActions, ThreadWorkspaceActions } from './thread-workspace-actions'

const fixture = vi.hoisted(() => ({
  store: {} as Record<string, unknown>,
  /** What each rendered button or menu item runs, by its visible text. */
  actions: new Map<string, (() => void)[]>(),
}))

vi.mock('@dovo/studio-core', async (original) => {
  const select = (pick: (store: unknown) => unknown) => pick(fixture.store)
  return {
    ...(await original<typeof import('@dovo/studio-core')>()),
    useWorkspace: () => fixture.store,
    useWorkspaceSelector: select,
    useWorkspaceRef: () => ({ current: fixture.store }),
    useStudioHost: () => ({ navigate: () => {}, registerCommand: () => () => {} }),
    useConfirmation: () => async () => true,
    useToast: () => ({ notify: () => '', dismiss: () => {} }),
    useRuntimeReleaseCheck: () => ({ releases: [] }),
  }
})
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string, values?: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key])),
}))
vi.mock('@dovo/studio-core/state', async () => {
  const { useState } = await import('react')
  return { useApplicationState: useState }
})
// Menus and popovers render their content only in a browser, so these stand-ins stay open.
vi.mock('@dovo/studio-ui', async (original) => {
  const text = (node: ReactNode): string =>
    renderToStaticMarkup(createElement('i', null, node))
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .trim()
  const record = (children: ReactNode, run?: () => void) => {
    const label = text(children)
    if (run) fixture.actions.set(label, [...(fixture.actions.get(label) ?? []), run])
  }
  const Pass = ({ children }: { children?: ReactNode }) => children
  const Box = ({ children, ...props }: Record<string, unknown> & { children?: ReactNode }) =>
    createElement('div', { 'aria-label': props['aria-label'], role: props.role }, children)
  const Item = (props: {
    children?: ReactNode
    disabled?: boolean
    onSelect?: () => void
    [key: string]: unknown
  }) => {
    if (!props.disabled) record(props.children, props.onSelect)
    return createElement(
      'div',
      { role: 'menuitem', 'aria-disabled': props.disabled || undefined },
      props.children,
    )
  }
  const Menu = {
    Root: Pass,
    Trigger: Pass,
    Content: Box,
    Item,
    Label: Box,
    Group: ({ children, ...props }: { children?: ReactNode; 'aria-label'?: string }) =>
      createElement('div', { role: 'group', 'aria-label': props['aria-label'] }, children),
    Separator: () => createElement('hr'),
    Sub: Pass,
    SubTrigger: Box,
    SubContent: Box,
  }
  return {
    ...(await original<typeof import('@dovo/studio-ui')>()),
    Popover: { Root: Pass, Trigger: Pass, Content: Box },
    DropdownMenu: Menu,
    ContextMenu: Menu,
    Tooltip: Pass,
    TooltipTrigger: Pass,
    TooltipContent: () => null,
    HeaderContent: Pass,
    Button: ({
      children,
      onClick,
      ...props
    }: Record<string, unknown> & { children?: ReactNode }) => {
      record(children, onClick as () => void)
      return createElement(
        'button',
        {
          'aria-label': props['aria-label'] as string,
          'aria-pressed': props['aria-pressed'] as boolean,
          title: props.title as string,
        },
        children,
      )
    },
    IconButton: ({ label, children }: { label: string; children?: ReactNode }) =>
      createElement('button', { 'aria-label': label }, children),
  }
})

const watch: ThreadCompletionWatch = {
  id: 'watch-1',
  callerTaskId: 'caller-1',
  targetTaskId: 'thread-1',
  status: 'watching',
  createdAt: '2026-12-29T10:00:00.000Z',
}
const repository = { id: 'repo-1', name: 'Studio', path: '/repo', branch: 'main' }
const thread = (changes: Partial<Task> = {}): Task => ({
  ...createTask({
    title: 'Unify the header',
    objective: '',
    agentId: '',
    repositoryId: repository.id,
  }),
  id: 'thread-1',
  status: 'done',
  ...changes,
})
const file = { path: 'a.ts', before: 'old', after: 'new' } as Task['files'][number]

const calls: string[] = []
const call = (name: string) => () => void calls.push(name)
const conversation: ConversationActions = {
  mediaOpen: false,
  onOpenMediaFilmstrip: call('media'),
  evidenceAction: { label: 'Checks and actions · 1 need review', open: call('checks') },
  onOpenWorktreeCompare: call('compare'),
  onSpawnSharedWorktree: call('spawn'),
  onGroupUnderThread: call('group'),
  activeWatches: [],
  onCancelWatch: (id) => void calls.push(`cancel:${id}`),
}
const everything: ThreadWorkspaceActions = {
  ...conversation,
  checkpointReview: { label: 'Review checkpoints', open: call('checkpoints') },
  splitGridMode: false,
  onToggleSplitGrid: call('command-center'),
}
const press = (label: string) => {
  const runs = fixture.actions.get(label)
  if (!runs) throw new Error(`No enabled control named ${label}`)
  runs[0]!()
}
const count = (html: string, label: string) => html.split(`>${label}<`).length - 1
const section = (html: string, label: string) => {
  const start = html.indexOf(`role="group" aria-label="${label}"`)
  if (start < 0) return ''
  const next = html.indexOf('role="group"', start + 1)
  return html.slice(start, next < 0 ? undefined : next)
}

beforeEach(() => {
  calls.length = 0
  fixture.actions.clear()
  fixture.store = {
    workspace: {
      tasks: [thread({ id: 'caller-1', title: 'Release plan' })],
      repositories: [repository],
      agents: [],
    },
    snapshot: { runtimeId: 'runtime-1', terminals: [] },
    runtimes: [],
    runtimeRegistry: { profiles: [] },
    activeRuntimeId: 'local',
    connection: null,
    connected: true,
    request: () => new Promise(() => {}),
  }
})

describe('Thread tools', () => {
  const render = (
    workspaceActions?: ThreadWorkspaceActions,
    hasDiff = false,
    changes: Partial<Parameters<typeof TaskTools>[0]> = {},
  ) =>
    renderToStaticMarkup(
      createElement(TaskTools, {
        picker: true,
        task: thread(),
        surface: 'chat',
        onSelect: call('surface'),
        hasDiff,
        workspaceActions,
        ...changes,
      }),
    )
  /** What the menu shows at once, and what waits in the closed list. */
  const parts = (html: string) => {
    const start = html.indexOf('<details')
    return start < 0
      ? { main: html, more: '' }
      : { main: html.slice(0, start), more: html.slice(start, html.indexOf('</details>')) }
  }

  it('groups workspace, review and preview tools under visible labels', () => {
    const html = render(everything, true)
    const review = section(html, 'Review &amp; checks')
    for (const label of ['Workspace', 'Review &amp; checks', 'Previews'])
      expect(section(html, label)).toContain(`>${label}</span>`)
    expect(section(html, 'Workspace')).toContain('>Media<')
    for (const label of ['Diff', 'Review checkpoints', 'Checks and actions · 1 need review'])
      expect(count(review, label)).toBe(1)
    expect(section(html, 'Previews')).toContain('>Terminal<')
  })

  it('tucks panels without content into one closed list', () => {
    const { main, more } = parts(render(everything, true, { briefsSupported: true }))
    expect(more).toContain('More panels (4)')
    expect(more).not.toContain('<details open')
    for (const label of ['Brief', 'Linked projects', 'Devices', 'Compare worktrees']) {
      expect(count(main, label)).toBe(0)
      expect(count(more, label)).toBe(1)
    }
    for (const label of ['Files', 'Diff', 'Side chats', 'Terminal', 'Browsers', 'Media'])
      expect(count(main, label)).toBe(1)
  })

  it('moves a panel to the main list while it is open or has content', () => {
    for (const [surface, label] of [
      ['brief', 'Brief'],
      ['projects', 'Linked projects'],
      ['devices', 'Devices'],
    ] as const) {
      const { main, more } = parts(render(everything, false, { briefsSupported: true, surface }))
      expect(count(main, label)).toBe(1)
      expect(count(more, label)).toBe(0)
      expect(more).toContain('More panels (3)')
    }
    const linkedCheckouts = [{ id: 'link-1', repositoryId: 'repo-2' }] as Task['linkedCheckouts']
    const linked = parts(render(everything, false, { task: thread({ linkedCheckouts }) }))
    expect(count(linked.main, 'Linked projects')).toBe(1)
    expect(linked.more).toContain('More panels (2)')
  })

  it('shows no closed list when nothing is left for it', () => {
    const task = thread({ bot: { state: 'active' } as never })
    expect(render(undefined, false, { task, surface: 'devices' })).not.toContain('More panels')
  })

  it('keeps every tool on the icon rail', () => {
    const html = render(undefined, false, { picker: false, briefsSupported: true })
    expect(html).not.toContain('More panels')
    for (const label of ['Brief', 'Linked projects', 'Devices']) expect(count(html, label)).toBe(1)
  })

  it('runs each conversation tool', () => {
    render(everything)
    for (const label of [
      'Media',
      'Review checkpoints',
      'Checks and actions · 1 need review',
      'Compare worktrees',
    ])
      press(label)
    expect(calls).toEqual(['media', 'checkpoints', 'checks', 'compare'])
  })

  it('leaves out what an older computer or this thread cannot do', () => {
    const html = render()
    expect(section(html, 'Review &amp; checks')).toBe('')
    expect(html).not.toContain('>Media<')
    expect(html).not.toContain('>Desktop<')
    expect(html).toContain('>Files<')
  })

  it('shows the Desktop tool for non-bot threads when sessionDesktopsSupported is true', () => {
    const supportedHtml = render(undefined, false, { sessionDesktopsSupported: true })
    expect(section(supportedHtml, 'Previews')).toContain('>Desktop<')
    const botHtml = render(undefined, false, {
      sessionDesktopsSupported: true,
      task: thread({ bot: { state: 'active' } as never }),
    })
    expect(botHtml).not.toContain('>Desktop<')
  })

  it('marks the button only while a tool, a watch or side-by-side view is on', () => {
    const marked = (changes: ThreadWorkspaceActions) =>
      render({ ...everything, ...changes }).includes('data-thread-tools-active')
    expect(marked({})).toBe(false)
    expect(marked({ mediaOpen: true })).toBe(true)
    expect(marked({ splitGridMode: true })).toBe(true)
    expect(marked({ activeWatches: [watch] })).toBe(true)
    expect(render({ ...everything, mediaOpen: true })).toMatch(
      /<button aria-pressed="true">(?:(?!<button).)*>Media</,
    )
  })

  it('names the thread that a completion watch will notify', () => {
    const html = render({ ...everything, activeWatches: [watch] })
    expect(html).toContain('Will notify Release plan')
    expect(html).toContain('aria-label="Cancel notification for Release plan"')
    expect(render(everything)).not.toContain('Completion watches')
  })
})

describe('title menu', () => {
  const render = (workspaceActions?: ThreadWorkspaceActions, changes: Partial<Task> = {}) => {
    const { workspace, snapshot } = fixture.store as {
      workspace: Parameters<typeof retainTaskOwner>[1]['workspace']
      snapshot: Parameters<typeof retainTaskOwner>[1]['snapshot']
    }
    return renderToStaticMarkup(
      createElement(TaskContextMenu, {
        dropdown: true,
        task: thread(changes),
        owner: retainTaskOwner(undefined, {
          runtimeId: 'local',
          name: 'Workstation',
          online: true,
          workspace,
          snapshot,
        }),
        selected: true,
        busy: false,
        workspaceActions,
        onOpen: () => {},
        onCreate: () => {},
        onFilter: () => {},
        onDeselect: () => {},
        onError: () => {},
        children: createElement('button', null, 'Thread'),
      }),
    )
  }

  it('turns Command Center on and off', () => {
    expect(render(everything)).toMatch(/<\/svg>Command Center<\/div>/)
    press('Command Center')
    expect(render({ ...everything, splitGridMode: true })).toContain('Exit Command Center<svg')
    press('Exit Command Center')
    expect(calls).toEqual(['command-center', 'command-center'])
  })

  it('offers one way to start a thread in this worktree', () => {
    const named = render(everything, { execution: 'worktree', checkoutBranch: 'feature' })
    expect(named).toContain('New thread on feature')
    expect(named).not.toContain('New thread in worktree')

    const detached = render(everything, {
      execution: 'worktree',
      existingWorktreePath: '/worktrees/a',
    })
    expect(detached).not.toContain('New thread on')
    press('New thread in worktree')
    expect(calls).toEqual(['spawn'])
  })

  it('groups the thread, and keeps lists free of conversation actions', () => {
    render(everything)
    press('Group under another thread…')
    expect(calls).toEqual(['group'])
    const list = render()
    expect(list).not.toContain('Group under another thread')
    expect(list).not.toContain('Command Center')
    expect(list).toContain('Panel link')
  })
})

describe('Thread info', () => {
  const render = (changes: Partial<Task>, workspaceActions?: ThreadWorkspaceActions) =>
    renderToStaticMarkup(
      createElement(TaskProjectPanel, {
        task: thread(changes),
        onSurface: () => {},
        onClose: call('close'),
        workspaceActions,
      }),
    )

  it('closes before it opens a tool from the changes section', () => {
    const html = render({ files: [file] }, everything)
    expect(html.indexOf('Review 1 changed file')).toBeLessThan(html.indexOf('>Checkpoints<'))
    for (const label of ['Checkpoints', 'Checks', 'Compare', 'Media']) press(label)
    expect(calls).toEqual([
      ...['close', 'checkpoints', 'close', 'checks'],
      ...['close', 'compare', 'close', 'media'],
    ])
    expect(render({ files: [file] })).not.toContain('>Checkpoints<')
  })

  it('shows active completion watches with the agents', () => {
    const html = render({}, { ...everything, activeWatches: [watch] })
    const lineage = html.slice(html.indexOf('data-thread-info-section="lineage"'))
    expect(lineage).toContain('Will notify Release plan')
    expect(render({}, everything)).not.toContain('Completion watches')
  })
})

describe('thread header', () => {
  const render = (compact: boolean) =>
    renderToStaticMarkup(
      createElement(TaskHeader, {
        task: thread(),
        surface: 'chat',
        onSurface: () => {},
        compact,
        sidebarVisible: true,
        hasDiff: false,
        projectPanelOpen: false,
        onProjectPanel: () => {},
        onCreate: () => {},
        onDeselect: () => {},
        workspaceActions: { ...everything, mediaOpen: true },
      }),
    )

  it('puts the tools in the title menu on a narrow screen, where there is no tools button', () => {
    const html = render(true)
    const review = section(html, 'Review &amp; checks')
    for (const label of ['Review checkpoints', 'Checks and actions', 'Compare worktrees'])
      expect(review).toContain(label)
    press('Media')
    press('Review checkpoints')
    expect(calls).toEqual(['media', 'checkpoints'])
  })

  it('has no separate menu for the remaining actions', () => {
    for (const compact of [true, false])
      expect(render(compact)).not.toContain('More thread actions')
    expect(render(false)).not.toContain('Review checkpoints')
  })
})

it('keeps the tools in panes without a thread header', () => {
  const render = (actions: ConversationActions | null) =>
    renderToStaticMarkup(createElement(ConversationToolsMenu, { title: 'Side task', actions }))
  const html = render(conversation)
  expect(html).toContain('aria-label="Tools for Side task"')
  press('Compare worktrees')
  expect(calls).toEqual(['compare'])
  expect(render(null)).toBe('')
})
