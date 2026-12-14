import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { RuntimeIcon } from '@dovo/studio-ui/runtime-icon'
import {
  canChangeTaskCheckout,
  updateTask,
  useStudioHost,
  WorkspaceScope,
  type Task,
  type Repository,
  type RuntimeSnapshot,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { runtimeComputerName } from '@dovo/protocol'
import { useSelectedWorkspace, useWorkspaceLiveRef } from '../../workspace-selector'
import {
  changeTaskAutoProject,
  taskProjectGroups,
  projectOrganizationSections,
  preferredProjectEntry,
  projectDefaultServer,
} from '@dovo/protocol'
import { Button, Input, Popover, ProjectIcon } from '@dovo/studio-ui'
import { ProjectTransferDialog } from '@dovo/extension-scm/project-transfer'
import { RepositoryDialog } from '@dovo/extension-scm/repository-dialog'
import {
  Check,
  ChevronDown,
  Folder,
  LoaderCircle,
  Plus,
  MessageCircleDashed,
  ScanSearch,
  Layers,
} from 'lucide-react'
import { useRef, useState, type ComponentProps } from 'react'
import { taskSources, type TaskSource } from '../../list/task-collection'
import { moveTaskDraft } from './task-machine-selector'
import { changeTaskProject } from './task-project-selection'

type ComposerProjectSource = {
  runtimeId: string | null
  name: string
  online: boolean
  repositories: readonly Repository[]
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
  const active = store.runtimes.find((entry) => entry.profile.id === store.activeRuntimeId)
  const sources: ComposerProjectSource[] = [
    {
      runtimeId: store.activeRuntimeId,
      name: active ? runtimeComputerName(active) : (store.snapshot?.runtimeHost ?? 'This computer'),
      online: store.connected,
      repositories: store.workspace.repositories,
      defaults: store.snapshot?.defaults,
      runtimeIcon: store.snapshot?.runtimeIcon,
    },
    ...store.runtimes.flatMap((entry) =>
      entry.profile.id === store.activeRuntimeId || !entry.snapshot
        ? []
        : [
            {
              runtimeId: entry.profile.id,
              name: runtimeComputerName(entry),
              online: entry.connected,
              repositories: entry.snapshot.workspace.repositories,
              defaults: entry.snapshot.defaults,
              runtimeIcon: entry.snapshot.runtimeIcon,
            },
          ],
    ),
  ]
  return {
    activeRuntimeId: store.activeRuntimeId,
    connected: store.connected,
    autoAvailable: store.snapshot?.autoProjectSelectionEnabled === true,
    repositories: store.workspace.repositories,
    runtimeRegistryProfiles: store.runtimeRegistry.profiles,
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
      left.defaults !== right.defaults ||
      left.runtimeIcon !== right.runtimeIcon
    )
      return false
  }
  return true
}

