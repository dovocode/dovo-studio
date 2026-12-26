import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import {
  canInstallMarketplaceItem,
  type BrowserPhonePairingHandoff,
  type DailyApiSpendSummary,
  type LarkConnectorConfig,
  type LocalModelServer,
  type MarketplaceCatalogItem,
  type MarketplaceSource,
  type ProxyBridgeConfig,
  type RedactedDiagnosticsBundle,
  type SkillCatalogLayout,
  type WebFetchPolicy,
} from '@dovo/protocol'
import {
  Button,
  Checkbox,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'

/** #12: Compact daily API-key / OpenCode spend chip. */
export function DailyApiSpendChip({ summary }: { summary: DailyApiSpendSummary }) {
  return (
    <span
      title={`Estimated usage for ${summary.dateIso}: ${summary.totalTokens.toLocaleString()} tokens`}
      className="inline-flex items-center rounded-full border border-border bg-muted/40 px-2 py-0.5 font-mono text-micro text-muted-foreground"
    >
      {summary.chipLabel}
    </span>
  )
}

/** #11: Multi-repo extension & skill marketplace manager with isolated repo errors and explicit Trust gate. */
export function MultiRepoMarketplacePanel({
  supported,
  sources,
  items,
  onAddSource,
  onToggleTrust,
  onRemoveSource,
  onInstallItem,
}: {
  supported: boolean
  sources: readonly MarketplaceSource[]
  items: readonly MarketplaceCatalogItem[]
  onAddSource: (draft: { name: string; repoUrl: string }) => void
  onToggleTrust: (sourceId: string, trusted: boolean) => void
  onRemoveSource: (sourceId: string) => void
  onInstallItem: (item: MarketplaceCatalogItem) => void
}) {
  const uiText = useInterfaceText()

  const [name, setName] = useState('')
  const [repoUrl, setRepoUrl] = useState('')

  if (!supported) {
    return (
      <div className="rounded-md border border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
        Multi-repo marketplaces require an updated Dovo runtime.
      </div>
    )
  }

  const bySource = new Map(sources.map((s) => [s.id, s]))

  return (
    <section
      aria-label="Extension and skill marketplaces"
      className="space-y-3 rounded-lg border border-border bg-card p-3 text-xs"
    >
      <div>
        <h4 className="font-medium text-foreground">Extension & skill marketplaces</h4>
        <p className="text-micro text-muted-foreground">
          Mark third-party repositories as trusted before installing packages that run code. Repo
          sync errors stay isolated per source.
        </p>
      </div>

      <ul className="space-y-1.5">
        {sources.map((source) => (
          <li
            key={source.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-background px-2.5 py-1.5"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-medium text-foreground">{source.name}</span>
                {source.builtin && (
                  <span className="rounded bg-muted px-1 py-0.5 text-micro text-muted-foreground">
                    Built-in
                  </span>
                )}
                {source.trusted && !source.builtin && (
                  <span className="rounded bg-status-success/15 px-1 py-0.5 text-micro text-status-success">
                    Trusted
                  </span>
                )}
              </div>
              <p className="truncate font-mono text-micro text-muted-foreground">
                {source.repoUrl}
              </p>
              {source.lastError && (
                <p className="text-micro text-destructive">Sync warning: {source.lastError}</p>
              )}
            </div>
            {!source.builtin && (
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onToggleTrust(source.id, !source.trusted)}
                >
                  {source.trusted ? 'Revoke trust' : 'Trust source'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => onRemoveSource(source.id)}>
                  {uiText('Remove')}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <input
          aria-label="Marketplace name"
          placeholder="Team skills repo"
          value={name}
          onChange={(event) => setName(event.target.value)}
          className="rounded border border-input bg-background px-2 py-1 text-xs text-foreground"
        />
        <input
          aria-label="Marketplace repository URL"
          placeholder="https://github.com/org/skills"
          value={repoUrl}
          onChange={(event) => setRepoUrl(event.target.value)}
          className="rounded border border-input bg-background px-2 py-1 font-mono text-xs text-foreground"
        />
        <Button
          size="sm"
          disabled={!name.trim() || !repoUrl.trim()}
          onClick={() => {
            onAddSource({ name: name.trim(), repoUrl: repoUrl.trim() })
            setName('')
            setRepoUrl('')
          }}
        >
          Add repository
        </Button>
      </div>

      {items.length > 0 && (
        <ul className="space-y-1.5 border-t border-border pt-2">
          {items.map((item) => {
            const gate = canInstallMarketplaceItem(item, bySource.get(item.sourceId))
            return (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/60 px-2.5 py-1.5"
              >
                <div>
                  <span className="font-medium text-foreground">{item.name}</span>
                  <p className="text-micro text-muted-foreground">{item.description}</p>
                  {!gate.allowed && <p className="text-micro text-status-warning">{gate.reason}</p>}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!gate.allowed}
                  onClick={() => onInstallItem(item)}
                >
                  {uiText('Install')}
                </Button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/** #19: First-class local model auto-discovery panel (Ollama, LM Studio, llama.cpp, vLLM). */
export function LocalModelDiscoveryPanel({
  supported,
  servers,
  scanning = false,
  onScan,
  onSelectModel,
}: {
  supported: boolean
  servers: readonly LocalModelServer[]
  scanning?: boolean
  onScan: () => void
  onSelectModel?: (server: LocalModelServer, modelId: string) => void
}) {
  if (!supported) return null
  return (
    <section
      aria-label="Local model discovery"
      className="space-y-2.5 rounded-lg border border-border bg-card p-3 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h4 className="font-medium text-foreground">
            Local models (Ollama, LM Studio, llama.cpp, vLLM)
          </h4>
          <p className="text-micro text-muted-foreground">
            Detects locally running OpenAI-compatible inference servers over localhost HTTP.
          </p>
        </div>
        <Button size="sm" variant="outline" disabled={scanning} onClick={onScan}>
          {scanning ? 'Scanning…' : 'Scan local servers'}
        </Button>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {servers.map((server) => (
          <div
            key={`${server.provider}:${server.baseUrl}`}
            className="space-y-1 rounded-md border border-border/70 bg-background p-2"
          >
            <div className="flex items-center justify-between">
              <span className="font-medium capitalize text-foreground">{server.provider}</span>
              <span
                className={
                  server.reachable
                    ? 'rounded bg-status-success/15 px-1.5 py-0.5 text-micro text-status-success'
                    : 'rounded bg-muted px-1.5 py-0.5 text-micro text-muted-foreground'
                }
              >
                {server.reachable ? `${server.models.length} model(s)` : 'Not running'}
              </span>
            </div>
            <p className="font-mono text-micro text-muted-foreground">{server.baseUrl}</p>
            {server.models.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-1">
                {server.models.map((model) => (
                  <button
                    key={model.id}
                    type="button"
                    onClick={() => onSelectModel?.(server, model.id)}
                    className="rounded border border-border bg-muted/40 px-1.5 py-0.5 font-mono text-micro text-foreground hover:bg-muted"
                  >
                    {model.id}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}

/** #23: Redacted diagnostics bundle export + pair phone from an already-paired browser session. */
export function DiagnosticsAndPhoneHandoffPanel({
  supported,
  bundle,
  handoff,
  onExportDiagnostics,
  onCreatePhoneHandoff,
}: {
  supported: boolean
  bundle?: RedactedDiagnosticsBundle
  handoff?: BrowserPhonePairingHandoff
  onExportDiagnostics: () => void
  onCreatePhoneHandoff: () => void
}) {
  if (!supported) return null
  return (
    <section
      aria-label="Diagnostics and phone pairing handoff"
      className="space-y-3 rounded-lg border border-border bg-card p-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="font-medium text-foreground">Diagnostics & browser-to-phone handoff</h4>
          <p className="text-micro text-muted-foreground">
            Export logs with tokens scrubbed automatically, or generate a short-lived pairing code
            for your phone.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={onExportDiagnostics}>
            Export redacted diagnostics
          </Button>
          <Button size="sm" onClick={onCreatePhoneHandoff}>
            Pair phone from browser
          </Button>
        </div>
      </div>

      {bundle && (
        <div className="space-y-1 rounded-md border border-border/70 bg-background p-2">
          <div className="flex items-center justify-between text-micro">
            <span className="font-medium text-foreground">{bundle.summary}</span>
            <span className="font-mono text-micro text-muted-foreground">
              {bundle.secretsRedactedCount} secret(s) redacted
            </span>
          </div>
          <pre className="max-h-32 overflow-auto font-mono text-micro text-muted-foreground">
            {bundle.redactedEntries.slice(0, 20).join('\n')}
          </pre>
        </div>
      )}

      {handoff && (
        <div className="space-y-1 rounded-md border border-border/70 bg-background p-2.5">
          <div className="flex items-center justify-between">
            <span className="font-medium text-foreground">Phone pairing code</span>
            <span className="font-mono text-sm font-semibold tracking-wider text-foreground">
              {handoff.code}
            </span>
          </div>
          <p className="font-mono text-micro text-muted-foreground">{handoff.address}</p>
          <p className="text-micro text-muted-foreground">Expires {handoff.expiresAt}</p>
        </div>
      )}
    </section>
  )
}

/** #25: WebSocket HTTPS_PROXY & dynamic stdio/TCP device bridge settings. */
export function ProxyAndBridgeSettingsPanel({
  supported,
  value,
  onSave,
}: {
  supported: boolean
  value: ProxyBridgeConfig
  onSave: (next: ProxyBridgeConfig) => void
}) {
  const [httpsProxy, setHttpsProxy] = useState(value.httpsProxyUrl ?? '')
  const [noProxy, setNoProxy] = useState((value.noProxyHosts ?? []).join(', '))
  const [bridgeMode, setBridgeMode] = useState<ProxyBridgeConfig['bridgeMode']>(value.bridgeMode)
  const [tcpPort, setTcpPort] = useState(value.tcpPort ? String(value.tcpPort) : '')

  if (!supported) return null
  return (
    <section
      aria-label="Proxy and device bridge"
      className="space-y-2.5 rounded-lg border border-border bg-card p-3 text-xs"
    >
      <div>
        <h4 className="font-medium text-foreground">Proxy & device bridge</h4>
        <p className="text-micro text-muted-foreground">
          Configure outbound HTTPS_PROXY, NO_PROXY bypass hosts, and dynamic stdio/TCP bridge
          transport.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <input
          aria-label="HTTPS proxy URL"
          placeholder="http://proxy.internal:8080"
          value={httpsProxy}
          onChange={(event) => setHttpsProxy(event.target.value)}
          className="rounded border border-input bg-background px-2 py-1 font-mono text-xs text-foreground"
        />
        <input
          aria-label="NO_PROXY hosts"
          placeholder="localhost, 127.0.0.1, .tailnet.ts.net"
          value={noProxy}
          onChange={(event) => setNoProxy(event.target.value)}
          className="rounded border border-input bg-background px-2 py-1 font-mono text-xs text-foreground"
        />
        <Select
          value={bridgeMode}
          onValueChange={(value) => setBridgeMode(value as ProxyBridgeConfig['bridgeMode'])}
        >
          <SelectTrigger aria-label="Bridge transport mode" className="text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="disabled">Bridge disabled</SelectItem>
            <SelectItem value="stdio">Dynamic stdio bridge</SelectItem>
            <SelectItem value="tcp">Loopback TCP bridge</SelectItem>
          </SelectContent>
        </Select>
        <input
          aria-label="TCP bridge port"
          type="number"
          placeholder="Port (optional)"
          value={tcpPort}
          onChange={(event) => setTcpPort(event.target.value)}
          className="rounded border border-input bg-background px-2 py-1 font-mono text-xs text-foreground"
        />
      </div>
      <Button
        size="sm"
        onClick={() =>
          onSave({
            ...(httpsProxy.trim() ? { httpsProxyUrl: httpsProxy.trim() } : {}),
            noProxyHosts: noProxy
              .split(',')
              .map((entry) => entry.trim())
              .filter(Boolean),
            bridgeMode,
            ...(tcpPort.trim() ? { tcpPort: Number(tcpPort) } : {}),
          })
        }
      >
        Save proxy & bridge
      </Button>
    </section>
  )
}

/** #27: Feishu / Lark Bot connector configuration panel. */
export function LarkConnectorPanel({
  supported,
  value,
  onSave,
}: {
  supported: boolean
  value: LarkConnectorConfig
  onSave: (next: LarkConnectorConfig) => void
}) {
  const uiText = useInterfaceText()

  const [draft, setDraft] = useState<LarkConnectorConfig>(value)
  if (!supported) return null
  return (
    <section
      aria-label="Feishu and Lark connector"
      className="space-y-2.5 rounded-lg border border-border bg-card p-3 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h4 className="font-medium text-foreground">Feishu / Lark Bot connector</h4>
          <p className="text-micro text-muted-foreground">
            Route Feishu or Lark messages to Bots using an environment-stored app secret.
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            const next = { ...draft, enabled: !draft.enabled }
            setDraft(next)
            onSave(next)
          }}
        >
          {draft.enabled ? uiText('Disable') : uiText('Enable')}
        </Button>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <input
          aria-label="Lark App ID"
          placeholder="cli_xxxxxxxx"
          value={draft.appId}
          onChange={(event) => setDraft({ ...draft, appId: event.target.value })}
          className="rounded border border-input bg-background px-2 py-1 font-mono text-xs text-foreground"
        />
        <input
          aria-label="Lark App Secret env var"
          placeholder="LARK_APP_SECRET"
          value={draft.appSecretEnv}
          onChange={(event) => setDraft({ ...draft, appSecretEnv: event.target.value })}
          className="rounded border border-input bg-background px-2 py-1 font-mono text-xs text-foreground"
        />
        <Select
          value={draft.domain}
          onValueChange={(value) =>
            setDraft({ ...draft, domain: value as LarkConnectorConfig['domain'] })
          }
        >
          <SelectTrigger aria-label="Lark domain" className="text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="lark">Lark (International)</SelectItem>
            <SelectItem value="feishu">Feishu (China)</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <Button size="sm" onClick={() => onSave(draft)}>
        Save connector
      </Button>
    </section>
  )
}

/** #28: Per-model skill catalog layout + WebFetch allow-rules auto-skip policy panel. */
export function WebFetchAndSkillLayoutPanel({
  supported,
  layout,
  webFetchPolicy,
  onSaveLayout,
  onSaveWebFetchPolicy,
}: {
  supported: boolean
  layout: SkillCatalogLayout
  webFetchPolicy: WebFetchPolicy
  onSaveLayout: (next: SkillCatalogLayout) => void
  onSaveWebFetchPolicy: (next: WebFetchPolicy) => void
}) {
  const [hostsText, setHostsText] = useState(webFetchPolicy.allowedHosts.join(', '))
  if (!supported) return null

  return (
    <section
      aria-label="Skill catalog and WebFetch policy"
      className="space-y-3 rounded-lg border border-border bg-card p-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="font-medium text-foreground">Skill catalog layout</h4>
          <p className="text-micro text-muted-foreground">
            Choose how agent skills are formatted in system context for the active model.
          </p>
        </div>
        <Select value={layout} onValueChange={(value) => onSaveLayout(value as SkillCatalogLayout)}>
          <SelectTrigger aria-label="Skill catalog layout" className="text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="grouped-by-plugin">Grouped by plugin</SelectItem>
            <SelectItem value="flat">Flat list</SelectItem>
            <SelectItem value="compact">Compact (smaller context)</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2 border-t border-border pt-2">
        <label className="flex items-center justify-between gap-2">
          <span>
            <span className="block font-medium text-foreground">
              Skip approval for allow-listed WebFetch hosts
            </span>
            <span className="text-micro text-muted-foreground">
              Matches exact hosts or wildcard subdomains like *.github.com. Reversible at any time.
            </span>
          </span>
          <Checkbox
            aria-label="Skip approval for allow-listed WebFetch hosts"
            checked={webFetchPolicy.allowRulesSkipAsk}
            onCheckedChange={(checked) =>
              onSaveWebFetchPolicy({
                ...webFetchPolicy,
                allowRulesSkipAsk: checked === true,
              })
            }
          />
        </label>
        <div className="flex gap-2">
          <input
            aria-label="Allowed WebFetch hosts"
            placeholder="docs.python.org, *.github.com"
            value={hostsText}
            onChange={(event) => setHostsText(event.target.value)}
            className="flex-1 rounded border border-input bg-background px-2 py-1 font-mono text-xs text-foreground"
          />
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              onSaveWebFetchPolicy({
                ...webFetchPolicy,
                allowedHosts: hostsText
                  .split(',')
                  .map((entry) => entry.trim())
                  .filter(Boolean),
              })
            }
          >
            Save hosts
          </Button>
        </div>
      </div>
    </section>
  )
}
