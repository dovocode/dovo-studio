import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useApplicationState } from '@dovo/studio-core/state'
import { useEffect, useId, useRef } from 'react'
import { BookMarked, RefreshCw } from 'lucide-react'
import {
  defaultGithubRepositoryFromIdentity,
  forgeLabels,
  forgeRepositoryPageSchema,
  isDefaultGithubCliConnectionId,
  responses,
  selectableForgeConnections,
  useWorkspace,
  type ForgeRepository,
  type ForgeRepositoryPage,
  type Repository,
} from '@dovo/studio-core'
import { Button, ChoicePicker, Input } from '@dovo/studio-ui'
import { ForgeConnectionsButton, useForgeConnections } from './forge-connections'
type Binding = {
  connectionId: string
  repository: string
}
function RepositoryResults({
  connectionId,
  repositoryId,
  onSelect,
}: {
  connectionId: string
  repositoryId?: string
  onSelect: (repo: ForgeRepository) => void
}) {
  const uiText = useInterfaceText()

  const { request, connected } = useWorkspace()
  const [load, setLoad] = useApplicationState({
    page: 1,
  })
  const [data, setData] = useApplicationState<ForgeRepositoryPage | null>(null)
  const [filter, setFilter] = useApplicationState('')
  const [busy, setBusy] = useApplicationState(true)
  const [error, setError] = useApplicationState('')
  useEffect(() => {
    let current = true
    setBusy(true)
    setError('')
    void request(
      '/api/scm/repositories/forge/read',
      {
        connectionId,
        repositoryId,
        page: load.page,
      },
      forgeRepositoryPageSchema,
    )
      .then((result) => {
        if (current)
          setData((previous) => ({
            ...result,
            repositories:
              load.page === 1
                ? result.repositories
                : [
                    ...new Map(
                      [...(previous?.repositories ?? []), ...result.repositories].map((repo) => [
                        repo.id,
                        repo,
                      ]),
                    ).values(),
                  ],
          }))
      })
      .catch((error: unknown) => {
        if (current) setError(error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        if (current) setBusy(false)
      })
    return () => {
      current = false
    }
  }, [request, connectionId, repositoryId, load])
  const repositories =
    data?.repositories.filter((r) =>
      r.fullName.toLowerCase().includes(filter.trim().toLowerCase()),
    ) ?? []
  return (
    <section
      className="grid gap-2 rounded-lg border p-3"
      aria-label="Available repositories"
      aria-busy={busy}
    >
      <Input
        aria-label="Filter loaded repositories"
        placeholder="Filter repositories…"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      <div className="grid gap-1">
        {repositories.map((repo) => (
          <Button
            key={repo.id}
            type="button"
            variant="ghost"
            disabled={!connected}
            className="h-auto justify-start whitespace-normal break-all text-left text-xs"
            onClick={() => onSelect(repo)}
          >
            {repo.fullName}
          </Button>
        ))}
      </div>
      {busy && (
        <p role="status" className="text-xs text-muted-foreground">
          Loading repositories…
        </p>
      )}
      {!busy && !error && !repositories.length && (
        <p className="text-xs text-muted-foreground">
          No matching repositories loaded. Enter the repository name above or load another page.
        </p>
      )}
      {error && (
        <>
          <p role="alert" className="break-words text-xs text-destructive">
            {error}
          </p>
          <p className="text-xs text-muted-foreground">
            A token scoped to specific repositories may not allow browsing. You can enter the
            repository directly.
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || !connected}
            onClick={() =>
              setLoad({
                ...load,
              })
            }
          >
            {uiText('Retry')}
          </Button>
        </>
      )}
      {data?.hasMore && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy || !connected}
          onClick={() =>
            setLoad({
              page: data.page + 1,
            })
          }
        >
          {uiText('Load more')}
        </Button>
      )}
    </section>
  )
}
export function ForgeRepositoryFields({
  value,
  onChange,
  onSelect,
  disabled = false,
  allowAutomatic = false,
  repositoryId,
  defaultGithubRepository,
}: {
  value: Binding
  onChange: (value: Binding) => void
  onSelect?: (repository: ForgeRepository) => void
  disabled?: boolean
  allowAutomatic?: boolean
  repositoryId?: string
  defaultGithubRepository?: string
}) {
  const uiText = useInterfaceText()

  const { connected, snapshot } = useWorkspace()
  const { connections, loading, error, reload } = useForgeConnections()
  const [browse, setBrowse] = useApplicationState(false)
  const repoInputId = useId()
  const defaultGithubSupported = snapshot?.defaultGithubCliBindingSupported === true
  const selectableConnections = selectableForgeConnections(connections, {
    includeDefaultGithubCli: defaultGithubSupported,
    selectedConnectionId: value.connectionId,
  })
  const selected = selectableConnections.find((c) => c.id === value.connectionId)
  return (
    <div className="grid gap-3.5">
      <div className="grid gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            Source control connection
          </span>
          <div className="flex items-center gap-2">
            <ForgeConnectionsButton
              onChange={reload}
              repositoryId={repositoryId}
              className="h-auto px-1.5 py-0.5 text-xs font-medium text-muted-foreground hover:text-foreground"
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-auto px-1.5 py-0.5 text-xs font-medium text-muted-foreground hover:text-foreground"
              aria-label="Refresh connections"
              onClick={reload}
              disabled={disabled || loading || !connected}
            >
              <RefreshCw className="size-3" />
              {uiText('Refresh')}
            </Button>
          </div>
        </div>
        <ChoicePicker
          aria-label="Source control connection"
          disabled={disabled || !connected || loading}
          value={value.connectionId}
          onValueChange={(connectionId) => {
            onChange({
              connectionId,
              repository:
                isDefaultGithubCliConnectionId(connectionId) && defaultGithubRepository
                  ? defaultGithubRepository
                  : '',
            })
            setBrowse(false)
          }}
        >
          <option value="">
            {allowAutomatic
              ? defaultGithubSupported
                ? 'Automatic · Detect from checkout'
                : 'GitHub CLI · Detect from checkout'
              : 'Choose a connection…'}
          </option>
          {selectableConnections.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} · {forgeLabels[c.provider]}
            </option>
          ))}
          {value.connectionId && !selected && (
            <option value={value.connectionId} disabled>
              Unavailable connection
            </option>
          )}
        </ChoicePicker>
      </div>
      {error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {error}
        </p>
      )}
      {value.connectionId && (
        <>
          <div className="grid gap-1.5">
            <label htmlFor={repoInputId} className="text-xs font-medium text-muted-foreground">
              {selected?.provider === 'azure-devops'
                ? 'Project / repository'
                : selected?.provider === 'bitbucket'
                  ? 'Workspace / repository'
                  : 'Owner / repository'}
            </label>
            <div className="flex min-w-0 items-center gap-2">
              <Input
                id={repoInputId}
                required
                className="min-w-0 flex-1"
                disabled={disabled}
                value={value.repository}
                onChange={(e) =>
                  onChange({
                    ...value,
                    repository: e.target.value,
                  })
                }
                placeholder={
                  selected?.provider === 'azure-devops'
                    ? 'Project/Repository'
                    : selected?.provider === 'gitlab'
                      ? 'group/subgroup/project'
                      : 'owner/repository'
                }
                autoCapitalize="off"
                spellCheck={false}
              />
              <Button
                type="button"
                variant="outline"
                className="min-w-[5.75rem] shrink-0"
                aria-label={browse ? 'Hide repositories' : 'Browse repositories…'}
                disabled={disabled || !connected || !selected}
                onClick={() => setBrowse((v) => !v)}
              >
                <BookMarked className="size-3.5" />
                {browse ? uiText('Hide') : 'Browse'}
              </Button>
            </div>
          </div>
          {browse && (
            <RepositoryResults
              key={`${value.connectionId}:${repositoryId ?? ''}`}
              connectionId={value.connectionId}
              repositoryId={repositoryId}
              onSelect={(repo) => {
                onChange({
                  ...value,
                  repository: repo.fullName,
                })
                onSelect?.(repo)
                setBrowse(false)
              }}
            />
          )}
        </>
      )}
    </div>
  )
}
export function ProjectForgeBinding({ repo }: { repo: Repository }) {
  const uiText = useInterfaceText()

  const { request, connected } = useWorkspace()
  const [value, setValue] = useApplicationState<Binding>({
    connectionId: repo.forge?.connectionId ?? '',
    repository: repo.forge?.repository ?? '',
  })
  const [busy, setBusy] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const [saved, setSaved] = useApplicationState(false)
  const running = useRef(false)
  const changed =
    value.connectionId !== (repo.forge?.connectionId ?? '') ||
    value.repository !== (repo.forge?.repository ?? '')
  return (
    <form
      className="grid gap-3 border-t pt-4"
      aria-label="Project source control"
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault()
        if (running.current) return
        running.current = true
        setBusy(true)
        setError('')
        setSaved(false)
        void request(
          '/api/scm/repositories/forge/bind',
          {
            repositoryId: repo.id,
            forge: value.connectionId
              ? {
                  ...value,
                  repository: value.repository.trim(),
                }
              : null,
          },
          responses.ok,
        )
          .then(() => setSaved(true))
          .catch((error: unknown) =>
            setError(error instanceof Error ? error.message : String(error)),
          )
          .finally(() => {
            running.current = false
            setBusy(false)
          })
      }}
    >
      <h3 className="text-sm font-medium">{uiText('Pull requests')}</h3>
      <ForgeRepositoryFields
        repositoryId={repo.id}
        defaultGithubRepository={defaultGithubRepositoryFromIdentity(repo.gitIdentity)}
        value={value}
        onChange={(next) => {
          setValue(next)
          setSaved(false)
        }}
        disabled={busy}
        allowAutomatic
      />
      <p className="text-xs text-muted-foreground">
        Link the checkout to its hosted repository. This changes where PRs are loaded; it does not
        change the Git remote.
      </p>
      {error && (
        <p role="alert" className="break-words text-sm text-destructive">
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="text-xs text-muted-foreground">
          Project connection saved.
        </p>
      )}
      <Button
        type="submit"
        size="sm"
        disabled={
          !connected || busy || !changed || (!!value.connectionId && !value.repository.trim())
        }
      >
        {busy ? 'Verifying…' : 'Save project connection'}
      </Button>
    </form>
  )
}
