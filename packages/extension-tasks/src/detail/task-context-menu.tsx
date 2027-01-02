import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import {
  formatRightPanelReference,
  promoteSubthreadResultSchema,
  studioReference,
  taskHasParentLink,
  taskSnoozeMenuChoices,
} from '@dovo/protocol'
import { ProjectTransferDialog } from '@dovo/extension-scm/project-transfer'
import { ProjectSettings } from '@dovo/extension-scm/projects'
import { ContinueElsewhereDialog } from '../dialogs/continue-elsewhere-dialog'
import { Schema } from 'effect'
import { useApplicationState } from '@dovo/studio-core/state'
import {
  randomUUID,
  templateFromTask,
  runtimePreferencesSchema,
  mutableStruct,
} from '@dovo/protocol'
import { conversationPageSchema, taskTranscript, type ConversationPage } from '@dovo/protocol'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import {
  useConfirmation,
  useToast,
  clientScopeKey,
  generatedTitleSchema,
  hasUnviewedTaskCompletion,
  isSnoozed,
  latestCompletedTaskTurn,
  responses,
  readAppPreferences,
  useStudioHost,
  useAppPreferences,
  WorkspaceScope,
  type Task,
} from '@dovo/studio-core'
import {
  Button,
  Checkbox,
  ContextMenu,
  DropdownMenu,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  FormField,
  Input,
} from '@dovo/studio-ui'
import {
  LayoutTemplate,
  Columns2,
  Archive,
  Trash2,
  ArrowUpRight,
  ArrowRightLeft,
  Check,
  ChevronRight,
  AlarmClock,
  Copy,
  Filter,
  FolderTree,
  LayoutGrid,
  Mail,
  MailOpen,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Sparkles,
  Undo2,
} from 'lucide-react'
import { CaptainContextMenuItems } from '../captains/captain-context-menu-items'
import { useToggleCaptainMode } from '../captains/use-toggle-captain-mode'
import { isCaptain } from '@dovo/protocol'
import type { TaskOwner } from '../list/task-collection'
import { archiveTerminalWarning } from '../list/running-terminals'
import { threadArchiveExportSchema, threadArchiveName } from '../list/thread-archive'
import { downloadFile } from '../file-transfer'
import { useWorkspaceLiveRef } from '../workspace-selector'
import { openThreadRename } from './rename-thread'
import type { ThreadWorkspaceActions } from './thread-workspace-actions'
import {
  taskActionClient,
  taskRowValues,
  useTaskActionStore,
  type TaskRowChanges,
} from '../list/task-row-actions'
const menuClass =
  'studio-menu-surface studio-row-menu z-50 max-h-[min(80dvh,var(--available-height,80dvh))] min-w-56 max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain rounded-2xl border bg-[var(--studio-floating-fill)] p-1 text-popover-foreground'
const itemClass =
  'flex cursor-default items-center gap-2 rounded-lg px-2.5 py-2 text-xs outline-none transition-colors data-[highlighted]:bg-accent/65 data-[disabled]:pointer-events-none data-[disabled]:opacity-40 [&>svg]:size-3.5 [&>svg]:shrink-0 [&>svg]:text-muted-foreground'
