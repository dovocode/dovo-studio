import { WorkspaceRowLayoutSettings } from '@dovo/studio-ui/workspace-row-layout'
import { terminalViewChange, terminalFamilyLinks } from '@dovo/protocol'
import { Activity, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowUpRight, ChevronDown, Monitor, Pencil, Plus, Terminal } from 'lucide-react'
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
  useAppPreferences,
  useStudioHost,
  useWorkspace,
  WorkspaceScope,
  type StudioViewProps,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  Button,
  ErrorBoundary,
  HeaderContent,
  IconButton,
  SearchField,
  useSidebarKeyboard,
  SidebarHeader,
  useNavigationSidebar,
  cn,
} from '@dovo/studio-ui'
import { DensityMenu } from '../unified/density-menu'
import { WorkspaceToolsFrame } from '../detail/workspace-tools-frame'
import { ResizableSidebar } from '../detail/resizable-sidebar'
import {
  TerminalCueDot,
  TerminalProgressBar,
  useRecentOutput,
  useUnheardBells,
} from './terminal-indicators'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { failedCommandLabel, shortDirectory, terminalCue } from './terminal-liveliness'
import { TerminalPane, type TerminalPaneCommand } from './terminal-pane'
import { TerminalRename } from './terminal-rename'
import { TerminalStarter } from './terminal-starter'
import {
  WorkspaceResourceMenu,
  type WorkspaceResourceMenuProps,
} from '../unified/workspace-resource-menu'
import { useTerminalSettleHint, WorkspaceTerminalRow } from '../unified/workspace-rows'
import {
  closeWorkspaceTab,
  mountedPanes,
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

const selectTerminalResourceActionsWorkspace = (store: WorkspaceContextValue) => ({
  readRuntime: store.readRuntime,
  refreshRuntime: store.refreshRuntime,
})
/** Terminal workflow metadata never changes the lifetime of its shell. */
function TerminalResourceActions({
  owner,
  session,
  settleHint,
  onError,
  children,
}: {
  owner: ReturnType<typeof useWorkspaceComputers>[number]
  session: TerminalInfo
  settleHint?: string
  onError: (message: string) => void
  children?: (actions: WorkspaceResourceMenuProps) => ReactNode
}) {
  const { readRuntime, refreshRuntime } = useSelectedWorkspace(
    selectTerminalResourceActionsWorkspace,
  )
  const pendingRef = useRef(false)
  const [pending, setPending] = useState(false)
  const change = async (updates: Omit<UpdateTerminal, 'id'>) => {
    if (!owner.connected || pendingRef.current) return
    pendingRef.current = true
    setPending(true)
    onError('')
    try {
      await readRuntime(
        owner.profile,
        '/api/terminals/update',
        { id: session.id, ...updates },
        responses.terminal,
        'POST',
      )
      await refreshRuntime(owner.profile).catch(() => undefined)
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
    settleHint,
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
  visible = true,
  onLifecycleError,
  command,
  onCommandHandled,
}: {
  target: TerminalTarget
  onHide: () => void
  onFamilyOpen: (target: TerminalTarget) => void
  onNew?: () => void
  embedded?: boolean
  visible?: boolean
  onLifecycleError?: (message: string) => void
  command?: TerminalPaneCommand
  onCommandHandled?: (id: string) => void
}) {
  const computers = useWorkspaceComputers()
  const host = useStudioHost()
  const settleHint = useTerminalSettleHint(embedded)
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
  const recentOutput = useRecentOutput(session?.lastOutputAt, visible && !!owner?.connected)
  const [localBell, setLocalBell] = useState(false)
  const unheardBells = useUnheardBells(session ? [session] : [], visible ? session?.id : undefined)
  useEffect(() => {
    if (visible && localBell) setLocalBell(false)
  }, [visible, localBell])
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
          <HeaderContent enabled={visible}>
            <header
              className="studio-task-thread-header studio-pane-header"
              data-window-edge
              data-window-right-edge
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
                <p className="flex items-center gap-1.5 truncate text-micro text-muted-foreground">
                  <span className="truncate">
                    {terminalContext(session, owner.snapshot?.workspace)}
                  </span>
                  {session.cwd && session.cwd !== session.directory && (
                    <button
                      type="button"
                      aria-label={`Copy working directory ${session.cwd}`}
                      className="truncate rounded px-1 hover:bg-control-hover hover:text-foreground"
                      onClick={() => void copyTextToClipboard(session.cwd!).catch(() => {})}
                    >
                      · {shortDirectory(session.cwd)}
                    </button>
                  )}
                  <span aria-hidden="true">·</span>
                  <Monitor className="size-3 shrink-0" />
                  <span className="truncate">{runtimeComputerName(owner)}</span>
                  {status && (
                    <>
                      <TerminalCueDot
                        cue={terminalCue(session, status, {
                          connected: owner.connected,
                          bell: localBell || unheardBells.has(session.id),
                          recentOutput,
                        })}
                      />
                      <span className={cn('shrink-0', statusColors[status.tone])}>
                        {status.label}
                      </span>
                      <TerminalProgressBar status={status} className="w-16 shrink-0" />
                      {status.lastCommandFailed && (
                        <span className="shrink-0 text-status-error">
                          {failedCommandLabel(status)}
                        </span>
                      )}
                    </>
                  )}
                </p>
                {status?.detail && (
                  <p className="truncate text-xs text-muted-foreground" title={status.detail}>
                    {status.detail}
                  </p>
                )}
              </div>
              <span className="studio-pane-shoulder" aria-hidden="true" />
              <TerminalResourceActions
                owner={owner}
                session={session}
                settleHint={settleHint}
                onError={reportError}
              />
              {tools}
            </header>
          </HeaderContent>
          {!!family.length && (
            <nav
              aria-label="Related terminals"
              className="max-h-[min(6rem,20dvh)] shrink-0 overflow-auto overscroll-contain border-b px-3 py-1"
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
              className="max-h-[min(6rem,20dvh)] shrink-0 overflow-y-auto overscroll-contain border-b px-3 py-1 text-xs text-status-warning"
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
            <ErrorBoundary
              key={targetKey}
              scope="pane"
              label="Terminal"
              diagnosticContext={{ surface: 'terminal pane' }}
            >
              <TerminalPane
                taskId={session.taskId}
                command={command}
                onCommandHandled={onCommandHandled}
                onBell={() => {
                  if (!visible) setLocalBell(true)
                }}
                focusId={session.id}
                sessionScopeId={target.id}
                repositoryId={session.repositoryId}
                autoCreate={false}
                inset
                onClose={embedded ? undefined : onHide}
                onNewSession={onNew}
                onSessionsClosed={(ids) => {
                  if (ids.includes(target.id)) onHide()
                }}
              />
            </ErrorBoundary>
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
  const { searchRef, onKeyDown } = useSidebarKeyboard({
    rows: 'button.studio-thread-card',
    clearSearch: () => setSearch(''),
  })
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
  useEffect(() => {
    const next = readTerminalTarget(entityId)
    if (next) openTerminal(next)
  }, [entityId])
  return (
    <section className="flex min-h-0 min-w-0 flex-1" aria-label="Terminals workspace">
      <SidebarHeader enabled={Boolean(sidebar?.collapsed)} />
      {!sidebar?.collapsed && (
        <ResizableSidebar
          preference="threadListWidth"
          side="left"
          label="Terminal sidebar"
          minPaneWidth={220}
          maxFraction={0.45}
          maxWidth={640}
          className="studio-task-sidebar flex min-h-0 flex-col"
        >
          <SidebarHeader />
          <div
            className="studio-overview-pane flex min-h-0 flex-1 flex-col overflow-hidden"
            onKeyDown={onKeyDown}
            data-thread-density={density}
          >
            <div className="studio-sidebar-controls flex shrink-0 items-center gap-1 p-2">
              <SearchField
                inputRef={searchRef}
                aria-label="Search terminals"
                placeholder="Search terminals…"
                containerClassName="studio-thread-search min-w-0 flex-1"
                value={search}
                className="h-7.5 text-xs md:text-xs"
                onValueChange={setSearch}
              />
              <div className="studio-thread-toolbar flex shrink-0 items-center gap-0.5 [&_button]:size-7 [&_button]:text-muted-foreground [&_button:hover]:text-foreground">
                <DensityMenu label="Terminal density" />
                <WorkspaceRowLayoutSettings initialKind="terminal" compact />
                <IconButton
                  label="New terminal"
                  title="New terminal"
                  onClick={() => setCreating(true)}
                >
                  <Plus className="size-4" />
                </IconButton>
              </div>
            </div>
            <div className="studio-sidebar-list min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5">
              {terminalGroups.map(({ group, entries }) => {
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
                      <span className="min-w-0 truncate">{group}</span>
                      <span className="tabular-nums opacity-60">{entries.length}</span>
                    </summary>
                    {openSections[group] && (
                      <div className="studio-thread-section-card mt-0.5">
                        {entries.map(({ owner, session }) => {
                          const activity = terminalStatus(
                            session,
                            owner.connected,
                            owner.snapshot?.terminals,
                          )
                          const quiet =
                            owner.connected &&
                            !session.exited &&
                            !session.dormant &&
                            activity.tone === 'muted' &&
                            !activity.childAttention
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
                                <div className="contents" data-quiet-terminal={quiet || undefined}>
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
                                    stateDetail={activity.detail ?? failedCommandLabel(activity)}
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
                                        openTerminal({
                                          runtimeId: owner.profile.id,
                                          id: session.id,
                                        })
                                        setTerminalCommand({
                                          target: { runtimeId: owner.profile.id, id: session.id },
                                          command: { requestId: randomUUID(), action },
                                        })
                                      },
                                    }}
                                  />
                                </div>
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
          {mountedPanes(tabs).map(({ key, tab }) => {
            const visible = !creating && key === tabs.active
            return (
              <Activity key={key} mode={visible ? 'visible' : 'hidden'}>
                <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                  <WorkspaceTerminalSurface
                    target={tab}
                    visible={visible}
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
            <HeaderContent enabled={!selected || creating}>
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
