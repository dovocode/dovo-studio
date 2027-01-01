import {
  scopedSettingsResultSchema,
  settingsScopeLabels,
  stripMachineOwnedMcpServerFields,
  type Repository,
} from '@dovo/protocol'
import type { McpServer, WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { resourceError } from './error'
import { McpEditor } from './mcp-editor'
import { McpServerProbePanel } from './mcp-probe'
import { ResourceRow, ResourceSection } from './resource-rows'
import {
  inheritedProjectServers,
  projectMcpServers,
  projectOverrideScope,
  scopedResourcesSave,
  withProjectServer,
  type ProjectScope,
} from './scoped-resources'

type Editing = {
  repository: Repository
  scope: ProjectScope
  server?: McpServer
  previousName?: string
}
const newServer = 'new'

/** Project layers beside the shared one, so an override is visible without changing the page scope. */
export function ProjectMcpServers({ pageScope }: { pageScope: 'global' | 'environment' }) {
  const uiText = useInterfaceText()
  const { workspace, snapshot, request, connected, refreshRuntime, runtimes, activeRuntimeId } =
    useSelectedWorkspace((store: WorkspaceContextValue) => ({
      workspace: store.workspace,
      snapshot: store.snapshot,
      request: store.request,
      connected: store.connected,
      refreshRuntime: store.refreshRuntime,
      runtimes: store.runtimes,
      activeRuntimeId: store.activeRuntimeId,
    }))
  const [choosing, setChoosing] = useState(false)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const defaults = snapshot?.defaults
  const projects = workspace.repositories.filter((repository) => repository.kind !== 'scratch')
  const rows = projectMcpServers(defaults, projects)
  const disabled = !connected || busy
  if (!projects.length) return null

  const save = async (
    { repository, scope, previousName }: Omit<Editing, 'server'>,
    server: McpServer | null,
  ) => {
    setBusy(true)
    setError('')
    try {
      await request(
        '/api/agents/settings/save',
        scopedResourcesSave({
          defaults,
          scope,
          repository,
          resources: withProjectServer(defaults, repository, scope, server, previousName),
        }),
        scopedSettingsResultSchema,
      )
      const owner = runtimes.find((entry) => entry.profile.id === activeRuntimeId)
      if (owner)
        await refreshRuntime(owner.profile).catch((cause: unknown) =>
          setError(
            uiText('Saved, but could not refresh these settings. {value0}', {
              value0: resourceError(cause),
            }),
          ),
        )
    } catch (cause) {
      setError(resourceError(cause))
      throw cause
    } finally {
      setBusy(false)
    }
  }
  const act = (target: Omit<Editing, 'server'>, server: McpServer | null) => {
    void save(target, server).catch(() => {
      /* The error is displayed above the rows. */
    })
  }

  return (
    <>
      <ResourceSection
        title={uiText('Project MCP servers')}
        description={uiText(
          'Servers that one project adds or changes. Every other project keeps the settings above.',
        )}
        actions={
          <Button
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => {
              setError('')
              setChoosing(true)
            }}
          >
            <Plus className="size-3" />
            {uiText('Override for a project…')}
          </Button>
        }
        empty={rows.length ? undefined : uiText('No project changes these servers.')}
      >
        {error && (
          <p role="alert" className="border-t border-border/50 px-5 py-3 text-xs text-destructive">
            {error}
          </p>
        )}
        {rows.map(({ key, repository, scope, server, overrides }) => {
          const target = { repository, scope, previousName: server.name }
          return (
            <ResourceRow
              key={key}
              kind="MCP"
              name={server.name}
              label={`${server.name} · ${repository.name}`}
              meta={repository.name}
              detail={server.transport === 'stdio' ? server.command : server.url}
              enabled={server.enabled}
              source={scope}
              overrides={overrides}
              disabled={disabled}
              extraContent={<McpServerProbePanel server={server} disabled={disabled} />}
              onToggle={(enabled) => act(target, { ...server, enabled })}
              onEdit={() => setEditing({ ...target, server })}
              onRemove={() => act(target, null)}
            />
          )
        })}
      </ResourceSection>
      {choosing && (
        <ProjectServerPicker
          projects={projects}
          pageScope={pageScope}
          onClose={() => setChoosing(false)}
          onChoose={(choice) => {
            setChoosing(false)
            setEditing(choice)
          }}
        />
      )}
      {editing && (
        <McpEditor
          initial={editing.server}
          scope={`${settingsScopeLabels[editing.scope]} · ${editing.repository.name}`}
          shared={editing.scope === 'project'}
          onClose={() => setEditing(null)}
          onSave={async (server) => {
            await save(editing, server)
            setEditing(null)
          }}
        />
      )}
    </>
  )
}

function ProjectServerPicker({
  projects,
  pageScope,
  onChoose,
  onClose,
}: {
  projects: readonly Repository[]
  pageScope: 'global' | 'environment'
  onChoose: (choice: Editing) => void
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const snapshot = useSelectedWorkspace((store: WorkspaceContextValue) => store.snapshot)
  const [projectId, setProjectId] = useState(projects[0]?.id ?? '')
  const [serverName, setServerName] = useState('')
  const repository = projects.find((project) => project.id === projectId)
  if (!repository) return null
  const scope = projectOverrideScope(repository, pageScope)
  const own = new Set(
    projectMcpServers(snapshot?.defaults, [repository])
      .filter((row) => row.scope === scope)
      .map((row) => row.server.name),
  )
  const servers = inheritedProjectServers(snapshot?.defaults, repository, scope).filter(
    (server) => !own.has(server.name),
  )
  const selected =
    serverName === newServer
      ? undefined
      : (servers.find((server) => server.name === serverName) ?? servers[0])
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle>{uiText('Override an MCP server for a project')}</DialogTitle>
          <DialogDescription>
            {scope === 'project'
              ? uiText('The change follows this project to every paired computer.')
              : uiText('The change applies to this project on this computer only.')}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex min-h-0 flex-1 flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            onChoose({
              repository,
              scope,
              server:
                selected && scope === 'project'
                  ? stripMachineOwnedMcpServerFields(selected)
                  : selected,
              previousName: selected?.name,
            })
          }}
        >
          <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto overscroll-contain pr-1">
            <FormField label={uiText('Project')}>
              <Select
                value={projectId}
                onValueChange={(next) => {
                  setProjectId(next)
                  setServerName('')
                }}
              >
                <SelectTrigger aria-label={uiText('Project')} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {projects.map((project) => (
                    <SelectItem key={project.id} value={project.id}>
                      {project.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label={uiText('MCP server')}>
              <Select value={selected?.name ?? newServer} onValueChange={setServerName}>
                <SelectTrigger aria-label={uiText('MCP server')} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {servers.map((server) => (
                    <SelectItem key={server.name} value={server.name}>
                      {server.name}
                    </SelectItem>
                  ))}
                  <SelectItem value={newServer}>{uiText('New server for this project')}</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
          </div>
          <DialogFooter className="shrink-0">
            <Button type="button" variant="ghost" onClick={onClose}>
              {uiText('Cancel')}
            </Button>
            <Button type="submit">{uiText('Continue')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