export function ComposerProject({
  task,
  disabled,
  onMoving,
  onSelectRemote,
  prominent = false,
  controls = 'both',
}: {
  task: Task
  prominent?: boolean
  controls?: 'project' | 'server' | 'both'
  disabled: boolean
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
    autoAvailable,
    repositories,
    runtimeRegistryProfiles,
    sources,
  } = useSelectedWorkspace(selectComposerProjectWorkspace, sameComposerProjectSlice)
  const host = useStudioHost()
  const [open, setOpen] = useState(false)
  const [serverOpen, setServerOpen] = useState(false)
  const [transferring, setTransferring] = useState(false)
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState<ComposerProjectSource | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const current = sources.find((source) => source.runtimeId === activeRuntimeId)
  const multipleMachines = sources.length > 1
  const repository = repositories.find((item) => item.id === task.repositoryId)
  const editable =
    canChangeTaskCheckout(task) && !task.archivedAt && !task.pullRequest && !task.workItem
  const locked =
    disabled ||
    busy ||
    !editable ||
    !!task.archived ||
    !!task.example ||
    !!task.draftAttachments?.length ||
    (prominent && !connected)
  const scratchRepository = repositories.find((item) => item.kind === 'scratch')
  const selectedProject =
    !task.autoProject && repository?.kind !== 'scratch' ? repository : undefined
  const startLabel = selectedProject?.name ?? 'Scope'
  const projectSelected = !!task.autoProject || !!selectedProject
  const chooseScope = () => {
    if (locked || !autoAvailable || !scratchRepository || !current?.online) return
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
  const choose = async (
    source: ComposerProjectSource,
    target: Repository,
    preserveAuto = false,
  ) => {
    if (locked || !source.online || target.gitIdentityError) return
    const live = storeRef.current
    if (
      source.runtimeId === live.activeRuntimeId &&
      target.id === task.repositoryId &&
      (preserveAuto || !task.autoProject)
    ) {
      setOpen(false)
      setServerOpen(false)
      return
    }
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
        if (onSelectRemote)
          await onSelectRemote(
            fullSource,
            target,
            preserveAuto ? task.autoProject : undefined,
            preserveAuto ? task.autoProjectExecution : undefined,
            task.harnessCustomized ? task.modelSelection : undefined,
            task.modelSelectionDifficulty,
            task,
          )
        else
          await moveTaskDraft(
            live,
            host,
            { ...task, autoProject: preserveAuto ? task.autoProject : undefined },
            fullSource,
            target,
          )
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
  const normalizedQuery = query.trim().toLowerCase()
  const matches = groups.filter(
    (group) =>
      group.key !== 'scratch' &&
      group.entries.some(({ repository, source }) =>
        `${group.name} ${group.organization ?? ''} ${repository.name} ${repository.path} ${repository.gitIdentity ?? ''} ${source.name}`
          .toLowerCase()
          .includes(normalizedQuery),
      ),
  )
  const scratch = groups.find((group) => group.key === 'scratch')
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
    return (
      <button
        type="button"
        key={group.key}
        aria-label={group.name}
        title={
          preferred?.repository.path ??
          group.entries.find((entry) => entry.repository.gitIdentityError)?.repository
            .gitIdentityError ??
          'No online copy of this project.'
        }
        aria-pressed={selected}
        disabled={locked || !preferred}
        onClick={() => {
          if (preferred) void choose(preferred.source, preferred.repository)
        }}
        className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent disabled:opacity-40"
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
            <span className="block truncate text-[0.6875rem] text-muted-foreground">
              {serverCount > 1 ? `${serverCount} servers` : group.entries[0]?.source.name}
              {defaultSource ? ` · Default: ${defaultSource.name}` : ''}
              {!preferred ? ' · Unavailable' : ''}
            </span>
          )}
        </span>
        {selected && <Check className="size-4 shrink-0" />}
      </button>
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
  const projectControl = (
    <Popover.Root
      open={open}
      onOpenChange={(value) => {
        if (busy) return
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
          <button
            type="button"
            aria-label={selectedProject ? `Selected project: ${startLabel}` : 'Start in Scope'}
            aria-pressed={projectSelected}
            disabled={locked || (!selectedProject && (!autoAvailable || !scratchRepository))}
            title={
              selectedProject
                ? 'Choose a different project or Scope'
                : 'Find the right projects for your thread'
            }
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
                : 'h-6 min-w-0 gap-1.5 rounded-lg px-2 text-[0.6875rem] font-normal'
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
                  <ScanSearch className="size-3.5" />
                ) : repository?.kind === 'scratch' ? (
                  <MessageCircleDashed className="size-3.5" />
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
      <Popover.Portal>
        <Popover.Content
          side={prominent ? 'bottom' : 'top'}
          align="start"
          sideOffset={8}
          aria-label="Choose a project"
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            search.current?.focus()
          }}
          onEscapeKeyDown={(event) => {
            if (busy) event.preventDefault()
          }}
          className="z-50 w-72 max-w-[calc(100vw-24px)] rounded-xl border bg-popover p-2 text-popover-foreground shadow-xl"
        >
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
            className="mb-2"
          />
          <div
            ref={projects}
            role="group"
            aria-label={uiText('Projects')}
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
            {!prominent && scratch && (
              <div className="mb-1 border-b pb-1">{projectRow(scratch)}</div>
            )}
            {autoAvailable && scratchRepository && (
              <button
                type="button"
                aria-label="Scope mode"
                aria-pressed={!!task.autoProject}
                disabled={locked || !autoAvailable || !scratchRepository}
                className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-accent"
                onClick={chooseScope}
              >
                <ScanSearch className="size-4" />
                <span className="flex-1">Scope</span>
                {task.autoProject && <Check className="size-4" />}
              </button>
            )}
            <div className="max-h-64 overflow-y-auto">
              {projectOrganizationSections(matches).map(({ name, projects }) => (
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
          <div className="mt-2 border-t pt-2">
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
              {multipleMachines
                ? `Add project on ${current?.name ?? 'this server'}`
                : 'Add project'}
            </Button>
          </div>
          {feedback}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
  const serverControl = controls !== 'project' &&
    (multipleMachines || prominent || controls === 'server') && (
      <Popover.Root
        open={serverOpen}
        onOpenChange={(value) => {
          if (busy) return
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
            disabled={locked}
            aria-label="Thread server"
            className={
              prominent
                ? 'min-h-11 min-w-0 max-w-56 gap-1.5 rounded-lg border border-border px-3 text-xs font-normal'
                : 'h-6 min-w-0 gap-1.5 rounded-lg px-2 text-[0.6875rem] font-normal'
            }
          >
            <RuntimeIcon icon={current?.runtimeIcon} className="size-3.5" />
            <span className="max-w-48 truncate" title={current?.name ?? 'This server'}>
              {current?.name ?? 'This server'}
            </span>
            <ChevronDown className="size-3" />
          </Button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            side={prominent ? 'bottom' : 'top'}
            align="start"
            sideOffset={8}
            aria-label="Choose a server"
            onEscapeKeyDown={(event) => {
              if (busy) event.preventDefault()
            }}
            className="z-50 w-72 max-w-[calc(100vw-24px)] rounded-xl border bg-popover p-2 text-popover-foreground shadow-xl"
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
                    disabled={locked || !source.online || !!target.gitIdentityError}
                    onClick={() => void choose(source, target, true)}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-accent focus-visible:bg-accent disabled:opacity-40"
                  >
                    <RuntimeIcon icon={source.runtimeIcon} className="size-4 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{source.name}</span>
                      {(!source.online || target.gitIdentityError) && (
                        <span className="block text-xs text-muted-foreground">
                          {!source.online ? 'Offline' : target.gitIdentityError}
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
        </Popover.Portal>
      </Popover.Root>
    )
  return (
    <>
      {prominent ? (
        <div
          role="group"
          aria-label="Start a thread"
          className="mt-1 flex max-w-full flex-col items-center gap-1.5"
        >
          <div className="flex max-w-full flex-wrap items-center justify-center gap-1.5">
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
              Without a project
            </button>
            {projectControl}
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
