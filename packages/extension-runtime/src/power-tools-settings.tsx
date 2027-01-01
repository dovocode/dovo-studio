import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { Schema } from 'effect'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from './workspace-selector'
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'

type PowerTab = 'gateway' | 'offload' | 'evals' | 'lsp'

type GatewayServerRow = {
  id: string
  name: string
  upstreamUrl: string
  authSource: string
}
type PruningPolicy = {
  enabled?: boolean
  allowedTools?: string[]
  deniedTools?: string[]
  maxInlineResponseBytes?: number
}
type OffloadRuleRow = {
  id: string
  matchKind: 'ios-device' | 'android-device' | 'verify-run' | 'docker-build' | 'custom'
  targetRuntimeId: string
  targetLabel: string
  enabled: boolean
}
type LocalEvalRow = {
  id: string
  name: string
  verifyCommand: string
  lastRun?: { ok: boolean; durationMs: number; summary: string }
}
type LspServerRow = {
  id: string
  languageId: string
  extensions: string[]
  installed: boolean
  command?: string
}

/**
 * Collapsible, tabbed "Workspace Power Tools" panel inside Runtime Settings:
 * - MCP Gateway & per-server Token Pruning
 * - Multi-Computer Compute Offload rules
 * - Local Regression Evals
 * - Multi-language LSP / code_intel status & custom server registration
 */
function selectPowerToolsWorkspace(store: WorkspaceContextValue) {
  return {
    supported: Boolean(
      store.snapshot?.mcpGatewaySchemaPruningSupported ||
      store.snapshot?.leapfrogFeaturesSupported ||
      store.snapshot?.mcpEfficiencyToolsSupported,
    ),
    connected: store.connected,
    request: store.request,
  }
}

