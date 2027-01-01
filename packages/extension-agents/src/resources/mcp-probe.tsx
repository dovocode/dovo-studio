import {
  mcpServerProbeResultSchema,
  mutableStruct,
  type McpServerProbeResult,
} from '@dovo/protocol'
import type { McpServer, WorkspaceContextValue } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useSelectedWorkspace } from '../workspace-selector'
import { Button, Input } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { Schema } from 'effect'
import { Activity, Check, Copy, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

const reconnectResultSchema = mutableStruct({
  ok: Schema.Boolean,
  reconnectedAt: Schema.optional(Schema.String),
})

const statusStyle: Record<McpServerProbeResult['status'], { label: string; className: string }> = {
  healthy: { label: 'Healthy', className: 'bg-status-success/15 text-status-success' },
  'auth-required': {
    label: 'Auth required',
    className: 'bg-status-warning/15 text-status-warning',
  },
  unreachable: { label: 'Unreachable', className: 'bg-status-danger/15 text-status-danger' },
  error: { label: 'Error', className: 'bg-status-danger/15 text-status-danger' },
}

export function McpServerProbePanel({
  server,
  disabled,
  batchProbeTick = 0,
  onProbeStatus,
}: {
  server: McpServer
  disabled?: boolean
  batchProbeTick?: number
  onProbeStatus?: (name: string, status: McpServerProbeResult['status'] | 'error') => void
}) {
  const uiText = useInterfaceText()
  const { request, connected, supported } = useSelectedWorkspace(
    (store: WorkspaceContextValue) => ({
      request: store.request,
      connected: store.connected,
      supported: store.snapshot?.mcpHealthProbeSupported === true,
    }),
  )
  const [probing, setProbing] = useState(false)
  const [reconnecting, setReconnecting] = useState(false)
  const [result, setResult] = useState<McpServerProbeResult | null>(null)
  const [error, setError] = useState('')
  const [reconnectedAt, setReconnectedAt] = useState('')
  const [toolQuery, setToolQuery] = useState('')
  const [copiedTool, setCopiedTool] = useState('')
  const lastBatchTickRef = useRef(batchProbeTick)

  const probe = useCallback(async () => {
    if (!connected || probing) return
    setProbing(true)
    setError('')
    try {
      const payload =
        server.transport === 'stdio'
          ? {
              name: server.name,
              transport: 'stdio' as const,
              command: server.command,
              args: server.args,
            }
          : {
              name: server.name,
              transport: 'http' as const,
              url: server.url,
              ...(server.headerValues ? { headers: server.headerValues } : {}),
            }
      const next = await request('/api/mcp-gateway/probe', payload, mcpServerProbeResultSchema)
      setResult(next)
      onProbeStatus?.(server.name, next.status)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      onProbeStatus?.(server.name, 'error')
    } finally {
      setProbing(false)
    }
  }, [connected, probing, request, server, onProbeStatus])

  useEffect(() => {
    if (batchProbeTick === lastBatchTickRef.current) return
    lastBatchTickRef.current = batchProbeTick
    if (supported && connected && !disabled) {
      void probe()
    }
  }, [batchProbeTick, supported, connected, disabled, probe])

  if (!supported) return null

  const reconnect = async () => {
    if (!connected || reconnecting) return
    setReconnecting(true)
    setError('')
    try {
      const res = await request(
        '/api/mcp-gateway/reconnect',
        { name: server.name },
        reconnectResultSchema,
      )
      setReconnectedAt(res.reconnectedAt ?? new Date().toISOString())
      await probe()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setReconnecting(false)
    }
  }

  const badge = result ? statusStyle[result.status] : null

  return (
    <div className="mt-2 space-y-1.5 text-xs">
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-6.5 gap-1 px-2 text-micro"
          disabled={disabled || !connected || probing || reconnecting}
          onClick={() => void probe()}
        >
          <Activity aria-hidden="true" className="size-3" />
          {probing ? 'Probing…' : 'Probe health'}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-6.5 gap-1 px-2 text-micro text-muted-foreground hover:text-foreground"
          disabled={disabled || !connected || reconnecting || probing}
          onClick={() => void reconnect()}
        >
          <RefreshCw
            aria-hidden="true"
            className={`size-3 ${reconnecting ? 'animate-spin' : ''}`}
          />
          {reconnecting ? 'Reconnecting…' : 'Reconnect'}
        </Button>
        {badge && result && (
          <span className={`rounded px-1.5 py-0.5 text-micro font-medium ${badge.className}`}>
            {badge.label} · {Math.round(result.latencyMs)} ms
          </span>
        )}
        {result?.toolCount !== undefined && (
          <span className="text-micro tabular-nums text-muted-foreground">
            {result.toolCount} {result.toolCount === 1 ? 'tool' : 'tools'}
          </span>
        )}
        {reconnectedAt && !error && (
          <span className="text-micro text-muted-foreground">
            Reconnected {new Date(reconnectedAt).toLocaleTimeString()}
          </span>
        )}
      </div>
      {(error || result?.error) && (
        <p role="alert" className="text-micro text-destructive">
          {error || result?.error}
        </p>
      )}
      {result?.tools &&
        result.tools.length > 0 &&
        (() => {
          const needle = toolQuery.trim().toLowerCase()
          const visibleTools = needle
            ? result.tools.filter((tool) =>
                `${tool.name} ${tool.description ?? ''}`.toLowerCase().includes(needle),
              )
            : result.tools
          return (
            <details className="rounded-md border border-border-hairline bg-surface-l2/60 px-2.5 py-1.5">
              <summary className="cursor-pointer text-micro font-medium text-ink-secondary">
                Inspect discovered tools ({result.tools.length})
              </summary>
              <div className="mt-1.5 space-y-1.5">
                {result.tools.length > 4 && (
                  <Input
                    type="search"
                    aria-label={`Filter tools for ${server.name}`}
                    placeholder="Filter tools by name or description…"
                    className="h-6.5 text-micro"
                    value={toolQuery}
                    onChange={(event) => setToolQuery(event.target.value)}
                  />
                )}
                <ul className="max-h-44 space-y-1 overflow-y-auto text-micro">
                  {visibleTools.map((tool) => (
                    <li key={tool.name} className="space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          title="Click to copy tool name"
                          onClick={() => {
                            void copyTextToClipboard(tool.name)
                              .then(() => {
                                setCopiedTool(tool.name)
                                setTimeout(() => setCopiedTool(''), 1500)
                              })
                              .catch(() => {})
                          }}
                          className="inline-flex items-center gap-1 rounded px-0.5 text-left font-mono text-ink-primary hover:bg-control-hover"
                        >
                          <span>{tool.name}</span>
                          {copiedTool === tool.name ? (
                            <Check aria-hidden="true" className="size-3 text-status-success" />
                          ) : (
                            <Copy aria-hidden="true" className="size-2.5 text-muted-foreground" />
                          )}
                        </button>
                        {copiedTool === tool.name && (
                          <span className="text-micro text-status-success">{uiText('Copied')}</span>
                        )}
                      </div>
                      {tool.description && (
                        <p className="line-clamp-2 text-muted-foreground">{tool.description}</p>
                      )}
                    </li>
                  ))}
                  {visibleTools.length === 0 && (
                    <li className="text-muted-foreground">No tools match “{toolQuery}”.</li>
                  )}
                </ul>
              </div>
            </details>
          )
        })()}
    </div>
  )
}
