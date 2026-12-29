import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useApplicationState } from '@dovo/studio-core/state'
import {
  executableSourceLabel,
  launchChangedSinceConnection,
  type ProviderLaunch,
  type SettingsScope,
} from '@dovo/protocol'
import {
  responses,
  type Agent,
  type ProviderStatus,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from './workspace-selector'
import { Button } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { Check, CircleCheck, CircleX, Copy } from 'lucide-react'
import { useState } from 'react'

const PROVIDER_SETUP_COMMANDS: Partial<
  Record<Agent['provider'], { label: string; command: string }>
> = {
  claude: {
    label: 'Install & sign in to Claude Code',
    command: 'npm install -g @anthropic-ai/claude-code && claude',
  },
  codex: {
    label: 'Install & sign in to Codex CLI',
    command: 'npm install -g @openai/codex && codex login',
  },
  opencode: {
    label: 'Install OpenCode CLI',
    command: 'npm install -g opencode-ai',
  },
  cursor: {
    label: 'Sign in to Cursor CLI',
    command: 'cursor-agent login',
  },
  copilot: {
    label: 'Sign in to GitHub Copilot CLI',
    command: 'gh auth login',
  },
  pi: {
    label: 'Install Pi coding agent',
    command: 'npm install -g --ignore-scripts @earendil-works/pi-coding-agent',
  },
  hermes: {
    label: 'Sign in to Hermes CLI',
    command: 'hermes login',
  },
  vibe: {
    label: 'Install Mistral Vibe CLI',
    command: 'uv tool install mistral-vibe && vibe',
  },
  grok: {
    label: 'Sign in to Grok CLI',
    command: 'grok auth login',
  },
}

const selectProviderCheckWorkspace = (store: WorkspaceContextValue) => ({
  connected: store.connected,
  request: store.request,
})

function LaunchReport({ launch }: { launch: ProviderLaunch }) {
  const uiText = useInterfaceText()
  const { lastConnected } = launch
  const rows: Array<[label: string, value: string]> = [
    [uiText('Computer'), launch.computer],
    [uiText('Executable'), launch.executable ?? `${launch.command} (${uiText('not found')})`],
    ...(launch.version ? [[uiText('Version'), launch.version] as [string, string]] : []),
    ...(launch.source
      ? [
          [uiText('Found through'), uiText(executableSourceLabel(launch.source))] as [
            string,
            string,
          ],
        ]
      : []),
    [
      uiText('Last successful connection'),
      lastConnected
        ? `${new Date(lastConnected.at).toLocaleString()} · ${lastConnected.by === 'turn' ? uiText('Thread turn') : uiText('Provider check')}`
        : uiText('None since Studio started on this computer'),
    ],
  ]
  return (
    <div className="space-y-1.5 rounded-lg border border-border/60 bg-muted/40 p-2.5">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="break-all text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      {lastConnected && launchChangedSinceConnection(launch) && (
        <p className="text-muted-foreground">
          {uiText('The last connection used another executable:')}{' '}
          <span className="break-all">{lastConnected.executable}</span>
        </p>
      )}
    </div>
  )
}

export function ProviderCheck({
  agent,
  repositoryId,
  settingsScope,
  inline = false,
}: {
  agent: Agent
  repositoryId?: string
  settingsScope?: SettingsScope
  inline?: boolean
}) {
  const uiText = useInterfaceText()

  const { connected, request } = useSelectedWorkspace(selectProviderCheckWorkspace)
  const [result, setResult] = useApplicationState<ProviderStatus | null>(null)
  const [error, setError] = useApplicationState('')
  const [busy, setBusy] = useApplicationState(false)
  const [copied, setCopied] = useState(false)
  const setup = PROVIDER_SETUP_COMMANDS[agent.provider]
  function check() {
    setBusy(true)
    setError('')
    setResult(null)
    void request(
      '/api/agents/probe',
      {
        id: agent.id,
        repositoryId,
        settingsScope,
      },
      responses.provider,
    )
      .then(setResult)
      .catch((error: unknown) => setError(error instanceof Error ? error.message : String(error)))
      .finally(() => setBusy(false))
  }
  const copyCommand = () => {
    if (!setup) return
    void copyTextToClipboard(setup.command).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    })
  }
  const statusDetails = (
    <>
      {result && (
        <div role="status" className="space-y-2 text-xs">
          <p className="flex items-start gap-2">
            {result.available ? (
              <CircleCheck aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-primary" />
            ) : (
              <CircleX aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-destructive" />
            )}
            <span className="min-w-0 break-words">
              <span className="font-medium text-foreground">
                {result.available ? uiText('Ready') : 'Not available'}
              </span>
              {result.detail ? ` · ${result.detail}` : ''}
            </span>
          </p>
          {result.launch && <LaunchReport launch={result.launch} />}
          {!result.available && setup && (
            <div className="rounded-lg border border-border/60 bg-muted/40 p-2.5">
              <p className="mb-1.5 font-medium text-foreground">{setup.label}</p>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <code className="break-all rounded bg-background px-2 py-1 font-mono text-micro text-foreground">
                  {setup.command}
                </code>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 px-2 text-micro"
                    onClick={copyCommand}
                  >
                    {copied ? (
                      <Check aria-hidden="true" className="size-3" />
                    ) : (
                      <Copy aria-hidden="true" className="size-3" />
                    )}
                    {copied ? uiText('Copied') : 'Copy command'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-micro"
                    disabled={!connected || busy}
                    onClick={check}
                  >
                    Re-check
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </>
  )
  if (inline) {
    return (
      <div className="space-y-2.5 px-5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-control font-medium text-foreground">Installation & sign-in</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              Verify the saved profile’s provider CLI and login on the connected computer.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!connected || busy}
            onClick={check}
          >
            {busy ? uiText('Checking…') : uiText('Check provider')}
          </Button>
        </div>
        {statusDetails}
      </div>
    )
  }
  return (
    <div className="mt-3 space-y-3">
      <p className="leading-relaxed">
        Checks the saved profile on the connected computer to confirm its provider is installed and
        signed in. Unsaved changes are not included.
      </p>
      <Button size="sm" variant="outline" disabled={!connected || busy} onClick={check}>
        {busy ? uiText('Checking…') : uiText('Check provider')}
      </Button>
      {statusDetails}
    </div>
  )
}
