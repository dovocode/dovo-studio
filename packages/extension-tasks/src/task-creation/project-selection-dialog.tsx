import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { RuntimeIcon } from '@dovo/studio-ui/runtime-icon'
import { useAppPreferences, projectActivity, useWorkspace } from '@dovo/studio-core'
import { pinnedFirst, projectMachineGroups, projectOrganizationSections } from '@dovo/protocol'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'

const LOCAL_MACHINE = '__local__'
import { ChevronRight, Folder } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { taskCollectionKey, type TaskSource } from '../list/task-collection'

type ProjectSelectionDialogProps = {
  noProject: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  sources: TaskSource[]
  busy: boolean
  error: string
  projectQuery: string
  onProjectQueryChange: (query: string) => void
  suggestedProject: string
  onSelect: (projectKey: string) => void
}

export function ProjectSelectionDialog({
  open,
  noProject,
  onOpenChange,
  sources,
  busy,
  error,
  projectQuery,
  onProjectQueryChange,
  suggestedProject,
  onSelect,
}: ProjectSelectionDialogProps) {
  const uiText = useInterfaceText()

  const preferences = useAppPreferences()
  const { activeRuntimeId } = useWorkspace()
  const [machine, setMachine] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    if (!open) setMachine(undefined)
  }, [open])
  const selectedMachine =
    sources.length === 1 ? sources[0].runtimeId : machine === undefined ? activeRuntimeId : machine
  const machineSources = sources.filter((source) => source.runtimeId === selectedMachine)
  const projectGroups = useMemo(
    () =>
      open
        ? projectMachineGroups(
            machineSources.flatMap((source) =>
              source.workspace.repositories
                .filter((repository) =>
                  noProject ? repository.kind === 'scratch' : repository.kind !== 'scratch',
                )
                .map((repository) => ({
                  repository,
                  runtimeId: source.runtimeId,
                  source,
                  defaults: source.snapshot?.defaults,
                })),
            ),
            preferences.projectGrouping,
          )
            // Archived projects keep their threads but leave new-task choices.
            .filter((group) => !group.archived)
            .sort((a, b) => {
              const activity = (group: typeof a) =>
                Math.max(
                  0,
                  ...group.entries.map((entry) =>
                    projectActivity(
                      entry.source.workspace.tasks,
                      entry.repository.id,
                      preferences.projectOrder,
                    ),
                  ),
                )
              return (
                pinnedFirst(a, b) ||
                (preferences.projectOrder === 'name' ? 0 : activity(b) - activity(a)) ||
                a.name.localeCompare(b.name)
              )
            })
        : [],
    [
      sources,
      selectedMachine,
      open,
      noProject,
      preferences.projectGrouping,
      preferences.projectOrder,
    ],
  )
  const normalizedProjectQuery = projectQuery.trim().toLowerCase()
  const matchingProjects = projectGroups.flatMap((group) => {
    const matches = group.entries.filter(({ repository, source }) =>
      `${group.organization ?? ''} ${repository.gitIdentity ?? ''} ${repository.name} ${repository.path} ${source.name}`
        .toLowerCase()
        .includes(normalizedProjectQuery),
    )
    return matches.length ? [{ ...group, matches }] : []
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value) setMachine(undefined)
        onOpenChange(value)
      }}
    >
      <DialogContent className="flex max-w-md flex-col gap-2.5 overflow-hidden">
        <DialogTitle>{noProject ? 'New thread without a project' : 'New thread'}</DialogTitle>
        <DialogDescription>
          {noProject
            ? 'Choose the computer where this thread should run.'
            : 'Choose a project. Nothing runs until you send your first message.'}
        </DialogDescription>
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        {sources.length > 1 && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <RuntimeIcon icon={machineSources[0]?.snapshot?.runtimeIcon} className="size-4" />
            <Select
              value={selectedMachine ?? LOCAL_MACHINE}
              disabled={busy}
              onValueChange={(value) => setMachine(value === LOCAL_MACHINE ? null : value)}
            >
              <SelectTrigger aria-label="New thread computer" className="min-w-0 flex-1 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sources.map((source) => (
                  <SelectItem
                    key={source.runtimeId ?? 'local'}
                    value={source.runtimeId ?? LOCAL_MACHINE}
                    disabled={!source.online}
                  >
                    {source.name}
                    {source.online ? '' : ' · Offline'}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {!noProject && (
          <Input
            aria-label="Search folders"
            placeholder="Search folders…"
            value={projectQuery}
            onChange={(event) => onProjectQueryChange(event.target.value)}
          />
        )}
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
          {noProject &&
            machineSources.flatMap((source) =>
              source.workspace.repositories
                .filter((repository) => repository.kind === 'scratch')
                .map((repository) => (
                  <Button
                    key={source.runtimeId ?? 'local'}
                    variant="ghost"
                    disabled={busy || !source.online}
                    className="h-8 w-full justify-start gap-2 px-2 text-xs"
                    onClick={() => onSelect(taskCollectionKey(source.runtimeId, repository.id))}
                  >
                    <RuntimeIcon icon={source.snapshot?.runtimeIcon} className="size-4" />{' '}
                    {source.name}
                    {source.online ? '' : ' · Offline'}
                  </Button>
                )),
            )}
          {!noProject &&
            projectOrganizationSections(matchingProjects).map(({ name, projects }) => (
              <div className="divide-y divide-border-hairline" key={name ?? ''}>
                {name && (
                  <h3 className="px-2 py-1 text-micro font-medium text-muted-foreground">{name}</h3>
                )}
                {projects.map((group) => {
                  const { matches } = group
                  const preferred =
                    matches.find(
                      ({ source, repository }) =>
                        taskCollectionKey(source.runtimeId, repository.id) === suggestedProject &&
                        source.online &&
                        !repository.gitIdentityError,
                    ) ??
                    matches.find(
                      ({ source, repository }) => source.online && !repository.gitIdentityError,
                    )
                  const choice = preferred ?? matches[0]
                  if (choice) {
                    const { source, repository } = choice
                    const deviceCount = new Set(group.entries.map((entry) => entry.runtimeId)).size
                    const onlineCount = new Set(
                      group.entries
                        .filter((entry) => entry.source.online)
                        .map((entry) => entry.runtimeId),
                    ).size
                    return (
                      <Button
                        key={group.key}
                        variant="ghost"
                        disabled={busy || !source.online || !!repository.gitIdentityError}
                        className="h-auto w-full justify-start gap-2 rounded-none px-2 py-1.5 text-left"
                        onClick={() => onSelect(taskCollectionKey(source.runtimeId, repository.id))}
                      >
                        <Folder className="size-4 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs">{group.name}</span>
                          <span className="flex items-center gap-1 truncate text-micro font-normal text-muted-foreground">
                            <RuntimeIcon icon={source.snapshot?.runtimeIcon} className="size-3" />
                            {deviceCount > 1
                              ? `${deviceCount} devices · ${onlineCount} online${normalizedProjectQuery && matches.length === 1 ? ` · ${source.name}` : ''}`
                              : `${source.name}${repository.branch ? ` · ${repository.branch}` : ''}`}
                          </span>
                          {!!repository.gitIdentityError && (
                            <span className="block text-xs text-destructive">
                              {repository.gitIdentityError}
                            </span>
                          )}
                        </span>
                        {source.online ? (
                          <ChevronRight className="size-3.5" />
                        ) : (
                          <span className="text-xs">{uiText('Offline')}</span>
                        )}
                      </Button>
                    )
                  }
                  return null
                })}
              </div>
            ))}
          {!noProject && projectQuery && !matchingProjects.length && (
            <p className="px-3 py-4 text-sm text-muted-foreground">
              No matching projects or devices.
            </p>
          )}
          {!noProject &&
            !machineSources.some((source) =>
              source.workspace.repositories.some((repository) => repository.kind !== 'scratch'),
            ) && (
              <p className="py-4 text-sm text-muted-foreground">
                Add a project from the Projects menu to start a thread.
              </p>
            )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