const separatorClass = 'my-1 h-px bg-border/70'
export function TaskContextMenu({
  task,
  owner: source,
  selected,
  busy,
  children,
  onOpen,
  onCreate,
  onFilter,
  onSplit,
  onTemplate,
  onDeselect,
  onProjectDeleted,
  onError,
  onActiveChange,
  selectionMenu,
  toolsMenu,
  workspaceActions,
  dropdown = false,
  palette = false,
}: {
  dropdown?: boolean
  palette?: boolean
  selectionMenu?: ReactNode
  /** Tool shortcuts supplied by the thread header, shown in the first menu. */
  toolsMenu?: ReactNode
  /** Actions of the open conversation. Thread lists have none. */
  workspaceActions?: ThreadWorkspaceActions
  task: Task
  owner: TaskOwner
  selected: boolean
  busy: boolean
  children: ReactNode
  onOpen: () => void
  onCreate: () => void
  onFilter: () => void
  /** Opens the task next to the current one (tasks on the connected computer only). */
  onSplit?: () => void
  /** Starts a new task in this task's project from one of its templates. */
  onTemplate?: (templateId: string) => void
  onDeselect: () => void
  onProjectDeleted?: () => void
  onError: (message: string) => void
  /** Reports an open menu, dialog or action, so a windowed list keeps this row mounted. */
  onActiveChange?: (active: boolean) => void
}) {
  const uiText = useInterfaceText()

  const { taskSnoozeMinutes, taskSnoozeSchedule } = useAppPreferences()
  const Menu = dropdown ? DropdownMenu : ContextMenu
  const host = useStudioHost()
  const store = useTaskActionStore()
  const workspace = useWorkspaceLiveRef()
  const toast = useToast()
  const client = taskActionClient(store, source)
  const actionScope = JSON.stringify([
    store.activeRuntimeId,
    clientScopeKey(store.connection),
    source.runtimeId,
    source.address,
    clientScopeKey(client.profile?.connection ?? null),
    task.id,
  ])
  const confirm = useConfirmation(
    JSON.stringify([actionScope, task.pinned, task.archivedAt, task.status]),
  )
  const currentScope = useRef(actionScope)
  currentScope.current = actionScope
  const available = useRef(source.online)
  available.current = source.online
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const isCurrent = () =>
    mounted.current && available.current && currentScope.current === actionScope
  const { repository, branch } = taskRowValues(task, source.repositories)
  const [pending, setPending] = useApplicationState(false)
  const pendingRef = useRef(false)
  const [error, setError] = useApplicationState('')
  const [dialog, setDialog] = useApplicationState<
    | 'delete'
    | 'template'
    | 'project'
    | 'transfer'
    | 'continue'
    | 'continue-machine'
    | 'archive-period'
    | 'automation-rules'
    | null
  >(null)
  const supportsWorktreeOverride = source.worktreeDeletionOverrideSupported
  const [removeWorktrees, setRemoveWorktrees] = useApplicationState(false)
  const [archiveDays, setArchiveDays] = useApplicationState('7')
  const [templateName, setTemplateName] = useApplicationState(task.title)
  const [templateLinks, setTemplateLinks] = useApplicationState(false)
  const templateCheckouts = source.linkedCheckoutTemplatesSupported
    ? (task.pendingLinkedCheckouts ?? task.linkedCheckouts ?? [])
    : []
  const templates = repository?.templates ?? []
  const local = source.runtimeId === store.activeRuntimeId
  const blocked = busy || pending || !!task.replica
  const [menuOpen, setMenuOpen] = useState(false)
  const active = menuOpen || dialog !== null || pending
  useEffect(() => {
    onActiveChange?.(active)
  }, [active, onActiveChange])
  const canEdit = source.online && !blocked
  const turn = latestCompletedTaskTurn(task)
  const unread = hasUnviewedTaskCompletion(task)
  const run = async <T,>(action: () => Promise<T>) => {
    if (pendingRef.current || busy) return
    pendingRef.current = true
    setPending(true)
    setError('')
    onError('')
    try {
      return await action()
    } catch (failure) {
      if (!isCurrent()) return
      const message = failure instanceof Error ? failure.message : String(failure)
      setError(message)
      onError(message)
    } finally {
      pendingRef.current = false
      if (mounted.current) setPending(false)
    }
  }
  const copyConversation = async () => {
    if (!source.online || (!task.historyBefore && task.messages.length)) {
      await copyTextToClipboard(taskTranscript(task))
      return
    }
    const pages: ConversationPage[] = []
    let before: string | undefined
    do {
      const page = await client.request(
        '/api/tasks/history',
        { id: task.id, before },
        conversationPageSchema,
      )
      pages.unshift(page)
      before = page.before
    } while (before)
    await copyTextToClipboard(
      taskTranscript({ title: task.title, messages: pages.flatMap((page) => page.messages) }),
    )
  }
  const exportArchive = async () => {
    const notice = toast.notify({ title: uiText('Preparing download…'), durationMs: 60_000 })
    try {
      const archive = await client.request(
        '/api/tasks/archive-export',
        { taskId: task.id, redactSecrets: true },
        threadArchiveExportSchema,
      )
      downloadFile(
        threadArchiveName(task.title, archive.filename),
        Uint8Array.from(atob(archive.dataBase64), (char) => char.charCodeAt(0)),
        'application/gzip',
      )
    } finally {
      toast.dismiss(notice)
    }
  }
  const patch = (updates: TaskRowChanges) => client.patch(task, updates)
  const canSettle = canEdit && !task.bot && !task.archivedAt && task.status !== 'running'
  const canSnooze = canEdit && !task.bot && !task.archived && !task.archivedAt
  const canArchive =
    canEdit &&
    !task.bot &&
    task.status !== 'running' &&
    !(task.archivedAt && task.machineHandoff?.state === 'moved')
  const hasParentLink = taskHasParentLink(task)
  const canPromoteViaPromoteEndpoint = source.subthreadPromotionSupported === true
  const canPromoteViaLegacyUnlink =
    !canPromoteViaPromoteEndpoint &&
    source.threadParentLinkingSupported === true &&
    Boolean(task.groupedParent) &&
    !task.sideThread &&
    !task.delegation &&
    !(task.spawnParent && !task.spawnParent.steering)
  const promotionBlockedByRun =
    task.status === 'running' && (Boolean(task.sideThread) || Boolean(task.delegation))
  const canPromoteSubthread =
    canEdit &&
    hasParentLink &&
    !promotionBlockedByRun &&
    (canPromoteViaPromoteEndpoint || canPromoteViaLegacyUnlink)
  const promoteSubthread = () =>
    void run(async () => {
      if (!canPromoteSubthread || !isCurrent()) return
      if (canPromoteViaPromoteEndpoint) {
        await client.request(
          '/api/tasks/promote-subthread',
          { taskIds: [task.id] },
          promoteSubthreadResultSchema,
        )
      } else {
        await client.request(
          '/api/tasks/group-parent/unlink',
          { taskIds: [task.id] },
          Schema.Unknown,
        )
      }
      if (isCurrent()) await client.refresh()
    })
  const snoozed = isSnoozed(task, Date.now())
  const pin = () =>
    void run(async () => {
      if (!canEdit) return
      if (
        task.pinned &&
        readAppPreferences().confirmUnpin &&
        !(await confirm({
          title: `Unpin “${task.title}”?`,
          description: 'This thread will return to its usual position in the list.',
          confirmLabel: 'Unpin thread',
        }))
      )
        return
      if (isCurrent()) await patch({ pinned: !task.pinned })
    })
  const settle = () =>
    void run(async () => {
      if (canSettle && isCurrent()) await patch({ archived: !task.archived, snoozedUntil: null })
    })
  const snooze = (until: string | null) =>
    void run(async () => {
      if (canSnooze && isCurrent()) await patch({ snoozedUntil: until })
    })
  const archive = () =>
    void run(async () => {
      if (!canArchive) return
      const { activeRuntimeId, runtimes, snapshot } = workspace.current
      const owner =
        source.runtimeId === activeRuntimeId
          ? snapshot
          : runtimes.find((entry) => entry.profile.id === source.runtimeId)?.snapshot
      const terminals = owner?.terminals ?? []
      const running = task.archivedAt ? null : archiveTerminalWarning([{ task, terminals }])
      if (running) {
        const confirmed = await confirm({
          title: uiText('Stop the running terminal and archive?'),
          description: uiText(
            'Archiving “{value0}” stops these programs. Cancel to keep them running.',
            { value0: task.title },
          ),
          details: running.details,
          confirmLabel: uiText('Stop and archive'),
          destructive: true,
        })
        if (!confirmed) return
      } else if (
        !task.archivedAt &&
        readAppPreferences().confirmArchive &&
        !(await confirm({
          title: `Archive “${task.title}”?`,
          description: 'You can restore it from Settings → Archived threads.',
          confirmLabel: 'Archive thread',
        }))
      )
        return
      if (!isCurrent()) return
      await client.request(
        '/api/tasks/lifecycle',
        { id: task.id, action: task.archivedAt ? 'restore' : 'archive' },
        responses.ok,
      )
      if (!isCurrent()) return
      if (selected && !task.archivedAt) onDeselect()
      await client.refresh()
    })
  const { toggle: toggleCaptain } = useToggleCaptainMode(task, client, onError)
  const canCaptain =
    canEdit &&
    source.captainsSupported === true &&
    !task.bot &&
    !task.replica &&
    !task.archivedAt &&
    (!task.directorClaim || isCaptain(task))
  const captainActive = isCaptain(task)
  const commands = useRef({ pin, settle, snooze, archive, promoteSubthread, toggleCaptain })
  useLayoutEffect(() => {
    commands.current = { pin, settle, snooze, archive, promoteSubthread, toggleCaptain }
  })
  const { registerCommand } = host
  const pinned = !!task.pinned
  const settled = !!task.archived
  const archived = !!task.archivedAt
  useEffect(() => {
    if (!palette || !canEdit) return
    const dispose = [
      registerCommand({
        id: 'tasks.pin-current',
        title: uiText(pinned ? 'Unpin thread' : 'Pin thread'),
        run: () => commands.current.pin(),
      }),
    ]
    if (canSettle)
      dispose.push(
        registerCommand({
          id: 'tasks.settle-current',
          title: uiText(settled ? 'Reopen thread' : 'Settle thread'),
          run: () => commands.current.settle(),
        }),
      )
    if (canArchive)
      dispose.push(
        registerCommand({
          id: 'tasks.archive-current',
          title: uiText(archived ? 'Restore thread' : 'Archive thread'),
          run: () => commands.current.archive(),
        }),
      )
    if (canPromoteSubthread)
      dispose.push(
        registerCommand({
          id: 'tasks.promote-subthread-current',
          title: uiText('Promote to normal thread'),
          run: () => commands.current.promoteSubthread(),
        }),
      )
    if (canCaptain)
      dispose.push(
        registerCommand({
          id: 'tasks.toggle-captain-current',
          title: captainActive ? uiText('Stop being a Director') : uiText('Promote to Director'),
          run: () => void commands.current.toggleCaptain(),
        }),
      )
    if (canSnooze) {
      for (const choice of taskSnoozeMenuChoices(taskSnoozeMinutes, taskSnoozeSchedule))
        dispose.push(
          registerCommand({
            id: `tasks.snooze-current:${choice.id}`,
            title: uiText('Snooze thread · {value0}', { value0: uiText(choice.label) }),
            run: () => commands.current.snooze(choice.until()),
          }),
        )
      if (snoozed)
        dispose.push(
          registerCommand({
            id: 'tasks.unsnooze-current',
            title: uiText('Unsnooze thread'),
            run: () => commands.current.snooze(null),
          }),
        )
    }
    return () => {
      for (const remove of dispose) remove()
    }
  }, [
    palette,
    canEdit,
    pinned,
    canSettle,
    settled,
    canArchive,
    archived,
    canPromoteSubthread,
    canCaptain,
    captainActive,
    canSnooze,
    snoozed,
    taskSnoozeMinutes,
    taskSnoozeSchedule,
    registerCommand,
    uiText,
  ])
  /** Dialogs that read runtime state must use the computer that owns this thread. */
  const inOwnerScope = (node: ReactNode) =>
    local ? (
      node
    ) : client.profile ? (
      <WorkspaceScope profile={client.profile}>{node}</WorkspaceScope>
    ) : null

  const trigger = dropdown ? (
    <Menu.Trigger asChild>{children}</Menu.Trigger>
  ) : (
    <Menu.Trigger asChild>
      <div
        className="min-w-0 flex-1"
        tabIndex={!source.online ? 0 : undefined}
        onKeyDown={(event) => {
          if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
          event.preventDefault()
          const rect = event.currentTarget.getBoundingClientRect()
          event.currentTarget.dispatchEvent(
            new MouseEvent('contextmenu', {
              bubbles: true,
              clientX: rect.left + 20,
              clientY: rect.top + 20,
            }),
          )
        }}
      >
        {children}
      </div>
    </Menu.Trigger>
  )
  if (selectionMenu)
    return (
      <Menu.Root onOpenChange={setMenuOpen}>
        {trigger}
        <Menu.Content className={menuClass} collisionPadding={8}>
          {selectionMenu}
        </Menu.Content>
      </Menu.Root>
    )
  return (
    <>
      <Menu.Root onOpenChange={setMenuOpen}>
        {trigger}
        <Menu.Content
          className={menuClass}
          collisionPadding={8}
          finalFocus={dialog ? 'none' : 'trigger'}
        >
          <Menu.Label className="max-w-64 truncate px-2.5 py-1.5 text-micro text-muted-foreground">
            {task.bot
              ? task.bot.role
              : repository?.kind === 'scratch'
                ? 'No Project'
                : (repository?.name ?? 'No Project')}{' '}
            · {source.name}
          </Menu.Label>
          {toolsMenu}
          <Menu.Label className="px-2.5 py-1.5 text-micro font-medium text-muted-foreground">
            {task.bot ? 'Bot' : 'Thread'}
          </Menu.Label>
          <Menu.Item
            className={itemClass}
            disabled={!canEdit}
            onSelect={() =>
              openThreadRename({
                runtimeId: source.runtimeId,
                taskId: task.id,
                title: task.title,
                context: `${repository?.name ?? uiText('Thread')} · ${source.name}`,
              })
            }
          >
            <Pencil />
            Rename…
          </Menu.Item>
          <Menu.Item className={itemClass} disabled={!canEdit} onSelect={pin}>
            {task.pinned ? <PinOff /> : <Pin />}
            {task.pinned ? uiText('Unpin') : uiText('Pin')}
          </Menu.Item>
          {!task.bot && (
            <Menu.Item className={itemClass} disabled={!canSettle} onSelect={settle}>
              {task.archived ? <Undo2 /> : <Check />}
              {task.archived ? 'Reopen' : 'Settle'}
            </Menu.Item>
          )}
          <Menu.Item
            className={itemClass}
            disabled={!canEdit || !turn || task.archived}
            onSelect={() =>
              void run(async () => {
                if (!turn) return
                if (!unread && selected) flushSync(onDeselect)
                await client.request(
                  '/api/tasks/viewed',
                  {
                    id: task.id,
                    turnId: turn.id,
                    viewed: unread,
                    expectedRevision: task.viewedRevision ?? 0,
                  },
                  responses.ok,
                )
                await client.refresh()
              })
            }
          >
            {unread ? <MailOpen /> : <Mail />}
            {unread ? 'Mark as read' : 'Mark as unread'}
          </Menu.Item>
          {!task.bot && !task.archived && (
            <Menu.Sub>
              <Menu.SubTrigger className={itemClass} disabled={!canSnooze}>
                <AlarmClock />
                Snooze
                <ChevronRight className="ml-auto" />
              </Menu.SubTrigger>
              <Menu.SubContent className={menuClass} collisionPadding={8}>
                {taskSnoozeMenuChoices(taskSnoozeMinutes, taskSnoozeSchedule).map(
                  ({ id, until, label }) => (
                    <Menu.Item key={id} className={itemClass} onSelect={() => snooze(until())}>
                      {label}
                    </Menu.Item>
                  ),
                )}
                {snoozed && (
                  <Menu.Item className={itemClass} onSelect={() => snooze(null)}>
                    Unsnooze
                  </Menu.Item>
                )}
              </Menu.SubContent>
            </Menu.Sub>
          )}
          {(!selected ||
            (host.popOutThread && source.runtimeId && local) ||
            onSplit ||
            workspaceActions?.onToggleSplitGrid) && (
            <>
              <Menu.Separator className={separatorClass} />
              <Menu.Label className="px-2.5 py-1.5 text-micro font-medium text-muted-foreground">
                {uiText('Open')}
              </Menu.Label>
              {!selected && (
                <Menu.Item
                  className={itemClass}
                  disabled={
                    blocked || (!source.online && source.runtimeId !== store.activeRuntimeId)
                  }
                  onSelect={onOpen}
                >
                  <ArrowUpRight />
                  {uiText('Open')}
                </Menu.Item>
              )}
              {host.popOutThread && source.runtimeId && local && (
                <Menu.Item
                  className={itemClass}
                  disabled={blocked}
                  onSelect={() =>
                    void run(async () => {
                      if (host.popOutThread && source.runtimeId)
                        await host.popOutThread({
                          runtimeId: source.runtimeId,
                          taskId: task.id,
                          title: task.title,
                        })
                    })
                  }
                >
                  Pop out thread
                </Menu.Item>
              )}
              {onSplit && (
                <Menu.Item className={itemClass} disabled={blocked || selected} onSelect={onSplit}>
                  <Columns2 />
                  Open side by side
                </Menu.Item>
              )}
              {workspaceActions?.onToggleSplitGrid && (
                <Menu.Item className={itemClass} onSelect={workspaceActions.onToggleSplitGrid}>
                  <LayoutGrid />
                  {workspaceActions.splitGridMode
                    ? uiText('Exit Command Center')
                    : uiText('Command Center')}
                  {workspaceActions.splitGridMode && (
                    <Check aria-hidden="true" className="ml-auto" />
                  )}
                </Menu.Item>
              )}
            </>
          )}
          <Menu.Separator className={separatorClass} />
          {!task.bot && repository && repository.kind !== 'scratch' && (
            <Menu.Item
              className={itemClass}
              disabled={!canEdit}
              onSelect={() => setDialog('transfer')}
            >
              <Copy /> {task.execution === 'worktree' ? 'Copy worktree' : 'Copy project checkout'}{' '}
              to another computer…
            </Menu.Item>
          )}
          {!task.bot && hasParentLink && (
            <Menu.Item
              className={itemClass}
              disabled={!canPromoteSubthread}
              title={
                promotionBlockedByRun
                  ? 'Wait for this subthread to finish or stop it before promoting.'
                  : !canPromoteViaPromoteEndpoint && !canPromoteViaLegacyUnlink
                    ? 'Update this computer to promote subthreads to normal threads.'
                    : 'Remove parent link and move this subthread to the top-level thread list'
              }
              onSelect={promoteSubthread}
            >
              <ArrowUpRight />
              Promote to normal thread
            </Menu.Item>
          )}
          {workspaceActions?.onGroupUnderThread && (
            <Menu.Item
              className={itemClass}
              disabled={!canEdit}
              onSelect={workspaceActions.onGroupUnderThread}
            >
              <FolderTree />
              {uiText('Group under another thread…')}
            </Menu.Item>
          )}
          {!task.bot && (
            <CaptainContextMenuItems
              task={task}
              owner={source}
              dropdown={dropdown}
              itemClass={itemClass}
              menuClass={menuClass}
              disabled={!canEdit}
              run={(action) => void run(action)}
              onError={onError}
            />
          )}
          {!task.bot && source.threadHandoffsSupported && task.status !== 'draft' && (
            <Menu.Item
              className={itemClass}
              disabled={!canEdit || !!task.archivedAt || !!task.machineHandoff}
              onSelect={() => {
                setError('')
                setDialog('continue')
              }}
            >
              <ArrowRightLeft /> Continue elsewhere…
            </Menu.Item>
          )}
          {!task.bot && (
            <>
              <Menu.Sub>
                <Menu.SubTrigger className={itemClass}>
                  <Plus /> {uiText('New thread')} <ChevronRight className="ml-auto" />
                </Menu.SubTrigger>
                <Menu.SubContent className={menuClass} collisionPadding={8}>
                  {task.checkoutBranch && task.execution === 'worktree' ? (
                    <Menu.Item
                      className={itemClass}
                      disabled={!canEdit || task.status === 'running'}
                      onSelect={() =>
                        void run(async () => {
                          const result = await client.request(
                            '/api/tasks/worktree-thread',
                            { id: task.id, mode: 'reuse' },
                            mutableStruct({ id: Schema.String }),
                          )
                          host.navigate({ viewId: 'tasks', entityId: result.id })
                        })
                      }
                    >
                      <Plus /> New thread on {branch}
                    </Menu.Item>
                  ) : (
                    workspaceActions?.onSpawnSharedWorktree && (
                      <Menu.Item
                        className={itemClass}
                        disabled={!canEdit || task.status === 'running'}
                        onSelect={workspaceActions.onSpawnSharedWorktree}
                      >
                        <Plus /> {uiText('New thread in worktree')}
                      </Menu.Item>
                    )
                  )}
                  <Menu.Item
                    className={itemClass}
                    disabled={!canEdit || !repository}
                    onSelect={onCreate}
                  >
                    <Plus />
                    New thread in this project
                  </Menu.Item>
                  {onTemplate && !!templates.length && (
                    <Menu.Sub>
                      <Menu.SubTrigger className={itemClass} disabled={!canEdit || !repository}>
                        <LayoutTemplate />
                        New thread from template
                        <ChevronRight className="ml-auto" />
                      </Menu.SubTrigger>
                      <Menu.SubContent className={menuClass} collisionPadding={8}>
                        {templates.map((template) => (
                          <Menu.Item
                            key={template.id}
                            className={itemClass}
                            onSelect={() => onTemplate(template.id)}
                          >
                            {template.name}
                          </Menu.Item>
                        ))}
                      </Menu.SubContent>
                    </Menu.Sub>
                  )}
                  <Menu.Item
                    className={itemClass}
                    disabled={!canEdit || !repository || !local}
                    onSelect={() => {
                      setTemplateName(task.title)
                      setTemplateLinks(false)
                      setError('')
                      setDialog('template')
                    }}
                  >
                    <LayoutTemplate />
                    Save as template…
                  </Menu.Item>
                </Menu.SubContent>
              </Menu.Sub>
              <Menu.Sub>
                <Menu.SubTrigger className={itemClass}>
                  <Filter /> {uiText('Project')} <ChevronRight className="ml-auto" />
                </Menu.SubTrigger>
                <Menu.SubContent className={menuClass} collisionPadding={8}>
                  <Menu.Item
                    className={itemClass}
                    disabled={!canEdit || !repository || !local}
                    onSelect={() => setDialog('project')}
                  >
                    <Filter /> Project settings
                  </Menu.Item>
                  <Menu.Item
                    className={itemClass}
                    disabled={blocked || !repository}
                    onSelect={onFilter}
                  >
                    <Filter />
                    Filter by project
                  </Menu.Item>
                </Menu.SubContent>
              </Menu.Sub>
            </>
          )}
          <Menu.Sub>
            <Menu.SubTrigger className={itemClass} disabled={blocked}>
              <Copy />
              {uiText('Copy')}
              <ChevronRight className="ml-auto" />
            </Menu.SubTrigger>
            <Menu.SubContent className={menuClass} collisionPadding={8}>
              <Menu.Item
                className={itemClass}
                disabled={
                  blocked || (!source.online && (!task.messages.length || !!task.historyBefore))
                }
                onSelect={() => void run(copyConversation)}
              >
                Conversation as Markdown
              </Menu.Item>
              {!task.bot && source.compressedThreadArchiveSupported && (
                <Menu.Item
                  className={itemClass}
                  disabled={blocked || !source.online}
                  title={uiText('Secrets that Studio recognizes are removed from the file.')}
                  onSelect={() => void run(exportArchive)}
                >
                  {uiText('Thread file (.dovo-thread.gz)')}
                </Menu.Item>
              )}
              {(
                [
                  ['Title', task.title],
                  ...(!task.bot
                    ? [
                        ['Branch', branch],
                        ['Project path', repository?.path ?? ''],
                      ]
                    : []),
                  ['Thread ID', task.id],
                  [
                    'Studio ID (for agents)',
                    (() => {
                      try {
                        return studioReference(
                          source.runtimeIdentity ??
                            (local ? 'local' : (source.runtimeId ?? 'local')),
                          'thread',
                          task.id,
                        )
                      } catch {
                        return ''
                      }
                    })(),
                  ],
                  [
                    uiText('Panel link'),
                    formatRightPanelReference({
                      kind: 'diff',
                      taskId: task.id,
                      runtimeId: source.runtimeIdentity,
                    }),
                  ],
                ] as const
              ).map(([label, text]) => (
                <Menu.Item
                  key={label}
                  className={itemClass}
                  disabled={!text}
                  onSelect={() => void run(() => copyTextToClipboard(text))}
                >
                  {label}
                </Menu.Item>
              ))}
            </Menu.SubContent>
          </Menu.Sub>
          <Menu.Sub>
            <Menu.SubTrigger className={itemClass}>
              <Sparkles /> {uiText('Advanced')} <ChevronRight className="ml-auto" />
            </Menu.SubTrigger>
            <Menu.SubContent className={menuClass} collisionPadding={8}>
              {task.sessionId && !task.archived && (
                <Menu.Item
                  className={itemClass}
                  disabled={!canEdit || task.status === 'running' || !!task.queue?.length}
                  onSelect={() =>
                    void run(async () => {
                      await client.request('/api/tasks/compact', { id: task.id }, responses.ok)
                    })
                  }
                >
                  Compact agent context
                </Menu.Item>
              )}
              {!task.bot && (
                <>
                  <Menu.Item
                    className={itemClass}
                    disabled={!canEdit || task.status === 'running'}
                    onSelect={() =>
                      void run(async () => {
                        const generated = await client.request(
                          '/api/tasks/title',
                          {
                            taskId: task.id,
                          },
                          generatedTitleSchema,
                        )
                        await patch({
                          title: generated.title,
                        })
                      })
                    }
                  >
                    <Sparkles />
                    Regenerate title
                  </Menu.Item>
                  <Menu.Item
                    className={itemClass}
                    disabled={!canEdit || !source.threadBehaviorSupported}
                    onSelect={() => {
                      setArchiveDays(String(task.archiveAfterSettledDays ?? 7))
                      setError('')
                      setDialog('automation-rules')
                    }}
                  >
                    <Archive />
                    Auto-settle & archive…
                  </Menu.Item>
                </>
              )}
            </Menu.SubContent>
          </Menu.Sub>
          {!task.bot && (
            <>
              <Menu.Separator className={separatorClass} />
              <Menu.Item className={itemClass} disabled={!canArchive} onSelect={archive}>
                <Archive />
                {task.archivedAt ? 'Restore thread' : 'Archive thread'}
              </Menu.Item>
              <Menu.Item
                className={`${itemClass} text-destructive`}
                disabled={
                  !canEdit ||
                  task.status === 'running' ||
                  task.machineHandoff?.state === 'preparing'
                }
                onSelect={() => {
                  setError('')
                  if (readAppPreferences().confirmDelete)
                    void run(() =>
                      client.request('/api/runtime/preferences/read', {}, runtimePreferencesSchema),
                    ).then((preferences) => {
                      if (!preferences) return
                      setRemoveWorktrees(preferences.removeWorktreesOnThreadDelete)
                      setDialog('delete')
                    })
                  else
                    void run(async () => {
                      await client.request(
                        '/api/tasks/lifecycle',
                        { id: task.id, action: 'delete' },
                        responses.ok,
                      )
                      if (selected) onDeselect()
                      await client.refresh()
                    })
                }}
              >
                <Trash2 />
                Delete thread…
              </Menu.Item>
            </>
          )}
        </Menu.Content>
      </Menu.Root>
      {pending && !dialog && (
        <p role="status" className="px-2.5 pb-2 text-micro text-muted-foreground">
          Updating thread…
        </p>
      )}
      <Dialog
        open={dialog === 'archive-period'}
        onOpenChange={(open) => !open && !pending && setDialog(null)}
      >
        <DialogContent className="flex max-h-[85dvh] max-w-sm flex-col overflow-hidden">
          <DialogTitle className="shrink-0">Auto-archive after Settled</DialogTitle>
          <DialogDescription className="shrink-0">
            Archive this thread after it has remained settled for this many days. Reopening resets
            the clock. Pending work and pinned threads are protected.
          </DialogDescription>
          <form
            className="flex min-h-0 flex-1 flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              const days = Number(archiveDays)
              if (!Number.isInteger(days) || days < 1 || days > 365) return
              void run(async () => {
                await patch({ archiveAfterSettledDays: days })
                setDialog(null)
              })
            }}
          >
            <div className="grid min-h-0 flex-1 gap-3 overflow-y-auto overscroll-contain pr-1">
              <Input
                type="number"
                min={1}
                max={365}
                required
                aria-label="Days in Settled"
                value={archiveDays}
                onChange={(event) => setArchiveDays(event.target.value)}
              />
              {error && (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              )}
            </div>
            <div className="flex shrink-0 justify-end">
              <Button type="submit" disabled={pending}>
                {uiText('Save')}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog
        open={dialog === 'automation-rules'}
        onOpenChange={(open) => {
          if (!open && !pending) setDialog(null)
        }}
      >
        <DialogContent className="flex max-h-[85dvh] max-w-md flex-col overflow-hidden">
          <DialogTitle className="shrink-0">Auto-settle & archive</DialogTitle>
          <DialogDescription className="shrink-0">
            Choose when this thread settles automatically and how long settled threads wait before
            archiving.
          </DialogDescription>
          <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto overscroll-contain pr-1">
            <div className="grid gap-1.5">
              <p className="text-xs font-medium text-muted-foreground">Auto-settle</p>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={!task.settleBehavior ? 'secondary' : 'outline'}
                  disabled={pending}
                  onClick={() => void run(() => patch({ settleBehavior: undefined }))}
                >
                  Inherit project
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={
                    task.settleBehavior?.settleMerged === false &&
                    task.settleBehavior?.settleClosed === false &&
                    task.settleBehavior?.settleInactive === false
                      ? 'secondary'
                      : 'outline'
                  }
                  disabled={pending}
                  onClick={() =>
                    void run(() =>
                      patch({
                        settleBehavior: {
                          settleMerged: false,
                          settleClosed: false,
                          settleInactive: false,
                        },
                      }),
                    )
                  }
                >
                  {uiText('Never')}
                </Button>
                {(
                  [
                    ['settleMerged', 'When PR merges'],
                    ['settleClosed', 'When PR closes'],
                    ['settleInactive', 'After 3 inactive days'],
                  ] as const
                ).map(([field, label]) => (
                  <Button
                    key={field}
                    type="button"
                    size="sm"
                    variant={task.settleBehavior?.[field] ? 'secondary' : 'outline'}
                    disabled={pending}
                    onClick={() =>
                      void run(() =>
                        patch({
                          settleBehavior: {
                            settleMerged: false,
                            settleClosed: false,
                            settleInactive: false,
                            ...task.settleBehavior,
                            [field]: !task.settleBehavior?.[field],
                            ...(field === 'settleInactive' ? { inactiveDays: 3 } : {}),
                          },
                        }),
                      )
                    }
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </div>
            <div className="grid gap-1.5">
              <p className="text-xs font-medium text-muted-foreground">
                Auto-archive after settled
              </p>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={task.archiveAfterSettledDays === undefined ? 'secondary' : 'outline'}
                  disabled={pending}
                  onClick={() => void run(() => patch({ archiveAfterSettledDays: undefined }))}
                >
                  Inherit project
                </Button>
                {[0, 1, 3, 7, 14, 30].map((days) => (
                  <Button
                    key={days}
                    type="button"
                    size="sm"
                    variant={task.archiveAfterSettledDays === days ? 'secondary' : 'outline'}
                    disabled={pending}
                    onClick={() => void run(() => patch({ archiveAfterSettledDays: days }))}
                  >
                    {days ? `${days}d` : uiText('Never')}
                  </Button>
                ))}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() => {
                    setArchiveDays(String(task.archiveAfterSettledDays || 7))
                    setDialog('archive-period')
                  }}
                >
                  Custom…
                </Button>
              </div>
            </div>
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>
      {(dialog === 'transfer' || dialog === 'continue-machine') &&
        repository &&
        inOwnerScope(
          <ProjectTransferDialog
            repository={repository}
            sourceTask={task}
            continuation={dialog === 'continue-machine'}
            onClose={() => setDialog(null)}
          />,
        )}
      {dialog === 'continue' &&
        inOwnerScope(
          <ContinueElsewhereDialog
            task={task}
            repository={repository}
            onMachine={() => setDialog('continue-machine')}
            onDone={() => void client.refresh()}
            onClose={() => setDialog(null)}
          />,
        )}
      <Dialog open={dialog === 'project'} onOpenChange={(open) => !open && setDialog(null)}>
        <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
          <DialogTitle className="shrink-0">{repository?.name} settings</DialogTitle>
          <DialogDescription className="shrink-0">{repository?.path}</DialogDescription>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
            {repository && (
              <ProjectSettings
                repository={repository}
                onNavigate={() => setDialog(null)}
                onDeleted={(refreshError) => {
                  if (refreshError)
                    onError(
                      `Project deleted, but the project list could not refresh: ${refreshError}`,
                    )
                  setDialog(null)
                  onDeselect()
                  onProjectDeleted?.()
                  host.navigate({ viewId: 'tasks' })
                }}
              />
            )}
          </div>
        </DialogContent>
      </Dialog>
      <Dialog
        open={dialog === 'template'}
        onOpenChange={(open) => {
          if (!open && !pending) setDialog(null)
        }}
      >
        <DialogContent className="flex max-h-[85dvh] max-w-md flex-col overflow-hidden">
          <DialogTitle className="shrink-0">Save as template</DialogTitle>
          <DialogDescription className="shrink-0">
            New threads in {repository?.name ?? 'this project'} can start from this thread’s first
            request, agent, checkout choice and setup command. The conversation is not included.
          </DialogDescription>
          <form
            className="flex min-h-0 flex-1 flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              const name = templateName.trim()
              if (!name || !repository) return
              void run(async () => {
                if (templates.some((item) => item.name.toLowerCase() === name.toLowerCase()))
                  throw new Error('A template with this name already exists.')
                store.setWorkspace((workspace) => ({
                  ...workspace,
                  repositories: workspace.repositories.map((item) =>
                    item.id === repository.id
                      ? {
                          ...item,
                          templates: [
                            ...(item.templates ?? []),
                            templateFromTask(task, name, randomUUID(), templateLinks),
                          ],
                        }
                      : item,
                  ),
                }))
                setDialog(null)
              })
            }}
          >
            <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto overscroll-contain pr-1">
              <FormField label="Template name">
                <Input
                  autoFocus
                  value={templateName}
                  maxLength={80}
                  onChange={(event) => setTemplateName(event.target.value)}
                  disabled={pending}
                />
              </FormField>
              {!!templateCheckouts.length && (
                <div className="grid gap-1 text-xs">
                  <label className="flex items-center gap-2">
                    <Checkbox
                      checked={templateLinks}
                      onCheckedChange={(checked) => setTemplateLinks(checked === true)}
                      disabled={pending}
                    />
                    Include linked checkouts
                  </label>
                  {templateCheckouts.map((link) => (
                    <span key={link.id} className="pl-6 text-muted-foreground">
                      {source.repositories.find(({ id }) => id === link.repositoryId)?.name ??
                        link.repositoryId}
                      {' · '}
                      {link.access === 'edit' ? uiText('Edit') : 'Read-only'}
                    </span>
                  ))}
                </div>
              )}
              {error && (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              )}
            </div>
            <div className="flex shrink-0 justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                disabled={pending}
                onClick={() => setDialog(null)}
              >
                {uiText('Cancel')}
              </Button>
              <Button
                type="submit"
                disabled={!canEdit || !templateName.trim() || templates.length >= 30}
              >
                Save template
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog
        open={dialog === 'delete'}
        onOpenChange={(open) => {
          if (!open && !pending) setDialog(null)
        }}
      >
        <DialogContent className="flex max-h-[85dvh] max-w-md flex-col overflow-hidden">
          <DialogTitle className="shrink-0">Delete thread?</DialogTitle>
          <DialogDescription className="shrink-0">
            “{task.title}” and its conversation will be permanently deleted.
          </DialogDescription>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1">
            {supportsWorktreeOverride && (
              <label className="flex items-start gap-3 text-sm">
                <Checkbox
                  checked={removeWorktrees}
                  disabled={pending}
                  onCheckedChange={(checked) => setRemoveWorktrees(checked === true)}
                />
                <span>
                  Remove worktrees when this is their last thread
                  <span className="mt-1 block text-xs text-muted-foreground">
                    Only clean Dovo-created checkouts are removed. Branches, uncommitted changes and
                    worktrees linked to other threads are kept. Ignored local files in removed
                    checkouts are deleted.
                  </span>
                </span>
              </label>
            )}
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
          <div className="flex shrink-0 justify-end gap-2">
            <Button
              data-autofocus
              variant="outline"
              disabled={pending}
              onClick={() => setDialog(null)}
            >
              {uiText('Cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={!canEdit}
              onClick={() =>
                void run(async () => {
                  await client.request(
                    '/api/tasks/lifecycle',
                    {
                      id: task.id,
                      action: 'delete',
                      ...(supportsWorktreeOverride ? { removeWorktrees } : {}),
                    },
                    responses.ok,
                  )
                  setDialog(null)
                  if (selected) onDeselect()
                  await client.refresh()
                })
              }
            >
              {pending ? 'Deleting…' : 'Delete thread'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