export function WorkspacePowerToolsSettings() {
  const uiText = useInterfaceText()

  const { supported, connected, request } = useSelectedWorkspace(selectPowerToolsWorkspace)
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<PowerTab>('gateway')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')

  // Gateway state
  const [servers, setServers] = useState<GatewayServerRow[]>([])
  const [policies, setPolicies] = useState<Record<string, PruningPolicy>>({})

  // Offload state
  const [offloadRules, setOffloadRules] = useState<OffloadRuleRow[]>([])
  const [offloadKind, setOffloadKind] = useState<OffloadRuleRow['matchKind']>('ios-device')
  const [offloadTargetId, setOffloadTargetId] = useState('')
  const [offloadTargetLabel, setOffloadTargetLabel] = useState('')

  // Local evals state
  const [evals, setEvals] = useState<LocalEvalRow[]>([])

  // LSP state
  const [lspServers, setLspServers] = useState<LspServerRow[]>([])
  const [customLspId, setCustomLspId] = useState('')
  const [customLspExt, setCustomLspExt] = useState('')
  const [customLspCmd, setCustomLspCmd] = useState('')

  if (!supported) return null

  const loadTab = async (nextTab: PowerTab) => {
    setTab(nextTab)
    if (!connected) return
    setBusy(true)
    setNotice('')
    try {
      if (nextTab === 'gateway') {
        const res = (await request('/api/mcp-gateway/list', {}, Schema.Unknown)) as {
          servers?: GatewayServerRow[]
          pruningPolicies?: Record<string, PruningPolicy>
        }
        setServers(res.servers ?? [])
        setPolicies(res.pruningPolicies ?? {})
      } else if (nextTab === 'offload') {
        const res = (await request('/api/leapfrog/offload/list', {}, Schema.Unknown)) as {
          rules?: OffloadRuleRow[]
        }
        setOffloadRules(res.rules ?? [])
      } else if (nextTab === 'evals') {
        const res = (await request('/api/leapfrog/evals/list', {}, Schema.Unknown)) as {
          evals?: LocalEvalRow[]
        }
        setEvals(res.evals ?? [])
      } else if (nextTab === 'lsp') {
        const res = (await request('/api/bot-intel/lsp/list', {}, Schema.Unknown)) as {
          servers?: LspServerRow[]
        }
        setLspServers(res.servers ?? [])
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-lg border border-border bg-muted/15 p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="font-medium text-foreground">Workspace power tools</div>
          <p className="text-muted-foreground">
            MCP Gateway pruning, multi-computer compute offload, local evals, and LSP servers.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!connected}
          onClick={() => {
            const next = !open
            setOpen(next)
            if (next) void loadTab(tab)
          }}
        >
          {open ? uiText('Hide') : uiText('Manage')}
        </Button>
      </div>

      {open && (
        <div className="mt-3 space-y-3 border-t border-border/70 pt-3">
          <div className="flex flex-wrap gap-1">
            {(
              [
                ['gateway', 'MCP Gateway & Pruning'],
                ['offload', 'Compute Offload'],
                ['evals', 'Local Evals'],
                ['lsp', 'Language Servers (LSP)'],
              ] as const
            ).map(([key, label]) => (
              <Button
                key={key}
                type="button"
                size="sm"
                variant={tab === key ? 'default' : 'ghost'}
                className="h-6 px-2 text-micro"
                disabled={busy}
                onClick={() => void loadTab(key)}
              >
                {label}
              </Button>
            ))}
          </div>

          {notice && <p className="text-micro text-muted-foreground">{notice}</p>}

          {tab === 'gateway' && (
            <div className="space-y-1.5">
              {servers.length === 0 ? (
                <p className="text-muted-foreground">No MCP Gateway servers configured yet.</p>
              ) : (
                servers.map((srv) => {
                  const pol = policies[srv.id]
                  const active = pol?.enabled !== false
                  return (
                    <div
                      key={srv.id}
                      className="flex items-center justify-between gap-2 rounded border border-border/70 bg-background px-2.5 py-1.5"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-foreground">{srv.name}</div>
                        <div className="truncate text-micro text-muted-foreground">
                          {srv.upstreamUrl} · Pruning: {active ? 'On (48 KB cap)' : 'Off'}
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-micro"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true)
                          try {
                            await request(
                              '/api/mcp-gateway/pruning',
                              { id: srv.id, policy: { ...pol, enabled: !active } },
                              Schema.Unknown,
                            )
                            await loadTab('gateway')
                          } finally {
                            setBusy(false)
                          }
                        }}
                      >
                        {active ? 'Disable pruning' : 'Enable pruning'}
                      </Button>
                    </div>
                  )
                })
              )}
            </div>
          )}

          {tab === 'offload' && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <Select
                  value={offloadKind}
                  onValueChange={(value) => setOffloadKind(value as OffloadRuleRow['matchKind'])}
                >
                  <SelectTrigger aria-label="Offload match kind" className="h-7 w-44 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ios-device">iOS Device / Xcode</SelectItem>
                    <SelectItem value="android-device">Android Device</SelectItem>
                    <SelectItem value="verify-run">Heavy Verify / Tests</SelectItem>
                    <SelectItem value="docker-build">Docker / Linux Build</SelectItem>
                    <SelectItem value="custom">{uiText('Custom')}</SelectItem>
                  </SelectContent>
                </Select>
                <Input
                  type="text"
                  value={offloadTargetId}
                  onChange={(e) => setOffloadTargetId(e.target.value)}
                  aria-label="Peer runtime ID"
                  placeholder="Peer runtime ID"
                  className="h-7 w-36 px-2 text-xs"
                />
                <Input
                  type="text"
                  value={offloadTargetLabel}
                  onChange={(e) => setOffloadTargetLabel(e.target.value)}
                  aria-label="Computer label"
                  placeholder="Label (e.g., Mac Studio)"
                  className="h-7 flex-1 px-2 text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  disabled={busy || !offloadTargetId.trim() || !offloadTargetLabel.trim()}
                  onClick={async () => {
                    setBusy(true)
                    try {
                      await request(
                        '/api/leapfrog/offload/upsert',
                        {
                          matchKind: offloadKind,
                          targetRuntimeId: offloadTargetId.trim(),
                          targetLabel: offloadTargetLabel.trim(),
                          enabled: true,
                        },
                        Schema.Unknown,
                      )
                      setOffloadTargetId('')
                      setOffloadTargetLabel('')
                      await loadTab('offload')
                    } finally {
                      setBusy(false)
                    }
                  }}
                >
                  Add rule
                </Button>
              </div>
              {offloadRules.map((rule) => (
                <div
                  key={rule.id}
                  className="flex items-center justify-between gap-2 rounded border border-border/70 bg-background px-2.5 py-1.5"
                >
                  <span>
                    <strong className="text-foreground">{rule.matchKind}</strong> →{' '}
                    {rule.targetLabel} ({rule.targetRuntimeId})
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-micro"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true)
                      try {
                        await request(
                          '/api/leapfrog/offload/remove',
                          { id: rule.id },
                          Schema.Unknown,
                        )
                        await loadTab('offload')
                      } finally {
                        setBusy(false)
                      }
                    }}
                  >
                    {uiText('Remove')}
                  </Button>
                </div>
              ))}
            </div>
          )}

          {tab === 'evals' && (
            <div className="space-y-1.5">
              {evals.length === 0 ? (
                <p className="text-muted-foreground">
                  No local regression evals saved yet. Click &ldquo;Save Eval&rdquo; on any solved
                  thread to build your local benchmark suite.
                </p>
              ) : (
                evals.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex items-center justify-between gap-2 rounded border border-border/70 bg-background px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-foreground">{ev.name}</div>
                      <div className="truncate text-micro text-muted-foreground">
                        {ev.verifyCommand}
                        {ev.lastRun
                          ? ` · ${ev.lastRun.ok ? 'Passed' : 'Failed'} (${ev.lastRun.durationMs}ms)`
                          : ''}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'lsp' && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <Input
                  type="text"
                  value={customLspId}
                  onChange={(e) => setCustomLspId(e.target.value)}
                  aria-label="Language ID"
                  placeholder="Language ID (e.g. lua)"
                  className="h-7 w-32 px-2 text-xs"
                />
                <Input
                  type="text"
                  value={customLspExt}
                  onChange={(e) => setCustomLspExt(e.target.value)}
                  aria-label="File extension"
                  placeholder=".lua"
                  className="h-7 w-20 px-2 text-xs"
                />
                <Input
                  type="text"
                  value={customLspCmd}
                  onChange={(e) => setCustomLspCmd(e.target.value)}
                  aria-label="Language server command"
                  placeholder="Command (e.g. lua-language-server)"
                  className="h-7 flex-1 px-2 text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  disabled={
                    busy || !customLspId.trim() || !customLspExt.trim() || !customLspCmd.trim()
                  }
                  onClick={async () => {
                    setBusy(true)
                    try {
                      await request(
                        '/api/bot-intel/lsp/register',
                        {
                          id: customLspId.trim(),
                          languageId: customLspId.trim(),
                          extensions: customLspExt
                            .split(',')
                            .map((s) => s.trim())
                            .filter(Boolean),
                          command: customLspCmd.trim(),
                        },
                        Schema.Unknown,
                      )
                      setCustomLspId('')
                      setCustomLspExt('')
                      setCustomLspCmd('')
                      await loadTab('lsp')
                    } finally {
                      setBusy(false)
                    }
                  }}
                >
                  Add LSP
                </Button>
              </div>
              <div className="grid gap-1 sm:grid-cols-2">
                {lspServers.map((srv) => (
                  <div
                    key={srv.id}
                    className="flex items-center justify-between rounded border border-border/60 bg-background px-2 py-1"
                  >
                    <span className="truncate">
                      <strong className="text-foreground">{srv.id}</strong>{' '}
                      <span className="text-muted-foreground">
                        ({srv.extensions.slice(0, 3).join(', ')})
                      </span>
                    </span>
                    <span
                      className={
                        srv.installed
                          ? 'text-micro font-medium text-status-success'
                          : 'text-micro text-muted-foreground'
                      }
                    >
                      {srv.installed ? 'Detected' : 'Fallback'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
