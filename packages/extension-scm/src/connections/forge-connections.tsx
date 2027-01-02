import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useApplicationState } from '@dovo/studio-core/state'
import {
  validationMessages,
  parseAgentEnvironment,
  formatAgentEnvironment,
  defaultSecretReference,
  secretReferenceProviders,
  type AgentSecretReference,
} from '@dovo/protocol'
import { decodeResult, decode } from '@dovo/protocol'
import {
  isBitbucketDataCenter,
  switchBitbucketDeployment,
  type BitbucketDeployment,
} from './bitbucket-deployment'
import { CliProfilePicker } from './cli-profile-picker'
import { GithubConnectionStatus } from './github-connection-status'
import { SecretReferenceFields } from './secret-reference-fields'
import { useEffect, useRef } from 'react'
import { Link2, LoaderCircle, Plus, Save } from 'lucide-react'
import {
  forgeConnectionInputSchema,
  forgeConnectionSchema,
  forgeConnectionsSchema,
  forgeLabels,
  forgeProviderSchema,
  isDefaultGithubCliConnectionId,
  responses,
  useWorkspace,
  type ForgeConnection,
  type ForgeProvider,
  clientScopeKey,
} from '@dovo/studio-core'
import {
  Button,
  Disclosure,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  SettingsGroup,
  Textarea,
} from '@dovo/studio-ui'
export function useForgeConnections() {
  const { connected, request, readCache } = useWorkspace()
  const [connections, setConnections] = useApplicationState<ForgeConnection[]>([])
  const [revision, reload] = useApplicationState(0)
  const [loading, setLoading] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const [cacheError, setCacheError] = useApplicationState('')
  useEffect(() => {
    let current = true
    let received = false
    setError('')
    setCacheError('')
    void readCache
      ?.read('scm-connections', forgeConnectionsSchema)
      .then((cached) => {
        if (current && !received && cached) setConnections(cached.value.connections)
      })
      .catch(() => {
        if (current) setCacheError('Could not load saved accounts.')
      })
    setLoading(connected)
    if (connected)
      void request('/api/scm/connections/read', {}, forgeConnectionsSchema)
        .then(async (value) => {
          received = true
          if (!current) return
          setConnections(value.connections)
          try {
            await readCache?.write('scm-connections', value)
          } catch {
            if (current)
              setCacheError('Accounts loaded, but could not be saved for offline access.')
          }
        })
        .catch((error: unknown) => {
          if (current) setError(error instanceof Error ? error.message : String(error))
        })
        .finally(() => {
          if (current) setLoading(false)
        })
    return () => {
      current = false
    }
  }, [connected, request, revision, readCache])
  return {
    connections,
    loading,
    error: error || cacheError,
    reload: () => reload((v) => v + 1),
  }
}
const defaults: Record<ForgeProvider, string> = {
  github: 'https://github.com',
  gitlab: 'https://gitlab.com',
  bitbucket: 'https://api.bitbucket.org/2.0',
  forgejo: '',
  gitea: '',
  'azure-devops': '',
}
const placeholders: Record<ForgeProvider, string> = {
  github: 'https://github.com',
  gitlab: 'https://gitlab.com',
  bitbucket: 'https://api.bitbucket.org/2.0',
  forgejo: 'https://git.example.com',
  gitea: 'https://git.example.com',
  'azure-devops': 'https://dev.azure.com/your-organization',
}
function ConnectionForm({
  value,
  repositoryId,
  onDone,
  onCancel,
}: {
  value?: ForgeConnection
  repositoryId?: string
  onDone: () => void
  onCancel: () => void
}) {
  const uiText = useInterfaceText()

  const { request, connected, snapshot } = useWorkspace()
  const [provider, setProvider] = useApplicationState<ForgeProvider>(value?.provider ?? 'github')
  const [name, setName] = useApplicationState(value?.name ?? '')
  const [baseUrl, setBaseUrl] = useApplicationState(value?.baseUrl ?? defaults.github)
  const [deployment, setDeployment] = useApplicationState<BitbucketDeployment>(
    value?.deployment ?? 'cloud',
  )
  const dataCenter = isBitbucketDataCenter({ provider, deployment })
  const dataCenterSupported =
    snapshot?.bitbucketDataCenterSupported === true || value?.deployment === 'datacenter'
  const [username, setUsername] = useApplicationState(value?.username ?? '')
  const [credential, setCredential] = useApplicationState<ForgeConnection['credential']>(
    value?.credential ?? 'gh',
  )
  const [cliProfile, setCliProfile] = useApplicationState(value?.cliProfile ?? '')
  const [cliTool, setCliTool] = useApplicationState<'fj' | 'tea'>(value?.cliTool ?? 'tea')
  const [token, setToken] = useApplicationState('')
  const [cliEnvironment, setCliEnvironment] = useApplicationState(
    formatAgentEnvironment(value?.cliEnv),
  )
  const [tokenEnv, setTokenEnv] = useApplicationState(value?.tokenEnv ?? '')
  // Saved references are host-private; a replacement is only sent when the user enters one.
  const [secret, setSecret] = useApplicationState<AgentSecretReference | undefined>(undefined)
  const [error, setError] = useApplicationState('')
  const [busy, setBusy] = useApplicationState(false)
  const running = useRef(false)
  const sameAccount =
    value?.provider === provider &&
    (value.deployment ?? 'cloud') === deployment &&
    value.baseUrl === baseUrl.trim().replace(/\/+$/, '') &&
    value.username === (username.trim() || undefined)
  const retainsToken = sameAccount && value?.credential === 'token'
  const retainedSecretName =
    sameAccount && value?.credential === 'reference'
      ? secretReferenceProviders.find((item) => item.id === value.secretProvider)?.name
      : undefined
  let githubHost = ''
  try {
    githubHost = new URL(baseUrl).hostname
  } catch {
    /* The form validates an incomplete URL on save. */
  }
  return (
    <form
      className="grid gap-4"
      aria-label={value ? 'Edit source control connection' : 'New source control connection'}
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault()
        event.stopPropagation()
        if (running.current) return
        let cliEnv: Record<string, string> | undefined
        try {
          if (credential === 'gh-wrapper') cliEnv = parseAgentEnvironment(cliEnvironment)
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause))
          return
        }
        const parsed = decodeResult(forgeConnectionInputSchema, {
          ...(value
            ? {
                id: value.id,
                revision: value.revision,
              }
            : {}),
          name: name.trim() || forgeLabels[provider],
          provider,
          baseUrl: baseUrl.trim(),
          ...(dataCenter ? { deployment } : {}),
          credential,
          cliEnv,
          ...(credential === 'cli' || credential === 'gh'
            ? {
                cliProfile: cliProfile.trim() || undefined,
                cliTool: ['gitea', 'forgejo'].includes(provider) ? cliTool : undefined,
              }
            : {}),
          ...(username.trim()
            ? {
                username: username.trim(),
              }
            : {}),
          ...(credential === 'token' && token.trim()
            ? {
                token: token.trim(),
              }
            : {}),
          ...(credential === 'environment'
            ? {
                tokenEnv: tokenEnv.trim(),
              }
            : {}),
          ...(credential === 'reference' && secret ? { secret } : {}),
        })
        if (!parsed.success) {
          setError(validationMessages(parsed.error)[0] ?? 'Check the connection details.')
          return
        }
        running.current = true
        setBusy(true)
        setError('')
        void request('/api/scm/connections/save', parsed.data, forgeConnectionSchema)
          .then(() => {
            setToken('')
            setSecret(undefined)
            onDone()
          })
          .catch((error: unknown) =>
            setError(error instanceof Error ? error.message : String(error)),
          )
          .finally(() => {
            running.current = false
            setBusy(false)
          })
      }}
    >
      <div>
        <h3 className="text-sm font-semibold">{value ? 'Edit connection' : 'New connection'}</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Account credentials stay on this computer.
        </p>
      </div>
      <fieldset disabled={busy || !connected} className="grid gap-4">
        <legend className="mb-3 text-sm font-medium">{uiText('Connection details')}</legend>
        <FormField label={uiText('Provider')}>
          <Select
            disabled={busy || !connected}
            value={provider}
            onValueChange={(next) => {
              const chosen = decode(forgeProviderSchema, next)
              setProvider(chosen)
              setDeployment('cloud')
              setBaseUrl(defaults[chosen])
              setToken('')
              setUsername('')
              setCliProfile('')
              setSecret(undefined)
              setCredential(chosen === 'github' ? 'gh' : chosen === 'gitlab' ? 'token' : 'cli')
              setError('')
            }}
          >
            <SelectTrigger aria-label="Source control provider" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {forgeProviderSchema.literals.map((kind) => (
                <SelectItem key={kind} value={kind}>
                  {forgeLabels[kind]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
        {provider === 'bitbucket' && dataCenterSupported && (
          <FormField label={uiText('Deployment')}>
            <Select
              disabled={busy || !connected}
              value={deployment}
              onValueChange={(next) => {
                const chosen = next === 'datacenter' ? 'datacenter' : 'cloud'
                const fields = switchBitbucketDeployment(chosen, credential, value)
                setDeployment(chosen)
                setBaseUrl(fields.baseUrl)
                setCredential(fields.credential)
                setUsername(fields.username)
                setToken('')
                setSecret(undefined)
                setError('')
              }}
            >
              <SelectTrigger aria-label={uiText('Bitbucket deployment')} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="cloud">{uiText('Bitbucket Cloud')}</SelectItem>
                <SelectItem value="datacenter">{uiText('Data Center (self-hosted)')}</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
        )}
        {provider === 'bitbucket' && !dataCenterSupported && (
          <p className="text-xs text-muted-foreground">
            {uiText(
              'Self-hosted Bitbucket Data Center needs a newer Dovo version on this computer.',
            )}
          </p>
        )}
        <FormField label={uiText('Connection name')}>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={`${forgeLabels[provider]} · Work`}
            maxLength={100}
          />
        </FormField>
        <FormField label={provider === 'azure-devops' ? 'Organization URL' : uiText('Server URL')}>
          <Input
            required
            type="url"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder={dataCenter ? 'https://bitbucket.example.com' : placeholders[provider]}
            spellCheck={false}
          />
        </FormField>
      </fieldset>
      <fieldset disabled={busy || !connected} className="grid gap-4 border-t pt-4">
        <legend className="text-sm font-medium">{uiText('Authentication')}</legend>
        {provider === 'bitbucket' && !dataCenter && credential !== 'cli' && (
          <FormField label={uiText('Atlassian account email')}>
            <Input
              required
              type="email"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
            />
          </FormField>
        )}
        {provider === 'github' && (
          <FormField label={uiText('Authentication')}>
            <Select
              disabled={busy || !connected}
              value={credential}
              onValueChange={(next) => {
                if (
                  next === 'gh' ||
                  next === 'gh-wrapper' ||
                  next === 'environment' ||
                  next === 'token'
                ) {
                  setCredential(next)
                  setToken('')
                }
              }}
            >
              <SelectTrigger aria-label="Authentication method" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="gh">{uiText('GitHub CLI account')}</SelectItem>
                <SelectItem value="gh-wrapper">
                  {uiText('GitHub CLI wrapper · environment selector')}
                </SelectItem>
                <SelectItem value="environment">
                  {uiText('Token from runtime environment')}
                </SelectItem>
                <SelectItem value="token">{uiText('API token')}</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
        )}
        {provider === 'github' && (credential === 'gh' || credential === 'gh-wrapper') ? (
          <p className="text-xs text-muted-foreground">
            Uses GitHub CLI authentication on this runtime. Sign in there with{' '}
            <code>gh auth login{githubHost ? ` --hostname ${githubHost}` : ''}</code>.
            {credential === 'gh-wrapper' && (
              <>
                {' '}
                Configure the gh wrapper in CLI commands & shell. Selector values are non-secret
                settings shared with paired clients.
              </>
            )}
          </p>
        ) : (
          <>
            {provider !== 'github' && (
              <FormField label={uiText('Authentication')}>
                <Select
                  disabled={busy || !connected}
                  value={credential}
                  onValueChange={(next) => {
                    if (
                      next === 'token' ||
                      next === 'environment' ||
                      next === 'cli' ||
                      (next === 'reference' && provider === 'bitbucket')
                    ) {
                      setCredential(next)
                      setToken('')
                      setSecret(
                        next === 'reference' && !retainedSecretName
                          ? defaultSecretReference('onepassword')
                          : undefined,
                      )
                    }
                  }}
                >
                  <SelectTrigger aria-label="Authentication method" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {provider !== 'gitlab' && !dataCenter && (
                      <SelectItem value="cli">{uiText('Signed-in CLI account')}</SelectItem>
                    )}
                    <SelectItem value="token">{uiText('API token')}</SelectItem>
                    <SelectItem value="environment">
                      {uiText('Runtime environment variable')}
                    </SelectItem>
                    {provider === 'bitbucket' && (
                      <SelectItem value="reference">
                        {uiText('Secret manager reference')}
                      </SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </FormField>
            )}
            {credential === 'cli' ? (
              <>
                {['gitea', 'forgejo'].includes(provider) && (
                  <FormField label={uiText('CLI')}>
                    <Select
                      disabled={busy || !connected}
                      value={cliTool}
                      onValueChange={(v) => setCliTool(v === 'fj' ? 'fj' : 'tea')}
                    >
                      <SelectTrigger aria-label={uiText('CLI')} className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="fj">{uiText('Forgejo CLI (fj)')}</SelectItem>
                        <SelectItem value="tea">{uiText('Gitea CLI (tea)')}</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormField>
                )}

                <p className="text-xs text-muted-foreground">
                  Uses{' '}
                  {provider === 'bitbucket'
                    ? 'gildas/bitbucket-cli (bb)'
                    : provider === 'azure-devops'
                      ? 'az login'
                      : cliTool}{' '}
                  on this runtime. Sign in there first. Credentials stay on the host. Git uses its
                  own credential helper for fj/tea.
                </p>
              </>
            ) : credential === 'reference' ? (
              secret ? (
                <>
                  <SecretReferenceFields
                    value={secret}
                    onChange={setSecret}
                    disabled={busy || !connected}
                  />
                  {retainedSecretName && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="justify-self-start"
                      onClick={() => setSecret(undefined)}
                    >
                      Keep saved {retainedSecretName} reference
                    </Button>
                  )}
                </>
              ) : (
                <div className="grid gap-2">
                  <p className="text-xs text-muted-foreground">
                    {retainedSecretName
                      ? `${retainedSecretName} reference saved on this runtime. It is not shown on other devices.`
                      : uiText('Enter the secret manager reference for this account.')}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="justify-self-start"
                    onClick={() => setSecret(defaultSecretReference('onepassword'))}
                  >
                    {retainedSecretName ? uiText('Replace reference') : uiText('Add reference')}
                  </Button>
                </div>
              )
            ) : credential === 'token' ? (
              <FormField label={retainsToken ? 'Replace token (optional)' : uiText('API token')}>
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  required={!retainsToken}
                  placeholder={
                    retainsToken ? 'Leave blank to keep the saved token' : 'Paste your access token'
                  }
                />
              </FormField>
            ) : (
              <FormField label="Environment variable">
                <Input
                  required
                  value={tokenEnv}
                  onChange={(e) => setTokenEnv(e.target.value)}
                  placeholder="DOVO_FORGE_TOKEN"
                  autoCapitalize="off"
                  spellCheck={false}
                />
              </FormField>
            )}
            {credential !== 'cli' && (
              <p className="text-xs text-muted-foreground">
                {dataCenter
                  ? uiText(
                      'Bitbucket Data Center: use an HTTP access token with repository read and pull request write permission.',
                    )
                  : provider === 'bitbucket'
                    ? 'Bitbucket Cloud: use a scoped API token with repository, pull-request and pipeline access for the features you use.'
                    : provider === 'azure-devops'
                      ? 'Azure DevOps Services: use a personal access token with Code, Work Items and Build permissions for the features you use.'
                      : 'Allow access to the repositories, issues and pipeline actions you use. Add user read access to browse repositories and identify your review requests.'}{' '}
                {credential === 'environment'
                  ? 'Set the variable on the runtime host and restart it.'
                  : credential === 'reference'
                    ? uiText(
                        'The runtime reads the token with its own secret manager login and never returns the token or reference to clients. A rejected token or an explicit refresh reads the reference again.',
                      )
                    : 'The token stays on this runtime and is never returned to clients.'}
              </p>
            )}
          </>
        )}
        {credential === 'gh-wrapper' && (
          <FormField label="Wrapper selectors (NAME=value, one per line)">
            <Textarea
              aria-label="Wrapper selectors"
              value={cliEnvironment}
              onChange={(event) => setCliEnvironment(event.target.value)}
              placeholder="GH_ACCOUNT=work"
              spellCheck={false}
            />
          </FormField>
        )}
        {(credential === 'cli' || credential === 'gh') && (
          <CliProfilePicker
            provider={provider}
            baseUrl={baseUrl}
            cliTool={['gitea', 'forgejo'].includes(provider) ? cliTool : undefined}
            connectionId={value?.id}
            initialRepositoryId={repositoryId}
            value={cliProfile}
            onChange={setCliProfile}
            disabled={busy || !connected}
          />
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onCancel}>
            {uiText('Cancel')}
          </Button>
          <Button type="submit" aria-busy={busy}>
            {busy ? (
              <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />
            ) : (
              <Save aria-hidden="true" />
            )}
            {uiText('Save connection')}
          </Button>
        </div>
      </fieldset>
      <p
        role={error ? 'alert' : 'status'}
        className={`min-h-5 break-words text-sm ${error ? 'text-destructive' : 'text-muted-foreground'}`}
      >
        {error ||
          (busy ? (
            uiText('Saving connection…')
          ) : (
            <span aria-hidden="true" className="invisible">
              {uiText('Saving connection…')}
            </span>
          ))}
      </p>
    </form>
  )
}
function ConnectionsContent({
  onChange,
  repositoryId,
}: {
  onChange?: () => void
  repositoryId?: string
}) {
  const uiText = useInterfaceText()

  const { request, connected, workspace } = useWorkspace()
  const { connections, loading, error, reload } = useForgeConnections()
  const [editing, setEditing] = useApplicationState<ForgeConnection | 'new' | null>(null)
  const [removing, setRemoving] = useApplicationState<string | null>(null)
  const [busy, setBusy] = useApplicationState(false)
  const [failure, setFailure] = useApplicationState('')
  const running = useRef(false)
  const automaticProjects = workspace.repositories.filter(
    (repo) =>
      !repo.kind && (!repo.forge || isDefaultGithubCliConnectionId(repo.forge.connectionId)),
  )
  if (editing)
    return (
      <ConnectionForm
        repositoryId={repositoryId}
        key={editing === 'new' ? 'new' : editing.id}
        value={editing === 'new' ? undefined : editing}
        onCancel={() => setEditing(null)}
        onDone={() => {
          setEditing(null)
          reload()
          onChange?.()
        }}
      />
    )
  return (
    <div className="space-y-5" aria-label="Source control connections">
      {!connected && (
        <p role="status" className="text-xs text-muted-foreground">
          {uiText('Offline · Showing saved accounts. Reconnect this computer to make changes.')}
        </p>
      )}
      {loading && (
        <p role="status" className="text-xs text-muted-foreground">
          Loading connections…
        </p>
      )}
      <SettingsGroup
        title={uiText('Automatic GitHub CLI')}
        description="Runtime default · No saved connection required."
      >
        <article className="grid gap-3 px-4 py-3" aria-label="Automatic GitHub CLI connection">
          <GithubConnectionStatus automatic />
          {automaticProjects.length > 0 ? (
            <div className="border-t border-border-hairline pt-2">
              <Disclosure
                title={`Projects using automatic detection (${automaticProjects.length})`}
              >
                <div className="mt-2 divide-y divide-border-hairline">
                  {automaticProjects.map((repo) => (
                    <div
                      key={repo.id}
                      className="grid gap-1.5 py-2.5 first:pt-0 last:pb-0"
                      aria-label={`Automatic connection for ${repo.name}`}
                    >
                      <p className="break-words text-xs font-medium">
                        {repo.name}
                        {repo.forge?.repository ? ` · ${repo.forge.repository}` : ''}
                      </p>
                      <GithubConnectionStatus
                        key={`${repo.id}:${repo.path}:${repo.forge?.connectionId ?? ''}:${repo.forge?.repository ?? ''}`}
                        connectionId={repo.forge?.connectionId}
                        repositoryId={repo.id}
                      />
                    </div>
                  ))}
                </div>
              </Disclosure>
            </div>
          ) : (
            <p className="border-t border-border-hairline pt-2.5 text-xs text-muted-foreground">
              No projects use automatic detection.
            </p>
          )}
        </article>
      </SettingsGroup>
      <SettingsGroup
        title={uiText('Saved connections')}
        description="Add an account to choose a specific GitHub user or another Git provider."
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <p className="text-xs text-muted-foreground">
            {connections.length
              ? `${connections.length} saved ${connections.length === 1 ? 'account' : 'accounts'} on this computer.`
              : 'No saved connections yet.'}
          </p>
          <Button size="sm" disabled={!connected || busy} onClick={() => setEditing('new')}>
            <Plus className="size-4" />
            Add connection
          </Button>
        </div>
        {connections.map((connection) => {
          const linked = workspace.repositories.filter(
            (r) => r.forge?.connectionId === connection.id,
          )
          return (
            <article key={connection.id} className="grid gap-2.5 px-4 py-3">
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-medium">{connection.name}</p>
                  <p className="break-all text-xs text-muted-foreground">
                    {isBitbucketDataCenter(connection)
                      ? uiText('Bitbucket Data Center')
                      : forgeLabels[connection.provider]}{' '}
                    · {connection.baseUrl}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {linked.length
                      ? `${linked.length} explicitly linked project${linked.length === 1 ? '' : 's'} · Unlink projects before removing`
                      : 'No explicitly linked projects'}{' '}
                    ·{' '}
                    {connection.credential === 'gh'
                      ? `GitHub CLI${connection.cliProfile ? ` · ${connection.cliProfile}` : ''}`
                      : connection.credential === 'gh-wrapper'
                        ? 'GitHub CLI wrapper · Environment selector'
                        : connection.credential === 'environment'
                          ? connection.tokenEnv
                          : connection.credential === 'cli'
                            ? `CLI · ${connection.cliProfile || connection.cliTool || 'az'}`
                            : connection.credential === 'reference'
                              ? `${secretReferenceProviders.find((item) => item.id === connection.secretProvider)?.name ?? 'Secret manager'} reference`
                              : 'Token saved'}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!connected || busy}
                    aria-label={`Edit ${connection.name}`}
                    onClick={() => {
                      setEditing(connection)
                      setRemoving(null)
                      setFailure('')
                    }}
                  >
                    {uiText('Edit')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!connected || busy || !!linked.length}
                    aria-label={`Remove ${connection.name}`}
                    title={
                      linked.length
                        ? 'Disconnect this account from its project settings first'
                        : undefined
                    }
                    onClick={() => setRemoving(connection.id)}
                  >
                    {uiText('Remove')}
                  </Button>
                </div>
              </div>
              {connection.provider === 'github' && (
                <div className="grid gap-2 border-t border-border-hairline pt-2.5">
                  <GithubConnectionStatus key={connection.revision} connectionId={connection.id} />
                  {linked.length > 0 && (
                    <div className="border-t border-border-hairline pt-2">
                      <Disclosure title={`Linked projects (${linked.length})`}>
                        <div className="mt-2 divide-y divide-border-hairline">
                          {linked.map((repo) => (
                            <div
                              key={repo.id}
                              className="grid gap-1.5 py-2.5 first:pt-0 last:pb-0"
                              aria-label={`Connection for ${repo.name}`}
                            >
                              <p className="break-words text-xs font-medium">
                                {repo.name} · {repo.forge?.repository}
                              </p>
                              <GithubConnectionStatus
                                key={`${connection.revision}:${repo.path}:${repo.forge?.repository}`}
                                connectionId={connection.id}
                                repositoryId={repo.id}
                              />
                            </div>
                          ))}
                        </div>
                      </Disclosure>
                    </div>
                  )}
                </div>
              )}
              {removing === connection.id && (
                <div className="flex w-full flex-wrap items-center justify-end gap-2 border-t border-border-hairline pt-2.5">
                  <span className="mr-auto text-xs">
                    {uiText('Remove')} {connection.name} from this runtime?
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setRemoving(null)}
                  >
                    {uiText('Cancel')}
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={busy || !connected}
                    onClick={() => {
                      if (running.current) return
                      running.current = true
                      setBusy(true)
                      setFailure('')
                      void request(
                        '/api/scm/connections/remove',
                        {
                          id: connection.id,
                          revision: connection.revision,
                        },
                        responses.ok,
                      )
                        .then(() => {
                          setRemoving(null)
                          reload()
                          onChange?.()
                        })
                        .catch((error: unknown) =>
                          setFailure(error instanceof Error ? error.message : String(error)),
                        )
                        .finally(() => {
                          running.current = false
                          setBusy(false)
                        })
                    }}
                  >
                    {busy ? uiText('Removing…') : uiText('Remove connection')}
                  </Button>
                </div>
              )}
            </article>
          )
        })}
      </SettingsGroup>
      {(error || failure) && (
        <p role="alert" className="break-words text-xs text-destructive">
          {error || failure}
        </p>
      )}
      {error && (
        <Button variant="outline" size="sm" disabled={loading || !connected} onClick={reload}>
          {uiText('Retry')}
        </Button>
      )}
    </div>
  )
}
export function ForgeConnections({
  onChange,
  repositoryId,
}: {
  onChange?: () => void
  repositoryId?: string
}) {
  const { connection } = useWorkspace()
  return (
    <ConnectionsContent
      key={clientScopeKey(connection)}
      onChange={onChange}
      repositoryId={repositoryId}
    />
  )
}
export function ForgeConnectionsButton({
  onChange,
  repositoryId,
  className,
}: {
  onChange?: () => void
  repositoryId?: string
  className?: string
}) {
  const uiText = useInterfaceText()

  const [open, setOpen] = useApplicationState(false)
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className={className}
        onClick={() => setOpen(true)}
      >
        <Link2 className="size-3.5" />
        {uiText('Connections')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
          <DialogHeader className="shrink-0">
            <DialogTitle>{uiText('Source control')}</DialogTitle>
            <DialogDescription>
              Connect GitHub, Bitbucket, Forgejo, Gitea or Azure DevOps to this runtime.
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            <ForgeConnections onChange={onChange} repositoryId={repositoryId} />
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
