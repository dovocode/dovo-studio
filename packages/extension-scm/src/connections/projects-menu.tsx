import { ProjectFolderDrop } from './project-folder-drop'
import { runtimeComputerName } from '@dovo/protocol'
import {
  pinnedFirst,
  projectMachineGroups,
  projectOrganization,
  projectOrganizationSections,
} from '@dovo/protocol'
import { ProjectOrganizationSettings, TaskDefaultSettings } from '@dovo/studio-ui'
import { CreateOrganizationDialog } from '@dovo/studio-ui/create-organization-dialog'
import { useApplicationState } from '@dovo/studio-core/state'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useCallback, useEffect, useMemo } from 'react'
import {
  FolderGit2,
  MessageCircleDashed,
  ChevronDown,
  Plus,
  Settings2,
  Monitor,
  Server,
  Search,
  Check,
  Archive,
  Pin,
} from 'lucide-react'
import { useAppPreferences, projectActivity, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DropdownMenu,
  Popover,
  Input,
  ProjectIcon,
} from '@dovo/studio-ui'
import { RepositoryDialog } from './repository-dialog'
import { CreateGithub } from './create-github'
import { RepositoryCheckouts } from './repository-checkouts'
import { ProjectForgeBinding } from './forge-repository'
import { ProjectIconSettings } from './project-icon-settings'
import { ProjectTransferSettings } from './project-transfer'
import { ImportCodexSession } from './import-codex-session'
import { ImportPiSession } from './import-pi-session'
import { ProjectDeletion } from './project-deletion'
export function ProjectsMenu({
  value,
  onChange,
  allDevices = false,
  compact = false,
  triggerLabel = 'Filter threads by project',
  disabled = false,
}: {
  value: string
  onChange: (id: string) => void
  allDevices?: boolean
  compact?: boolean
  triggerLabel?: string
  disabled?: boolean
}) {
  const uiText = useInterfaceText()
  const preferences = useAppPreferences()
  const [adding, setAdding] = useApplicationState<{
    runtimeId: string | null
  } | null>(null)
  const [managing, setManaging] = useApplicationState<{
    runtimeId: string | null
    id: string
  } | null>(null)
  const [menuOpen, setMenuOpen] = useApplicationState(false)
  const [organizationRuntime, setOrganizationRuntime] = useApplicationState<string | null>(null)
  const [query, setQuery] = useApplicationState('')
  const [showArchived, setShowArchived] = useApplicationState(false)
  const [busy, setBusy] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const needsActivityTasks = menuOpen && preferences.projectOrder !== 'name'
  const selectMenuSlice = useCallback(
    (store: WorkspaceContextValue) => {
      const { workspace, activeRuntimeId, runtimes, connected, switchRuntime, snapshot } = store
      const activeComputer = runtimes.find((entry) => entry.profile.id === activeRuntimeId)
      const sources = [
        {
          runtimeId: activeRuntimeId,
          name: activeComputer ? runtimeComputerName(activeComputer) : 'This computer',
          repositories: workspace.repositories,
          tasks: needsActivityTasks ? workspace.tasks : EMPTY_TASKS,
          defaults: snapshot?.defaults,
          online: connected || !activeRuntimeId,
        },
        ...(allDevices
          ? runtimes
              .filter((entry) => entry.profile.id !== activeRuntimeId)
              .map((entry) => ({
                runtimeId: entry.profile.id,
                name: runtimeComputerName(entry),
                repositories: entry.snapshot?.workspace.repositories ?? EMPTY_REPOS,
                tasks: needsActivityTasks
                  ? (entry.snapshot?.workspace.tasks ?? EMPTY_TASKS)
                  : EMPTY_TASKS,
                defaults: entry.snapshot?.defaults,
                online: entry.connected,
              }))
          : []),
      ]
      return {
        activeRuntimeId,
        connected,
        switchRuntime,
        organizationSettingsSupported: snapshot?.organizationSettingsSupported === true,
        activeRepositories: workspace.repositories,
        sources,
      }
    },
    [allDevices, needsActivityTasks],
  )
  const {
    activeRuntimeId,
    connected,
    switchRuntime,
    organizationSettingsSupported,
    activeRepositories,
    sources,
  } = useSelectedWorkspace(selectMenuSlice, sameProjectsMenuSlice)
  useEffect(() => {
    if (adding && adding.runtimeId !== activeRuntimeId) setAdding(null)
    if (managing && managing.runtimeId !== activeRuntimeId) setManaging(null)
  }, [activeRuntimeId, adding, managing])
  useEffect(() => {
    if (organizationRuntime && organizationRuntime !== activeRuntimeId) setOrganizationRuntime(null)
  }, [activeRuntimeId, organizationRuntime])
  const projects = useMemo(
    () =>
      sources
        .flatMap((source) =>
          source.repositories.map((repository) => ({
            ...repository,
            source,
            key: allDevices ? JSON.stringify([source.runtimeId, repository.id]) : repository.id,
          })),
        )
        .sort((a, b) => a.name.localeCompare(b.name) || a.source.name.localeCompare(b.source.name)),
    [sources, allDevices],
  )
  const project = useMemo(
    () =>
      projects.find(
        (entry) =>
          entry.key === value ||
          (allDevices && entry.gitIdentity && `git:${entry.gitIdentity}` === value) ||
          (value === 'scratch' && entry.kind === 'scratch'),
      ),
    [projects, value, allDevices],
  )
  const projectGroups = useMemo(() => {
    if (!menuOpen) return []
    const groups = allDevices
      ? projectMachineGroups(
          projects.map((repository) => ({
            repository,
            runtimeId: repository.source.runtimeId,
            defaults: repository.source.defaults,
          })),
          preferences.projectGrouping,
        )
      : projects.map((repository) => {
          const entries = [
            {
              repository,
              runtimeId: repository.source.runtimeId,
              defaults: repository.source.defaults,
            },
          ]
          return {
            key: repository.key,
            name: repository.kind === 'scratch' ? 'No Project' : repository.name,
            organization: repository.kind === 'scratch' ? undefined : repository.organization,
            entries,
            ...projectOrganization(entries),
          }
        })
    if (preferences.projectOrder === 'name') {
      groups.sort((a, b) => pinnedFirst(a, b) || a.name.localeCompare(b.name))
    } else {
      const activityByGroup = new Map(
        groups.map((group) => [
          group,
          Math.max(
            0,
            ...group.entries.map((entry) =>
              projectActivity(
                entry.repository.source.tasks,
                entry.repository.id,
                preferences.projectOrder,
              ),
            ),
          ),
        ]),
      )
      groups.sort(
        (a, b) =>
          pinnedFirst(a, b) ||
          (activityByGroup.get(b) ?? 0) - (activityByGroup.get(a) ?? 0) ||
          a.name.localeCompare(b.name),
      )
    }
    return groups
  }, [menuOpen, allDevices, projects, preferences.projectGrouping, preferences.projectOrder])
  const projectName = project?.kind === 'scratch' ? 'No Project' : project?.name
  const trimmedQuery = query.trim().toLowerCase()
  const visibleGroups = useMemo(
    () =>
      !menuOpen
        ? []
        : !trimmedQuery
          ? projectGroups
          : projectGroups.filter((group) =>
              group.entries.some(({ repository: repo }) =>
                `${group.name} ${group.organization ?? ''} ${repo.name} ${repo.gitIdentity ?? ''} ${repo.source.name} ${repo.path}`
                  .toLowerCase()
                  .includes(trimmedQuery),
              ),
            ),
    [menuOpen, projectGroups, trimmedQuery],
  )
  const archivedGroups = useMemo(
    () => visibleGroups.filter((group) => group.archived),
    [visibleGroups],
  )
  const managed =
    managing?.runtimeId === activeRuntimeId
      ? activeRepositories.find((r) => r.id === managing.id)
      : undefined
  const open = async (runtimeId: string | null, repositoryId?: string) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (runtimeId && runtimeId !== activeRuntimeId) await switchRuntime(runtimeId)
      if (repositoryId)
        setManaging({
          runtimeId,
          id: repositoryId,
        })
      else
        setAdding({
          runtimeId,
        })
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }
  const itemClass =
    'flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-xs outline-none data-[highlighted]:bg-accent data-[checked]:bg-accent data-[checked]:font-medium'
  const projectRow = (group: (typeof projectGroups)[number]) => {
    const repo = group.entries[0].repository
    const key =
      allDevices && preferences.projectGrouping && repo.kind === 'scratch'
        ? 'scratch'
        : allDevices && preferences.projectGrouping && repo.gitIdentity
          ? `git:${repo.gitIdentity}`
          : repo.key
    const selected =
      key === value || group.entries.some(({ repository }) => repository.key === value)
    const machines = new Set(group.entries.map(({ runtimeId }) => runtimeId)).size
    return (
      <div
        key={group.key}
        className={`flex items-center rounded-[var(--radius-sm)] transition-colors hover:bg-accent/40 ${selected ? 'bg-accent/60' : ''}`}
      >
        <button
          type="button"
          aria-pressed={selected}
          className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-[var(--radius-sm)] px-2 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
          title={repo.gitIdentity ?? repo.path}
          onClick={() => {
            onChange(key)
            setMenuOpen(false)
          }}
        >
          {repo.kind === 'scratch' ? (
            <MessageCircleDashed className="size-3.5 text-muted-foreground" />
          ) : (
            <ProjectIcon repository={repo} className="size-4.5 rounded-sm" />
          )}
          <span className="truncate">{group.name}</span>
          {group.pinned && (
            <Pin className="size-3 shrink-0 text-muted-foreground" aria-label="Pinned" />
          )}
        </button>
        <span
          title={group.entries
            .map(
              ({ repository }) =>
                `${repository.source.name}${repository.source.online ? '' : ' · Offline'}`,
            )
            .join(', ')}
          aria-label={`${machines} ${machines === 1 ? 'computer' : 'computers'}`}
          className="px-1 text-muted-foreground"
        >
          {machines > 1 ? <Server className="size-3.5" /> : <Monitor className="size-3.5" />}
        </span>
        {group.entries.length === 1 ? (
          <Button
            variant="ghost"
            className="size-8 shrink-0 px-0 text-muted-foreground"
            aria-label={`Settings for ${group.name}`}
            title={`Settings for ${group.name}`}
            disabled={busy || !repo.source.online || repo.kind === 'scratch'}
            onClick={() => {
              setMenuOpen(false)
              void open(repo.source.runtimeId, repo.id)
            }}
          >
            <Settings2 className="size-3.5" />
          </Button>
        ) : (
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <Button
                variant="ghost"
                className="size-8 shrink-0 px-0 text-muted-foreground"
                aria-label={`Settings for ${group.name}`}
                title={`Settings for ${group.name}`}
                disabled={busy || repo.kind === 'scratch'}
              >
                <Settings2 className="size-3.5" />
              </Button>
            </DropdownMenu.Trigger>
            {group.entries.length > 1 && (
              <DropdownMenu.Content className="studio-menu-surface z-50 max-h-[var(--available-height)] max-w-80 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1">
                <DropdownMenu.Label className="px-2 py-1 text-xs text-muted-foreground">
                  Project settings on…
                </DropdownMenu.Label>
                {group.entries.map(({ repository: item }) => (
                  <DropdownMenu.Item
                    key={item.key}
                    className={`${itemClass} data-[disabled]:opacity-50`}
                    disabled={!item.source.online}
                    onSelect={() => {
                      setMenuOpen(false)
                      void open(item.source.runtimeId, item.id)
                    }}
                  >
                    <span className="min-w-0">
                      <span className="block">
                        {item.source.name}
                        {item.source.online ? '' : ' · Offline'}
                      </span>
                      <span className="block truncate text-micro text-muted-foreground">
                        {item.path}
                      </span>
                    </span>
                  </DropdownMenu.Item>
                ))}
              </DropdownMenu.Content>
            )}
          </DropdownMenu.Root>
        )}
      </div>
    )
  }
  return (
    <ProjectFolderDrop onAdded={onChange}>
      <Popover.Root
        open={menuOpen}
        onOpenChange={(open) => {
          setMenuOpen(open)
          if (!open) setQuery('')
        }}
      >
        <Popover.Trigger asChild>
          <Button
            variant="ghost"
            className={
              compact ? 'size-7 shrink-0 px-0' : 'h-7 w-full justify-start gap-2 px-2 text-micro'
            }
            title={projectName ?? uiText('Projects')}
            aria-label={triggerLabel}
            disabled={busy || disabled}
          >
            {project?.kind === 'scratch' ? (
              <MessageCircleDashed className="size-3.5 shrink-0" />
            ) : project ? (
              <ProjectIcon repository={project} className="size-4" />
            ) : (
              <FolderGit2 className="size-3.5 shrink-0" />
            )}
            {!compact && (
              <>
                <span className="min-w-0 flex-1 truncate">{projectName ?? 'All projects'}</span>
                <ChevronDown className="size-3" />
              </>
            )}
          </Button>
        </Popover.Trigger>
        <Popover.Content
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="studio-menu-surface z-50 flex max-h-[min(28rem,var(--available-height))] w-80 max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1.5"
        >
          <div className="flex shrink-0 items-center gap-2 border-b px-2 pb-2 pt-1">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <Input
              aria-label="Search projects"
              placeholder="Search projects…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="h-8 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
            />
          </div>
          <div
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1"
            aria-label="Project filters"
          >
            <Button
              variant="ghost"
              aria-pressed={!value}
              className="h-8 w-full justify-start gap-2 px-2 text-xs font-normal"
              onClick={() => {
                onChange('')
                setMenuOpen(false)
              }}
            >
              <FolderGit2 className="size-3.5 text-muted-foreground" />
              All projects
              {!value && <Check className="ml-auto size-3.5 text-muted-foreground" />}
            </Button>
            {projectOrganizationSections(visibleGroups.filter((group) => !group.archived)).map(
              ({ name, projects }) => (
                <div key={name ?? ''}>
                  {name && (
                    <h3 className="px-2 pb-0.5 pt-2 text-xs font-medium text-ink-tertiary">
                      {name}
                    </h3>
                  )}
                  {projects.map(projectRow)}
                </div>
              ),
            )}
            {archivedGroups.length > 0 && (
              <Button
                variant="ghost"
                aria-expanded={showArchived || !!query.trim()}
                className="h-8 w-full justify-start gap-2 px-2 text-xs font-normal text-muted-foreground"
                onClick={() => setShowArchived(!showArchived)}
              >
                <Archive className="size-3.5" />
                Archived ({archivedGroups.length})
                <ChevronDown
                  className={`ml-auto size-3 transition-transform ${showArchived || query.trim() ? 'rotate-180' : ''}`}
                />
              </Button>
            )}
            {(showArchived || !!query.trim()) && archivedGroups.map(projectRow)}
            {!visibleGroups.length && (
              <p className="px-2 py-4 text-xs text-muted-foreground">No matching projects.</p>
            )}
          </div>
          <div className="border-t pt-1">
            {sources.length === 1 ? (
              <Button
                variant="ghost"
                className="h-9 w-full justify-start gap-2 px-2 text-xs font-normal"
                disabled={busy || !sources[0].online}
                onClick={() => {
                  setMenuOpen(false)
                  void open(sources[0].runtimeId)
                }}
              >
                <Plus className="size-3.5" />
                Add project
              </Button>
            ) : (
              <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild>
                  <Button
                    variant="ghost"
                    className="h-9 w-full justify-start gap-2 px-2 text-xs font-normal"
                  >
                    <Plus className="size-3.5" />
                    Add project
                  </Button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Content className="studio-menu-surface z-50 max-h-[var(--available-height)] overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1">
                  {sources.map((source) => (
                    <DropdownMenu.Item
                      key={source.runtimeId ?? 'local'}
                      className={`${itemClass} data-[disabled]:opacity-50`}
                      disabled={!source.online}
                      onSelect={() => {
                        setMenuOpen(false)
                        void open(source.runtimeId)
                      }}
                    >
                      {source.name}
                    </DropdownMenu.Item>
                  ))}
                </DropdownMenu.Content>
              </DropdownMenu.Root>
            )}
            {activeRuntimeId && organizationSettingsSupported && (
              <Button
                variant="ghost"
                className="h-9 w-full justify-start gap-2 px-2 text-xs font-normal"
                disabled={busy || !connected}
                onClick={() => {
                  setMenuOpen(false)
                  setOrganizationRuntime(activeRuntimeId)
                }}
              >
                <Plus className="size-3.5" />
                {uiText('New organization')}
              </Button>
            )}
          </div>
        </Popover.Content>
      </Popover.Root>
      {organizationRuntime && organizationRuntime === activeRuntimeId && (
        <CreateOrganizationDialog onClose={() => setOrganizationRuntime(null)} />
      )}
      {error && (
        <p role="alert" className="px-2 py-1 text-xs text-destructive">
          {error}
        </p>
      )}
      {adding?.runtimeId === activeRuntimeId && adding && (
        <RepositoryDialog key={activeRuntimeId} projectLabels onClose={() => setAdding(null)} />
      )}
      <Dialog
        open={!!managed}
        onOpenChange={(open) => {
          if (!open) setManaging(null)
        }}
      >
        <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
          <DialogHeader className="shrink-0">
            <DialogTitle>{managed?.name}</DialogTitle>
            <DialogDescription className="break-all">{managed?.path}</DialogDescription>
          </DialogHeader>
          {managed && (
            <div className="min-h-0 flex-1 overflow-y-auto pr-1">
              <ProjectSettings
                repository={managed}
                onNavigate={() => setManaging(null)}
                onDeleted={(refreshError) => {
                  if (refreshError)
                    setError(
                      `Project deleted, but the project list could not refresh: ${refreshError}`,
                    )
                  const next =
                    activeRepositories.find((entry) => entry.kind === 'scratch') ??
                    activeRepositories.find((entry) => entry.id !== managed.id)
                  onChange(next?.id ?? '')
                  setManaging(null)
                }}
              />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </ProjectFolderDrop>
  )
}

const EMPTY_REPOS: WorkspaceContextValue['workspace']['repositories'] = []
const EMPTY_TASKS: WorkspaceContextValue['workspace']['tasks'] = []
type ProjectsMenuSlice = {
  activeRuntimeId: string | null
  connected: boolean
  switchRuntime: WorkspaceContextValue['switchRuntime']
  organizationSettingsSupported: boolean
  activeRepositories: WorkspaceContextValue['workspace']['repositories']
  sources: {
    runtimeId: string | null
    name: string
    repositories: WorkspaceContextValue['workspace']['repositories']
    tasks: WorkspaceContextValue['workspace']['tasks']
    defaults: NonNullable<WorkspaceContextValue['snapshot']>['defaults'] | undefined
    online: boolean
  }[]
}
function sameProjectsMenuSlice(a: ProjectsMenuSlice, b: ProjectsMenuSlice) {
  return (
    a.activeRuntimeId === b.activeRuntimeId &&
    a.connected === b.connected &&
    a.switchRuntime === b.switchRuntime &&
    a.organizationSettingsSupported === b.organizationSettingsSupported &&
    a.activeRepositories === b.activeRepositories &&
    a.sources.length === b.sources.length &&
    a.sources.every((entry, index) => {
      const other = b.sources[index]
      return (
        other !== undefined &&
        entry.runtimeId === other.runtimeId &&
        entry.name === other.name &&
        entry.repositories === other.repositories &&
        entry.tasks === other.tasks &&
        entry.defaults === other.defaults &&
        entry.online === other.online
      )
    })
  )
}
const selectProjectSettingsRuntime = (store: WorkspaceContextValue) => ({
  activeRuntimeId: store.activeRuntimeId,
  connection: store.connection,
})

/** The same project controls are available from the project picker and a thread. */
export function ProjectSettings({
  repository,
  onDeleted,
  allowDelete = true,
  onNavigate,
}: {
  repository: import('@dovo/protocol').Repository
  onDeleted?: (refreshError?: string) => void
  allowDelete?: boolean
  onNavigate?: () => void
}) {
  const { activeRuntimeId, connection } = useSelectedWorkspace(selectProjectSettingsRuntime)
  return (
    <>
      <ProjectIconSettings repository={repository} />
      {repository.kind !== 'scratch' && <ProjectOrganizationSettings repository={repository} />}
      <ProjectTransferSettings
        key={`transfer-${activeRuntimeId}:${repository.id}`}
        repository={repository}
      />
      <TaskDefaultSettings
        key={`defaults-${activeRuntimeId}:${repository.id}`}
        repository={repository}
      />
      {repository.kind !== 'scratch' && (
        <CreateGithub
          key={`github-create-${activeRuntimeId}:${repository.id}`}
          path={repository.path}
          defaultName={repository.name}
        />
      )}
      {!repository.kind && (
        <RepositoryCheckouts key={`${activeRuntimeId}:${repository.id}`} repo={repository} />
      )}
      {!repository.kind && (
        <ProjectForgeBinding
          key={`forge-${connection?.address}-${repository.id}`}
          repo={repository}
        />
      )}
      {repository.kind !== 'scratch' && (
        <ImportCodexSession
          key={`import-${activeRuntimeId}:${repository.id}`}
          repositoryId={repository.id}
          onNavigate={onNavigate}
        />
      )}
      {repository.kind !== 'scratch' && (
        <ImportPiSession
          key={`pi-import-${activeRuntimeId}:${repository.id}`}
          repositoryId={repository.id}
          onNavigate={onNavigate}
        />
      )}
      {allowDelete && <ProjectDeletion repository={repository} onDeleted={onDeleted} />}
    </>
  )
}
