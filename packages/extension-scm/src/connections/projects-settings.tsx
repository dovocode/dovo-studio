import { runtimeComputerName, runtimeReachability, type RepositoryOpenTarget } from '@dovo/protocol'
import { useStudioHost, type Repository } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Button,
  ChoicePicker,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  HostSettingsPage,
  Input,
  ProjectIcon,
  SettingsGroup,
} from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { ArrowDownToLine, Check, Copy, FolderOpen, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useSelectedWorkspace } from '../workspace-selector'
import { ProjectDeletion } from './project-deletion'
import { projectUsage, projectUsageLabel } from './project-usage'
import { ProjectSettings } from './projects-menu'
import { RepositoryDialog } from './repository-dialog'
import { sortProjectsByMode, type ProjectSortMode } from '../work/work-refinements'

export default function ProjectsSettingsPage({ entityId }: { entityId?: string }) {
  const uiText = useInterfaceText()
  return (
    <HostSettingsPage
      initialRuntimeId={entityId}
      title={uiText('Projects')}
      description={uiText(
        'Projects on the selected computer. When you delete a project, its files stay on disk.',
      )}
    >
      <ProjectList />
    </HostSettingsPage>
  )
}

function ProjectList() {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const {
    repositories,
    tasks,
    connected,
    syncError,
    hasSnapshot,
    migration,
    computer,
    activeRuntimeId,
    platform,
  } = useSelectedWorkspace((store) => ({
    repositories: store.workspace.repositories,
    tasks: store.workspace.tasks,
    connected: store.connected,
    syncError: store.syncError,
    hasSnapshot: !!store.snapshot,
    migration: store.snapshot?.workspaceMigrationSupported === true,
    activeRuntimeId: store.activeRuntimeId,
    platform: store.snapshot?.buildEnvironment?.platform,
    computer: runtimeComputerName({
      profile: store.runtimes.find((entry) => entry.profile.id === store.activeRuntimeId)?.profile,
      snapshot: store.snapshot,
    }),
  }))
  const [query, setQuery] = useState('')
  const [sortMode, setSortMode] = useState<ProjectSortMode>('name')
  const [copiedId, setCopiedId] = useState('')
  const [adding, setAdding] = useState<'project' | 'import' | null>(null)
  const [managingId, setManagingId] = useState('')
  const [notice, setNotice] = useState('')
  const baseProjects = useMemo(
    () => repositories.filter((repository) => !repository.kind),
    [repositories],
  )
  const usageById = useMemo(() => {
    const map = new Map<string, ReturnType<typeof projectUsage>>()
    for (const project of baseProjects) {
      map.set(project.id, projectUsage(project.id, tasks))
    }
    return map
  }, [baseProjects, tasks])
  const projects = useMemo(
    () => sortProjectsByMode(baseProjects, usageById, sortMode),
    [baseProjects, usageById, sortMode],
  )
  const search = query.trim().toLowerCase()
  const visible = projects.filter((project) =>
    `${project.name} ${project.path}`.toLowerCase().includes(search),
  )
  const openProjectFolder = async (project: Repository) => {
    if (!host.repositoryOpener) return
    const target: RepositoryOpenTarget =
      platform === 'windows' ? 'explorer' : platform === 'linux' ? 'file-manager' : 'finder'
    try {
      await host.repositoryOpener.open({
        path: project.path,
        runtimeId: activeRuntimeId ?? 'local',
        kind: 'folder',
        target,
      })
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : String(cause))
    }
  }
  const managing = projects.find((project) => project.id === managingId)
  const deleted = (project: Repository) => (refreshError?: string) => {
    setManagingId('')
    setNotice(
      refreshError
        ? uiText('{value0} was deleted, but the list could not refresh: {value1}', {
            value0: project.name,
            value1: refreshError,
          })
        : uiText('{value0} was deleted from Dovo. Its files are still on disk.', {
            value0: project.name,
          }),
    )
  }
  return (
    <SettingsGroup
      title={uiText('Projects on {value0}', { value0: computer })}
      description={uiText('Each project is a folder that threads can work in.')}
    >
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <Input
          className="h-8 min-w-44 flex-1"
          aria-label={uiText('Search projects')}
          placeholder={uiText('Search projects…')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <ChoicePicker
          aria-label="Sort projects"
          className="h-8 w-auto text-xs"
          value={sortMode}
          onValueChange={(value) => {
            if (value === 'name' || value === 'active') setSortMode(value)
          }}
        >
          <option value="name">Sort: Name</option>
          <option value="active">Sort: Most active</option>
        </ChoicePicker>
        <div className="ml-auto flex flex-wrap gap-2">
          {migration && (
            <Button
              size="sm"
              variant="outline"
              disabled={!connected}
              onClick={() => setAdding('import')}
            >
              <ArrowDownToLine className="size-4" />
              {uiText('Import from Orca / Conductor')}
            </Button>
          )}
          <Button size="sm" disabled={!connected} onClick={() => setAdding('project')}>
            <Plus className="size-4" />
            {uiText('Add project')}
          </Button>
        </div>
      </div>
      {notice && (
        <p role="status" className="px-4 py-3 text-xs text-ink-secondary">
          {notice}
        </p>
      )}
      {!visible.length && (
        <p role="status" className="px-4 py-3 text-xs text-ink-secondary">
          {projects.length
            ? uiText('No matching projects.')
            : connected && hasSnapshot
              ? uiText('No projects on this computer yet.')
              : runtimeReachability({ connected, error: syncError }) === 'offline'
                ? uiText('Reconnect this computer to see its projects.')
                : uiText('Connecting…')}
        </p>
      )}
      {visible.map((project) => (
        <article
          key={project.id}
          aria-label={project.name}
          className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3"
        >
          <ProjectIcon
            repository={project}
            className="size-6 shrink-0 rounded-[var(--radius-sm)]"
          />
          <div className="min-w-0 flex-1 basis-48">
            <p className="truncate text-sm font-medium">{project.name}</p>
            <p className="truncate text-xs text-ink-tertiary" title={project.path}>
              {project.path}
            </p>
            <p className="text-xs text-ink-secondary">
              {projectUsageLabel(usageById.get(project.id) ?? projectUsage(project.id, tasks))}
            </p>
          </div>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-8"
              title="Copy path"
              aria-label={`Copy path for ${project.name}`}
              onClick={() => {
                void copyTextToClipboard(project.path)
                  .then(() => {
                    setCopiedId(project.id)
                    setTimeout(
                      () => setCopiedId((current) => (current === project.id ? '' : current)),
                      1500,
                    )
                  })
                  .catch(() => {})
              }}
            >
              {copiedId === project.id ? (
                <Check aria-hidden="true" className="size-3.5 text-status-success" />
              ) : (
                <Copy aria-hidden="true" className="size-3.5" />
              )}
            </Button>
            {host.repositoryOpener && (
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-8"
                title={uiText('Open folder')}
                aria-label={`Open folder for ${project.name}`}
                onClick={() => void openProjectFolder(project)}
              >
                <FolderOpen aria-hidden="true" className="size-3.5" />
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={!connected}
              aria-label={uiText('Settings for {value0}', { value0: project.name })}
              onClick={() => setManagingId(project.id)}
            >
              {uiText('Settings')}
            </Button>
            <ProjectDeletion compact repository={project} onDeleted={deleted(project)} />
          </div>
        </article>
      ))}
      {adding && (
        <RepositoryDialog
          projectLabels
          initialSource={adding === 'import' ? 'migrate' : undefined}
          onClose={() => setAdding(null)}
        />
      )}
      <Dialog
        open={!!managing}
        onOpenChange={(open) => {
          if (!open) setManagingId('')
        }}
      >
        <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
          <DialogHeader className="shrink-0">
            <DialogTitle>{managing?.name}</DialogTitle>
            <DialogDescription className="break-all">{managing?.path}</DialogDescription>
          </DialogHeader>
          {managing && (
            <div className="min-h-0 flex-1 overflow-y-auto pr-1">
              <ProjectSettings
                repository={managing}
                onNavigate={() => setManagingId('')}
                onDeleted={deleted(managing)}
              />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </SettingsGroup>
  )
}
