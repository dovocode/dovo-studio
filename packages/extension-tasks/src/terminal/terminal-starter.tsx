import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Folder, House, Terminal } from 'lucide-react'
import { Schema } from 'effect'
import {
  terminalShellsResponseSchema,
  randomUUID,
  RuntimeRequestError,
  runtimeComputerName,
  type CreateWorkspaceTerminal,
  type RuntimeOverview,
} from '@dovo/protocol'
import { StartupHeading } from '../task-creation/startup-heading'
import { TerminalCheckoutControls, useTerminalCheckout } from './terminal-checkout'
import { TerminalParentPicker } from './terminal-parent-picker'
import { TerminalRecoveryControl } from './terminal-recovery-control'
import { responses, useAppPreferences, useWorkspace } from '@dovo/studio-core'
import {
  Button,
  ChoicePicker,
  ComposerSurface,
  ComposerSubmit,
  ComposerTextarea,
  ComposerWorkspaceBar,
  ProjectIcon,
} from '@dovo/studio-ui'

export function TerminalStarter({
  computers,
  onOpen,
}: {
  computers: readonly RuntimeOverview[]
  onOpen: (target: { runtimeId: string; id: string }) => void
}) {
  const store = useWorkspace()
  const commandField = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    commandField.current?.focus()
  }, [])
  const { minimalComposer } = useAppPreferences()
  const [editorFocused, setEditorFocused] = useState(false)
  const [runtimeId, setRuntimeId] = useState(
    store.activeRuntimeId ?? computers[0]?.profile.id ?? '',
  )
  const [repositoryId, setRepositoryId] = useState('')
  const [command, setCommand] = useState('')
  const [parentTerminalId, setParentTerminalId] = useState('')
  const [shellId, setShellId] = useState('default')
  const [rememberSession, setRememberSession] = useState(true)
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState<{ runtimeId: string; id: string }>()
  const [error, setError] = useState('')
  const [shellRetry, setShellRetry] = useState(0)
  const [catalog, setCatalog] = useState<{
    ownerId: string
    data?: Schema.Schema.Type<typeof terminalShellsResponseSchema>
    error?: string
  }>({ ownerId: '' })
  const owner = computers.find((entry) => entry.profile.id === runtimeId)
  const profile = owner?.profile
  const connected = owner?.connected ?? false
  const checkout = useTerminalCheckout({ owner, repositoryId })
  const readRuntime = store.readRuntime
  const attempt = useRef<{ key: string; id: string }>(undefined)
  const launching = useRef(false)
  // Activity pauses effects while hidden. Keep the result and open it only when this
  // starter is visible again, without losing a completed launch or stealing navigation.
  useEffect(() => {
    if (created) onOpen(created)
  }, [created, onOpen])
  useEffect(() => {
    let current = true
    setCatalog({ ownerId: runtimeId })
    if (!profile || !connected) return
    void readRuntime(profile, '/api/terminals/shells', {}, terminalShellsResponseSchema, 'POST')
      .then((data) => {
        if (!current) return
        setCatalog({ ownerId: runtimeId, data })
        setShellId((selected) =>
          data.shells.some((shell) => shell.id === selected) ? selected : 'default',
        )
      })
      .catch((cause: unknown) => {
        if (current)
          setCatalog({
            ownerId: runtimeId,
            error: cause instanceof Error ? cause.message : String(cause),
          })
      })
    return () => {
      current = false
    }
  }, [runtimeId, connected, shellRetry, readRuntime])
  const shells = catalog.ownerId === runtimeId ? catalog.data?.shells : undefined
  const shellReady = !!shells?.some((shell) => shell.id === shellId)
  const pickerClass = 'h-7 w-auto max-w-full border-0 bg-transparent bg-none text-xs shadow-none'
  return (
    <div className="startup-draft flex h-full min-h-0 w-full flex-col overflow-y-auto text-left">
      <StartupHeading heading="Start a terminal">
        <div
          role="group"
          aria-label="Start a terminal"
          className="mt-1 flex max-w-full flex-wrap items-center justify-center gap-2"
        >
          <button
            type="button"
            aria-label="Start in home folder"
            aria-pressed={!repositoryId}
            disabled={busy || !connected}
            onClick={() => {
              setRepositoryId('')
              setError('')
            }}
            className={`startup-no-project inline-flex items-center justify-center gap-1.5 rounded-xl border px-3.5 text-control outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 ${
              !repositoryId
                ? 'border-border bg-card font-medium text-foreground'
                : 'border-border/70 bg-card/70 text-muted-foreground hover:border-border hover:bg-accent/50 hover:text-foreground'
            }`}
          >
            <House className="size-4" aria-hidden="true" /> Home folder
          </button>
          <div
            data-selected={!!repositoryId || undefined}
            className={`startup-project-selector inline-flex min-w-0 max-w-full items-stretch rounded-xl border transition-colors ${
              repositoryId
                ? 'border-border bg-card font-medium text-foreground'
                : 'border-border/70 bg-card/70 text-muted-foreground hover:border-border hover:bg-accent/50 hover:text-foreground'
            }`}
          >
            <ChoicePicker
              aria-label="Terminal working directory"
              icons={Object.fromEntries([
                ['', <Folder className="size-4" />],
                ...(owner?.snapshot?.workspace.repositories ?? []).map((repo) => [
                  repo.id,
                  <ProjectIcon repository={repo} className="size-4" />,
                ]),
              ])}
              className="h-9 w-auto max-w-full border-0 bg-transparent bg-none text-control shadow-none"
              value={repositoryId}
              disabled={busy || !connected}
              onValueChange={(id) => {
                setRepositoryId(id)
                setError('')
              }}
            >
              <option value="">Choose project</option>
              {owner?.snapshot?.workspace.repositories
                .filter((repo) => repo.kind !== 'scratch')
                .map((repo) => (
                  <option key={repo.id} value={repo.id}>
                    {repo.name}
                  </option>
                ))}
            </ChoicePicker>
          </div>
        </div>
      </StartupHeading>
      <div className="mb-auto w-full shrink-0 pb-8">
        <div
          className="task-composer"
          onBlurCapture={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setEditorFocused(false)
          }}
        >
          <ComposerSurface
            aria-label="New workspace terminal"
            compact={!!minimalComposer && !editorFocused && !command.trim()}
            aria-busy={busy}
            error={error}
            controls={
              <ChoicePicker
                aria-label="Terminal shell"
                icons={Object.fromEntries(
                  (shells ?? []).map((shell) => [shell.id, <Terminal className="size-3.5" />]),
                )}
                className={pickerClass}
                value={shellId}
                disabled={busy || !connected || !shells}
                onValueChange={setShellId}
              >
                {!shells && (
                  <option value="default">
                    {connected && !catalog.error ? 'Loading shells…' : 'Default shell'}
                  </option>
                )}
                {shells?.map((shell) => (
                  <option key={shell.id} value={shell.id}>
                    {shell.label}
                  </option>
                ))}
              </ChoicePicker>
            }
            actions={
              <ComposerSubmit
                aria-label="Open terminal"
                title="Open terminal"
                busy={busy}
                disabled={busy || !connected || !shellReady || !checkout.ready}
              />
            }
            onSubmit={(event) => {
              event.preventDefault()
              if (!profile || !connected || launching.current || !shellReady || !checkout.ready)
                return
              if (parentTerminalId && !owner?.snapshot?.terminalChildrenSupported) {
                setError('Update this computer to launch a child terminal or choose no parent.')
                return
              }
              const input: CreateWorkspaceTerminal = {
                ...(parentTerminalId ? { parentTerminalId } : {}),
                rememberSession:
                  rememberSession && owner?.snapshot?.terminalRecoverySupported === true,
                repositoryId: repositoryId || undefined,
                command: command.trim() ? command : undefined,
                shellId,
                ...checkout.input,
              }
              const key = JSON.stringify([
                runtimeId,
                profile.connection.address,
                profile.connection.token,
                input,
              ])
              if (attempt.current?.key !== key) attempt.current = { key, id: randomUUID() }
              if (owner?.snapshot?.workspaceTerminalRequestIdSupported)
                input.requestId = attempt.current.id
              launching.current = true
              setBusy(true)
              setError('')
              void readRuntime(
                profile,
                '/api/terminals/workspace',
                input,
                responses.terminal,
                'POST',
              )
                .then((session) => setCreated({ runtimeId, id: session.id }))
                .catch((cause: unknown) => {
                  launching.current = false
                  if (cause instanceof RuntimeRequestError && cause.mutationRejected)
                    attempt.current = undefined
                  setError(cause instanceof Error ? cause.message : String(cause))
                  setBusy(false)
                })
            }}
          >
            <ComposerTextarea
              aria-label="Startup command"
              ref={commandField}
              preview={false}
              placeholder="Run a command, or open a shell…"
              maxLength={20000}
              value={command}
              disabled={busy}
              onFocus={() => setEditorFocused(true)}
              onChange={(event) => setCommand(event.target.value)}
            />
          </ComposerSurface>
          <ComposerWorkspaceBar>
            <TerminalRecoveryControl
              enabled={rememberSession}
              snapshot={owner?.snapshot}
              disabled={busy}
              onChange={setRememberSession}
            />
            <ChoicePicker
              aria-label="Terminal computer"
              className={pickerClass}
              value={runtimeId}
              disabled={busy}
              onValueChange={(id) => {
                setRuntimeId(id)
                setParentTerminalId('')
                setRepositoryId('')
                setShellId('default')
                setError('')
              }}
            >
              {!computers.length && <option value="">No paired computers</option>}
              {computers.map((entry) => (
                <option key={entry.profile.id} value={entry.profile.id}>
                  {runtimeComputerName(entry)}
                  {entry.connected ? '' : ' · offline'}
                </option>
              ))}
            </ChoicePicker>
            <TerminalParentPicker
              snapshot={owner?.snapshot}
              value={parentTerminalId}
              onChange={setParentTerminalId}
              disabled={busy || !connected}
            />
            <TerminalCheckoutControls checkout={checkout} disabled={busy || !connected} />
          </ComposerWorkspaceBar>
        </div>
        {!connected && (
          <div className="mx-auto mt-3 w-full max-w-[calc(var(--chat-max)+2*var(--studio-chat-gutter))] px-[var(--studio-chat-gutter)]">
            <p
              role="status"
              className="rounded-xl border border-border/70 bg-card px-3.5 py-2.5 text-micro text-muted-foreground"
            >
              {owner
                ? 'Computer offline. Reconnect to open a terminal.'
                : 'Pair a computer to open a terminal.'}
            </p>
          </div>
        )}
        {connected && catalog.ownerId === runtimeId && catalog.error && (
          <div className="mx-auto mt-3 w-full max-w-[calc(var(--chat-max)+2*var(--studio-chat-gutter))] px-[var(--studio-chat-gutter)]">
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
            >
              <span>Could not load shells: {catalog.error}</span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2.5 text-micro"
                onClick={() => setShellRetry((value) => value + 1)}
              >
                Retry shells
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
