import { useState } from 'react'
import { Schema } from 'effect'
import type { PortForwardEntry } from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'

interface DesktopPortForwardApi {
  listPortForwards?: () => Promise<PortForwardEntry[]>
  startPortForward?: (input: {
    runtimeId: string
    address: string
    token: string
    remotePort: number
    remoteHost?: '127.0.0.1' | '::1'
    localPort?: number
    label?: string
  }) => Promise<PortForwardEntry>
  stopPortForward?: (id: string) => Promise<boolean>
}

/** One-click Take control / Hand back toggle on agent-driven browser tabs. */
export function BrowserTakeoverButton({
  resourceId,
  supported,
  request,
}: {
  resourceId: string
  supported?: boolean
  request: <A, I>(path: string, body: unknown, schema: Schema.Decoder<A, I>) => Promise<A>
}) {
  const [active, setActive] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!supported) return null

  return (
    <Button
      type="button"
      size="sm"
      variant={active ? 'default' : 'outline'}
      disabled={busy}
      onClick={async () => {
        setBusy(true)
        try {
          const next = !active
          await request(
            '/api/previews/browser/takeover/set',
            {
              resourceId,
              active: next,
              ...(next ? { reason: 'Human interaction' } : {}),
            },
            Schema.Unknown,
          )
          setActive(next)
        } finally {
          setBusy(false)
        }
      }}
    >
      {active ? 'Hand back to agent' : 'Take control'}
    </Button>
  )
}

/** One-click desktop localhost port forwarding control for remote runtime dev servers. */
export function PortForwardToggle({
  runtimeId,
  address,
  token,
  remotePort,
  label,
  supported,
}: {
  runtimeId: string
  address: string
  token: string
  remotePort: number
  label?: string
  supported?: boolean
}) {
  const [entry, setEntry] = useState<PortForwardEntry | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const desktopApi =
    typeof window !== 'undefined'
      ? (window as unknown as { dovo?: DesktopPortForwardApi }).dovo
      : undefined
  if (!supported || !desktopApi?.startPortForward || !desktopApi?.stopPortForward) return null

  return (
    <div className="inline-flex items-center gap-1.5 text-xs">
      <Button
        type="button"
        size="sm"
        variant={entry ? 'secondary' : 'outline'}
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          setError('')
          try {
            if (entry) {
              await desktopApi.stopPortForward!(entry.id)
              setEntry(null)
            } else {
              const started = await desktopApi.startPortForward!({
                runtimeId,
                address,
                token,
                remotePort,
                ...(label ? { label } : {}),
              })
              setEntry(started)
            }
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause))
          } finally {
            setBusy(false)
          }
        }}
      >
        {entry ? `Stop localhost:${entry.localPort}` : `Forward :${remotePort} locally`}
      </Button>
      {error && <span className="text-destructive">{error}</span>}
    </div>
  )
}
