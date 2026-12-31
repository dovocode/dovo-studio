import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useAppPreferences } from '@dovo/studio-core'
import { CreateGithub } from './create-github'
import { useApplicationState } from '@dovo/studio-core/state'
import { randomUUID, validationMessages } from '@dovo/protocol'
import { decodeResult, decode } from '@dovo/protocol'
import { useEffect, useId, useRef } from 'react'
import { ArrowDownToLine, BookMarked, FolderOpen, GitBranch } from 'lucide-react'
import { DirectoryPicker } from './directory-picker'
import { GithubRepositoryPicker } from './github-repository-picker'
import { ForgeRepositoryFields } from './forge-repository'
import { WorkspaceMigrationWizard } from './workspace-migration-wizard'
import {
  useWorkspace,
  useStudioHost,
  repositorySchema,
  addRepositorySchema,
  githubOwnersSchema,
  projectFolderSlug,
  clientScopeKey,
  type GithubOwners,
} from '@dovo/studio-core'
import {
  Button,
  Checkbox,
  ChoicePicker,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
} from '@dovo/studio-ui'

function defaultParentDirectory(
  addProjectStartsIn: string | undefined,
  repositories: readonly { path: string; kind?: string }[] | undefined,
) {
  if (addProjectStartsIn?.trim()) return addProjectStartsIn.trim()
  const existing = (repositories ?? []).find(
    (repo) => repo.kind !== 'scratch' && repo.kind !== 'folder' && repo.path.includes('/'),
  )
  if (!existing) return ''
  const parts = existing.path.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts.length > 2 ? parts.slice(0, -1).join('/') : ''
}

