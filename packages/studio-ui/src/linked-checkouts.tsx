import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState, useRef, useLayoutEffect } from 'react'
import {
  randomUUID,
  worktreeChoicesSchema,
  type LinkedCheckout,
  type Repository,
} from '@dovo/protocol'
import { useWorkspaceSelector, type useWorkspace } from '@dovo/studio-core'
import { ChoicePicker } from './choice-picker'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import { FolderSymlink } from 'lucide-react'

const selectRepositories = (value: ReturnType<typeof useWorkspace>) => value.workspace.repositories
const selectRequest = (value: ReturnType<typeof useWorkspace>) => value.request

export function LinkedCheckoutEditor({
  value,
  onChange,
  disabled = false,
  showTitle = true,
  emptyDescription = 'Add another checkout as context for this thread.',
}: {
  value: readonly LinkedCheckout[]
  onChange: (links: LinkedCheckout[]) => void
  disabled?: boolean
  showTitle?: boolean
  emptyDescription?: string
}) {
  const uiText = useInterfaceText()

  const latest = useRef({ value, onChange })
  useLayoutEffect(() => {
    latest.current = { value, onChange }
  }, [value, onChange])
  const update = (id: string, next: LinkedCheckout) => {
    const current = latest.current
    current.onChange(current.value.map((item) => (item.id === id ? next : item)))
  }
  const repositories = useWorkspaceSelector(selectRepositories)
  const projects = repositories.filter((repo) => repo.kind !== 'scratch')
  return (
    <section className="min-w-0 space-y-3" aria-label={uiText('Linked projects')}>
      <div
        className={
          !showTitle && !value.length
            ? 'studio-panel-empty'
            : 'flex items-center justify-between gap-2'
        }
      >
        {!showTitle && !value.length && (
          <>
            <FolderSymlink className="studio-panel-empty-icon" aria-hidden="true" />
            <h3 className="text-sm font-medium">No linked projects</h3>
            <p className="text-xs text-muted-foreground">{emptyDescription}</p>
          </>
        )}
        {showTitle && <h3 className="text-sm font-medium">{uiText('Linked projects')}</h3>}
        <Button
          variant={value.length ? 'outline' : 'default'}
          size="sm"
          disabled={disabled || !projects.length || value.length >= 12}
          onClick={() =>
            onChange([
              ...value,
              {
                id: randomUUID(),
                repositoryId: projects[0].id,
                execution: projects[0].kind === 'folder' ? 'main' : 'worktree',
                access: 'read-only',
              },
            ])
          }
        >
          {uiText('Add checkout')}
        </Button>
      </div>
      {(showTitle || !!value.length) && (
        <p className="text-xs text-muted-foreground">
          Projects on this computer. New worktrees are created when the thread runs, with separate
          branches and checkpoints.
        </p>
      )}
      {value.map((link) => (
        <LinkedCheckoutFields
          key={link.id}
          link={link}
          projects={projects}
          disabled={disabled}
          onChange={(next) => update(link.id, next)}
          onRemove={() => onChange(value.filter((item) => item.id !== link.id))}
        />
      ))}
    </section>
  )
}

