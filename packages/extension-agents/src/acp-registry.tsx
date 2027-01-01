import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useConfirmation } from '@dovo/studio-core'
import { errorText } from '@dovo/extension-tasks/error-text'
import { Disclosure } from '@dovo/studio-ui'
import { useApplicationState } from '@dovo/studio-core/state'
import { useStudioHost, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from './workspace-selector'
import {
  acpAuthenticationSchema,
  acpInspectionSchema,
  acpInstallationSchema,
  acpRegistryResponseSchema,
  acpSessionsSchema,
  modelCatalogSchema,
  mutableArray,
  mutableStruct,
  responses,
  type AcpInstallation,
  type AcpRegistryResponse,
  type Agent,
} from '@dovo/protocol'
import { Schema } from 'effect'
import { useCallback, useEffect, useState } from 'react'
import { TerminalSession } from '@dovo/extension-tasks/terminal-session'
import { Button, ChoicePicker, Input } from '@dovo/studio-ui'
import { Check, KeyRound, RefreshCw, Trash2 } from 'lucide-react'
import { UpdateAllProviders } from './update-all-providers'

const installationsResponseSchema = mutableStruct({
  installations: mutableArray(acpInstallationSchema),
})

const registryAgent: Agent = {
  id: 'registry',
  name: 'ACP registry',
  provider: 'acp',
  endpoint: '',
  model: '',
  instructions: '',
  permission: 'ask',
}

export function AcpRegistrySettings() {
  return <AcpRegistry agent={registryAgent} onChange={() => {}} management />
}

export function AcpRegistry({
  agent,
  onChange,
  management = false,
  showRegistry = true,
}: {
  agent: Agent
  onChange: (agent: Agent) => void
  management?: boolean
  showRegistry?: boolean
}) {
  const uiText = useInterfaceText()

  const { request, connected, refreshRuntimes } = useSelectedWorkspace((store) => ({
    request: store.request,
    connected: store.connected,
    refreshRuntimes: store.refreshRuntimes,
  }))
  const [catalog, setCatalog] = useApplicationState<AcpRegistryResponse | null>(null)
  const [installations, setInstallations] = useApplicationState<AcpInstallation[]>([])
  const [loading, setLoading] = useApplicationState(false)
  const [refresh, setRefresh] = useApplicationState(0)
  const [busyId, setBusyId] = useApplicationState('')
  const [error, setError] = useApplicationState('')
  const [search, setSearch] = useApplicationState('')
  const [managedId, setManagedId] = useApplicationState('')
  const [browseOpen, setBrowseOpen] = useApplicationState(
    () => !agent.acpInstallationId && !agent.endpoint.trim(),
  )

  const confirm = useConfirmation(JSON.stringify([installations, busyId, managedId]))
  useEffect(() => {
    if (!connected) return
    let active = true
    setLoading(true)
    setError('')
    void Promise.allSettled([
      request('/api/agents/acp/registry', {}, acpRegistryResponseSchema, 'POST'),
      request('/api/agents/acp/list', {}, installationsResponseSchema, 'POST'),
    ]).then(([registryResult, installedResult]) => {
      if (!active) return
      if (registryResult.status === 'fulfilled') setCatalog(registryResult.value)
      else setError(errorText(registryResult.reason))
      if (installedResult.status === 'fulfilled')
        setInstallations(installedResult.value.installations)
      else setError(errorText(installedResult.reason))
      setLoading(false)
    })
    return () => {
      active = false
    }
  }, [connected, request, refresh])

  const selectInstallation = (id: string) => {
    if (management) {
      setManagedId(id)
      return
    }
    const acpInstallationId = id === '__custom__' ? undefined : id || undefined
    if (acpInstallationId === agent.acpInstallationId) return
    onChange({
      ...agent,
      acpInstallationId,
      model: '',
      reasoning: '',
      acpMode: undefined,
      acpConfig: undefined,
    })
    setBrowseOpen(false)
  }
  const mutate = async <T,>(
    id: string,
    operation: () => Promise<T>,
    onSuccess?: (value: T) => void,
  ) => {
    setBusyId(id)
    setError('')
    try {
      const value = await operation()
      onSuccess?.(value)
      setRefresh((current) => current + 1)
      void refreshRuntimes().catch((cause: unknown) => setError(errorText(cause)))
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusyId('')
    }
  }
  const selected = installations.find(
    (item) => item.id === (management ? managedId : agent.acpInstallationId),
  )
  const filtered = catalog?.agents.filter((entry) =>
    `${entry.id} ${entry.name} ${entry.description}`.toLowerCase().includes(search.toLowerCase()),
  )

  return (
    <section className="grid gap-3 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2 p-3.5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium">{uiText('ACP agents')}</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {management
              ? 'Install agents from the ACP registry on this computer. To use one in threads, add an agent profile for it.'
              : 'Choose an agent installed on this computer, or run your own ACP command.'}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Refresh ACP registry"
          disabled={!connected || loading || !!busyId}
          onClick={() => setRefresh((current) => current + 1)}
        >
          <RefreshCw size={14} />
        </Button>
      </div>
      {!management && (
        <ChoicePicker
          aria-label={uiText('ACP agent installation')}
          value={agent.acpInstallationId ?? '__custom__'}
          disabled={!connected || !!busyId}
          onValueChange={selectInstallation}
        >
          <option value="__custom__">{uiText('Custom ACP command')}</option>
          {agent.acpInstallationId && !selected && (
            <option value={agent.acpInstallationId}>
              {uiText('Saved installation (not listed)')}
            </option>
          )}
          {installations.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name} · {item.version}
            </option>
          ))}
        </ChoicePicker>
      )}
      {management && (
        <UpdateAllProviders
          registry={catalog}
          installations={installations}
          disabled={!connected || loading || !!busyId}
          onFinished={() => {
            setRefresh((current) => current + 1)
            void refreshRuntimes().catch((cause: unknown) => setError(errorText(cause)))
          }}
        />
      )}
      {management && installations.length > 0 && (
        <ChoicePicker
          aria-label={uiText('Manage installed ACP agent')}
          value={managedId}
          onValueChange={setManagedId}
        >
          <option value="">{uiText('Choose an installed agent to manage')}</option>
          {installations.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name} · {item.version}
            </option>
          ))}
        </ChoicePicker>
      )}
      {selected && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!connected || !!busyId}
          onClick={() =>
            void mutate(selected.id, () =>
              request(
                '/api/agents/acp/install',
                { registryId: selected.registryId },
                acpInstallationSchema,
                'POST',
              ),
            )
          }
        >
          {busyId === selected.id
            ? uiText('Checking…')
            : selected.needsRepair
              ? 'Repair installation'
              : 'Check installation & updates'}
        </Button>
      )}
      {selected?.needsRepair && (
        <p className="text-xs text-muted-foreground">
          This installation points to an old folder. Repair it here; existing threads keep their
          agent.
        </p>
      )}
      {selected && !selected.needsRepair && (
        <AcpAuthentication
          key={`${selected.id}:${selected.installedAt}`}
          installation={selected}
          agent={agent}
          connected={connected}
          disabled={!connected || !!busyId}
          request={request}
        />
      )}
      {showRegistry && (
        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-medium text-muted-foreground">ACP registry</h4>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!connected}
              onClick={() => setBrowseOpen((value) => !value)}
            >
              {browseOpen
                ? uiText('Hide registry')
                : `Browse registry${catalog ? ` · ${catalog.agents.length}` : ''}`}
            </Button>
          </div>
          {browseOpen && (
            <>
              <Input
                aria-label={uiText('Search ACP registry')}
                placeholder={uiText('Search agents…')}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              {loading && (
                <p role="status" className="text-xs text-muted-foreground">
                  {uiText('Loading registered agents…')}
                </p>
              )}
              {!loading && filtered?.length === 0 && !error && (
                <p className="text-xs text-muted-foreground">
                  {search
                    ? 'No agents match this search.'
                    : uiText('No agents are available in this registry.')}
                </p>
              )}
              {filtered && filtered.length > 0 && (
                <div className="divide-y divide-border-hairline border-t border-border-hairline">
                  {filtered.map((entry) => {
                    const installed = installations.find((item) => item.registryId === entry.id)
                    const isBusy = busyId === entry.id || busyId === installed?.id
                    return (
                      <div key={entry.id} className="grid gap-1.5 py-2.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <h5 className="text-control font-medium">{entry.name}</h5>
                            <p className="text-xs text-muted-foreground">
                              {entry.version} · {entry.distribution}
                            </p>
                          </div>
                          {installed ? (
                            <div className="flex shrink-0 items-center gap-1">
                              <Button
                                type="button"
                                variant={
                                  (management ? managedId : agent.acpInstallationId) ===
                                  installed.id
                                    ? 'secondary'
                                    : 'outline'
                                }
                                size="sm"
                                disabled={isBusy || !connected}
                                onClick={() => selectInstallation(installed.id)}
                              >
                                {(management ? managedId : agent.acpInstallationId) ===
                                installed.id ? (
                                  <Check size={13} />
                                ) : null}
                                {management
                                  ? uiText('Manage')
                                  : agent.acpInstallationId === installed.id
                                    ? uiText('Selected')
                                    : uiText('Use')}
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label={`Remove ${entry.name}`}
                                disabled={isBusy || !connected}
                                onClick={async () => {
                                  if (
                                    !(await confirm({
                                      title: `Remove ${entry.name}?`,
                                      description:
                                        'This agent installation will be removed from this computer.',
                                      confirmLabel: 'Remove agent',
                                      destructive: true,
                                    }))
                                  )
                                    return
                                  void mutate(
                                    installed.id,
                                    () =>
                                      request(
                                        '/api/agents/acp/remove',
                                        { id: installed.id },
                                        responses.ok,
                                        'POST',
                                      ),
                                    () => {
                                      if (
                                        (management ? managedId : agent.acpInstallationId) ===
                                        installed.id
                                      )
                                        selectInstallation('__custom__')
                                    },
                                  )
                                }}
                              >
                                <Trash2 size={14} />
                              </Button>
                            </div>
                          ) : (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={isBusy || !connected || !entry.available || !!busyId}
                              onClick={() =>
                                void mutate(
                                  entry.id,
                                  () =>
                                    request(
                                      '/api/agents/acp/install',
                                      { registryId: entry.id },
                                      acpInstallationSchema,
                                      'POST',
                                    ),
                                  (value) => selectInstallation(value.id),
                                )
                              }
                            >
                              {isBusy
                                ? 'Installing…'
                                : entry.available
                                  ? uiText('Install')
                                  : uiText('Unavailable')}
                            </Button>
                          )}
                        </div>
                        <p className="text-xs leading-5 text-muted-foreground">
                          {entry.description}
                        </p>
                        {!entry.available && !installed && (
                          <p className="text-xs text-muted-foreground">
                            Not available on this computer.
                          </p>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}
      {!!error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}

type Request = WorkspaceContextValue['request']
function AcpAuthentication({
  installation,
  agent,
  connected,
  disabled,
  request,
}: {
  installation: AcpInstallation
  agent: Agent
  connected: boolean
  disabled: boolean
  request: Request
}) {
  const uiText = useInterfaceText()

  const { browser } = useStudioHost()
  const [methods, setMethods] = useApplicationState<Schema.Schema.Type<
    typeof acpInspectionSchema
  > | null>(null)
  const [terminal, setTerminal] = useApplicationState<string | null>(null)
  const [busyId, setBusyId] = useApplicationState('')
  const [callbackUrl, setCallbackUrl] = useState('')
  const [notice, setNotice] = useApplicationState('')
  const [error, setError] = useApplicationState('')
  const [sessions, setSessions] = useApplicationState<Schema.Schema.Type<
    typeof acpSessionsSchema
  > | null>(null)
  const [sessionsBusy, setSessionsBusy] = useApplicationState(false)
  const [sessionsError, setSessionsError] = useApplicationState('')
  const confirm = useConfirmation(JSON.stringify([installation.id, sessionsBusy, disabled]))
  const refreshMethods = useCallback(async () => {
    const value = await request(
      '/api/agents/acp/inspect',
      { id: installation.id },
      acpInspectionSchema,
      'POST',
    )
    setMethods(value)
    setTerminal(value.terminal?.id ?? null)
  }, [installation.id, request])

  useEffect(() => {
    if (!connected) return
    let active = true
    void refreshMethods().catch((cause: unknown) => {
      if (active) setError(errorText(cause))
    })
    return () => {
      active = false
    }
  }, [connected, refreshMethods])

  const waiting = methods?.authentication?.status === 'waiting'
  useEffect(() => {
    if (!connected || !waiting) return
    let active = true
    const poll = async () => {
      try {
        await refreshMethods()
      } catch (cause) {
        if (active) setError(errorText(cause))
      }
      if (active) timer = setTimeout(() => void poll(), 1500)
    }
    let timer = setTimeout(() => void poll(), 500)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [connected, waiting, refreshMethods])

  const run = async (label: string, operation: () => Promise<unknown>) => {
    setBusyId(label)
    setNotice('')
    setError('')
    try {
      const value = await operation()
      const terminalIssued =
        typeof value === 'object' && value !== null && 'terminal' in value && value.terminal != null
      setNotice(
        label === 'cancel'
          ? 'Sign-in cancelled.'
          : label === 'callback'
            ? 'Browser response sent to the server.'
            : label === 'logout'
              ? 'Sign-out request completed.'
              : terminalIssued
                ? 'Complete sign-in in the terminal, then check the connection.'
                : 'Sign-in started. Follow the instructions below.',
      )
      await refreshMethods()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusyId('')
    }
  }
  const loadSessions = async (cursor?: string, append = false) => {
    setSessionsBusy(true)
    setSessionsError('')
    try {
      const value = await request(
        '/api/agents/acp/sessions',
        { id: installation.id, ...(cursor ? { cursor } : {}) },
        acpSessionsSchema,
        'POST',
      )
      setSessions((current) =>
        append && current
          ? { ...value, sessions: [...current.sessions, ...value.sessions] }
          : value,
      )
    } catch (cause) {
      setSessionsError(errorText(cause))
    } finally {
      setSessionsBusy(false)
    }
  }
  const deleteSession = async (sessionId: string) => {
    if (
      !(await confirm({
        title: 'Delete ACP session?',
        description: 'This permanently deletes the session and its saved context.',
        confirmLabel: 'Delete session',
        destructive: true,
      }))
    )
      return
    setSessionsBusy(true)
    setSessionsError('')
    try {
      await request(
        '/api/agents/acp/sessions/delete',
        { id: installation.id, sessionId },
        responses.ok,
        'POST',
      )
      await loadSessions()
    } catch (cause) {
      setSessionsError(errorText(cause))
    } finally {
      setSessionsBusy(false)
    }
  }
  const closeTerminal = async () => {
    if (!terminal) return
    setBusyId('terminal')
    try {
      await request('/api/terminals/close', { id: terminal }, responses.ok, 'POST')
      setTerminal(null)
      setNotice('Sign-in terminal closed. Check whether authentication completed.')
      await refreshMethods()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusyId('')
    }
  }
  const checkConnection = async () => {
    setBusyId('probe')
    setError('')
    try {
      const catalog = await request(
        '/api/agents/models',
        {
          provider: 'acp',
          endpoint: agent.endpoint,
          args: agent.args,
          env: agent.env,
          executablePath: agent.executablePath,
          model: agent.model,
          acpInstallationId: installation.id,
          acpMode: agent.acpMode,
          acpConfig: agent.acpConfig,
        },
        modelCatalogSchema,
      )
      setNotice(`Connection check succeeded · ${catalog.models.length} model choices.`)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusyId('')
    }
  }

  return (
    <div className="grid gap-2 border-t border-border-hairline pt-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 text-xs font-medium">
          <KeyRound size={13} aria-hidden="true" /> Sign-in
        </h4>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={uiText('Refresh sign-in status')}
          title={uiText('Refresh sign-in status')}
          disabled={!connected || !!busyId}
          onClick={() =>
            void refreshMethods().catch((cause: unknown) => setError(errorText(cause)))
          }
        >
          <RefreshCw size={14} />
        </Button>
      </div>
      {!methods && !error && (
        <p role="status" className="text-xs text-muted-foreground">
          Checking available sign-in methods…
        </p>
      )}
      {methods &&
        methods.authMethods.length === 0 &&
        !methods.terminal &&
        !methods.authentication && (
          <p className="text-xs text-muted-foreground">No sign-in method is currently available.</p>
        )}
      {methods?.authentication && (
        <div className="grid gap-2" role="status">
          <p className="text-xs text-muted-foreground">
            {waiting
              ? uiText('Waiting for sign-in…')
              : methods.authentication.status === 'completed'
                ? uiText('Sign-in completed. Check the connection to verify access.')
                : methods.authentication.error}
          </p>
          {methods.authentication.urls.map((url) => (
            <a
              key={url}
              href={url}
              onClick={(event) => {
                if (!browser) return
                event.preventDefault()
                void browser({ action: 'external', key: `acp:${installation.id}`, url }).catch(
                  (cause: unknown) => setError(errorText(cause)),
                )
              }}
              target="_blank"
              rel="noreferrer"
              className="text-xs text-primary underline"
            >
              Open sign-in in browser · {new URL(url).hostname}
            </a>
          ))}
          {!!methods.authentication.output && (
            <pre className="overflow-x-auto whitespace-pre-wrap break-all text-xs text-muted-foreground">
              {methods.authentication.output}
            </pre>
          )}
          {waiting && (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                void run('cancel', () =>
                  request(
                    '/api/agents/acp/authenticate/cancel',
                    { id: installation.id },
                    responses.ok,
                    'POST',
                  ),
                )
              }
            >
              {uiText('Cancel sign-in')}
            </Button>
          )}
          {waiting &&
            methods.authentication.urls.some((url) =>
              new URL(url).searchParams.has('redirect_uri'),
            ) && (
              <div className="grid gap-2">
                <p className="text-xs text-muted-foreground">
                  If your browser returns to an unreachable localhost page, copy its full address
                  here to finish sign-in on this server.
                </p>
                <Input
                  aria-label={uiText('Browser sign-in callback URL')}
                  placeholder="http://localhost:…?code=…"
                  autoComplete="off"
                  value={callbackUrl}
                  onChange={(event) => setCallbackUrl(event.target.value)}
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!callbackUrl.trim() || !!busyId}
                  onClick={() =>
                    void run('callback', async () => {
                      await request(
                        '/api/agents/acp/authenticate/callback',
                        { id: installation.id, url: callbackUrl.trim() },
                        responses.ok,
                        'POST',
                      )
                      setCallbackUrl('')
                    })
                  }
                >
                  {uiText('Complete remote sign-in')}
                </Button>
              </div>
            )}
        </div>
      )}
      {methods?.authMethods.map((method) => (
        <div key={method.id} className="flex items-center justify-between gap-3">
          <span className="min-w-0 text-xs text-muted-foreground">
            {method.name}
            {method.description ? ` · ${method.description}` : ''}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled || !!busyId || !!terminal}
            onClick={() =>
              void run(method.id, () =>
                request(
                  '/api/agents/acp/authenticate',
                  {
                    id: installation.id,
                    methodId: method.id,
                    background: method.type !== 'terminal',
                  },
                  acpAuthenticationSchema,
                  'POST',
                ),
              )
            }
          >
            {busyId === method.id
              ? uiText('Waiting…')
              : method.type === 'terminal'
                ? uiText('Open terminal')
                : uiText('Sign in')}
          </Button>
        </div>
      ))}
      {methods?.canLogout && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled || !!busyId || !!terminal}
          onClick={() =>
            void run('logout', () =>
              request('/api/agents/acp/logout', { id: installation.id }, responses.ok, 'POST'),
            )
          }
        >
          {uiText('Sign out')}
        </Button>
      )}
      <Disclosure title={<> Saved agent sessions </>}>
        <div className="mt-2 grid gap-2">
          <p className="text-muted-foreground">
            Sessions this agent keeps on the computer, including their saved context.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="justify-self-start"
            disabled={disabled || sessionsBusy}
            onClick={() => void loadSessions()}
          >
            {sessionsBusy ? uiText('Loading…') : `${sessions ? 'Refresh' : 'Load'} agent sessions`}
          </Button>
          {sessions && !sessions.sessions.length && (
            <p className="text-muted-foreground">No saved sessions.</p>
          )}
          {sessions && (
            <div className="divide-y divide-border-hairline border-t border-border-hairline">
              {sessions.sessions.map((session) => (
                <div
                  key={session.sessionId}
                  className="flex items-start justify-between gap-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="break-words text-xs font-medium">
                      {session.title || session.sessionId}
                    </p>
                    <p className="break-all text-xs text-muted-foreground">{session.cwd}</p>
                  </div>
                  {sessions.canDelete && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={sessionsBusy || disabled}
                      onClick={() => void deleteSession(session.sessionId)}
                    >
                      {uiText('Delete')}
                    </Button>
                  )}
                </div>
              ))}
              {!!sessions.nextCursor && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={sessionsBusy || disabled}
                  onClick={() => void loadSessions(sessions.nextCursor, true)}
                >
                  {uiText('Load more')}
                </Button>
              )}
            </div>
          )}
          {!!sessionsError && (
            <p role="alert" className="text-xs text-destructive">
              {sessionsError}
            </p>
          )}
        </div>
      </Disclosure>
      {!!terminal && (
        <div className="grid gap-2">
          <p className="text-xs text-muted-foreground">
            {uiText('Complete sign-in in the terminal, then check the connection.')}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || !!busyId}
            onClick={() => void closeTerminal()}
          >
            {uiText('Stop sign-in terminal')}
          </Button>
          <div className="flex h-64 min-h-0 overflow-hidden rounded border">
            <TerminalSession id={terminal} active />
          </div>
        </div>
      )}
      {!terminal && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || !!busyId}
          onClick={() => void checkConnection()}
        >
          {busyId === 'probe' ? uiText('Checking…') : uiText('Check connection')}
        </Button>
      )}
      {!!notice && (
        <p role="status" className="text-xs text-muted-foreground">
          {notice}
        </p>
      )}
      {!!error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
