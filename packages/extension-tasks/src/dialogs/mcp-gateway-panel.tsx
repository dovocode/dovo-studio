import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { Schema } from 'effect'
import type { McpGatewayServer, McpImportCandidate } from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'

type PruningPolicy = {
  enabled?: boolean
  allowedTools?: string[]
  deniedTools?: string[]
  maxDescriptionChars?: number
  maxInlineResponseBytes?: number
}

/** Manage credential-isolating MCP gateway servers, reversible schema pruning, and config imports. */
export function McpGatewayPanel({
  supported,
  pruningSupported = true,
  request,
}: {
  supported?: boolean
  pruningSupported?: boolean
  request: <A, I>(path: string, body: unknown, schema: Schema.Decoder<A, I>) => Promise<A>
}) {
  const uiText = useInterfaceText()

  const [servers, setServers] = useState<McpGatewayServer[]>([])
  const [policies, setPolicies] = useState<Record<string, PruningPolicy>>({})
  const [editingPruningId, setEditingPruningId] = useState<string | null>(null)
  const [allowText, setAllowText] = useState('')
  const [denyText, setDenyText] = useState('')
  const [maxKbText, setMaxKbText] = useState('48')
  const [candidates, setCandidates] = useState<McpImportCandidate[]>([])
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  if (!supported) return null

  const refresh = async () => {
    setBusy(true)
    try {
      const res = (await request('/api/mcp-gateway/list', {}, Schema.Unknown)) as {
        servers?: McpGatewayServer[]
        pruningPolicies?: Record<string, PruningPolicy>
      }
      setServers(res.servers ?? [])
      setPolicies(res.pruningPolicies ?? {})
    } finally {
      setBusy(false)
    }
  }

  const savePolicy = async (serverId: string, policy: PruningPolicy | null) => {
    setBusy(true)
    setStatus('')
    try {
      await request('/api/mcp-gateway/pruning', { id: serverId, policy }, Schema.Unknown)
      setPolicies((prev) => {
        const next = { ...prev }
        if (!policy) delete next[serverId]
        else next[serverId] = policy
        return next
      })
      setEditingPruningId(null)
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const openPruningEditor = (serverId: string) => {
    const existing = policies[serverId]
    setAllowText((existing?.allowedTools ?? []).join(', '))
    setDenyText((existing?.deniedTools ?? []).join(', '))
    setMaxKbText(
      String(Math.max(4, Math.round((existing?.maxInlineResponseBytes ?? 48 * 1024) / 1024))),
    )
    setEditingPruningId((prev) => (prev === serverId ? null : serverId))
  }

  const discover = async () => {
    setBusy(true)
    setStatus('')
    try {
      const res = (await request('/api/mcp-gateway/import/discover', {}, Schema.Unknown)) as {
        candidates?: McpImportCandidate[]
      }
      const found = res.candidates ?? []
      setCandidates(found)
      setStatus(
        found.length
          ? `Found ${found.length} server(s) in local agent configs.`
          : 'No external MCP servers found.',
      )
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      aria-label="MCP gateway"
      className="space-y-3 rounded-lg border border-border p-3 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="font-medium text-foreground">Credential-isolating MCP gateway</div>
          <p className="text-muted-foreground">
            Proxy HTTP MCP servers through this runtime so harnesses never receive raw upstream
            keys.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={refresh}>
            {uiText('Refresh')}
          </Button>
          <Button type="button" size="sm" disabled={busy} onClick={discover}>
            Import from Claude / Codex
          </Button>
        </div>
      </div>

      {status && <p className="text-muted-foreground">{status}</p>}

      {servers.length > 0 && (
        <div className="space-y-1.5">
          {servers.map((srv) => {
            const policy = policies[srv.id]
            const pruningActive = policy?.enabled !== false
            const isEditing = editingPruningId === srv.id
            return (
              <div
                key={srv.id}
                className="space-y-2 rounded-md border border-border/70 px-2.5 py-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-foreground">{srv.name}</div>
                    <div className="truncate text-muted-foreground">
                      /api/mcp/up/{srv.id} → {srv.upstreamUrl} ({srv.authSource})
                      {pruningSupported && (
                        <span> · Pruning: {pruningActive ? uiText('On') : uiText('Off')}</span>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {pruningSupported && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => savePolicy(srv.id, { ...policy, enabled: !pruningActive })}
                        >
                          {pruningActive ? 'Disable pruning' : 'Enable pruning'}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => openPruningEditor(srv.id)}
                        >
                          Rules
                        </Button>
                      </>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true)
                        try {
                          await request('/api/mcp-gateway/remove', { id: srv.id }, Schema.Unknown)
                          setServers((prev) => prev.filter((item) => item.id !== srv.id))
                        } finally {
                          setBusy(false)
                        }
                      }}
                    >
                      {uiText('Remove')}
                    </Button>
                  </div>
                </div>
                {pruningSupported && isEditing && (
                  <div className="space-y-1.5 border-t border-border/60 pt-2">
                    <div className="grid gap-1.5 sm:grid-cols-3">
                      <label className="space-y-0.5">
                        <span className="text-micro text-muted-foreground">
                          Allow tools (comma-separated)
                        </span>
                        <input
                          type="text"
                          value={allowText}
                          onChange={(e) => setAllowText(e.target.value)}
                          placeholder="list_issues, get_issue"
                          className="w-full rounded border border-border bg-background px-2 py-1 text-xs"
                        />
                      </label>
                      <label className="space-y-0.5">
                        <span className="text-micro text-muted-foreground">
                          Hide tools (comma-separated)
                        </span>
                        <input
                          type="text"
                          value={denyText}
                          onChange={(e) => setDenyText(e.target.value)}
                          placeholder="delete_org"
                          className="w-full rounded border border-border bg-background px-2 py-1 text-xs"
                        />
                      </label>
                      <label className="space-y-0.5">
                        <span className="text-micro text-muted-foreground">
                          Max inline response (KB)
                        </span>
                        <input
                          type="number"
                          min={4}
                          max={512}
                          value={maxKbText}
                          onChange={(e) => setMaxKbText(e.target.value)}
                          className="w-full rounded border border-border bg-background px-2 py-1 text-xs"
                        />
                      </label>
                    </div>
                    <div className="flex items-center justify-end gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => savePolicy(srv.id, null)}
                      >
                        Reset default
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy}
                        onClick={() => {
                          const parseList = (raw: string) =>
                            raw
                              .split(',')
                              .map((s) => s.trim())
                              .filter(Boolean)
                          const allowedTools = parseList(allowText)
                          const deniedTools = parseList(denyText)
                          const kb = Math.max(4, Math.min(512, Number(maxKbText) || 48))
                          void savePolicy(srv.id, {
                            enabled: true,
                            ...(allowedTools.length ? { allowedTools } : {}),
                            ...(deniedTools.length ? { deniedTools } : {}),
                            maxInlineResponseBytes: kb * 1024,
                          })
                        }}
                      >
                        Save pruning rules
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {candidates.length > 0 && (
        <div className="space-y-1.5 border-t border-border pt-2">
          <div className="font-medium text-foreground">Discovered configs (env key names only)</div>
          {candidates.map((cand) => (
            <div
              key={`${cand.source}:${cand.name}`}
              className="flex items-center justify-between gap-2 rounded-md border border-border/60 px-2.5 py-1.5"
            >
              <div className="min-w-0">
                <div className="truncate font-medium text-foreground">
                  {cand.name} · {cand.source} ({cand.transport})
                </div>
                <div className="truncate text-muted-foreground">
                  {cand.url ?? cand.command}
                  {cand.envKeys.length ? ` · env: ${cand.envKeys.join(', ')}` : ''}
                </div>
              </div>
              {cand.transport === 'http' && cand.url && !cand.alreadyConfigured && (
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true)
                    try {
                      await request(
                        '/api/mcp-gateway/import/apply',
                        {
                          servers: [
                            {
                              name: cand.name,
                              upstreamUrl: cand.url,
                              authSource: cand.envKeys[0] ? 'env' : 'none',
                              ...(cand.envKeys[0] ? { secretRef: cand.envKeys[0] } : {}),
                            },
                          ],
                        },
                        Schema.Unknown,
                      )
                      await refresh()
                    } finally {
                      setBusy(false)
                    }
                  }}
                >
                  Import
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
