import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import type { TaskSource } from '../../list/task-collection'
import type { Repository } from '@dovo/studio-core'
import { ComposerProject } from './composer-project'
import { canOfferProjectMove } from './project-move'
import { WorktreeSetupPreview } from './worktree-setup-preview'
import { ComposerSandbox } from './composer-sandbox'
import { useApplicationState } from '@dovo/studio-core/state'
import { Schema } from 'effect'
import { Check, ChevronDown, Folder, GitBranch, GitFork, Link2, ListFilter } from 'lucide-react'
import {
  branchesSchema,
  defaultWorktreeBase,
  canChangeTaskCheckout,
  worktreeChoicesSchema,
  type WorktreeChoices,
  updateTask,
  type Task,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../../workspace-selector'
import {
  Button,
  Checkbox,
  ComposerWorkspaceBar,
  ChoicePicker,
  Dialog,
  DialogContent,
  DialogTitle,
  DropdownMenu,
  Popover,
  LinkedCheckoutEditor,
} from '@dovo/studio-ui'
export type WorkspaceControls = (access: ReactNode) => ReactNode

export function ComposerWorkspace({
  task,
  disabled,
  serverUploadLocked = false,
  onMachineMoving,
  onSelectRemote,
  children,
  showBranch = true,
  layout = 'bar',
}: {
  children?: ReactNode
  showBranch?: boolean
  /** Start Thread uses `picker` above the composer and `runtime` below it. */
  layout?: 'bar' | 'picker' | 'runtime' | 'details'
  task: Task
  disabled: boolean
  serverUploadLocked?: boolean
  onMachineMoving: (moving: boolean) => void
  onSelectRemote?: (
    source: TaskSource,
    repository: Repository,
    autoProject?: boolean,
    autoProjectExecution?: Task['autoProjectExecution'],
    modelSelection?: Task['modelSelection'],
    modelSelectionDifficulty?: Task['modelSelectionDifficulty'],
    sourceTask?: Task,
  ) => Promise<void>
}) {
  const uiText = useInterfaceText()

  const {
    repository,
    setWorkspace,
    request,
    connected,
    autoProjectSelectionEnabled,
    projectMoveSupported,
  } = useSelectedWorkspace((store: WorkspaceContextValue) => ({
    repository: store.workspace.repositories.find((repo) => repo.id === task.repositoryId),
    setWorkspace: store.setWorkspace,
    request: store.request,
    connected: store.connected,
    autoProjectSelectionEnabled: store.snapshot?.autoProjectSelectionEnabled === true,
    projectMoveSupported: store.snapshot?.threadProjectMoveSupported === true,
  }))
  const editable = canChangeTaskCheckout(task)
  const moveControl = !editable && projectMoveSupported && canOfferProjectMove(task) && (
    <ComposerProject task={task} controls="project" disabled={disabled} move />
  )
  const machineControl = editable && (
    <ComposerProject
      task={task}
      controls="server"
      disabled={disabled}
      serverUploadLocked={serverUploadLocked}
      onMoving={onMachineMoving}
      onSelectRemote={onSelectRemote}
    />
  )
  const choosingBase =
    editable && task.execution === 'worktree' && !task.pullRequest && !task.existingWorktreePath
  const [branches, setBranches] = useApplicationState<Schema.Schema.Type<
    typeof branchesSchema
  > | null>(null)
  const [open, setOpen] = useApplicationState(false)
  const [busy, setBusy] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const [worktreePicker, setWorktreePicker] = useApplicationState(false)
  const [linkingProjects, setLinkingProjects] = useApplicationState(false)
  const [worktrees, setWorktrees] = useApplicationState<WorktreeChoices | null>(null)
  const [worktreeError, setWorktreeError] = useApplicationState('')
  // These choices belong to the thread, project and computer that loaded them.
  const checkoutGeneration = useRef(0)
  useLayoutEffect(() => {
    setBranches(null)
    setOpen(false)
    setBusy(false)
    setError('')
    setWorktreePicker(false)
    setWorktrees(null)
    setWorktreeError('')
    return () => {
      checkoutGeneration.current++
    }
  }, [
    task.id,
    task.repositoryId,
    request,
    setBranches,
    setOpen,
    setBusy,
    setError,
    setWorktreePicker,
    setWorktrees,
    setWorktreeError,
  ])
  const checkoutUnchanged = () => {
    const started = checkoutGeneration.current
    return () => started === checkoutGeneration.current
  }
  const showWorktrees = () => {
    const isCurrent = checkoutUnchanged()
    setWorktreePicker(true)
    setWorktreeError('')
    void request(
      '/api/scm/worktrees/choices',
      { repositoryId: task.repositoryId },
      worktreeChoicesSchema,
    )
      .then((choices) => {
        if (isCurrent()) setWorktrees(choices)
      })
      .catch((cause: unknown) => {
        if (isCurrent()) setWorktreeError(cause instanceof Error ? cause.message : String(cause))
      })
  }
  const itemClass =
    'flex cursor-default items-center gap-2 rounded-[var(--radius-control)] px-2 py-1.5 text-xs outline-none focus:bg-control-hover data-[checked]:bg-surface-selection'
  const act = async (
    operation: () => Promise<Schema.Schema.Type<typeof branchesSchema>>,
    onDone?: () => void,
  ) => {
    const isCurrent = checkoutUnchanged()
    setBusy(true)
    setError('')
    try {
      const next = await operation()
      if (!isCurrent()) return
      setBranches(next)
      onDone?.()
    } catch (error) {
      if (isCurrent()) setError(String(error))
    } finally {
      if (isCurrent()) setBusy(false)
    }
  }
  const isPickerLayout = layout === 'picker'
  const isDetailsLayout = layout === 'details'
  if (layout === 'runtime') {
    if (!editable) return null
    return (
      <div
        role="group"
        aria-label={uiText('Runs on')}
        className="studio-composer-bar-group startup-runtime-controls"
      >
        {machineControl}
        <ComposerSandbox task={task} disabled={disabled} />
      </div>
    )
  }
  const picker = (destinationControls: ReactNode) => (
    <div
      role="group"
      aria-label={uiText('Project and checkout')}
      data-composer-workspace=""
      className="startup-target"
    >
      <ComposerProject
        task={task}
        variant="picker"
        controls="project"
        disabled={disabled}
        serverUploadLocked={serverUploadLocked}
        onMoving={onMachineMoving}
        onSelectRemote={onSelectRemote}
      />
      {editable && destinationControls && (
        <div role="group" aria-label={uiText('Checkout and links')} className="startup-destination">
          {destinationControls}
        </div>
      )}
    </div>
  )
  if (task.autoProject && editable && autoProjectSelectionEnabled) {
    const scopeChoice = (
      <ChoicePicker
        aria-label="Scope checkout"
        className={
          isDetailsLayout
            ? 'h-7 w-full justify-between gap-1.5 border border-border/70 bg-background/60 px-2.5 text-xs shadow-none'
            : 'h-6 w-auto gap-1.5 border-0 bg-transparent bg-none px-2 text-micro shadow-none'
        }
        value={task.autoProjectExecution ?? 'default'}
        icons={{
          default: <ListFilter className="size-3.5" />,
          worktree: <GitFork className="size-3.5" />,
          main: <Folder className="size-3.5" />,
        }}
        disabled={disabled || !connected}
        onValueChange={(value) => {
          if (value !== 'default' && value !== 'main' && value !== 'worktree') return
          setWorkspace((w) =>
            updateTask(w, task.id, (draft) => ({
              ...draft,
              autoProjectExecution: value === 'default' ? undefined : value,
            })),
          )
        }}
      >
        <option value="default">Project defaults</option>
        <option value="worktree">New worktrees</option>
        <option value="main">Local checkouts</option>
      </ChoicePicker>
    )
    if (isPickerLayout) return picker(scopeChoice)
    if (isDetailsLayout)
      return (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {machineControl}
            <ComposerSandbox task={task} disabled={disabled} />
          </div>
          <div className="space-y-1">
            <span className="block text-micro text-muted-foreground">Scope checkout</span>
            {scopeChoice}
          </div>
        </div>
      )
    return (
      <ComposerWorkspaceBar>
        {children}
        {machineControl}
        <ComposerSandbox task={task} disabled={disabled} />
        {scopeChoice}
      </ComposerWorkspaceBar>
    )
  }
  if (isPickerLayout && !editable) return picker(null)
  if (repository?.kind) {
    if (!editable)
      return children || moveControl ? (
        <ComposerWorkspaceBar>
          {children}
          {moveControl}
        </ComposerWorkspaceBar>
      ) : null
    const scratchAction =
      repository.kind === 'scratch' ? (
        <>
          <Button
            type="button"
            variant="ghost"
            aria-label="Link projects"
            className={
              isDetailsLayout
                ? 'h-7 w-full justify-start gap-1.5 rounded-[var(--radius-control)] border border-border/70 bg-background/60 px-2.5 text-xs font-normal text-foreground hover:bg-accent'
                : 'h-6 gap-1.5 px-2 text-micro font-normal'
            }
            disabled={disabled || !editable || !connected}
            onClick={() => setLinkingProjects(true)}
          >
            <Link2 className="size-3.5" />
            Link projects{task.linkedCheckouts?.length ? ` (${task.linkedCheckouts.length})` : ''}
          </Button>
          <Dialog open={linkingProjects} onOpenChange={setLinkingProjects}>
            <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
              <DialogTitle className="shrink-0">Linked projects</DialogTitle>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
                <LinkedCheckoutEditor
                  value={task.linkedCheckouts ?? []}
                  disabled={disabled || !editable || !connected}
                  onChange={(links) =>
                    setWorkspace((workspace) =>
                      updateTask(workspace, task.id, (current) =>
                        canChangeTaskCheckout(current)
                          ? { ...current, linkedCheckouts: links }
                          : current,
                      ),
                    )
                  }
                />
              </div>
              <div className="flex shrink-0 justify-end">
                <Button onClick={() => setLinkingProjects(false)}>{uiText('Done')}</Button>
              </div>
            </DialogContent>
          </Dialog>
        </>
      ) : (
        <span className="inline-flex h-6 items-center gap-1.5 px-2 text-micro text-muted-foreground">
          <Folder className="size-3 shrink-0" />
          Project folder
        </span>
      )
    if (isPickerLayout) return picker(scratchAction)
    if (isDetailsLayout)
      return (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {machineControl}
            <ComposerSandbox task={task} disabled={disabled} />
          </div>
          {scratchAction}
        </div>
      )
    return (
      <ComposerWorkspaceBar>
        {children}
        {machineControl}
        <ComposerSandbox task={task} disabled={disabled} />
        {scratchAction}
      </ComposerWorkspaceBar>
    )
  }
  const checkoutControl = editable ? (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button
          type="button"
          variant="ghost"
          className={
            isDetailsLayout
              ? 'h-7 w-full justify-between gap-1.5 rounded-[var(--radius-control)] border border-border/70 bg-background/60 px-2.5 text-xs font-normal text-foreground hover:bg-accent'
              : 'h-6 gap-1.5 px-2 text-micro font-normal'
          }
          aria-label="Working directory"
          title={
            task.execution === 'worktree' || task.existingWorktreePath
              ? 'Worktree runs on its own branch and folder so parallel agents do not overwrite your uncommitted files.'
              : 'Local checkout edits your current branch directly. Switch to New worktree to isolate parallel agents.'
          }
          data-value={task.execution ?? 'main'}
          disabled={disabled}
        >
          <span className="inline-flex min-w-0 items-center gap-1.5">
            {task.execution === 'worktree' || task.existingWorktreePath ? (
              <GitFork className="size-3 shrink-0" />
            ) : (
              <Folder className="size-3 shrink-0" />
            )}
            <span className="truncate">
              {task.existingWorktreePath
                ? 'Existing worktree'
                : task.execution === 'worktree'
                  ? 'New worktree'
                  : 'Local checkout'}
            </span>
          </span>
          <ChevronDown className="size-3 shrink-0 opacity-70" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        finalFocus={open ? 'none' : 'trigger'}
        side="top"
        align="start"
        sideOffset={8}
        className="studio-menu-surface z-50 max-h-[var(--available-height)] w-80 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1.5"
      >
        <DropdownMenu.RadioGroup
          value={task.existingWorktreePath ? 'existing' : (task.execution ?? 'main')}
          onValueChange={(execution) => {
            if (disabled || !editable) return
            if (execution === 'existing') {
              showWorktrees()
              return
            }
            if (execution === 'worktree') {
              setOpen(true)
              void act(() =>
                request('/api/scm/branches', { repositoryId: task.repositoryId }, branchesSchema),
              )
            }
            if (execution === 'main' || execution === 'worktree')
              setWorkspace((w) =>
                updateTask(w, task.id, (t) =>
                  canChangeTaskCheckout(t)
                    ? {
                        ...t,
                        execution,
                        existingWorktreePath: undefined,
                      }
                    : t,
                ),
              )
          }}
        >
          {(['main', 'worktree'] as const).map((mode) => (
            <DropdownMenu.RadioItem
              key={mode}
              value={mode}
              data-value={mode}
              disabled={disabled}
              className={itemClass}
            >
              {mode === 'main' ? (
                <Folder className="size-4 shrink-0" />
              ) : (
                <GitFork className="size-4 shrink-0" />
              )}
              <span className="flex-1">
                <span className="block font-medium text-foreground">
                  {mode === 'main' ? 'Local checkout' : 'New worktree'}
                </span>
                <span className="block text-micro leading-relaxed text-muted-foreground">
                  {mode === 'main'
                    ? `Use ${repository?.branch || 'the current branch'} and its local changes.`
                    : 'Separate folder and branch. Your current checkout stays untouched.'}
                </span>
              </span>
              <DropdownMenu.ItemIndicator>
                <Check className="size-3" />
              </DropdownMenu.ItemIndicator>
            </DropdownMenu.RadioItem>
          ))}
          <DropdownMenu.RadioItem value="existing" disabled={disabled} className={itemClass}>
            <GitFork className="size-4 shrink-0" />
            <span className="flex-1">
              <span className="block font-medium text-foreground">Existing worktree</span>
              <span className="block text-micro leading-relaxed text-muted-foreground">
                Use its current branch and uncommitted files.
              </span>
            </span>
            <DropdownMenu.ItemIndicator>
              <Check className="size-3" />
            </DropdownMenu.ItemIndicator>
          </DropdownMenu.RadioItem>
        </DropdownMenu.RadioGroup>
        <p className="px-3 pb-2 pt-1 text-micro leading-relaxed text-muted-foreground">
          New worktrees are created on first send. Existing worktrees keep their current files.
        </p>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  ) : null
  const branchControl = showBranch ? (
    <Popover.Root
      open={open}
      onOpenChange={(value) => {
        setOpen(value)
        if (value)
          void act(() =>
            request(
              '/api/scm/branches',
              {
                repositoryId: task.repositoryId,
                taskId: choosingBase ? undefined : task.id,
              },
              branchesSchema,
            ),
          )
      }}
    >
      <Popover.Trigger asChild>
        <Button
          type="button"
          variant="ghost"
          aria-label="Checkout branch"
          disabled={
            disabled ||
            !connected ||
            !!task.existingWorktreePath ||
            task.status === 'running' ||
            (task.execution === 'worktree' && !task.checkoutBranch && !choosingBase)
          }
          className={
            isDetailsLayout
              ? 'h-7 w-full justify-between gap-1.5 rounded-[var(--radius-control)] border border-border/70 bg-background/60 px-2.5 text-xs font-normal text-foreground hover:bg-accent'
              : 'ml-auto h-6 min-w-0 max-w-48 gap-1 px-2 text-micro font-normal'
          }
        >
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <GitBranch className="size-3 shrink-0" />
            <span className="truncate">
              {task.existingWorktreePath
                ? task.existingWorktreePath.split('/').at(-1)
                : choosingBase
                  ? task.worktreeIncludeChanges
                    ? 'Current files + changes'
                    : `From ${(task.worktreeBaseBranch ?? (branches && defaultWorktreeBase(branches.branches, branches.current, task.worktreeFromOrigin, branches.originDefault)) ?? (task.worktreeFromOrigin ? 'origin' : 'current branch')).replace(/^refs\/(heads|remotes)\//, '')}`
                  : (task.checkoutBranch ??
                    (task.pullRequest
                      ? `${task.pullRequest.checkoutMode === 'pr-branch' ? 'PR branch' : 'From'} ${task.pullRequest.headBranch || `PR #${task.pullRequest.number}`}`
                      : repository?.branch) ??
                    'Branch')}
            </span>
          </span>
          <ChevronDown className="size-3 shrink-0 opacity-70" />
        </Button>
      </Popover.Trigger>
      <Popover.Content
        side="top"
        align="end"
        sideOffset={8}
        className="studio-menu-surface z-50 max-h-[min(18rem,var(--available-height))] w-64 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-2"
        aria-label="Checkout branches"
      >
        <p className="px-2 py-1 text-xs text-muted-foreground">
          {choosingBase ? 'Create worktree from branch' : 'Switch branch'}
        </p>
        {choosingBase && open && <WorktreeSetupPreview key={task.id} task={task} />}
        {choosingBase && (
          <label className="flex items-start gap-2 px-2 py-2 text-xs">
            <Checkbox
              className="mt-0.5"
              checked={task.worktreeIncludeChanges ?? false}
              onCheckedChange={(value) => {
                const checked = value === true
                setWorkspace((w) =>
                  updateTask(w, task.id, (current) =>
                    canChangeTaskCheckout(current)
                      ? {
                          ...current,
                          worktreeIncludeChanges: checked,
                          worktreeBaseBranch: undefined,
                        }
                      : current,
                  ),
                )
              }}
            />
            <span>
              Include uncommitted changes
              <span className="block text-muted-foreground">
                Starts from current files. Source stays unchanged.
              </span>
            </span>
          </label>
        )}
        {choosingBase && branches && !branches.branches.length && (
          <p className="px-2 py-1 text-xs text-muted-foreground">
            No commits yet. An empty starting commit will be created only on the new thread branch.
          </p>
        )}
        {branches?.branches.map((branch) => (
          <Button
            key={branch.ref}
            type="button"
            variant="ghost"
            disabled={
              busy ||
              (choosingBase && !!task.worktreeIncludeChanges) ||
              (!choosingBase && (branch.name === branches.current || branch.checkedOut))
            }
            className="h-8 w-full justify-between text-xs font-normal"
            onClick={() => {
              if (choosingBase) {
                setWorkspace((w) =>
                  updateTask(w, task.id, (t) =>
                    canChangeTaskCheckout(t) ? { ...t, worktreeBaseBranch: branch.ref } : t,
                  ),
                )
                setOpen(false)
                return
              }
              void act(
                () =>
                  request(
                    '/api/scm/branch',
                    {
                      repositoryId: task.repositoryId,
                      taskId: task.id,
                      action: 'switch',
                      name: branch.ref,
                      revision: branches.revision,
                    },
                    branchesSchema,
                  ),
                () => setOpen(false),
              )
            }}
          >
            {branch.name}
            {(choosingBase
              ? [branch.ref, branch.name].includes(
                  task.worktreeBaseBranch ??
                    defaultWorktreeBase(
                      branches.branches,
                      branches.current,
                      task.worktreeFromOrigin,
                      branches.originDefault,
                    ) ??
                    '',
                )
              : branch.name === branches.current) && <Check className="size-3" />}
          </Button>
        ))}
        {busy && (
          <p role="status" className="p-2 text-xs">
            Loading branches…
          </p>
        )}
        {error && (
          <p role="alert" className="p-2 text-xs text-destructive">
            {error}
          </p>
        )}
      </Popover.Content>
    </Popover.Root>
  ) : null
  const worktreeDialog = (
    <Dialog open={worktreePicker} onOpenChange={setWorktreePicker}>
      <DialogContent className="flex max-w-lg flex-col overflow-hidden">
        <DialogTitle>Use an existing worktree</DialogTitle>
        <p className="text-xs text-muted-foreground">
          Threads using this checkout share the same files, including uncommitted changes.
        </p>
        {worktreeError && (
          <p role="alert" className="text-xs text-destructive">
            {worktreeError}
          </p>
        )}
        <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
          {worktrees?.worktrees.map((item) => (
            <Button
              key={item.path}
              variant="ghost"
              className="h-auto w-full justify-start py-2 text-left"
              onClick={() => {
                setWorkspace((w) =>
                  updateTask(w, task.id, (current) =>
                    canChangeTaskCheckout(current)
                      ? {
                          ...current,
                          execution: 'worktree',
                          existingWorktreePath: item.path,
                          worktreeBaseBranch: undefined,
                        }
                      : current,
                  ),
                )
                setWorktreePicker(false)
              }}
            >
              <span className="min-w-0">
                <span className="block truncate text-xs font-medium">
                  {item.branch || item.path.split('/').at(-1)}
                </span>
                <span className="block truncate text-micro text-muted-foreground">
                  {item.path}
                  {item.dirty ? ' · Uncommitted changes' : ''}
                </span>
              </span>
            </Button>
          ))}
          {worktrees && !worktrees.worktrees.length && (
            <p className="p-2 text-xs text-muted-foreground">
              No available worktrees for this project.
            </p>
          )}
          {!worktrees && !worktreeError && (
            <p className="p-2 text-xs text-muted-foreground">Loading worktrees…</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
  if (isPickerLayout)
    return picker(
      <>
        {checkoutControl}
        {branchControl}
        {worktreeDialog}
      </>,
    )
  if (isDetailsLayout)
    return (
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {machineControl}
          <ComposerSandbox task={task} disabled={disabled} />
        </div>
        {checkoutControl && (
          <div className="space-y-1">
            <span className="block text-micro text-muted-foreground">Checkout</span>
            {checkoutControl}
          </div>
        )}
        {branchControl && (
          <div className="space-y-1">
            <span className="block text-micro text-muted-foreground">Branch</span>
            {branchControl}
          </div>
        )}
        {worktreeDialog}
      </div>
    )
  return (
    <ComposerWorkspaceBar>
      {children}
      {moveControl}
      {machineControl}
      <ComposerSandbox task={task} disabled={disabled} />
      {editable && <span className="h-4 border-l border-border/60" aria-hidden="true" />}
      {checkoutControl}
      {branchControl}
      {worktreeDialog}
    </ComposerWorkspaceBar>
  )
}