function cloneFolderSegment(repositoryInput: string, fallbackName: string) {
  const trimmed = repositoryInput.trim()
  const githubMatch = trimmed.match(
    /^https:\/\/github\.com\/[^/\s]+\/([^/\s?#]+?)(?:\.git)?(?:\/(?:pull\/\d+|issues\/\d+|commit\/[a-f0-9]{7,40})(?:\/.*)?)?(?:#.*)?$/i,
  )
  if (githubMatch?.[1]) return githubMatch[1]
  const cleaned = trimmed.replace(/[\\/]+$/, '').replace(/\.git$/i, '')
  const segment = cleaned.split(/[/:]/).filter(Boolean).at(-1)
  return segment || fallbackName.trim()
}

const segmentedButtonClass = (active: boolean, compact = false) =>
  `inline-flex ${compact ? 'h-7' : 'h-8'} min-w-0 flex-auto items-center justify-center whitespace-nowrap rounded-[calc(var(--radius-control)-2px)] px-2.5 text-xs font-medium transition-[background-color,color,box-shadow] duration-[var(--motion-instant)] ease-[var(--ease-tactile)] focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-1 focus-visible:outline-border-focus disabled:pointer-events-none disabled:text-ink-disabled ${
    active
      ? 'bg-surface-l3 text-ink-primary shadow-[var(--skin-shadow-elevation-1)] ring-1 ring-inset ring-border-default'
      : 'text-ink-secondary hover:bg-control-hover hover:text-ink-primary'
  }`

const subtleFieldActionClass =
  'inline-flex items-center gap-1 rounded-[var(--radius-sm)] text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-2 focus-visible:outline-border-focus disabled:pointer-events-none disabled:opacity-50'

function RepositoryDialogContent({
  onClose,
  projectLabels = false,
  initialSource,
  onAdded,
}: {
  onClose: () => void
  projectLabels?: boolean
  initialSource?: 'new' | 'dovo' | 'local' | 'github' | 'forge' | 'migrate'
  onAdded?: (repository: import('@dovo/protocol').Repository) => void
}) {
  const uiText = useInterfaceText()

  const { workspace, setWorkspace, snapshot, connection, connected, request } = useWorkspace()
  const { pickDirectory } = useStudioHost()
  const { addProjectStartsIn } = useAppPreferences()
  const projectCreationSupported = snapshot?.projectCreationSupported === true
  const resolvedInitialSource = (() => {
    if (initialSource && initialSource !== 'migrate') {
      if (initialSource === 'new' && !projectCreationSupported) return 'dovo'
      return initialSource
    }
    if (projectCreationSupported) return projectLabels ? 'new' : 'local'
    return projectLabels ? 'dovo' : 'local'
  })()
  const suggestedParent = defaultParentDirectory(addProjectStartsIn, workspace?.repositories)
  const [source, setSource] = useApplicationState<
    'new' | 'dovo' | 'local' | 'github' | 'forge' | 'migrate'
  >(initialSource === 'migrate' ? 'migrate' : resolvedInitialSource)
  const [name, setName] = useApplicationState('')
  const [path, setPath] = useApplicationState('')
  const [repository, setRepository] = useApplicationState('')
  const [directory, setDirectory] = useApplicationState(suggestedParent)
  const [locationMode, setLocationMode] = useApplicationState<'dovo' | 'custom'>(
    suggestedParent ? 'custom' : 'dovo',
  )
  const [customFolderName, setCustomFolderName] = useApplicationState<string | null>(null)
  const [initGit, setInitGit] = useApplicationState(true)
  const [createReadme, setCreateReadme] = useApplicationState(true)
  const [alsoCreateGithub, setAlsoCreateGithub] = useApplicationState(false)
  const [githubOwner, setGithubOwner] = useApplicationState('')
  const [githubOwners, setGithubOwners] = useApplicationState<GithubOwners | null>(null)
  const [githubOwnersError, setGithubOwnersError] = useApplicationState('')
  const [customGithubName, setCustomGithubName] = useApplicationState<string | null>(null)
  const [githubVisibility, setGithubVisibility] = useApplicationState<'private' | 'public'>(
    'private',
  )
  const [githubDescription, setGithubDescription] = useApplicationState('')
  const [githubPush, setGithubPush] = useApplicationState(true)
  const [forge, setForge] = useApplicationState({
    connectionId: '',
    repository: '',
  })
  const [busy, setBusy] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const [picker, setPicker] = useApplicationState<'directory' | 'github' | null>(null)
  const running = useRef(false)
  const pathId = useId()
  const githubRepoId = useId()
  const slug = name.trim() ? projectFolderSlug(name) : ''
  const effectiveFolderName = (customFolderName ?? slug).trim()
  const effectiveGithubRepoName = (customGithubName ?? effectiveFolderName).trim()
  const effectiveGithubFullName =
    githubOwner && effectiveGithubRepoName && !effectiveGithubRepoName.includes('/')
      ? `${githubOwner}/${effectiveGithubRepoName}`
      : effectiveGithubRepoName

  useEffect(() => {
    if (!projectCreationSupported || !connected || source !== 'new' || !alsoCreateGithub) return
    let alive = true
    setGithubOwnersError('')
    void request('/api/scm/repositories/github/owners', {}, githubOwnersSchema)
      .then((result) => {
        if (!alive) return
        setGithubOwners(result)
        setGithubOwner((current) => current || result.login)
      })
      .catch((cause: unknown) => {
        if (alive) setGithubOwnersError(cause instanceof Error ? cause.message : String(cause))
      })
    return () => {
      alive = false
    }
  }, [projectCreationSupported, connected, source, alsoCreateGithub, request])

  const act = async (work: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    try {
      await work()
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  const openSystemDialog = () =>
    void act(async () => {
      if (!pickDirectory || !connection) return
      const selected = await pickDirectory(connection.address)
      if (selected !== null) {
        ;(source === 'local' ? setPath : setDirectory)(selected)
        if (source === 'local' && !name.trim())
          setName(selected.split(/[\\/]/).filter(Boolean).at(-1) ?? '')
      }
    })
  const previewDestination =
    effectiveFolderName &&
    (locationMode === 'custom' && directory.trim()
      ? `${directory.trim().replace(/[\\/]+$/, '')}/${effectiveFolderName}`
      : `~/.dovo/projects/${effectiveFolderName}`)
  const cloneFolderName =
    source === 'github'
      ? cloneFolderSegment(repository, name)
      : source === 'forge'
        ? cloneFolderSegment(forge.repository, name)
        : ''
  const clonePreviewDestination =
    directory.trim() && cloneFolderName
      ? `${directory.trim().replace(/[\\/]+$/, '')}/${cloneFolderName}`
      : ''
  const sourceOptions: readonly {
    id: 'new' | 'dovo' | 'local' | 'github' | 'forge'
    label: string
  }[] = [
    projectCreationSupported
      ? { id: 'new', label: 'New project' }
      : { id: 'dovo', label: 'Dovo Project' },
    { id: 'local', label: 'Local path' },
    { id: 'github', label: 'GitHub' },
    { id: 'forge', label: 'Connected provider' },
  ]
  const nameField = (
    <FormField label={uiText('Name')}>
      <Input
        required
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="my-project"
      />
    </FormField>
  )
  const directoryField = (
    <div className="grid gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={pathId} className="text-xs font-medium text-muted-foreground">
          {source === 'local' ? 'Local path' : 'Clone parent folder'}
        </label>
        {pickDirectory && connection && (
          <button
            type="button"
            className={subtleFieldActionClass}
            aria-label="Use this computer’s system dialog…"
            disabled={!connected}
            onClick={openSystemDialog}
          >
            System dialog…
          </button>
        )}
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <Input
          id={pathId}
          required
          className="min-w-0 flex-1"
          value={source === 'local' ? path : directory}
          onChange={(e) =>
            source === 'local' ? setPath(e.target.value) : setDirectory(e.target.value)
          }
          placeholder={source === 'local' ? '~/Code/my-project' : '~/Code'}
          spellCheck={false}
          autoComplete="off"
        />
        <Button
          type="button"
          variant="outline"
          className="min-w-[5.75rem] shrink-0"
          aria-label="Browse runtime folders…"
          disabled={!connected}
          onClick={() => setPicker('directory')}
        >
          <FolderOpen className="size-3.5" />
          Browse
        </Button>
      </div>
      {source !== 'local' &&
        (clonePreviewDestination ? (
          <p className="truncate font-mono text-micro text-muted-foreground">
            Clones into {clonePreviewDestination}
          </p>
        ) : (
          <p className="text-micro text-muted-foreground">
            Clones into a new folder inside this directory.
          </p>
        ))}
    </div>
  )
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !running.current) {
          if (picker) setPicker(null)
          else onClose()
        }
      }}
    >
      <DialogContent
        className={
          picker === 'directory'
            ? 'flex max-h-[calc(100dvh-var(--studio-window-top-inset,0px)-2rem)] w-[calc(100vw-2rem)] max-w-xl flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:rounded-2xl [&_[data-dialog-close]]:hidden'
            : 'flex max-h-[calc(100dvh-var(--studio-window-top-inset,0px)-2rem)] flex-col overflow-hidden sm:max-w-[33rem]'
        }
      >
        <DialogHeader
          className={picker === 'directory' ? 'sr-only' : 'shrink-0 space-y-1 text-left'}
        >
          <DialogTitle>
            {picker === 'directory'
              ? 'Choose folder'
              : projectLabels
                ? 'Add project'
                : 'Add repository'}
          </DialogTitle>
          <DialogDescription>
            Create, open, or clone a project on the connected computer.
          </DialogDescription>
        </DialogHeader>
        {picker === 'directory' ? (
          <DirectoryPicker
            key={clientScopeKey(connection)}
            initialPath={
              (source === 'local' || source === 'migrate' ? path : directory) || addProjectStartsIn
            }
            onClose={() => setPicker(null)}
            onSelect={(selected) => {
              ;(source === 'local' || source === 'migrate' ? setPath : setDirectory)(selected)
              if (source === 'local' && !name.trim())
                setName(selected.split(/[\\/]/).filter(Boolean).at(-1) ?? '')
              if (source === 'new') setLocationMode('custom')
              setPicker(null)
            }}
          />
        ) : picker === 'github' ? (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
            <GithubRepositoryPicker
              key={clientScopeKey(connection)}
              onClose={() => setPicker(null)}
              onSelect={(selected) => {
                setRepository(selected.fullName)
                if (!name.trim()) setName(selected.name)
                setPicker(null)
              }}
            />
          </div>
        ) : (
          <form
            className="flex min-h-0 flex-1 flex-col gap-4"
            aria-busy={busy}
            onSubmit={(e) => {
              e.preventDefault()
              void act(async () => {
                const input =
                  source === 'new'
                    ? {
                        source: 'new' as const,
                        name,
                        ...(locationMode === 'custom' && directory.trim()
                          ? { directory: directory.trim() }
                          : {}),
                        ...(effectiveFolderName ? { folderName: effectiveFolderName } : {}),
                        initGit: initGit || alsoCreateGithub,
                        createReadme,
                        initialCommit:
                          (initGit || alsoCreateGithub) && (createReadme || alsoCreateGithub),
                        ...(alsoCreateGithub
                          ? {
                              github: {
                                name: effectiveGithubFullName,
                                visibility: githubVisibility,
                                ...(githubDescription.trim()
                                  ? { description: githubDescription.trim() }
                                  : {}),
                                push: githubPush,
                              },
                            }
                          : {}),
                      }
                    : source === 'dovo'
                      ? { source, name }
                      : source === 'local'
                        ? {
                            source,
                            name,
                            path,
                          }
                        : source === 'forge'
                          ? {
                              source,
                              name,
                              directory,
                              forge,
                            }
                          : {
                              source,
                              name,
                              repository,
                              directory,
                            }
                const parsed = decodeResult(addRepositorySchema, input)
                if (!parsed.success)
                  throw new Error(validationMessages(parsed.error)[0] ?? 'Invalid repository')
                if (connection) {
                  const added = await request('/api/scm/repositories/add', input, repositorySchema)
                  onAdded?.(added)
                } else if (parsed.data.source === 'local') {
                  const draft = decode(repositorySchema, {
                    id: randomUUID(),
                    name: parsed.data.name,
                    path: parsed.data.path,
                    branch: '',
                  })
                  setWorkspace((w) => ({
                    ...w,
                    repositories: w.repositories.some((repo) => repo.path === draft.path)
                      ? w.repositories
                      : [...w.repositories, draft],
                  }))
                  onAdded?.(draft)
                } else {
                  throw new Error('Connect to a runtime before creating or cloning a project')
                }
                onClose()
              })
            }}
          >
            <div
              className="grid shrink-0 grid-cols-2 gap-0.5 rounded-[var(--radius-control)] border border-border-default bg-surface-inset p-0.5 sm:flex sm:items-center"
              role="group"
              aria-label="Repository source"
            >
              {sourceOptions.map((option) => {
                const active = source === option.id
                return (
                  <button
                    key={option.id}
                    type="button"
                    disabled={busy}
                    aria-pressed={active}
                    autoFocus={active}
                    className={segmentedButtonClass(active)}
                    onClick={() => {
                      setSource(option.id)
                      setError('')
                    }}
                  >
                    <span className="truncate">{option.label}</span>
                  </button>
                )
              })}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
              <fieldset disabled={busy} className="grid gap-4">
                {source === 'migrate' ? (
                  <div className="grid gap-3">
                    <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-2.5">
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                        <ArrowDownToLine className="size-3.5 text-muted-foreground" />
                        Import from Orca / Conductor
                      </span>
                      <button
                        type="button"
                        className={subtleFieldActionClass}
                        onClick={() => {
                          setSource(resolvedInitialSource)
                          setError('')
                        }}
                      >
                        {uiText('Back')}
                      </button>
                    </div>
                    <WorkspaceMigrationWizard
                      directoryPath={path}
                      onDirectoryPathChange={setPath}
                      onBrowse={() => setPicker('directory')}
                      onCancel={onClose}
                    />
                  </div>
                ) : (
                  <>
                    {source === 'new' && (
                      <div className="grid gap-3.5">
                        {nameField}
                        <div className="grid gap-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-medium text-muted-foreground">
                              Location
                            </span>
                            <div
                              role="group"
                              aria-label="Project location"
                              className="inline-flex items-center gap-0.5 rounded-[var(--radius-control)] border border-border-default bg-surface-inset p-0.5"
                            >
                              <button
                                type="button"
                                aria-pressed={locationMode === 'dovo'}
                                className={segmentedButtonClass(locationMode === 'dovo', true)}
                                onClick={() => setLocationMode('dovo')}
                              >
                                ~/.dovo/projects
                              </button>
                              <button
                                type="button"
                                aria-pressed={locationMode === 'custom'}
                                className={segmentedButtonClass(locationMode === 'custom', true)}
                                onClick={() => setLocationMode('custom')}
                              >
                                Custom folder
                              </button>
                            </div>
                          </div>
                          {locationMode === 'custom' && (
                            <div className="grid gap-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <label
                                  htmlFor={pathId}
                                  className="text-xs font-medium text-muted-foreground"
                                >
                                  Parent folder
                                </label>
                                {pickDirectory && connection && (
                                  <button
                                    type="button"
                                    className={subtleFieldActionClass}
                                    aria-label="Use this computer’s system dialog…"
                                    disabled={!connected}
                                    onClick={openSystemDialog}
                                  >
                                    System dialog…
                                  </button>
                                )}
                              </div>
                              <div className="flex min-w-0 items-center gap-2">
                                <Input
                                  id={pathId}
                                  required
                                  className="min-w-0 flex-1"
                                  value={directory}
                                  onChange={(e) => setDirectory(e.target.value)}
                                  placeholder="~/Code"
                                  spellCheck={false}
                                  autoComplete="off"
                                />
                                <Button
                                  type="button"
                                  variant="outline"
                                  className="min-w-[5.75rem] shrink-0"
                                  aria-label="Browse runtime folders…"
                                  disabled={!connected}
                                  onClick={() => setPicker('directory')}
                                >
                                  <FolderOpen className="size-3.5" />
                                  Browse
                                </Button>
                              </div>
                            </div>
                          )}
                          <div className="grid gap-1.5">
                            <FormField label="Folder name">
                              <Input
                                value={customFolderName ?? slug}
                                onChange={(e) => setCustomFolderName(e.target.value)}
                                placeholder="my-project"
                                spellCheck={false}
                                autoComplete="off"
                              />
                            </FormField>
                            {previewDestination && (
                              <p className="truncate font-mono text-micro text-muted-foreground">
                                Creates {previewDestination}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="divide-y divide-border/60 overflow-hidden rounded-[var(--radius-control)] border border-border-default bg-surface-inset/50">
                          <div className="grid gap-2.5 px-3.5 py-3">
                            <label className="flex items-center gap-2 text-xs font-medium text-foreground">
                              <Checkbox
                                checked={initGit || alsoCreateGithub}
                                disabled={alsoCreateGithub}
                                onCheckedChange={(checked) => setInitGit(checked === true)}
                              />
                              Initialize Git repository (main branch)
                            </label>
                            <label className="flex items-center gap-2 text-xs text-muted-foreground">
                              <Checkbox
                                checked={createReadme}
                                onCheckedChange={(checked) => setCreateReadme(checked === true)}
                              />
                              Create starter README.md
                            </label>
                          </div>
                          <div className="grid gap-3 px-3.5 py-3">
                            <label className="flex items-center gap-2 text-xs font-medium text-foreground">
                              <Checkbox
                                checked={alsoCreateGithub}
                                onCheckedChange={(checked) => {
                                  const enabled = checked === true
                                  setAlsoCreateGithub(enabled)
                                  if (enabled) setInitGit(true)
                                }}
                              />
                              <GitBranch className="size-3.5 text-muted-foreground" />
                              Also create a GitHub repository
                            </label>
                            {alsoCreateGithub && (
                              <div className="grid gap-3 border-t border-border/60 pt-3">
                                {githubOwners ? (
                                  <div className="grid gap-3 sm:grid-cols-2">
                                    <FormField label="GitHub owner">
                                      <ChoicePicker
                                        aria-label="GitHub owner"
                                        value={githubOwner || githubOwners.login}
                                        disabled={busy}
                                        onValueChange={setGithubOwner}
                                      >
                                        <option value={githubOwners.login}>
                                          {githubOwners.login} (personal)
                                        </option>
                                        {githubOwners.organizations.map((org) => (
                                          <option key={org} value={org}>
                                            {org}
                                          </option>
                                        ))}
                                      </ChoicePicker>
                                    </FormField>
                                    <FormField label="Visibility">
                                      <ChoicePicker
                                        aria-label="Repository visibility"
                                        value={githubVisibility}
                                        disabled={busy}
                                        onValueChange={(value) =>
                                          setGithubVisibility(
                                            value === 'public' ? 'public' : 'private',
                                          )
                                        }
                                      >
                                        <option value="private">Private</option>
                                        <option value="public">Public — visible to everyone</option>
                                      </ChoicePicker>
                                    </FormField>
                                  </div>
                                ) : githubOwnersError ? (
                                  <p role="status" className="text-xs text-muted-foreground">
                                    {githubOwnersError}
                                  </p>
                                ) : null}
                                <FormField
                                  label={
                                    githubOwners
                                      ? 'Repository name'
                                      : 'Repository name or owner/name'
                                  }
                                >
                                  <Input
                                    required
                                    value={customGithubName ?? effectiveFolderName}
                                    onChange={(e) => setCustomGithubName(e.target.value)}
                                    placeholder="my-project"
                                    spellCheck={false}
                                    autoComplete="off"
                                  />
                                </FormField>
                                {!githubOwners && (
                                  <FormField label="Visibility">
                                    <ChoicePicker
                                      aria-label="Repository visibility"
                                      value={githubVisibility}
                                      disabled={busy}
                                      onValueChange={(value) =>
                                        setGithubVisibility(
                                          value === 'public' ? 'public' : 'private',
                                        )
                                      }
                                    >
                                      <option value="private">Private</option>
                                      <option value="public">Public — visible to everyone</option>
                                    </ChoicePicker>
                                  </FormField>
                                )}
                                <FormField label="Description (optional)">
                                  <Input
                                    value={githubDescription}
                                    maxLength={350}
                                    placeholder="Short repository description"
                                    onChange={(e) => setGithubDescription(e.target.value)}
                                  />
                                </FormField>
                                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                                  <Checkbox
                                    checked={githubPush}
                                    onCheckedChange={(checked) => setGithubPush(checked === true)}
                                  />
                                  Create initial commit and push to origin
                                </label>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {source === 'dovo' && (
                      <div className="grid gap-2">
                        {nameField}
                        <p className="text-xs text-muted-foreground">
                          Creates a folder in ~/.dovo/projects. Chats in this project share its
                          files.
                        </p>
                      </div>
                    )}

                    {source === 'local' && (
                      <div className="grid gap-3.5">
                        {directoryField}
                        {nameField}
                        <CreateGithub path={path} defaultName={name} disabled={busy} />
                        {!connection && (
                          <p className="text-xs text-muted-foreground">
                            Offline paths are saved as unverified drafts.
                          </p>
                        )}
                      </div>
                    )}

                    {source === 'github' && (
                      <div className="grid gap-3.5">
                        <div className="grid gap-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <label
                              htmlFor={githubRepoId}
                              className="text-xs font-medium text-muted-foreground"
                            >
                              GitHub repository
                            </label>
                            {projectCreationSupported && (
                              <button
                                type="button"
                                className={subtleFieldActionClass}
                                disabled={!connected}
                                onClick={() => {
                                  setSource('new')
                                  setInitGit(true)
                                  setAlsoCreateGithub(true)
                                  setError('')
                                }}
                              >
                                <GitBranch className="size-3" />
                                Create new GitHub repo
                              </button>
                            )}
                          </div>
                          <div className="flex min-w-0 items-center gap-2">
                            <Input
                              id={githubRepoId}
                              required
                              className="min-w-0 flex-1"
                              value={repository}
                              onChange={(e) => setRepository(e.target.value)}
                              placeholder="owner/repo or https://github.com/owner/repo"
                              spellCheck={false}
                              autoComplete="off"
                            />
                            <Button
                              type="button"
                              variant="outline"
                              className="min-w-[5.75rem] shrink-0"
                              aria-label="Choose from GitHub…"
                              disabled={!connected}
                              onClick={() => setPicker('github')}
                            >
                              <BookMarked className="size-3.5" />
                              Choose
                            </Button>
                          </div>
                        </div>
                        {nameField}
                        {directoryField}
                      </div>
                    )}

                    {source === 'forge' && (
                      <div className="grid gap-3.5">
                        <ForgeRepositoryFields
                          value={forge}
                          onChange={setForge}
                          disabled={busy}
                          onSelect={(repo) => {
                            if (!name.trim()) setName(repo.name)
                          }}
                        />
                        {nameField}
                        {directoryField}
                      </div>
                    )}

                    {source !== 'local' && !connected && (
                      <p className="text-xs text-muted-foreground">
                        Connect to a runtime to create or clone a project.
                      </p>
                    )}
                  </>
                )}
              </fieldset>
            </div>
            {error && (
              <p role="alert" className="shrink-0 text-sm text-destructive break-words">
                {error}
              </p>
            )}
            {source !== 'migrate' && (
              <DialogFooter className="mt-1 flex shrink-0 flex-col-reverse gap-2 border-t border-border/60 pt-4 sm:flex-row sm:items-center sm:justify-between">
                {snapshot?.workspaceMigrationSupported && (
                  <button
                    type="button"
                    disabled={busy}
                    aria-pressed={false}
                    className="inline-flex items-center justify-center gap-1.5 rounded-[var(--radius-sm)] py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-2 focus-visible:outline-border-focus sm:justify-start"
                    onClick={() => {
                      setSource('migrate')
                      setError('')
                    }}
                  >
                    <ArrowDownToLine className="size-3.5 shrink-0" />
                    Import from Orca / Conductor
                  </button>
                )}
                <div className="flex flex-col-reverse gap-2 sm:ml-auto sm:flex-row sm:items-center">
                  <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
                    {uiText('Cancel')}
                  </Button>
                  <Button
                    type="submit"
                    disabled={
                      busy ||
                      ((source !== 'local' || !!connection) && !connected) ||
                      (source === 'forge' && (!forge.connectionId || !forge.repository.trim())) ||
                      (source === 'new' &&
                        (!name.trim() ||
                          (locationMode === 'custom' && !directory.trim()) ||
                          (alsoCreateGithub && !effectiveGithubFullName)))
                    }
                  >
                    {busy
                      ? 'Working…'
                      : source === 'new'
                        ? alsoCreateGithub
                          ? 'Create project & GitHub repo'
                          : 'Create project'
                        : source === 'dovo'
                          ? 'Create project'
                          : source !== 'local'
                            ? projectLabels
                              ? 'Clone and add project'
                              : 'Clone and add repository'
                            : projectLabels
                              ? 'Add project'
                              : 'Add repository'}
                  </Button>
                </div>
              </DialogFooter>
            )}
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
export function RepositoryDialog(props: {
  onClose: () => void
  projectLabels?: boolean
  initialSource?: 'new' | 'dovo' | 'local' | 'github' | 'forge' | 'migrate'
  onAdded?: (repository: import('@dovo/protocol').Repository) => void
}) {
  const { connection } = useWorkspace()
  return <RepositoryDialogContent key={clientScopeKey(connection)} {...props} />
}
