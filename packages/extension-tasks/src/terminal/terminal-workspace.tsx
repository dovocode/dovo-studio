import { WorkspaceRowLayoutSettings } from '@dovo/studio-ui/workspace-row-layout'
import { terminalViewChange, terminalFamilyLinks } from '@dovo/protocol'
import { Activity, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowUpRight, ChevronDown, Monitor, Pencil, Plus, Search, Terminal } from 'lucide-react'
import { Schema } from 'effect'
import { useApplicationState } from '@dovo/studio-core/state'
import {
  decodeResult,
  randomUUID,
  runtimeComputerName,
  STUDIO_TERMINAL_SCOPE,
  type TerminalInfo,
  type UpdateTerminal,
} from '@dovo/protocol'
import {
  responses,
  updateAppPreferences,
  useAppPreferences,
  useStudioHost,
  useWorkspace,
  WorkspaceScope,
  type StudioViewProps,
} from '@dovo/studio-core'
import {
  Button,
  ChoicePicker,
  HeaderContent,
  IconButton,
  Input,
  SidebarHeader,
  useNavigationSidebar,
  cn,
} from '@dovo/studio-ui'
import { WorkspaceToolsFrame } from '../detail/workspace-tools-frame'
import { ResizableSidebar } from '../detail/resizable-sidebar'
import { TerminalPane, type TerminalPaneCommand } from './terminal-pane'
import { TerminalRename } from './terminal-rename'
import { TerminalStarter } from './terminal-starter'
import {
  WorkspaceResourceMenu,
  type WorkspaceResourceMenuProps,
} from '../unified/workspace-resource-menu'
import { WorkspaceTerminalRow } from '../unified/workspace-rows'
import {
  closeWorkspaceTab,
  openWorkspaceTab,
  readWorkspaceTabs,
  reconcileWorkspaceTabs,
  saveWorkspaceTabs,
  workspaceTabKey,
} from '../unified/workspace-tabs'
import { terminalStatus, type TerminalStatusTone } from './terminal-status'

const terminalTabsStorage = 'dovo.terminals-workspace.v1'

const statusColors: Record<TerminalStatusTone, string> = {
  muted: 'text-muted-foreground',
  working: 'text-primary',
  warning: 'text-status-warning',
  success: 'text-status-success',
  error: 'text-destructive',
}

const targetSchema = Schema.Struct({ runtimeId: Schema.String, id: Schema.String })
export type TerminalTarget = Schema.Schema.Type<typeof targetSchema>
export function readTerminalTarget(value?: string): TerminalTarget | undefined {
  try {
    const result = decodeResult(targetSchema, JSON.parse(value ?? ''))
    return result.success ? result.data : undefined
  } catch {
    return undefined
  }
}

/** Use the active editor's snapshot immediately, including its optimistic workspace edits. */
export function useWorkspaceComputers() {
  const { runtimes, activeRuntimeId, connected, snapshot, workspace } = useWorkspace()
  return useMemo(
    () =>
      runtimes.map((entry) =>
        entry.profile.id === activeRuntimeId
          ? {
              ...entry,
              connected,
              snapshot: snapshot ? { ...snapshot, workspace } : entry.snapshot,
            }
          : entry,
      ),
    [runtimes, activeRuntimeId, connected, snapshot, workspace],
  )
}

export function NewWorkspaceTerminal({ onOpen }: { onOpen: (target: TerminalTarget) => void }) {
  const computers = useWorkspaceComputers()
  return <TerminalStarter computers={computers} onOpen={onOpen} />
}

