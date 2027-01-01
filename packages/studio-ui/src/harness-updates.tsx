import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  adapterDiagnosticsSchema,
  codexNetworkDiagnosticSchema,
  type CodexNetworkDiagnostic,
  type AdapterDiagnostic,
} from '@dovo/protocol'
import { useApplicationState } from '@dovo/studio-core/state'
import { useWorkspace, useAppPreferences } from '@dovo/studio-core'
import { Button } from './components/ui/button'
import { Disclosure } from './disclosure'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './components/ui/select'
import { useCallback, useEffect, useRef } from 'react'

export function diagnosticVersion(item: Pick<AdapterDiagnostic, 'available' | 'installedVersion'>) {
  return item.available ? item.installedVersion || 'Version unknown' : 'Unavailable'
}

const DEFAULT_CODEX = '__default__'
export function HarnessUpdates() {
  const uiText = useInterfaceText()

  const { providerUpdateChecks } = useAppPreferences()
  const { connected, request, workspace } = useWorkspace()
  const [items, setItems] = useApplicationState<AdapterDiagnostic[]>([])
  const [busy, setBusy] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const [network, setNetwork] = useApplicationState<CodexNetworkDiagnostic | undefined>(undefined)
  const [networkAgentId, setNetworkAgentId] = useApplicationState('')
  const codexAgents = workspace.agents.filter((agent) => agent.provider === 'codex')
  const [networkBusy, setNetworkBusy] = useApplicationState(false)
  const generation = useRef(0)
  const check = useCallback(async () => {
    const attempt = ++generation.current
    setBusy(true)
    setError('')
    try {
      const value = await request(
        '/api/agents/updates',
        { checkUpdates: providerUpdateChecks },
        adapterDiagnosticsSchema,
      )
      if (attempt === generation.current) setItems(value)
    } catch (error) {
      if (attempt === generation.current) setError(String(error))
    } finally {
      if (attempt === generation.current) setBusy(false)
    }
  }, [request, providerUpdateChecks])
  useEffect(() => {
    if (connected) void check()
    return () => {
      generation.current++
    }
  }, [connected, check])
  return (
    <section className="space-y-3 rounded-xl border p-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-medium">Provider diagnostics</h3>
        <Button
          size="sm"
          variant="outline"
          disabled={!connected || busy}
          onClick={() => void check()}
        >
          {busy
            ? uiText('Checking…')
            : providerUpdateChecks
              ? uiText('Check for updates')
              : 'Check installed versions'}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Checks installed versions on this server. Updates are installed separately on the host;
        bundled SDKs update with Dovo.
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={networkAgentId || DEFAULT_CODEX}
          disabled={!connected || networkBusy}
          onValueChange={(value) => {
            setNetworkAgentId(value === DEFAULT_CODEX ? '' : value)
            setNetwork(undefined)
          }}
        >
          <SelectTrigger aria-label={uiText('Codex diagnostic profile')} className="w-56 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={DEFAULT_CODEX}>{uiText('Default Codex executable')}</SelectItem>
            {codexAgents.map((agent) => (
              <SelectItem key={agent.id} value={agent.id}>
                {agent.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          size="sm"
          variant="outline"
          disabled={!connected || networkBusy}
          onClick={async () => {
            const attempt = generation.current
            setNetworkBusy(true)
            setError('')
            try {
              const result = await request(
                '/api/agents/codex/network-diagnostics',
                networkAgentId ? { agentId: networkAgentId } : {},
                codexNetworkDiagnosticSchema,
              )
              if (attempt === generation.current) setNetwork(result)
            } catch (error) {
              if (attempt === generation.current) setError(String(error))
            } finally {
              setNetworkBusy(false)
            }
          }}
        >
          {networkBusy ? uiText('Testing Codex network…') : uiText('Test Codex network')}
        </Button>
      </div>
      {network && (
        <div role="status" className="space-y-2 text-xs">
          <p>
            {network.ok
              ? uiText('Network diagnostic completed')
              : uiText('Network diagnostic failed')}{' '}
            · {(network.durationMs / 1000).toFixed(1)}s
          </p>
          <pre className="overflow-x-auto whitespace-pre-wrap">{network.output}</pre>
        </div>
      )}
      {items.map((item) => (
        <Disclosure
          key={item.id}
          title={`${item.name} · ${diagnosticVersion(item)} · ${
            item.updateStatus === 'update-available'
              ? `Update available: ${item.latestVersion}`
              : item.updateStatus === 'current'
                ? 'Up to date'
                : item.updateStatus === 'ahead'
                  ? 'Ahead of latest release'
                  : 'Version not confirmed'
          }`}
        >
          <p className="mt-2 text-xs text-muted-foreground">
            {item.detail} {item.guidance}
          </p>
        </Disclosure>
      ))}
    </section>
  )
}
