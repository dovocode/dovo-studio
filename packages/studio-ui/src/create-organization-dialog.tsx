import {
  organizationChangeResultSchema,
  organizationKey,
  projectDisplayName,
  projectOrganizationAssignment,
  projectOrganizationId,
  studioOrganizations,
} from '@dovo/protocol'
import { useWorkspace } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { Button } from './components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './components/ui/dialog'
import { Input } from './components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './components/ui/select'
import { FormField } from './components/form-field'

export function CreateOrganizationDialog({
  onClose,
  repositoryId,
}: {
  onClose: () => void
  repositoryId?: string
}) {
  const uiText = useInterfaceText()
  const { workspace, snapshot, request, connected, activeRuntimeId, runtimes, refreshRuntime } =
    useWorkspace()
  const [name, setName] = useState('')
  const [projectId, setProjectId] = useState(repositoryId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const projects = workspace.repositories.filter(
    (repo) =>
      repo.kind !== 'scratch' && !repo.archived && !projectOrganizationId(repo, snapshot?.defaults),
  )
  const project = projects.find(
    (repo) => repo.id === (projectId ?? (projects.length === 1 ? projects[0]?.id : undefined)),
  )
  const duplicate =
    !!name.trim() &&
    [...studioOrganizations(snapshot?.defaults, workspace.repositories).values()].some(
      (entry) => organizationKey(entry.name) === organizationKey(name),
    )
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
        <DialogTitle className="shrink-0">{uiText('New organization')}</DialogTitle>
        <DialogDescription className="shrink-0">
          {uiText('Group projects that share skills, MCP servers, and AGENTS.md instructions.')}
        </DialogDescription>
        {projects.length ? (
          <form
            className="flex min-h-0 flex-1 flex-col gap-3"
            onSubmit={async (event) => {
              event.preventDefault()
              if (!connected || !project || !name.trim() || busy || duplicate) return
              setBusy(true)
              setError('')
              try {
                await request(
                  '/api/agents/settings/organization',
                  projectOrganizationAssignment(
                    project,
                    name,
                    [],
                    snapshot?.sharedOrganizationsSupported,
                  ),
                  organizationChangeResultSchema,
                )
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : String(cause))
                setBusy(false)
                return
              }
              const owner = runtimes.find(({ profile }) => profile.id === activeRuntimeId)
              if (owner) await refreshRuntime(owner.profile).catch(() => {})
              onClose()
            }}
          >
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1">
              {snapshot && !snapshot.sharedOrganizationsSupported && (
                <p className="text-sm text-muted-foreground">{uiText('Saved on this computer.')}</p>
              )}
              <FormField label={uiText('Organization name')}>
                <Input
                  value={name}
                  maxLength={80}
                  required
                  disabled={busy}
                  onChange={(event) => setName(event.target.value)}
                />
              </FormField>
              <FormField label={uiText('First project')}>
                <Select
                  value={project?.id ?? ''}
                  disabled={busy}
                  onValueChange={(value) => setProjectId(value)}
                >
                  <SelectTrigger aria-label={uiText('First project')}>
                    <SelectValue placeholder={uiText('Choose a project')} />
                  </SelectTrigger>
                  <SelectContent>
                    {projects.map((repo) => (
                      <SelectItem key={repo.id} value={repo.id}>
                        {projectDisplayName(repo)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
              {duplicate && (
                <p role="alert" className="text-xs text-destructive">
                  {uiText('An organization already uses this name.')}
                </p>
              )}
              {error && (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              )}
            </div>
            <div className="flex shrink-0 justify-end">
              <Button
                type="submit"
                disabled={!connected || !project || !name.trim() || duplicate || busy}
              >
                {uiText('Create and link organization')}
              </Button>
            </div>
          </form>
        ) : (
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain pr-1">
            {snapshot && !snapshot.sharedOrganizationsSupported && (
              <p className="text-sm text-muted-foreground">{uiText('Saved on this computer.')}</p>
            )}
            <p className="text-sm text-muted-foreground">
              {uiText('Add an ungrouped project or folder on this computer first.')}
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