/** Terminal workflow metadata never changes the lifetime of its shell. */
function TerminalResourceActions({
  owner,
  session,
  onError,
  children,
}: {
  owner: ReturnType<typeof useWorkspaceComputers>[number]
  session: TerminalInfo
  onError: (message: string) => void
  children?: (actions: WorkspaceResourceMenuProps) => ReactNode
}) {
  const store = useWorkspace()
  const pendingRef = useRef(false)
  const [pending, setPending] = useState(false)
  const change = async (updates: Omit<UpdateTerminal, 'id'>) => {
    if (!owner.connected || pendingRef.current) return
    pendingRef.current = true
    setPending(true)
    onError('')
    try {
      await store.readRuntime(
        owner.profile,
        '/api/terminals/update',
        { id: session.id, ...updates },
        responses.terminal,
        'POST',
      )
      await store.refreshRuntime(owner.profile).catch(() => undefined)
    } catch (cause: unknown) {
      onError(
        `Could not update ${session.title}: ${cause instanceof Error ? cause.message : String(cause)}`,
      )
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }
  const view = terminalViewChange(session, owner.snapshot?.terminalTurnsSupported)
  const actions: WorkspaceResourceMenuProps = {
    detachParent:
      session.parentTerminalId && owner.snapshot?.terminalChildrenSupported
        ? () => void change({ parentTerminalId: null })
        : undefined,
    readAction: view && {
      label: view.seen ? 'Mark read' : 'Mark unread',
      run: () => void change({ view }),
    },
    title: session.title,
    pinned: session.pinned ?? false,
    settled: Boolean(session.settledAt),
    snoozedUntil: session.snoozedUntil,
    disabled: !owner.connected || pending,
    onPin: () => void change({ pinned: !session.pinned }),
    onSettle: () => void change({ settled: !session.settledAt }),
    onSnooze: (until) => void change({ snoozedUntil: until }),
  }
  if (children) return children(actions)
  return (
    <div className="flex shrink-0 flex-col items-end">
      <WorkspaceResourceMenu {...actions} />
    </div>
  )
}

export function WorkspaceTerminalSurface({
  target,
  onHide,
  onFamilyOpen,
  onNew,
  embedded = false,
  onLifecycleError,
  command,
  onCommandHandled,
}: {
  target: TerminalTarget
  onHide: () => void
  onFamilyOpen: (target: TerminalTarget) => void
  onNew?: () => void
  embedded?: boolean
  onLifecycleError?: (message: string) => void
  command?: TerminalPaneCommand
  onCommandHandled?: (id: string) => void
}) {
  const computers = useWorkspaceComputers()
  const host = useStudioHost()
  const [error, setError] = useState('')
  const reportError = onLifecycleError ?? setError
  const owner = computers.find((entry) => entry.profile.id === target.runtimeId)
  const currentSession = owner?.snapshot?.terminals.find((session) => session.id === target.id)
  // Keep an established pane mounted across delayed snapshots and its own close response.
  // Only the explicit successful-close callback removes the workspace reference.
  const knownSession = useRef<{ key: string; session: TerminalInfo } | undefined>(undefined)
  const targetKey = JSON.stringify([target.runtimeId, target.id])
  if (knownSession.current?.key !== targetKey) knownSession.current = undefined
  if (currentSession) knownSession.current = { key: targetKey, session: currentSession }
  const session = currentSession ?? knownSession.current?.session
  const status = session
    ? terminalStatus(session, owner?.connected ?? false, owner?.snapshot?.terminals)
    : undefined
  const family = session
    ? terminalFamilyLinks(session, owner?.snapshot?.terminals ?? [], !!owner?.connected)
    : []
  const thread = owner?.snapshot?.workspace.tasks.find((task) => task.id === session?.taskId)
  if (!owner)
    return (
      <p role="status" className="p-6 text-sm text-muted-foreground">
        This terminal’s computer is no longer paired.
        {error && (
          <span role="alert" className="block text-destructive">
            {error}
          </span>
        )}
      </p>
    )
  if (!session)
    return (
      <p role="status" className="p-6 text-sm text-muted-foreground">
        {!owner.snapshot
          ? 'Loading terminal sessions…'
          : owner.connected
            ? 'Waiting for terminal session… It may have been closed.'
            : 'This computer is offline. Reconnect to resume its terminals.'}
        {error && (
          <span role="alert" className="block text-destructive">
            {error}
          </span>
        )}
      </p>
    )
  if (session.taskId !== STUDIO_TERMINAL_SCOPE)
    return (
      <div role="status" className="p-6 text-sm text-muted-foreground">
        <p>This terminal belongs to a thread. Open the thread to use it.</p>
        <div className="mt-3 flex gap-2">
          {thread && host.openThread && (
            <Button
              size="sm"
              onClick={() =>
                host.openThread?.({
                  runtimeId: target.runtimeId,
                  threadId: thread.id,
                  title: thread.title,
                })
              }
            >
              Open thread <ArrowUpRight className="size-3.5" />
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={onHide}>
            Back to terminals
          </Button>
        </div>
      </div>
    )
  const repository = owner.snapshot?.workspace.repositories.find(
    (repo) => repo.id === session.repositoryId && repo.kind !== 'scratch' && !!session.directory,
  )
  return (
    <WorkspaceToolsFrame
      key={targetKey}
      scope={targetKey}
      terminal={{
        id: session.id,
        profile: owner.profile,
        supported: owner.snapshot?.terminalWorkspaceToolsSupported === true,
        project: repository
          ? {
              repositoryId: repository.id,
              git: !repository.kind,
              main: session.execution !== 'worktree' && session.directory === repository.path,
              worktree: session.execution === 'worktree' ? session.directory : undefined,
            }
          : undefined,
      }}
    >
      {(tools) => (
        <WorkspaceScope profile={owner.profile}>
          <HeaderContent enabled={!embedded}>
            <header
              className="studio-task-thread-header studio-pane-header"
              data-window-edge={!embedded || undefined}
              data-window-right-edge={!embedded || undefined}
            >
              <Terminal className="size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <TerminalRename
                  key={targetKey}
                  owner={owner}
                  session={session}
                  onError={reportError}
                >
                  {(rename) => (
                    <h1 className="min-w-0 text-sm font-medium">
                      <button
                        type="button"
                        aria-label="Rename terminal"
                        disabled={!owner.connected}
                        className="group/title inline-flex max-w-full items-center gap-1.5 text-left"
                        onClick={rename}
                      >
                        <span className="truncate">{session.title}</span>
                        <Pencil className="size-3 shrink-0 text-muted-foreground opacity-0 group-hover/title:opacity-100 group-focus-visible/title:opacity-100" />
                      </button>
                    </h1>
                  )}
                </TerminalRename>
                <p className="flex items-center gap-1.5 truncate text-[11px] text-muted-foreground">
                  <span className="truncate" title={session.directory}>
                    {terminalContext(session, owner.snapshot?.workspace)}
                  </span>
                  <span aria-hidden="true">·</span>
                  <Monitor className="size-3 shrink-0" />
                  <span className="truncate">{runtimeComputerName(owner)}</span>
                  {status && (
                    <span className={cn('shrink-0', statusColors[status.tone])}>
                      · {status.label}
                    </span>
                  )}
                </p>
                {status?.detail && (
                  <p className="truncate text-xs text-muted-foreground" title={status.detail}>
                    {status.detail}
                  </p>
                )}
              </div>
              <span className="studio-pane-shoulder" aria-hidden="true" />
              <TerminalResourceActions owner={owner} session={session} onError={reportError} />
              {tools}
            </header>
          </HeaderContent>
          {!!family.length && (
            <nav
              aria-label="Related terminals"
              className="max-h-24 shrink-0 overflow-auto border-b px-3 py-1"
            >
              {family.map((link) => (
                <button
                  className="block text-left text-xs underline"
                  type="button"
                  key={link.id}
                  onClick={() => onFamilyOpen({ runtimeId: target.runtimeId, id: link.id })}
                >
                  {link.label}
                </button>
              ))}
            </nav>
          )}
          {status?.childDetails && (
            <ul
              aria-label="Child agents needing input"
              className="max-h-24 shrink-0 overflow-y-auto border-b px-3 py-1 text-xs text-status-warning"
            >
              {status.childDetails.map((line) => (
                <li key={line} className="break-words">
                  {line}
                </li>
              ))}
            </ul>
          )}
          {error && (
            <p role="alert" className="border-b p-2 text-xs text-destructive">
              {error}
            </p>
          )}
          <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden" data-terminal-primary>
            {owner.connected && !currentSession && (
              <p
                role="status"
                className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-card p-2 text-xs text-muted-foreground"
              >
                {!owner.snapshot
                  ? 'Loading terminal sessions…'
                  : 'Waiting for terminal session… This workspace remains open.'}
              </p>
            )}
            <TerminalPane
              key={targetKey}
              taskId={session.taskId}
              command={command}
              onCommandHandled={onCommandHandled}
              focusId={session.id}
              sessionScopeId={target.id}
              repositoryId={session.repositoryId}
              autoCreate={false}
              inset
              onClose={onHide}
              onNewSession={onNew}
              onSessionsClosed={(ids) => {
                if (ids.includes(target.id)) onHide()
              }}
            />
          </div>
        </WorkspaceScope>
      )}
    </WorkspaceToolsFrame>
  )
}

export function terminalContext(
  session: TerminalInfo,
  workspace: ReturnType<typeof useWorkspace>['workspace'] | undefined,
) {
  if (session.taskId !== STUDIO_TERMINAL_SCOPE)
    return workspace?.tasks.find((task) => task.id === session.taskId)?.title ?? 'Thread terminal'
  const project = workspace?.repositories.find((repo) => repo.id === session.repositoryId)
  if (!project) return 'Home folder'
  return session.checkoutBranch ? `${project.name} · ${session.checkoutBranch}` : project.name
}

export default function TerminalWorkspace({ entityId }: StudioViewProps) {
  const computers = useWorkspaceComputers()
  const [tabs, setTabs] = useApplicationState(() => {
    const restored = reconcileWorkspaceTabs(readWorkspaceTabs(terminalTabsStorage).state, (tab) =>
      tab.kind === 'terminal' ? 'unknown' : 'missing',
    )
    const linked = readTerminalTarget(entityId)
    return linked ? openWorkspaceTab(restored, { ...linked, kind: 'terminal' }) : restored
  })
  const selected = tabs.tabs.find((tab) => workspaceTabKey(tab) === tabs.active)
  const [search, setSearch] = useState('')
  const [creating, setCreating] = useState(false)
  const openTerminal = (target: TerminalTarget) => {
    setTabs((current) => openWorkspaceTab(current, { ...target, kind: 'terminal' }))
    setCreating(false)
  }
  useEffect(() => {
    try {
      saveWorkspaceTabs(tabs, terminalTabsStorage)
    } catch {
      // Private storage is optional. Keep tabs open in this window.
    }
  }, [tabs])
  const [terminalCommand, setTerminalCommand] = useState<{
    target: TerminalTarget
    command: TerminalPaneCommand
  }>()
  useEffect(() => {
    if (
      terminalCommand &&
      (creating ||
        selected?.runtimeId !== terminalCommand.target.runtimeId ||
        selected?.id !== terminalCommand.target.id)
    )
      setTerminalCommand(undefined)
  }, [terminalCommand, creating, selected])
  const [starterVersion, setStarterVersion] = useState(0)
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    Pinned: true,
    'Needs input': true,
    Working: true,
    Active: true,
    Snoozed: false,
    Settled: false,
  })
  const [lifecycleError, setLifecycleError] = useState('')
  const preferences = useAppPreferences()
  const density = preferences.threadDensity ?? 'compact'
  const [sectionFilter, setSectionFilter] = useState<
    'all' | 'Active' | 'Working' | 'Snoozed' | 'Settled'
  >('all')
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [])
  const sidebar = useNavigationSidebar()
  const sessions = computers.flatMap((owner) =>
    (owner.snapshot?.terminals ?? [])
      .filter((session) => session.taskId === STUDIO_TERMINAL_SCOPE)
      .map((session) => ({ owner, session })),
  )
  const matches = sessions.filter(({ owner, session }) =>
    `${session.title} ${terminalContext(session, owner.snapshot?.workspace)} ${runtimeComputerName(owner)}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  )
  const terminalGroups = (
    ['Pinned', 'Needs input', 'Working', 'Active', 'Snoozed', 'Settled'] as const
  )
    .map((group) => ({
      group,
      entries: matches.filter(({ owner, session }) => {
        const activity = terminalStatus(session, owner.connected, owner.snapshot?.terminals)
        const status = session.pinned
          ? 'Pinned'
          : session.settledAt
            ? 'Settled'
            : session.snoozedUntil && Date.parse(session.snoozedUntil) > now
              ? 'Snoozed'
              : activity.section === 'working'
                ? 'Working'
                : activity.section === 'needs-input'
                  ? 'Needs input'
                  : 'Active'
        return status === group
      }),
    }))
    .filter((section) => section.entries.length > 0)
  const filterableGroups = terminalGroups.filter(
    (
      section,
    ): section is {
      group: 'Active' | 'Working' | 'Snoozed' | 'Settled'
      entries: typeof section.entries
    } =>
      section.group === 'Active' ||
      section.group === 'Working' ||
      section.group === 'Snoozed' ||
      section.group === 'Settled',
  )
  const visibleGroups =
    search.trim() || sectionFilter === 'all'
      ? terminalGroups
      : terminalGroups.filter((section) => section.group === sectionFilter)
  const displayedGroups = visibleGroups.length ? visibleGroups : terminalGroups
  useEffect(() => {
    const next = readTerminalTarget(entityId)
    if (next) openTerminal(next)
  }, [entityId])
  return (
    <section className="flex min-h-0 min-w-0 flex-1" aria-label="Terminals workspace">
      {!sidebar?.collapsed && (
        <ResizableSidebar
          preference="threadSidebarWidth"
          side="left"
          label="Terminal sidebar"
          maxFraction={0.45}
          maxWidth={640}
          className="studio-task-sidebar flex min-h-0 flex-col"
        >
          <SidebarHeader />
          <div
            className="studio-overview-pane flex min-h-0 flex-1 flex-col overflow-hidden bg-sidebar"
            data-thread-density={density}
          >
            <div className="studio-thread-sidebar-controls studio-sidebar-controls space-y-2 border-b px-3 pb-2 pt-3">
              <div className="flex items-center gap-2">
                <div className="studio-thread-search relative min-w-0 flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    aria-label="Search terminals"
                    placeholder="Search terminals…"
                    value={search}
                    className="h-8 pl-8 text-xs md:text-xs"
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </div>
                <IconButton
                  label="New terminal"
                  title="New terminal"
                  className="studio-thread-new size-8"
                  onClick={() => setCreating(true)}
                >
                  <Plus className="size-4" />
                </IconButton>
              </div>
              <div className="flex items-center justify-between px-1 text-xs text-muted-foreground">
                <span className="font-medium">Terminals</span>
                <div className="flex items-center gap-1">
                  <ChoicePicker
                    aria-label="Terminal density"
                    className="h-7 rounded-md border-transparent bg-transparent px-1.5 text-[11px] text-muted-foreground shadow-none hover:bg-accent/40 hover:text-foreground"
                    value={density}
                    onValueChange={(value) => {
                      if (value === 'minimal' || value === 'compact' || value === 'comfortable')
                        updateAppPreferences({ threadDensity: value })
                    }}
                  >
                    <option value="minimal">Minimal</option>
                    <option value="compact">Compact</option>
                    <option value="comfortable">Comfortable</option>
                  </ChoicePicker>
                  <WorkspaceRowLayoutSettings initialKind="terminal" compact />
                </div>
              </div>
            </div>
            <div className="studio-sidebar-list min-h-0 flex-1 overflow-y-auto px-1.5 py-2">
              {!search.trim() && filterableGroups.length > 1 && (
                <div
                  role="group"
                  aria-label="Quick terminal filters"
                  className="mb-1.5 flex shrink-0 items-center gap-1 overflow-x-auto px-1 pb-0.5"
                >
                  {(
                    [
                      { id: 'all' as const, label: 'All', count: matches.length },
                      ...filterableGroups.map((section) => ({
                        id: section.group,
                        label: section.group,
                        count: section.entries.length,
                      })),
                    ] satisfies {
                      id: 'all' | 'Active' | 'Working' | 'Snoozed' | 'Settled'
                      label: string
                      count: number
                    }[]
                  ).map((pill) => {
                    const active = sectionFilter === pill.id
                    return (
                      <button
                        key={pill.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          const next =
                            sectionFilter === pill.id && pill.id !== 'all' ? 'all' : pill.id
                          setSectionFilter(next)
                          if (next !== 'all')
                            setOpenSections((previous) => ({ ...previous, [next]: true }))
                        }}
                        className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                          active
                            ? 'border-foreground bg-foreground text-background'
                            : 'border-border/70 bg-card/70 text-muted-foreground hover:border-border hover:text-foreground'
                        }`}
                      >
                        <span>{pill.label}</span>
                        <span className="tabular-nums opacity-75">{pill.count}</span>
                      </button>
                    )
                  })}
                </div>
              )}
              {displayedGroups.map(({ group, entries }) => {
                return (
                  <details
                    key={group}
                    data-section={group.toLowerCase().replaceAll(' ', '-')}
                    open={openSections[group]}
                    className="group studio-list-section mb-1.5 shrink-0"
                  >
                    <summary
                      className="studio-list-section-header"
                      onClick={(event) => {
                        event.preventDefault()
                        setOpenSections((previous) => ({
                          ...previous,
                          [group]: !previous[group],
                        }))
                      }}
                    >
                      <ChevronDown
                        size={11}
                        className="studio-list-section-chevron"
                        aria-hidden="true"
                      />
                      {group !== 'Pinned' && (
                        <span className="studio-thread-section-dot" aria-hidden="true" />
                      )}
                      <span className="min-w-0 flex-1 truncate">{group}</span>
                      <span className="tabular-nums">{entries.length}</span>
                    </summary>
                    {openSections[group] && (
                      <div className="studio-thread-section-card mt-0.5">
                        {entries.map(({ owner, session }) => {
                          const activity = terminalStatus(
                            session,
                            owner.connected,
                            owner.snapshot?.terminals,
                          )
                          const active =
                            selected?.id === session.id && selected.runtimeId === owner.profile.id
                          const repository = owner.snapshot?.workspace.repositories.find(
                            (item) => item.id === session.repositoryId,
                          )
                          const branch =
                            session.checkoutBranch ??
                            (session.execution === 'worktree' ? undefined : repository?.branch)
                          return (
                            <TerminalResourceActions
                              key={`${owner.profile.id}:${session.id}`}
                              owner={owner}
                              session={session}
                              onError={setLifecycleError}
                            >
                              {(actions) => (
                                <WorkspaceTerminalRow
                                  title={session.title}
                                  selected={active}
                                  disabled={false}
                                  density={density}
                                  status={
                                    session.settledAt
                                      ? 'settled'
                                      : session.snoozedUntil &&
                                          Date.parse(session.snoozedUntil) > now
                                        ? 'snoozed'
                                        : 'active'
                                  }
                                  onSelect={() =>
                                    openTerminal({ runtimeId: owner.profile.id, id: session.id })
                                  }
                                  project={repository?.name ?? 'Home folder'}
                                  repository={repository}
                                  checkout={
                                    branch ??
                                    (repository
                                      ? (session.directory ?? 'Local checkout')
                                      : 'Home folder')
                                  }
                                  checkoutIsBranch={branch !== undefined}
                                  state={activity.label}
                                  stateTone={activity.tone}
                                  stateDetail={activity.detail}
                                  childAttention={activity.childAttention}
                                  computer={runtimeComputerName(owner)}
                                  runtimeIcon={owner.snapshot?.runtimeIcon}
                                  pinned={session.pinned ?? false}
                                  offline={!owner.connected}
                                  actions={actions}
                                  menu={{
                                    owner,
                                    session,
                                    onError: setLifecycleError,
                                    onNew: () => setCreating(true),
                                    onCommand: (action) => {
                                      openTerminal({ runtimeId: owner.profile.id, id: session.id })
                                      setTerminalCommand({
                                        target: { runtimeId: owner.profile.id, id: session.id },
                                        command: { requestId: randomUUID(), action },
                                      })
                                    },
                                  }}
                                />
                              )}
                            </TerminalResourceActions>
                          )
                        })}
                      </div>
                    )}
                  </details>
                )
              })}
              {!matches.length && (
                <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                  {search ? 'No matching terminals.' : 'Your terminal sessions will appear here.'}
                </p>
              )}
            </div>
          </div>
        </ResizableSidebar>
      )}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="studio-terminal-work-pane flex min-h-0 min-w-0 flex-1 flex-col">
          {lifecycleError && (
            <p role="alert" className="border-b p-2 text-xs text-destructive">
              {lifecycleError}
            </p>
          )}
          {tabs.tabs.map((tab) => {
            const key = workspaceTabKey(tab)
            const visible = !creating && key === tabs.active
            return (
              <Activity key={key} mode={visible ? 'visible' : 'hidden'}>
                <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                  <WorkspaceTerminalSurface
                    target={tab}
                    onFamilyOpen={openTerminal}
                    command={
                      visible &&
                      terminalCommand?.target.runtimeId === tab.runtimeId &&
                      terminalCommand.target.id === tab.id
                        ? terminalCommand.command
                        : undefined
                    }
                    onCommandHandled={() => setTerminalCommand(undefined)}
                    onHide={() => setTabs((current) => closeWorkspaceTab(current, key))}
                    onNew={() => setCreating(true)}
                    onLifecycleError={setLifecycleError}
                  />
                </div>
              </Activity>
            )
          })}
          <Activity mode={!selected || creating ? 'visible' : 'hidden'}>
            <HeaderContent>
              <header className="studio-task-thread-header" data-window-edge data-window-right-edge>
                <Terminal className="size-4 text-muted-foreground" />
                <h1 className="flex-1 text-sm font-medium">New terminal</h1>
                {selected && (
                  <Button size="sm" variant="ghost" onClick={() => setCreating(false)}>
                    Return to terminal
                  </Button>
                )}
              </header>
            </HeaderContent>
            <div className="flex min-h-0 flex-1 flex-col" data-terminal-starter>
              <NewWorkspaceTerminal
                key={starterVersion}
                onOpen={(target) => {
                  openTerminal(target)
                  setStarterVersion((value) => value + 1)
                }}
              />
            </div>
          </Activity>
        </div>
      </div>
    </section>
  )
}
