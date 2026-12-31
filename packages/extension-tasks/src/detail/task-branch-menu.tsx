import { useCheckoutBlocker } from './checkout-blocker'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { useRepositoryOpen } from '@dovo/studio-core/repository-open'
import { Schema } from 'effect'
import { mutableStruct } from '@dovo/protocol'
import { useEffect } from 'react'
import { ArrowRightLeft, Check, Copy, GitBranch, ChevronDown } from 'lucide-react'
import { useApplicationState } from '@dovo/studio-core/state'
import { canChangeTaskCheckout, type RepositoryOpenTarget } from '@dovo/protocol'
import { responses, useStudioHost, type Task, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DropdownMenu,
  RepositoryOpenItems,
} from '@dovo/studio-ui'

const item =
  'flex items-center gap-2 rounded-sm px-2 py-1.5 text-xs outline-none transition-colors duration-150 data-[disabled]:opacity-50 data-[highlighted]:bg-[var(--studio-selected-fill)] data-[highlighted]:[background-image:var(--studio-selected-gradient)] motion-reduce:transition-none'

/** The header's branch label, with quick actions: copy the branch name, or open the task's
 * checkout in an installed editor or file manager on the desktop client, using SSH for remote checkouts. */
export function TaskBranchMenu({
  task,
  label,
  verifiedBranch,
  panel = false,
}: {
  task: Task
  label: string
  /** Current branch from this task's checkout; null means a verified detached HEAD. */
  verifiedBranch?: string | null
  panel?: boolean
}) {
  const uiText = useInterfaceText()

  const { request, connected, repository } = useSelectedWorkspace(
    (store: WorkspaceContextValue) => ({
      request: store.request,
      connected: store.connected,
      repository: store.workspace.repositories.find((entry) => entry.id === task.repositoryId),
    }),
  )
  const host = useStudioHost()
  const [creating, setCreating] = useApplicationState(false)
  const newThread = (mode: 'reuse' | 'fork') => {
    setCreating(true)
    void request(
      '/api/tasks/worktree-thread',
      { id: task.id, mode },
      mutableStruct({ id: Schema.String }),
    )
      .then((result) => host.navigate({ viewId: 'tasks', entityId: result.id }))
      .catch((cause: unknown) => setNotice(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setCreating(false))
  }
  const [notice, setNotice] = useApplicationState('')
  const [moving, setMoving] = useApplicationState(false)
  const [moveBusy, setMoveBusy] = useApplicationState(false)
  const { recordBlocker, link } = useCheckoutBlocker()
  const [moveError, setMoveError] = useApplicationState('')
  const inWorktree = task.execution === 'worktree'
  // Only a started, idle task with its own checkout can move; drafts choose it in the composer.
  const canMove =
    connected &&
    !canChangeTaskCheckout(task) &&
    task.status !== 'running' &&
    !task.pullRequest &&
    !task.workItem
  const move = () => {
    if (moveBusy) return
    setMoveBusy(true)
    setMoveError('')
    recordBlocker()
    void request(
      '/api/tasks/handoff',
      { id: task.id, target: inWorktree ? 'main' : 'worktree' },
      responses.ok,
    )
      .then(() => {
        setMoving(false)
        setNotice(inWorktree ? 'Moved to the project folder' : 'Moved to its own worktree')
      })
      .catch((cause: unknown) => {
        recordBlocker(cause)
        setMoveError(cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => setMoveBusy(false))
  }
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 2500)
    return () => clearTimeout(timer)
  }, [notice])
  const branch =
    verifiedBranch !== undefined
      ? verifiedBranch || undefined
      : task.checkoutBranch || (!inWorktree ? repository?.branch : undefined)
  // Local folders and selected worktrees already exist, even without a recorded branch.
  // Never open an unallocated worktree: resolving its location can create it as a side effect.
  const checkoutAvailable =
    !inWorktree ||
    !!task.checkoutBranch ||
    !!task.existingWorktreePath ||
    verifiedBranch !== undefined
  const canOpen = connected && checkoutAvailable
  const branchLabel =
    verifiedBranch === null
      ? 'Detached HEAD'
      : branch || (inWorktree ? (checkoutAvailable ? 'Worktree' : 'Worktree pending') : label)
  const branchUnavailable = !checkoutAvailable
    ? 'The worktree is not available yet.'
    : verifiedBranch === null
      ? 'This checkout has no branch name (detached HEAD).'
      : 'Branch information is unavailable for this checkout.'
  const openRepository = useRepositoryOpen()
  const open = (target: RepositoryOpenTarget, name: string) =>
    void openRepository({ repositoryId: task.repositoryId, taskId: task.id }, target).then(
      () => setNotice(`Opened in ${name}`),
      (error: unknown) => setNotice(error instanceof Error ? error.message : String(error)),
    )
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          title={`${branchLabel} · Branch actions`}
          className={
            panel
              ? 'studio-project-row w-full font-mono'
              : 'inline-flex min-h-6 max-w-56 items-center gap-1 truncate rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring md:inline-flex'
          }
        >
          {notice === 'Copied' ? (
            <Check size={10} className="shrink-0 text-status-success" />
          ) : (
            <GitBranch size={panel ? 18 : 10} className="shrink-0" />
          )}
          <span className={panel ? 'min-w-0 flex-1 truncate text-left font-mono' : 'truncate'}>
            {notice && notice !== 'Copied' ? notice : branchLabel}
          </span>
          {panel && (branch || verifiedBranch === null) && (
            <span className="shrink-0 font-sans text-xs text-muted-foreground">
              {inWorktree ? uiText('Worktree') : uiText('Local checkout')}
            </span>
          )}
          {panel && <ChevronDown className="studio-project-branch-chevron" size={16} />}
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        sideOffset={4}
        align="start"
        className="studio-menu-surface z-50 max-h-[var(--available-height)] min-w-48 overflow-y-auto overscroll-contain rounded-2xl border bg-[var(--studio-floating-fill)] p-1 text-popover-foreground"
      >
        {inWorktree && (task.checkoutBranch || task.existingWorktreePath) && (
          <>
            <DropdownMenu.Item
              className={item}
              disabled={!connected || creating || task.status === 'running'}
              onSelect={() => newThread('reuse')}
            >
              <GitBranch className="size-3.5" /> New thread in this worktree
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className={item}
              disabled={!connected || creating || task.status === 'running'}
              onSelect={() => newThread('fork')}
            >
              <Copy className="size-3.5" /> Fork worktree
            </DropdownMenu.Item>
            <DropdownMenu.Separator className="my-1 h-px bg-border" />
          </>
        )}
        <DropdownMenu.Item
          className={item}
          disabled={!branch}
          title={!branch ? branchUnavailable : `Copy ${branch}`}
          onSelect={() => {
            if (!branch) return
            void copyTextToClipboard(branch).then(
              () => setNotice('Copied'),
              () => setNotice('Could not copy the branch name'),
            )
          }}
        >
          <Copy className="size-3.5" /> Copy branch name
        </DropdownMenu.Item>
        <DropdownMenu.Separator className="my-1 h-px bg-border" />
        <RepositoryOpenItems itemClass={item} disabled={!canOpen} onSelect={open} />
        <DropdownMenu.Separator className="my-1 h-px bg-border" />
        <DropdownMenu.Item className={item} disabled={!canMove} onSelect={() => setMoving(true)}>
          <ArrowRightLeft className="size-3.5" />
          {inWorktree ? 'Move to the project folder…' : 'Move to its own worktree…'}
        </DropdownMenu.Item>
        {!branch && (
          <p className="px-2 py-1.5 text-micro text-muted-foreground">{branchUnavailable}</p>
        )}
      </DropdownMenu.Content>
      <Dialog open={moving} onOpenChange={(value) => !moveBusy && setMoving(value)}>
        <DialogContent className="flex max-h-[85dvh] max-w-md flex-col overflow-hidden">
          <DialogTitle className="shrink-0 text-sm">
            {inWorktree ? 'Move to the project folder?' : 'Move to its own worktree?'}
          </DialogTitle>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain">
            <DialogDescription className="text-xs">
              {inWorktree
                ? `The project folder switches to ${branch ?? 'this thread’s branch'} and the worktree is removed. The thread’s uncommitted changes come along. The project folder must have no uncommitted changes.`
                : 'A new worktree and branch are created from the project folder’s current branch. All uncommitted changes in the project folder move with this thread, so the folder is clean afterwards.'}{' '}
              The agent continues in a new session with this conversation.
            </DialogDescription>
            {moveError && (
              <p role="alert" className="text-xs text-destructive">
                {moveError} {link}
              </p>
            )}
          </div>
          <div className="flex shrink-0 justify-end gap-2">
            <Button variant="outline" disabled={moveBusy} onClick={() => setMoving(false)}>
              {uiText('Cancel')}
            </Button>
            <Button disabled={moveBusy || !connected} onClick={move}>
              {moveBusy ? 'Moving…' : 'Move thread'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </DropdownMenu.Root>
  )
}
