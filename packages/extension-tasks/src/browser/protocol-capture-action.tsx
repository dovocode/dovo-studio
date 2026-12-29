import { useMemo, useState } from 'react'
import { Network } from 'lucide-react'
import type { CompiledProtocolServer, SafeProbeLease, WireTraceEvent } from '@dovo/protocol'
import { useWorkspace } from '@dovo/studio-core'
import {
  compileHostProtocol,
  issueSafeProbeLease,
  listCompiledProtocols,
  revokeSafeProbeLease,
} from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
} from '@dovo/studio-ui'

export function extractProtocolHost(url: string): string {
  try {
    return new URL(url).host.toLowerCase()
  } catch {
    return ''
  }
}

/** Browser toolbar action to inspect captured wire traces, manage read-only probe leases, and compile local MCP + SQLite DDL. */
export function ProtocolCaptureAction({ url, enabled }: { url: string; enabled: boolean }) {
  const uiText = useInterfaceText()
  const { request, snapshot, connected } = useWorkspace()
  const client = useMemo(
    () => ({ request, snapshot, connected, uiText }),
    [request, snapshot, connected, uiText],
  )
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [servers, setServers] = useState<CompiledProtocolServer[]>([])
  const [leases, setLeases] = useState<SafeProbeLease[]>([])
  const [traces, setTraces] = useState<WireTraceEvent[]>([])

  const host = extractProtocolHost(url)

  const refresh = async () => {
    setBusy(true)
    setMessage('')
    try {
      const result = await listCompiledProtocols(client, host || undefined)
      if (result.status === 'ready') {
        setServers(result.data.servers)
        setLeases(result.data.leases)
        setTraces(result.data.traces)
      } else {
        setMessage(result.message)
      }
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const handleOpen = () => {
    setOpen(true)
    void refresh()
  }

  const handleIssueLease = async () => {
    if (!host) return
    setBusy(true)
    setMessage('')
    try {
      const result = await issueSafeProbeLease(client, host, {
        maxRequests: 30,
        durationMinutes: 15,
      })
      if (result.status === 'ready') await refresh()
      else setMessage(result.message)
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const handleRevokeLease = async (leaseId: string) => {
    setBusy(true)
    setMessage('')
    try {
      const result = await revokeSafeProbeLease(client, leaseId)
      if (result.status === 'ready') await refresh()
      else setMessage(result.message)
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const handleCompile = async () => {
    if (!host) return
    setBusy(true)
    setMessage('')
    try {
      const result = await compileHostProtocol(client, host)
      if (result.status === 'ready') await refresh()
      else setMessage(result.message)
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const activeLeases = leases.filter((lease) => !lease.revokedAt)
  const hostServers = servers.filter((server) => !host || server.host === host)

  return (
    <>
      <IconButton
        type="button"
        label={uiText('Protocol compiler')}
        disabled={!enabled || !host}
        onClick={handleOpen}
      >
        <Network size={16} />
      </IconButton>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] max-w-xl overflow-y-auto">
          <DialogTitle>{uiText('Protocol compiler')}</DialogTitle>
          <DialogDescription>
            {uiText(
              'Compile observed browser traces into local MCP tools and a SQLite schema. Active probes stay read-only and reversible.',
            )}
          </DialogDescription>

          {message && (
            <p role="alert" className="break-words text-sm text-destructive">
              {message}
            </p>
          )}

          <div className="grid gap-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-hairline p-2.5">
              <div>
                <div className="font-medium text-ink-primary">{host || uiText('No host')}</div>
                <div className="text-muted-foreground">
                  {traces.length} {uiText('captured traces')}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || !host}
                  onClick={() => void handleIssueLease()}
                >
                  {uiText('Issue read-only probe lease')}
                </Button>
                <Button
                  size="sm"
                  disabled={busy || !host || traces.length === 0}
                  onClick={() => void handleCompile()}
                >
                  {uiText('Compile local MCP')}
                </Button>
              </div>
            </div>

            {activeLeases.length > 0 && (
              <div className="grid gap-1.5">
                <div className="font-semibold text-ink-primary">
                  {uiText('Active probe leases')}
                </div>
                {activeLeases.map((lease) => (
                  <div
                    key={lease.id}
                    className="flex items-center justify-between gap-2 rounded-md border border-border-hairline p-2"
                  >
                    <span>
                      {lease.allowedMethods.join(', ')} ({lease.usedRequests}/{lease.maxRequests})
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => void handleRevokeLease(lease.id)}
                    >
                      {uiText('Revoke')}
                    </Button>
                  </div>
                ))}
              </div>
            )}

            {hostServers.map((server) => (
              <div
                key={server.id}
                className="grid gap-1.5 rounded-md border border-border-hairline p-2.5"
              >
                <div className="font-semibold text-ink-primary">
                  {server.name} ({server.states.length} states, {server.transitions.length}{' '}
                  transitions)
                </div>
                <div className="text-muted-foreground">{server.generatedMcpTools.join(', ')}</div>
                <pre className="overflow-x-auto rounded bg-surface-inset/70 p-2 text-micro">
                  {server.sqliteExportDdl}
                </pre>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
