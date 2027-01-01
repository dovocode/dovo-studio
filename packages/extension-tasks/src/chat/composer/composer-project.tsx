import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { RuntimeIcon } from '@dovo/studio-ui/runtime-icon'
import {
  canChangeTaskCheckout,
  updateTask,
  useConfirmation,
  useStudioHost,
  WorkspaceScope,
  type Task,
  type Repository,
  type RuntimeSnapshot,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace, useWorkspaceLiveRef } from '../../workspace-selector'
import {
  changeTaskAutoProject,
  computeProjectUsageMap,
  taskProjectGroups,
  projectOrganizationSections,
  preferredProjectEntry,
  projectDefaultServer,
  sortProjectGroupsByUsage,
  type ProjectUsageTask,
} from '@dovo/protocol'
import {
  Button,
  Input,
  Popover,
  ProjectIcon,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@dovo/studio-ui'
import { ProjectTransferDialog } from '@dovo/extension-scm/project-transfer'
import { RepositoryDialog } from '@dovo/extension-scm/repository-dialog'
import {
  ArrowDownWideNarrow,
  Check,
  ChevronDown,
  Folder,
  LoaderCircle,
  Plus,
  MessageCircleDashed,
  ScanSearch,
  Search,
  Layers,
} from 'lucide-react'
import { useMemo, useRef, useState, type ComponentProps } from 'react'
import { taskSources, type TaskSource } from '../../list/task-collection'
import { moveTaskDraft } from './task-machine-selector'
import { changeTaskProject } from './task-project-selection'
import { flushTaskComposerDraft } from './composer-draft-flusher'
import { projectMoveDescription, projectMoveIssue, projectMoveSchema } from './project-move'

type ComposerProjectSource = {
  runtimeId: string | null
  name: string
  online: boolean
  repositories: readonly Repository[]
  tasks: readonly ProjectUsageTask[]
  defaults: RuntimeSnapshot['defaults']
  runtimeIcon: RuntimeSnapshot['runtimeIcon']
}

type ComposerProjectSlice = {
  activeRuntimeId: string | null
  connected: boolean
  autoAvailable: boolean
  repositories: readonly Repository[]
  runtimeRegistryProfiles: WorkspaceContextValue['runtimeRegistry']['profiles']
  sources: ComposerProjectSource[]
}

function selectComposerProjectWorkspace(store: WorkspaceContextValue): ComposerProjectSlice {
  const sources: ComposerProjectSource[] = taskSources(store).map((source) => ({
    runtimeId: source.runtimeId,
    name: source.name,
    online: source.online,
    repositories: source.workspace.repositories,
    tasks: source.workspace.tasks,
    defaults: source.snapshot?.defaults,
    runtimeIcon: source.snapshot?.runtimeIcon,
  }))
  return {
    activeRuntimeId: store.activeRuntimeId,
    connected: store.connected,
    autoAvailable: store.snapshot?.autoProjectSelectionEnabled === true,
    repositories: store.workspace.repositories,
    runtimeRegistryProfiles: store.runtimeRegistry?.profiles ?? [],
    sources,
  }
}

function sameComposerProjectSlice(a: ComposerProjectSlice, b: ComposerProjectSlice): boolean {
  if (
    a.activeRuntimeId !== b.activeRuntimeId ||
    a.connected !== b.connected ||
    a.autoAvailable !== b.autoAvailable ||
    a.repositories !== b.repositories ||
    a.runtimeRegistryProfiles !== b.runtimeRegistryProfiles ||
    a.sources.length !== b.sources.length
  )
    return false
  for (let i = 0; i < a.sources.length; i++) {
    const left = a.sources[i]!
    const right = b.sources[i]!
    if (
      left.runtimeId !== right.runtimeId ||
      left.name !== right.name ||
      left.online !== right.online ||
      left.repositories !== right.repositories ||
      left.tasks !== right.tasks ||
      left.defaults !== right.defaults ||
      left.runtimeIcon !== right.runtimeIcon
    )
      return false
  }
  return true
}

/** Why no copy of a project can be chosen: every computer is offline, or an online copy is broken. */
const unavailableProjectLabel = (entries: readonly { online: boolean }[]) =>
  entries.some((entry) => entry.online) ? 'Unavailable' : 'Offline'

export function hasServerUploadInDraft(draft: string | undefined, taskId: string): boolean {
  if (!draft || !taskId) return false
  const escaped = taskId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`@file:[^\\s"']*(?:/|\\\\)uploads(?:/|\\\\)${escaped}(?:/|\\\\)`, 'i').test(
    draft,
  )
}

