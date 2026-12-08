import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useAppPreferences } from '@dovo/studio-core'
import { CreateGithub } from './create-github'
import { useApplicationState } from '@dovo/studio-core/state'
import { randomUUID, validationMessages } from '@dovo/protocol'
import { decodeResult, decode } from '@dovo/protocol'
import { useEffect, useId, useRef } from 'react'
import { FolderOpen, FolderPlus, GitBranch } from 'lucide-react'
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

function RepositoryDialogContent({
  onClose,
  projectLabels = false,
  initialSource,
  onAdded,
}: {
  onClose: () => void
  projectLabels?: boolean
  initialSource?: 'new' | 'dovo' | 'local' | 'github' | 'forge'
  onAdded?: (repository: import('@dovo/protocol').Repository) => void
}) {
  const uiText = useInterfaceText()

  const { workspace, setWorkspace, snapshot, connection, connected, request } = useWorkspace()
  const { pickDirectory } = useStudioHost()
  const { addProjectStartsIn } = useAppPreferences()
  const projectCreationSupported = snapshot?.projectCreationSupported === true
  const resolvedInitialSource = (() => {
    if (initialSource) {
      if (initialSource === 'new' && !projectCreationSupported) return 'dovo'
      return initialSource
    }
    if (projectCreationSupported) return projectLabels ? 'new' : 'local'
    return projectLabels ? 'dovo' : 'local'
  })()
  const suggestedParent = defaultParentDirectory(addProjectStartsIn, workspace?.repositories)
  const [source, setSource] = useApplicationState<
    'new' | 'dovo' | 'local' | 'github' | 'forge' | 'migrate'
  >(resolvedInitialSource)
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
  const previewDestination =
    effectiveFolderName &&
    (locationMode === 'custom' && directory.trim()
      ? `${directory.trim().replace(/[\\/]+$/, '')}/${effectiveFolderName}`
      : `~/.dovo/projects/${effectiveFolderName}`)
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
            : 'max-h-[calc(100dvh-var(--studio-window-top-inset,0px)-2rem)] overflow-y-auto'
        }
      >
        <DialogHeader className={picker === 'directory' ? 'sr-only' : undefined}>
          <DialogTitle>
            {picker === 'directory'
              ? 'Choose folder'
              : projectLabels
                ? 'Add project'
                : 'Add repository'}
          </DialogTitle>
          <DialogDescription>
            Create a new project (with optional Git & GitHub repo), open an existing folder, or
            clone a repository on the connected computer.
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
          <GithubRepositoryPicker
            key={clientScopeKey(connection)}
            onClose={() => setPicker(null)}
            onSelect={(selected) => {
              setRepository(selected.fullName)
              if (!name.trim()) setName(selected.name)
              setPicker(null)
            }}
          />
        ) : (
          <form
            className="grid gap-4"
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
            <fieldset disabled={busy} className="grid gap-4">
              <div className="flex flex-wrap gap-2" role="group" aria-label="Repository source">
                {projectCreationSupported ? (
                  <Button
                    type="button"
                    variant="outline"
                    className={source === 'new' ? 'studio-selected-surface' : undefined}
                    aria-pressed={source === 'new'}
                    autoFocus={source === 'new'}
                    onClick={() => {
                      setSource('new')
                      setError('')
                    }}
                  >
                    <FolderPlus className="size-3.5" />
                    New project
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    className={source === 'dovo' ? 'studio-selected-surface' : undefined}
                    aria-pressed={source === 'dovo'}
                    autoFocus={source === 'dovo'}
                    onClick={() => {
                      setSource('dovo')
                      setError('')
                    }}
                  >
                    Dovo Project
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  className={source === 'local' ? 'studio-selected-surface' : undefined}
                  aria-pressed={source === 'local'}
                  autoFocus={source === 'local'}
                  onClick={() => {
                    setSource('local')
                    setError('')
                  }}
                >
                  Local path
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className={source === 'github' ? 'studio-selected-surface' : undefined}
                  aria-pressed={source === 'github'}
                  autoFocus={source === 'github'}
                  onClick={() => {
                    setSource('github')
                    setError('')
                  }}
                >
                  GitHub
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className={source === 'forge' ? 'studio-selected-surface' : undefined}
                  aria-pressed={source === 'forge'}
                  autoFocus={source === 'forge'}
                  onClick={() => {
                    setSource('forge')
                    setError('')
                  }}
                >
                  Connected provider
                </Button>
                {snapshot?.workspaceMigrationSupported && (
                  <Button
                    type="button"
                    variant="outline"
                    className={source === 'migrate' ? 'studio-selected-surface' : undefined}
                    aria-pressed={source === 'migrate'}
                    onClick={() => {
                      setSource('migrate')
                      setError('')
                    }}
                  >
                    Import from Orca / Conductor
                  </Button>
                )}
              </div>
              {source === 'migrate' ? (
                <WorkspaceMigrationWizard
                  directoryPath={path}
                  onDirectoryPathChange={setPath}
                  onBrowse={() => setPicker('directory')}
                  onCancel={onClose}
                />
              ) : (
                <>
                  <FormField label={uiText('Name')}>
                    <Input
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="my-project"
                    />
                  </FormField>
                  {source === 'new' && (
                    <>
                      <div className="grid gap-2">
                        <span className="text-xs font-medium text-muted-foreground">Location</span>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className={
                              locationMode === 'dovo' ? 'studio-selected-surface' : undefined
                            }
                            aria-pressed={locationMode === 'dovo'}
                            onClick={() => setLocationMode('dovo')}
                          >
                            ~/.dovo/projects
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className={
                              locationMode === 'custom' ? 'studio-selected-surface' : undefined
                            }
                            aria-pressed={locationMode === 'custom'}
                            onClick={() => setLocationMode('custom')}
                          >
                            Custom folder
                          </Button>
                        </div>
                        {locationMode === 'custom' && (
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
                              className="shrink-0"
                              aria-label="Browse runtime folders…"
                              disabled={!connected}
                              onClick={() => setPicker('directory')}
                            >
                              <FolderOpen className="size-4" />
                              Browse
                            </Button>
                          </div>
                        )}
                        {locationMode === 'custom' && pickDirectory && connection && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-auto justify-start justify-self-start px-0 text-xs text-muted-foreground"
                            disabled={!connected}
                            onClick={() =>
                              void act(async () => {
                                const selected = await pickDirectory(connection.address)
                                if (selected !== null) setDirectory(selected)
                              })
                            }
                          >
                            Use this computer’s system dialog…
                          </Button>
                        )}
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
                          <p className="truncate font-mono text-[0.6875rem] text-muted-foreground">
                            Creates {previewDestination}
                          </p>
                        )}
                      </div>

                      <div className="grid gap-2 rounded-lg border bg-muted/20 p-3">
                        <label className="flex items-center gap-2 text-xs font-medium">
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
                        <label className="flex items-center gap-2 border-t pt-2 text-xs font-medium">
                          <Checkbox
                            checked={alsoCreateGithub}
                            onCheckedChange={(checked) => {
                              const enabled = checked === true
                              setAlsoCreateGithub(enabled)
                              if (enabled) setInitGit(true)
                            }}
                          />
                          <GitBranch className="size-3.5" />
                          Also create a GitHub repository
                        </label>
                        {alsoCreateGithub && (
                          <div className="mt-1 grid gap-2.5 border-t pt-2.5">
                            {githubOwners ? (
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
                            ) : githubOwnersError ? (
                              <p role="status" className="text-xs text-muted-foreground">
                                {githubOwnersError}
                              </p>
                            ) : null}
                            <FormField
                              label={
                                githubOwners ? 'Repository name' : 'Repository name or owner/name'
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
                            <FormField label="Visibility">
                              <ChoicePicker
                                aria-label="Repository visibility"
                                value={githubVisibility}
                                disabled={busy}
                                onValueChange={(value) =>
                                  setGithubVisibility(value === 'public' ? 'public' : 'private')
                                }
                              >
                                <option value="private">Private</option>
                                <option value="public">Public — visible to everyone</option>
                              </ChoicePicker>
                            </FormField>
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
                    </>
                  )}
                  {source === 'github' && (
                    <>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          disabled={!connected}
                          onClick={() => setPicker('github')}
                        >
                          Choose from GitHub…
                        </Button>
                        {projectCreationSupported && (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={!connected}
                            onClick={() => {
                              setSource('new')
                              setInitGit(true)
                              setAlsoCreateGithub(true)
                              setError('')
                            }}
                          >
                            <GitBranch className="size-3.5" />
                            Create new GitHub repo
                          </Button>
                        )}
                      </div>
                      <FormField label="GitHub repository">
                        <Input
                          required
                          value={repository}
                          onChange={(e) => setRepository(e.target.value)}
                          placeholder="owner/repo or https://github.com/owner/repo"
                        />
                      </FormField>
                    </>
                  )}
                  {source === 'forge' && (
                    <ForgeRepositoryFields
                      value={forge}
                      onChange={setForge}
                      disabled={busy}
                      onSelect={(repo) => {
                        if (!name.trim()) setName(repo.name)
                      }}
                    />
                  )}
                  {source === 'local' && (
                    <CreateGithub path={path} defaultName={name} disabled={busy} />
                  )}
                  {source !== 'dovo' && source !== 'new' && (
                    <div className="grid gap-2">
                      <label htmlFor={pathId} className="text-xs font-medium text-muted-foreground">
                        {source === 'local' ? 'Local path' : 'Clone parent folder'}
                      </label>
                      <div className="flex min-w-0 items-center gap-2">
                        <Input
                          id={pathId}
                          required
                          className="min-w-0 flex-1"
                          value={source === 'local' ? path : directory}
                          onChange={(e) =>
                            source === 'local'
                              ? setPath(e.target.value)
                              : setDirectory(e.target.value)
                          }
                          placeholder={source === 'local' ? '~/Code/my-project' : '~/Code'}
                          spellCheck={false}
                          autoComplete="off"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          className="shrink-0"
                          aria-label="Browse runtime folders…"
                          disabled={!connected}
                          onClick={() => setPicker('directory')}
                        >
                          <FolderOpen className="size-4" />
                          Browse
                        </Button>
                      </div>
                    </div>
                  )}
                  {source !== 'dovo' && source !== 'new' && pickDirectory && connection && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-auto justify-start justify-self-start px-0 text-xs text-muted-foreground"
                      disabled={!connected}
                      onClick={() =>
                        void act(async () => {
                          const selected = await pickDirectory(connection.address)
                          if (selected !== null) {
                            ;(source === 'local' ? setPath : setDirectory)(selected)
                            if (source === 'local' && !name.trim())
                              setName(selected.split(/[\\/]/).filter(Boolean).at(-1) ?? '')
                          }
                        })
                      }
                    >
                      Use this computer’s system dialog…
                    </Button>
                  )}
                  <p className="text-xs text-muted-foreground">
                    {source === 'new'
                      ? alsoCreateGithub
                        ? 'Creates the folder on the connected computer, initializes Git, creates the GitHub repo via gh, and opens it as a project.'
                        : 'Creates a fresh folder on the connected computer and adds it as a project.'
                      : source === 'dovo'
                        ? 'Dovo creates a folder in ~/.dovo/projects on this computer. Chats in this project share its files. No Git setup needed.'
                        : source !== 'local'
                          ? 'Clones into a new repository folder inside this parent folder, then adds it as a project on the runtime.'
                          : !connection
                            ? 'Offline paths are saved as unverified drafts.'
                            : 'Choose a project folder. Git controls appear when it contains a repository.'}
                  </p>
                  {source !== 'local' && !connected && (
                    <p className="text-xs text-muted-foreground">
                      Connect to a runtime to create or clone a project.
                    </p>
                  )}
                  <DialogFooter>
                    <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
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
                  </DialogFooter>
                </>
              )}
            </fieldset>
            {error && (
              <p role="alert" className="text-sm text-destructive break-words">
                {error}
              </p>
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
  initialSource?: 'new' | 'dovo' | 'local' | 'github' | 'forge'
  onAdded?: (repository: import('@dovo/protocol').Repository) => void
}) {
  const { connection } = useWorkspace()
  return <RepositoryDialogContent key={clientScopeKey(connection)} {...props} />
}