function LinkedCheckoutFields({
  link,
  projects,
  disabled,
  onChange,
  onRemove,
}: {
  link: LinkedCheckout
  projects: Repository[]
  disabled: boolean
  onChange: (link: LinkedCheckout) => void
  onRemove: () => void
}) {
  const uiText = useInterfaceText()

  const request = useWorkspaceSelector(selectRequest)
  const [worktrees, setWorktrees] = useState<Array<{ path: string; branch: string }>>([])
  const [error, setError] = useState('')
  const generation = useRef(0)
  const latest = useRef({ link, onChange })
  useLayoutEffect(() => {
    latest.current = { link, onChange }
  }, [link, onChange])
  useLayoutEffect(() => {
    generation.current++
    return () => {
      generation.current++
    }
  }, [request, link.repositoryId])
  const [busy, setBusy] = useState(false)
  const repo = projects.find((item) => item.id === link.repositoryId)
  const mode = link.existingWorktreePath ? 'existing' : link.execution
  const chooseMode = async (mode: string) => {
    onChange({
      ...link,
      execution: mode === 'main' ? 'main' : 'worktree',
      existingWorktreePath: undefined,
      branch: undefined,
      baseBranch: undefined,
    })
    setError('')
    if (mode !== 'existing') return
    const currentGeneration = ++generation.current
    setBusy(true)
    try {
      const result = await request(
        '/api/scm/worktrees/choices',
        { repositoryId: link.repositoryId },
        worktreeChoicesSchema,
      )
      if (generation.current !== currentGeneration) return
      setWorktrees(result.worktrees)
      if (!result.worktrees.length) setError('No existing worktrees. Choose New worktree instead.')
      else
        latest.current.onChange({
          ...latest.current.link,
          execution: 'worktree',
          existingWorktreePath: result.worktrees[0].path,
          branch: undefined,
          baseBranch: undefined,
        })
    } catch (cause) {
      if (generation.current === currentGeneration)
        setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (generation.current === currentGeneration) setBusy(false)
    }
  }
  return (
    <div className="min-w-0 space-y-2 rounded-md border p-3">
      <label className="block text-xs">
        {uiText('Project')}
        <ChoicePicker
          aria-label={uiText('Linked project')}
          className="mt-1 w-full"
          value={link.repositoryId}
          disabled={disabled || busy}
          onValueChange={(repositoryId) => {
            setWorktrees([])
            setError('')
            onChange({
              id: link.id,
              repositoryId,
              access: link.access,
              execution: projects.find((item) => item.id === repositoryId)?.kind
                ? 'main'
                : 'worktree',
            })
          }}
        >
          {!repo && <option value={link.repositoryId}>Unavailable project</option>}
          {projects.map((repo) => (
            <option key={repo.id} value={repo.id}>
              {repo.name}
            </option>
          ))}
        </ChoicePicker>
      </label>
      <label className="block text-xs">
        {uiText('Checkout')}
        <ChoicePicker
          aria-label={uiText('Linked checkout')}
          className="mt-1 w-full"
          value={mode}
          disabled={disabled || busy}
          onValueChange={(mode) => {
            void chooseMode(mode)
          }}
        >
          <option value="main">{uiText('Main checkout')}</option>
          {!repo?.kind && (
            <>
              <option value="worktree">{uiText('New worktree')}</option>
              <option value="existing">{uiText('Existing worktree')}</option>
            </>
          )}
        </ChoicePicker>
      </label>
      {link.existingWorktreePath && (
        <ChoicePicker
          aria-label="Existing linked worktree"
          value={link.existingWorktreePath}
          disabled={disabled || busy}
          onValueChange={(existingWorktreePath) => onChange({ ...link, existingWorktreePath })}
        >
          {!worktrees.some((item) => item.path === link.existingWorktreePath) && (
            <option value={link.existingWorktreePath}>{link.existingWorktreePath}</option>
          )}
          {worktrees.map((item) => (
            <option key={item.path} value={item.path}>
              {item.branch || 'Detached HEAD'} · {item.path}
            </option>
          ))}
        </ChoicePicker>
      )}
      {mode === 'worktree' && (
        <div className="grid min-w-0 grid-cols-2 gap-2 [&>label]:min-w-0">
          <label className="text-xs">
            {uiText('Base branch')}
            <Input
              aria-label="Linked base branch"
              placeholder={uiText('Project default')}
              disabled={disabled}
              value={link.baseBranch ?? ''}
              onChange={(event) =>
                onChange({ ...link, baseBranch: event.target.value || undefined })
              }
            />
          </label>
          <label className="text-xs">
            {uiText('Branch name')}
            <Input
              aria-label="Linked branch name"
              placeholder={uiText('From thread title')}
              disabled={disabled}
              value={link.branch ?? ''}
              onChange={(event) => onChange({ ...link, branch: event.target.value || undefined })}
            />
          </label>
        </div>
      )}
      <div className="flex items-center justify-between gap-2">
        <ChoicePicker
          aria-label="Linked project access"
          className="w-auto flex-1"
          value={link.access}
          disabled={disabled}
          onValueChange={(access) => {
            if (access === 'read-only' || access === 'edit') onChange({ ...link, access })
          }}
        >
          <option value="read-only">{uiText('Reference only')}</option>
          <option value="edit">{uiText('Allow edits')}</option>
        </ChoicePicker>
        <Button
          size="sm"
          variant="ghost"
          className="shrink-0"
          disabled={disabled || busy}
          onClick={onRemove}
        >
          {uiText('Remove link')}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