export function ComposerProject({
  task,
  disabled,
  serverUploadLocked = false,
  onMoving,
  onSelectRemote,
  prominent = false,
  variant = 'default',
  controls = 'both',
  move = false,
}: {
  task: Task
  /** Moves a started thread to another project on its computer instead of editing a draft. */
  move?: boolean
  prominent?: boolean
  variant?: 'default' | 'picker'
  controls?: 'project' | 'server' | 'both'
  disabled: boolean
  serverUploadLocked?: boolean
  onMoving?: (moving: boolean) => void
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

  const search = useRef<HTMLInputElement>(null)
  const projects = useRef<HTMLDivElement>(null)
  const storeRef = useWorkspaceLiveRef()
  const {
    activeRuntimeId,
    connected,
    autoAvailable: autoSupported,
    repositories,
    runtimeRegistryProfiles,
    sources: allSources,
  } = useSelectedWorkspace(selectComposerProjectWorkspace, sameComposerProjectSlice)
  const autoAvailable = autoSupported && !move
  const sources = move
    ? allSources.filter((source) => source.runtimeId === activeRuntimeId)
    : allSources
  const moveIssue = move ? projectMoveIssue(task, connected) : null
  const confirm = useConfirmation(task.id)
  const host = useStudioHost()
  const [open, setOpen] = useState(false)
  const [serverOpen, setServerOpen] = useState(false)
  const [transferring, setTransferring] = useState(false)
  const [query, setQuery] = useState('')
  const [sortBy, setSortBy] = useState<'usage' | 'name'>('usage')
  const [sortExplicit, setSortExplicit] = useState(false)
  const [adding, setAdding] = useState<ComposerProjectSource | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const current = sources.find((source) => source.runtimeId === activeRuntimeId)
  const multipleMachines = sources.length > 1
  const repository = repositories.find((item) => item.id === task.repositoryId)
  const editable =
    canChangeTaskCheckout(task) && !task.archivedAt && !task.pullRequest && !task.workItem
  const locked = move
    ? disabled || busy || !!moveIssue
    : disabled ||
      busy ||
      !editable ||
      !!task.archived ||
      !!task.example ||
      !!task.draftAttachments?.length ||
      (prominent && !connected)
  const remoteLocked = locked || serverUploadLocked || hasServerUploadInDraft(task.draft, task.id)
  const scratchRepository = repositories.find((item) => item.kind === 'scratch')
  const selectedProject =
    !task.autoProject && repository?.kind !== 'scratch' ? repository : undefined
  const startLabel = selectedProject?.name ?? 'Scope'
  const projectSelected = !!task.autoProject || !!selectedProject
  const chooseScope = () => {
    if (locked || !autoAvailable || !scratchRepository || !current?.online) return
    flushTaskComposerDraft(task.id)
    const live = storeRef.current
    if (!task.autoProject)
      live.setWorkspace((workspace) =>
        updateTask(workspace, task.id, (draft) =>
          changeTaskAutoProject(
            draft,
            workspace.repositories.find((item) => item.id === draft.repositoryId),
            scratchRepository,
            live.snapshot?.defaults,
            workspace.agents,
            live.snapshot?.autoProjectModelSelection ?? 'inherit',
          ),
        ),
      )
    setOpen(false)
  }
  const moveTo = async (target: Repository) => {
    const name = target.kind === 'scratch' ? uiText('No Project') : target.name
    setOpen(false)
    const confirmed = await confirm({
      title: uiText('Move this thread to {value0}?', { value0: name }),
      description: uiText(projectMoveDescription(task), { value0: name }),
      confirmLabel: uiText('Move thread'),
    })
    if (!confirmed) return
    setBusy(true)
    setError('')
    try {
      const live = storeRef.current
      await live.request(
        '/api/tasks/move-project',
        { taskId: task.id, targetRepositoryId: target.id },
        projectMoveSchema,
      )
      await live.refreshRuntimes().catch(() => undefined)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  const choose = async (
    source: ComposerProjectSource,
    target: Repository,
    preserveAuto = false,
  ) => {
    if (locked || !source.online || target.gitIdentityError) return
    flushTaskComposerDraft(task.id)
    const live = storeRef.current
    if (source.runtimeId !== live.activeRuntimeId && remoteLocked) return
    if (
      source.runtimeId === live.activeRuntimeId &&
      target.id === task.repositoryId &&
      (preserveAuto || !task.autoProject)
    ) {
      setOpen(false)
      setServerOpen(false)
      return
    }
    if (move) return moveTo(target)
    setBusy(true)
    onMoving?.(true)
    setError('')
    try {
      if (source.runtimeId === live.activeRuntimeId) {
        live.setWorkspace((workspace) =>
          updateTask(workspace, task.id, (draft) => ({
            ...changeTaskProject(
              draft,
              workspace.repositories.find((item) => item.id === draft.repositoryId),
              target,
              live.snapshot?.defaults,
              workspace.agents,
            ),
            autoProject: preserveAuto ? task.autoProject : undefined,
            autoProjectExecution: preserveAuto ? task.autoProjectExecution : undefined,
          })),
        )
      } else {
        const fullSource = taskSources(live).find((item) => item.runtimeId === source.runtimeId)
        if (!fullSource) throw new Error('Selected computer is no longer available.')
        const latestTask = live.workspace.tasks.find((item) => item.id === task.id) ?? task
        if (onSelectRemote)
          await onSelectRemote(
            fullSource,
            target,
            preserveAuto ? latestTask.autoProject : undefined,
            preserveAuto ? latestTask.autoProjectExecution : undefined,
            latestTask.harnessCustomized ? latestTask.modelSelection : undefined,
            latestTask.modelSelectionDifficulty,
            latestTask,
          )
        else
          await moveTaskDraft(live, host, latestTask, fullSource, target, {
            preserveAuto,
            getLatestStore: () => storeRef.current,
          })
      }
      setOpen(false)
      setServerOpen(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
      onMoving?.(false)
    }
  }
  const groups = taskProjectGroups(
    sources.flatMap((source) =>
      source.repositories.map((repository) => ({
        repository,
        source,
        runtimeId: source.runtimeId,
        online: source.online,
        defaults: source.defaults,
      })),
    ),
  )
  const allProjectGroups = groups.filter((group) => group.key !== 'scratch')
  const usageMap = useMemo(() => computeProjectUsageMap(sources), [sources])
  const normalizedQuery = query.trim().toLowerCase()
  const filteredMatches = allProjectGroups.filter((group) =>
    group.entries.some(({ repository, source }) =>
      `${group.name} ${group.organization ?? ''} ${repository.name} ${repository.path} ${repository.branch ?? ''} ${repository.gitIdentity ?? ''} ${source.name}`
        .toLowerCase()
        .includes(normalizedQuery),
    ),
  )
  const matches =
    sortBy === 'usage'
      ? sortProjectGroupsByUsage(filteredMatches, usageMap, (group) =>
          Boolean(preferredProjectEntry(group.entries, activeRuntimeId)),
        )
      : [...filteredMatches].sort((left, right) => {
          const leftReady = preferredProjectEntry(left.entries, activeRuntimeId) ? 0 : 1
          const rightReady = preferredProjectEntry(right.entries, activeRuntimeId) ? 0 : 1
          return leftReady - rightReady
        })
  const scratch = groups.find((group) => group.key === 'scratch')
  const prominentProjectRow = (group: (typeof groups)[number]) => {
    const preferred = preferredProjectEntry(group.entries, activeRuntimeId)
    const defaultId = projectDefaultServer(group.entries)
    const defaultSource = sources.find((item) => item.runtimeId === defaultId)
    const selected =
      !task.autoProject &&
      group.entries.some(
        ({ repository, runtimeId }) =>
          runtimeId === activeRuntimeId && repository.id === task.repositoryId,
      )
    const serverCount = new Set(group.entries.map((entry) => entry.runtimeId)).size
    const displayRepo = preferred?.repository ?? group.entries[0]?.repository
    const machineSource = defaultSource ?? preferred?.source ?? group.entries[0]?.source
    const branch = displayRepo?.branch?.trim()
    const unavailableLabel = unavailableProjectLabel(group.entries)
    const machineName = machineSource?.name ?? unavailableLabel
    const rowTooltip =
      preferred?.repository.path ??
      group.entries.find((entry) => entry.repository.gitIdentityError)?.repository
        .gitIdentityError ??
      'No online copy of this project.'
    return (
      <Tooltip key={group.key}>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={group.name}
            aria-pressed={selected}
            data-selected={selected || undefined}
            disabled={
              locked ||
              !preferred ||
              (remoteLocked && preferred.source.runtimeId !== activeRuntimeId)
            }
            onClick={() => {
              if (preferred) void choose(preferred.source, preferred.repository)
            }}
            className="startup-project-row flex w-full items-center gap-3 px-3.5 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-45"
          >
            <ProjectIcon repository={displayRepo} className="size-5 shrink-0" />
            <span className="min-w-0 flex-1 truncate font-medium">{group.name}</span>
            <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
              {branch && <span className="hidden max-w-28 truncate sm:inline">{branch}</span>}
              {(multipleMachines || !preferred) && (
                <span className="startup-project-meta-pill inline-flex max-w-48 items-center gap-1.5 px-2 py-0.5 text-micro">
                  <RuntimeIcon
                    icon={machineSource?.runtimeIcon}
                    className="size-3 shrink-0 opacity-80"
                  />
                  <span className="truncate">{machineName}</span>
                  {preferred && serverCount > 1 && (
                    <span className="shrink-0 opacity-75">+{serverCount - 1}</span>
                  )}
                  {!preferred && <span className="shrink-0 opacity-75">· {unavailableLabel}</span>}
                </span>
              )}
            </span>
            {selected && <Check className="size-3.5 shrink-0" aria-hidden="true" />}
          </button>
        </TooltipTrigger>
        <TooltipContent>{rowTooltip}</TooltipContent>
      </Tooltip>
    )
  }
  const projectRow = (group: (typeof groups)[number]) => {
    const preferred = preferredProjectEntry(group.entries, activeRuntimeId)
    const defaultId = projectDefaultServer(group.entries)
    const defaultSource = sources.find((item) => item.runtimeId === defaultId)
    const selected =
      !task.autoProject &&
      group.entries.some(
        ({ repository, runtimeId }) =>
          runtimeId === activeRuntimeId && repository.id === task.repositoryId,
      )
    const serverCount = new Set(group.entries.map((entry) => entry.runtimeId)).size
    const rowTooltip =
      preferred?.repository.path ??
      group.entries.find((entry) => entry.repository.gitIdentityError)?.repository
        .gitIdentityError ??
      'No online copy of this project.'
    return (
      <Tooltip key={group.key}>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={group.name}
            aria-pressed={selected}
            disabled={
              locked ||
              !preferred ||
              (remoteLocked && preferred.source.runtimeId !== activeRuntimeId)
            }
            onClick={() => {
              if (preferred) void choose(preferred.source, preferred.repository)
            }}
            className="flex w-full items-center gap-2 rounded-[var(--radius-control)] px-2 py-1.5 text-left text-xs outline-none hover:bg-accent focus-visible:bg-accent disabled:opacity-40"
          >
            {group.key === 'scratch' ? (
              <MessageCircleDashed className="size-4 shrink-0" />
            ) : (
              <ProjectIcon
                repository={preferred?.repository ?? group.entries[0]?.repository}
                className="size-4 shrink-0"
              />
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate">{group.name}</span>
              {multipleMachines && (
                <span className="block truncate text-micro text-muted-foreground">
                  {serverCount > 1 ? `${serverCount} servers` : group.entries[0]?.source.name}
                  {defaultSource ? ` · Default: ${defaultSource.name}` : ''}
                  {!preferred ? ' · Unavailable' : ''}
                </span>
              )}
            </span>
            {selected && <Check className="size-4 shrink-0" />}
          </button>
        </TooltipTrigger>
        <TooltipContent>{rowTooltip}</TooltipContent>
      </Tooltip>
    )
  }
  const serverRepository = (source: ComposerProjectSource) =>
    source.repositories.find((item) =>
      task.autoProject || repository?.kind === 'scratch'
        ? item.kind === 'scratch'
        : repository?.gitIdentity
          ? item.gitIdentity === repository.gitIdentity
          : source.runtimeId === activeRuntimeId && item.id === task.repositoryId,
    )
  const feedback = (
    <>
      {busy && (
        <p role="status" className="flex items-center gap-2 p-2 text-xs text-muted-foreground">
          <LoaderCircle className="size-3.5 animate-spin" /> Selecting project…
        </p>
      )}
      {error && (
        <p role="alert" className="p-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </>
  )
  const addingProfile = runtimeRegistryProfiles.find((profile) => profile.id === adding?.runtimeId)
  const dialog = adding && (
    <RepositoryDialog
      projectLabels
      onAdded={(target) => {
        void choose(adding, target)
      }}
      onClose={() => setAdding(null)}
    />
  )
  const isPicker = variant === 'picker'
  const useFlatUsageList = sortBy === 'usage' && (sortExplicit || usageMap.size > 1)
  const popoverContent = (
    <Popover.Content
      side={prominent ? 'bottom' : 'top'}
      align="start"
      sideOffset={8}
      aria-label="Choose a project"
      initialFocus={() => search.current}
      className="studio-menu-surface z-50 flex max-h-[min(26rem,var(--available-height))] w-80 max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-2"
    >
      <div className="mb-2 flex shrink-0 items-center gap-1.5">
        <Input
          ref={search}
          aria-label="Search projects"
          placeholder="Search projects"
          value={query}
          disabled={locked}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              projects.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
            }
          }}
          className="h-8 flex-1 text-xs"
        />
        {allProjectGroups.length > 1 && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={uiText('Sort projects')}
            title={
              sortBy === 'usage'
                ? 'Sorted by popularity and recently used. Click to sort A to Z.'
                : 'Sorted A to Z by organization. Click to sort by popularity and recently used.'
            }
            onClick={() => {
              setSortExplicit(true)
              setSortBy((prev) => (prev === 'usage' ? 'name' : 'usage'))
            }}
            className="h-8 shrink-0 gap-1 rounded-[var(--radius-control)] px-2 text-micro font-normal text-muted-foreground hover:text-foreground"
          >
            <ArrowDownWideNarrow className="size-3" aria-hidden="true" />
            <span>{sortBy === 'usage' ? uiText('Popular') : uiText('A–Z')}</span>
          </Button>
        )}
      </div>
      <div
        ref={projects}
        role="group"
        aria-label={uiText('Projects')}
        className="flex min-h-0 flex-1 flex-col"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
          const buttons = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
          )
          const index = buttons.findIndex((button) => button === event.target)
          if (index < 0) return
          event.preventDefault()
          if (event.key === 'ArrowUp' && index === 0) {
            search.current?.focus()
            return
          }
          const next =
            event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? buttons.length - 1
                : (index + (event.key === 'ArrowDown' ? 1 : -1)) % buttons.length
          buttons[next]?.focus()
        }}
      >
        {!prominent && !isPicker && scratch && (
          <div className="mb-1 shrink-0 border-b pb-1">{projectRow(scratch)}</div>
        )}
        {!isPicker && autoAvailable && scratchRepository && (
          <button
            type="button"
            aria-label="Scope mode"
            aria-pressed={!!task.autoProject}
            disabled={locked || !autoAvailable || !scratchRepository}
            className="flex w-full shrink-0 items-center gap-2 rounded-[var(--radius-control)] px-2 py-1.5 text-left text-xs hover:bg-accent"
            onClick={chooseScope}
          >
            <ScanSearch className="size-4" />
            <span className="flex-1">Scope</span>
            {task.autoProject && <Check className="size-4" />}
          </button>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {useFlatUsageList
            ? matches.map(projectRow)
            : projectOrganizationSections(matches).map(({ name, projects }) => (
                <div key={name ?? ''}>
                  {name && (
                    <h3 className="px-2 pt-2 text-xs font-medium text-muted-foreground">{name}</h3>
                  )}
                  {projects.map(projectRow)}
                </div>
              ))}
          {!matches.length && (
            <p role="status" className="p-2 text-xs text-muted-foreground">
              {query.trim() ? 'No matching projects.' : 'No projects yet.'}
            </p>
          )}
        </div>
      </div>
      <div className="mt-2 shrink-0 border-t pt-2">
        <Button
          type="button"
          variant="ghost"
          disabled={locked || !current?.online}
          onClick={() => {
            if (!current) return
            setOpen(false)
            setAdding(current)
          }}
          className="w-full justify-start gap-2 px-2 text-sm font-normal"
        >
          <Plus className="size-4" />
          {multipleMachines ? `Add project on ${current?.name ?? 'this server'}` : 'Add project'}
        </Button>
      </div>
      {feedback}
    </Popover.Content>
  )
  const projectControl = (
    <Popover.Root
      open={open}
      onOpenChange={(value, details) => {
        if (busy) return details.cancel()
        setOpen(value)
        if (value) {
          setQuery('')
          setError('')
        }
      }}
    >
      <div
        className={
          prominent
            ? 'startup-project-selector inline-flex min-w-0 max-w-full items-stretch'
            : 'contents'
        }
        data-selected={projectSelected || undefined}
      >
        {prominent && autoAvailable && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={selectedProject ? `Selected project: ${startLabel}` : 'Start in Scope'}
                aria-pressed={projectSelected}
                disabled={locked || (!selectedProject && (!autoAvailable || !scratchRepository))}
                onClick={() => {
                  if (selectedProject) {
                    setQuery('')
                    setError('')
                    setOpen(true)
                  } else chooseScope()
                }}
                className="inline-flex min-w-20 max-w-52 items-center justify-center gap-2 text-sm outline-none focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
              >
                {selectedProject ? (
                  <ProjectIcon repository={selectedProject} className="size-4 shrink-0" />
                ) : (
                  <Layers className="size-5 shrink-0 text-primary" aria-hidden="true" />
                )}
                <span className="truncate">{startLabel}</span>
              </button>
            </TooltipTrigger>
            <TooltipContent>
              {selectedProject
                ? 'Choose a different project or Scope'
                : 'Find the right projects for your thread'}
            </TooltipContent>
          </Tooltip>
        )}
        <Popover.Trigger asChild>
          <Button
            type="button"
            variant="ghost"
            disabled={locked}
            aria-label={prominent ? 'Choose project' : 'Thread project'}
            className={
              prominent
                ? 'min-w-9 gap-2 shadow-none'
                : 'h-6 min-w-0 gap-1.5 rounded-lg px-2 text-micro font-normal'
            }
          >
            {prominent && !autoAvailable && (
              <>
                {selectedProject ? (
                  <ProjectIcon repository={selectedProject} className="size-4 shrink-0" />
                ) : (
                  <Folder className="size-4 shrink-0" aria-hidden="true" />
                )}
                <span className="max-w-48 truncate">
                  {selectedProject?.name ?? 'Choose project'}
                </span>
              </>
            )}
            {!prominent && (
              <>
                {task.autoProject ? (
                  <ScanSearch className="size-3.5 shrink-0" />
                ) : repository?.kind === 'scratch' ? (
                  <MessageCircleDashed className="size-3.5 shrink-0" />
                ) : (
                  <ProjectIcon repository={repository} className="size-3.5 shrink-0" />
                )}
                <span className="max-w-32 truncate">
                  {task.autoProject
                    ? autoAvailable
                      ? 'Scope'
                      : 'Scope (disabled)'
                    : repository?.kind === 'scratch'
                      ? 'No Project'
                      : (repository?.name ?? 'Choose project')}
                </span>
              </>
            )}
            <ChevronDown className="size-3" />
          </Button>
        </Popover.Trigger>
      </div>
      {popoverContent}
    </Popover.Root>
  )
  const canTransferRepository = !task.autoProject && !!repository && repository.kind !== 'scratch'
  const showServerControl =
    controls !== 'project' &&
    (multipleMachines || prominent || (controls === 'server' && canTransferRepository))
  const serverControl = showServerControl && (
    <Popover.Root
      open={serverOpen}
      onOpenChange={(value, details) => {
        if (busy) return details.cancel()
        setServerOpen(value)
        if (value) {
          setOpen(false)
          setError('')
        }
      }}
    >
      <Popover.Trigger asChild>
        <Button
          type="button"
          variant="ghost"
          disabled={remoteLocked}
          aria-label="Thread server"
          className={
            prominent
              ? 'min-h-11 min-w-0 max-w-56 gap-1.5 rounded-lg border border-border px-3 text-xs font-normal'
              : 'h-6 min-w-0 gap-1.5 rounded-lg px-2 text-micro font-normal'
          }
        >
          <RuntimeIcon icon={current?.runtimeIcon} className="size-3.5" />
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="max-w-48 truncate">{current?.name ?? 'This server'}</span>
            </TooltipTrigger>
            <TooltipContent>{current?.name ?? 'This server'}</TooltipContent>
          </Tooltip>
          <ChevronDown className="size-3" />
        </Button>
      </Popover.Trigger>
      <Popover.Content
        side={prominent ? 'bottom' : 'top'}
        align="start"
        sideOffset={8}
        aria-label="Choose a server"
        className="studio-menu-surface z-50 max-h-[var(--available-height)] w-72 max-w-[calc(100vw-24px)] overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-2"
      >
        <p className="px-2 pb-2 text-xs text-muted-foreground">
          {task.autoProject ? (
            'Select projects automatically on'
          ) : (
            <>Run {repository?.kind === 'scratch' ? 'No Project' : repository?.name} on</>
          )}
        </p>
        {sources
          .flatMap((source) => {
            const target = serverRepository(source)
            return target ? [{ source, target }] : []
          })
          .map(({ source, target }) => {
            return (
              <button
                key={source.runtimeId ?? 'local'}
                type="button"
                aria-label={source.name}
                aria-pressed={source.runtimeId === activeRuntimeId}
                disabled={
                  locked ||
                  !source.online ||
                  !!target.gitIdentityError ||
                  (remoteLocked && source.runtimeId !== activeRuntimeId)
                }
                onClick={() => void choose(source, target, true)}
                className="flex w-full items-center gap-2 rounded-[var(--radius-control)] px-2 py-1.5 text-left text-xs hover:bg-accent focus-visible:bg-accent disabled:opacity-40"
              >
                <RuntimeIcon icon={source.runtimeIcon} className="size-4 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{source.name}</span>
                  {(!source.online || target.gitIdentityError) && (
                    <span className="block text-xs text-muted-foreground">
                      {!source.online ? uiText('Offline') : target.gitIdentityError}
                    </span>
                  )}
                </span>
                {source.runtimeId === activeRuntimeId && <Check className="size-4 shrink-0" />}
              </button>
            )
          })}
        {!task.autoProject && repository && repository.kind !== 'scratch' && (
          <Button
            type="button"
            variant="ghost"
            disabled={locked || !connected}
            className="mt-2 w-full justify-start gap-2 border-t px-2 text-sm font-normal"
            onClick={() => {
              setServerOpen(false)
              setTransferring(true)
            }}
          >
            <Plus className="size-4" /> Add to another computer
          </Button>
        )}
        {feedback}
      </Popover.Content>
    </Popover.Root>
  )
  const pickerControl = (
    <div role="group" aria-label={uiText('Project scope')} className="startup-scope-picker">
      <Popover.Root
        open={open}
        onOpenChange={(value, details) => {
          if (busy) return details.cancel()
          setOpen(value)
          if (value) {
            setQuery('')
            setError('')
          }
        }}
      >
        <Popover.Trigger asChild>
          <button
            type="button"
            disabled={locked}
            aria-label="Thread project"
            aria-pressed={Boolean(selectedProject)}
            data-selected={selectedProject ? 'true' : undefined}
            className="startup-scope-segment"
          >
            {selectedProject ? (
              <ProjectIcon repository={selectedProject} className="size-3.5 shrink-0" />
            ) : (
              <Folder className="size-3.5 shrink-0" aria-hidden="true" />
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="min-w-0 truncate">
                  {selectedProject ? selectedProject.name : uiText('Project')}
                </span>
              </TooltipTrigger>
              <TooltipContent>{selectedProject?.name ?? uiText('Project')}</TooltipContent>
            </Tooltip>
            <ChevronDown className="size-3 shrink-0 opacity-60" aria-hidden="true" />
          </button>
        </Popover.Trigger>
        {popoverContent}
      </Popover.Root>
      {autoAvailable && scratchRepository && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="Start in Scope"
              aria-pressed={!!task.autoProject}
              data-selected={task.autoProject ? 'true' : undefined}
              disabled={locked || !current?.online}
              onClick={chooseScope}
              className="startup-scope-segment"
            >
              <ScanSearch className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{uiText('Auto')}</span>
            </button>
          </TooltipTrigger>
          <TooltipContent>Find the right projects for your thread</TooltipContent>
        </Tooltip>
      )}
      {scratchRepository && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="Start without a project"
              aria-pressed={!task.autoProject && repository?.kind === 'scratch'}
              data-selected={
                !task.autoProject && repository?.kind === 'scratch' ? 'true' : undefined
              }
              disabled={locked || !current?.online}
              onClick={() => {
                if (current && scratchRepository) void choose(current, scratchRepository)
              }}
              className="startup-scope-segment"
            >
              <MessageCircleDashed className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{uiText('No project')}</span>
            </button>
          </TooltipTrigger>
          <TooltipContent>{uiText('No project')}</TooltipContent>
        </Tooltip>
      )}
    </div>
  )
  return (
    <>
      {isPicker ? (
        pickerControl
      ) : prominent ? (
        <div
          role="group"
          aria-label="Start a thread"
          className="startup-project-picker mt-1 flex flex-col items-center gap-3"
        >
          <div className="startup-project-modes flex max-w-full flex-wrap items-center justify-center">
            <button
              type="button"
              aria-label="Start without a project"
              aria-pressed={!task.autoProject && repository?.kind === 'scratch'}
              disabled={locked || !scratchRepository}
              onClick={() => {
                if (current && scratchRepository) void choose(current, scratchRepository)
              }}
              className="startup-no-project inline-flex min-w-20 items-center justify-center gap-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
            >
              <MessageCircleDashed className="size-4" aria-hidden="true" />
              No Project
            </button>
            {autoAvailable && scratchRepository && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label="Start in Scope"
                    aria-pressed={!!task.autoProject}
                    disabled={locked || !current?.online}
                    onClick={chooseScope}
                    className="startup-scope-pill inline-flex min-w-20 items-center justify-center gap-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
                  >
                    <Layers className="size-4" aria-hidden="true" />
                    Auto Scope
                  </button>
                </TooltipTrigger>
                <TooltipContent>Find the right projects for your thread</TooltipContent>
              </Tooltip>
            )}
          </div>
          <div className="flex w-full flex-col gap-1.5 text-left">
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">
                  {uiText('Projects')}
                </span>
                {allProjectGroups.length > 1 && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={uiText('Sort projects')}
                        onClick={() => {
                          setSortExplicit(true)
                          setSortBy((prev) => (prev === 'usage' ? 'name' : 'usage'))
                        }}
                        className="h-5 gap-1 rounded-[var(--radius-control)] px-1.5 text-micro font-normal text-muted-foreground hover:text-foreground"
                      >
                        <ArrowDownWideNarrow className="size-3" aria-hidden="true" />
                        <span>{sortBy === 'usage' ? uiText('Popular') : uiText('A–Z')}</span>
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>
                      {sortBy === 'usage'
                        ? 'Sorted by popularity and recently used. Click to sort A-Z.'
                        : 'Sorted A-Z by organization. Click to sort by popularity and recently used.'}
                    </TooltipContent>
                  </Tooltip>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {(allProjectGroups.length > 4 || query.length > 0) && (
                  <div className="relative flex items-center">
                    <Search
                      className="pointer-events-none absolute left-2 size-3 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <Input
                      ref={search}
                      type="search"
                      aria-label="Search projects"
                      placeholder="Filter…"
                      value={query}
                      disabled={locked}
                      onChange={(event) => setQuery(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing || event.keyCode === 229) return
                        if (event.key === 'ArrowDown') {
                          event.preventDefault()
                          projects.current
                            ?.querySelector<HTMLButtonElement>('button:not(:disabled)')
                            ?.focus()
                        }
                      }}
                      className="h-6 w-28 pl-6 pr-2 text-xs sm:w-36"
                    />
                  </div>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label="Add project"
                  title={
                    multipleMachines
                      ? `Add project on ${current?.name ?? 'this server'}`
                      : 'Add project'
                  }
                  disabled={locked || !current?.online}
                  onClick={() => {
                    if (!current) return
                    setAdding(current)
                  }}
                  className="h-6 gap-1 rounded-[var(--radius-control)] px-1.5 text-xs font-normal text-muted-foreground hover:text-foreground"
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">{uiText('Add')}</span>
                </Button>
              </div>
            </div>
            <div className="startup-project-list w-full overflow-hidden">
              <div
                ref={projects}
                role="group"
                aria-label={uiText('Projects')}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return
                  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
                  const buttons = Array.from(
                    event.currentTarget.querySelectorAll<HTMLButtonElement>(
                      'button:not(:disabled)',
                    ),
                  )
                  const index = buttons.findIndex((button) => button === event.target)
                  if (index < 0) return
                  event.preventDefault()
                  if (event.key === 'ArrowUp' && index === 0) {
                    search.current?.focus()
                    return
                  }
                  const next =
                    event.key === 'Home'
                      ? 0
                      : event.key === 'End'
                        ? buttons.length - 1
                        : (index + (event.key === 'ArrowDown' ? 1 : -1)) % buttons.length
                  buttons[next]?.focus()
                }}
                className="startup-project-rows max-h-[min(13rem,35dvh)] overflow-y-auto overscroll-contain"
              >
                {sortBy === 'usage'
                  ? matches.map(prominentProjectRow)
                  : projectOrganizationSections(matches).map(({ name, projects }) => (
                      <div key={name ?? ''} className="startup-project-rows">
                        {name && (
                          <h3 className="bg-surface-l1/40 px-3.5 py-1.5 text-xs font-medium text-muted-foreground">
                            {name}
                          </h3>
                        )}
                        {projects.map(prominentProjectRow)}
                      </div>
                    ))}
                {!matches.length && (
                  <p
                    role="status"
                    className="px-3.5 py-4 text-center text-xs text-muted-foreground"
                  >
                    {query.trim() ? 'No matching projects.' : 'No projects yet.'}
                  </p>
                )}
              </div>
              {busy && (
                <p
                  role="status"
                  className="flex items-center gap-2 border-t border-border-hairline px-3.5 py-2 text-xs text-muted-foreground"
                >
                  <LoaderCircle className="size-3.5 animate-spin" /> Selecting project…
                </p>
              )}
            </div>
          </div>
          {serverControl}
        </div>
      ) : (
        <>
          {controls !== 'server' && projectControl}
          {serverControl}
        </>
      )}
      {transferring && repository && (
        <ProjectTransferDialog repository={repository} onClose={() => setTransferring(false)} />
      )}
      {adding &&
        (adding.runtimeId === activeRuntimeId ? (
          dialog
        ) : addingProfile ? (
          <WorkspaceScope profile={addingProfile}>{dialog}</WorkspaceScope>
        ) : null)}
      {moveIssue && (
        <p className="basis-full text-micro text-muted-foreground">{uiText(moveIssue)}</p>
      )}
      {error && !open && !serverOpen && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </>
  )
}

export type SelectRemoteProject = NonNullable<
  ComponentProps<typeof ComposerProject>['onSelectRemote']
>
