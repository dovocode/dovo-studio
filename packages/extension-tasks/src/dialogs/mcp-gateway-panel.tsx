import { useState } from 'react'
import { Schema } from 'effect'
import type { McpGatewayServer, McpImportCandidate } from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'

/** Manage credential-isolating MCP gateway servers and discover existing Claude/Codex configs. */
export function McpGatewayPanel({
  supported,
  request,
}: {
  supported?: boolean
  request: <A, I>(path: string, body: unknown, schema: Schema.Decoder<A, I>) => Promise<A>
}) {
  const [servers, setServers] = useState<McpGatewayServer[]>([])
  const [candidates, setCandidates] = useState<McpImportCandidate[]>([])
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  if (!supported) return null

  const refresh = async () => {
    setBusy(true)
    try {
      const res = (await request('/api/mcp-gateway/list', {}, Schema.Unknown)) as {
        servers?: McpGatewayServer[]
      }
      setServers(res.servers ?? [])
    } finally {
      setBusy(false)
    }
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
            Refresh
          </Button>
          <Button type="button" size="sm" disabled={busy} onClick={discover}>
            Import from Claude / Codex
          </Button>
        </div>
      </div>

      {status && <p className="text-muted-foreground">{status}</p>}

      {servers.length > 0 && (
        <div className="space-y-1.5">
          {servers.map((srv) => (
            <div
              key={srv.id}
              className="flex items-center justify-between gap-2 rounded-md border border-border/70 px-2.5 py-1.5"
            >
              <div className="min-w-0">
                <div className="truncate font-medium text-foreground">{srv.name}</div>
                <div className="truncate text-muted-foreground">
                  /api/mcp/up/{srv.id} → {srv.upstreamUrl} ({srv.authSource})
                </div>
              </div>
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
                Remove
              </Button>
            </div>
          ))}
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
