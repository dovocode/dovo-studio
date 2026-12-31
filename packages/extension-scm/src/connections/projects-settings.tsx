import { runtimeComputerName } from '@dovo/protocol'
import type { Repository } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Button,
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
import { ArrowDownToLine, Plus } from 'lucide-react'
import { useState } from 'react'
import { useSelectedWorkspace } from '../workspace-selector'
import { ProjectDeletion } from './project-deletion'
import { projectUsage, projectUsageLabel } from './project-usage'
import { ProjectSettings } from './projects-menu'
import { RepositoryDialog } from './repository-dialog'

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
  const { repositories, tasks, connected, migration, computer } = useSelectedWorkspace((store) => ({
    repositories: store.workspace.repositories,
    tasks: store.workspace.tasks,
    connected: store.connected,
    migration: store.snapshot?.workspaceMigrationSupported === true,
    computer: runtimeComputerName({
      profile: store.runtimes.find((entry) => entry.profile.id === store.activeRuntimeId)?.profile,
      snapshot: store.snapshot,
    }),
  }))
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState<'project' | 'import' | null>(null)
  const [managingId, setManagingId] = useState('')
  const [notice, setNotice] = useState('')
  const projects = repositories
    .filter((repository) => !repository.kind)
    .sort((a, b) => a.name.localeCompare(b.name))
  const search = query.trim().toLowerCase()
  const visible = projects.filter((project) =>
    `${project.name} ${project.path}`.toLowerCase().includes(search),
  )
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
        {projects.length > 8 && (
          <Input
            className="h-8 min-w-48 flex-1"
            aria-label={uiText('Search projects')}
            placeholder={uiText('Search projects…')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        )}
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
        <p className="px-4 py-3 text-xs text-ink-secondary">
          {uiText(projects.length ? 'No matching projects.' : 'No projects on this computer yet.')}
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
              {projectUsageLabel(projectUsage(project.id, tasks))}
            </p>
          </div>
          <div className="flex gap-1">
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
