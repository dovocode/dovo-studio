import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useMemo, useState } from 'react'
import {
  runtimeTransportAddress,
  runtimePeerAddress,
  type RuntimeConnection,
  type PreviewTunnelHost,
  type PortForwardEntry,
} from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'

type Pairing = { runtimeId: string; address: string; token: string }
type Forward = Pairing & { remoteHost?: PreviewTunnelHost; remotePort: number; label?: string }
interface DesktopPortForwardApi {
  listPortForwards: (pairing?: Pairing) => Promise<PortForwardEntry[]>
  startPortForward: (input: Forward) => Promise<PortForwardEntry>
  stopPortForward: (id: string) => Promise<boolean>
}

function desktopApi() {
  const api =
    typeof window !== 'undefined'
      ? (window as unknown as { dovo?: Partial<DesktopPortForwardApi> }).dovo
      : undefined
  if (!api?.startPortForward || !api.stopPortForward || !api.listPortForwards) return
  return { start: api.startPortForward, stop: api.stopPortForward, list: api.listPortForwards }
}

const changed = 'dovo-port-forwards-changed'
const SAVED_FORWARDS_KEY = 'dovo:saved-port-forwards:v1'

interface SavedPortForward {
  runtimeId: string
  remoteHost: PreviewTunnelHost
  remotePort: number
  label?: string
}

function loadSavedForwards(): SavedPortForward[] {
  try {
    const raw = localStorage.getItem(SAVED_FORWARDS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (item): item is SavedPortForward =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as SavedPortForward).runtimeId === 'string' &&
          typeof (item as SavedPortForward).remotePort === 'number',
      )
      .slice(0, 32)
  } catch {
    return []
  }
}

function persistSavedForwards(items: SavedPortForward[]) {
  try {
    localStorage.setItem(SAVED_FORWARDS_KEY, JSON.stringify(items.slice(0, 32)))
  } catch {
    // Ignore storage quota errors.
  }
}

export function rememberPortForward(item: SavedPortForward) {
  const existing = loadSavedForwards().filter(
    (entry) =>
      !(
        entry.runtimeId === item.runtimeId &&
        entry.remoteHost === item.remoteHost &&
        entry.remotePort === item.remotePort
      ),
  )
  persistSavedForwards([item, ...existing])
}

export function forgetPortForward(
  item: Pick<SavedPortForward, 'runtimeId' | 'remoteHost' | 'remotePort'>,
) {
  persistSavedForwards(
    loadSavedForwards().filter(
      (entry) =>
        !(
          entry.runtimeId === item.runtimeId &&
          entry.remoteHost === item.remoteHost &&
          entry.remotePort === item.remotePort
        ),
    ),
  )
}
function useForwards(pairing?: Pairing) {
  const [result, setResult] = useState<{ pairing?: Pairing; entries: PortForwardEntry[] }>()
  const [listError, setListError] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const report = (cause: unknown) =>
    setError(cause instanceof Error ? cause.message : String(cause))
  useEffect(() => {
    const api = desktopApi()
    if (!api) return
    let generation = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = () => {
      clearTimeout(timer)
      const current = ++generation
      void api.list(pairing).then(
        (entries) => {
          if (generation !== current) return
          setListError('')
          setResult({ pairing, entries })
          if (entries.length) timer = setTimeout(refresh, 2000)
        },
        (cause) => {
          if (generation !== current) return
          setListError(cause instanceof Error ? cause.message : String(cause))
          timer = setTimeout(refresh, 5000)
        },
      )
    }
    refresh()
    window.addEventListener(changed, refresh)
    window.addEventListener('focus', refresh)
    return () => {
      clearTimeout(timer)
      generation++
      window.removeEventListener(changed, refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [pairing])
  const act = async (operation: () => Promise<unknown>) => {
    setError('')
    setBusy(true)
    try {
      await operation()
      window.dispatchEvent(new Event(changed))
    } catch (cause) {
      report(cause)
    } finally {
      setBusy(false)
    }
  }
  return {
    entries: result?.pairing === pairing ? result?.entries : undefined,
    error: error || listError,
    busy,
    act,
    report,
  }
}

function ForwardStatus({ entry }: { entry: PortForwardEntry }) {
  const attempt = entry.lastAttempt
  const message =
    entry.error ??
    (attempt
      ? {
          connecting: 'Connecting to remote service…',
          responded: 'Remote replied',
          'ticket-failed': 'Tunnel request failed. Check pairing and connectivity.',
          'no-response': 'No remote response. Check the service and reopen the local URL.',
          interrupted: 'Remote connection interrupted. Reopen the local URL to retry.',
        }[attempt.outcome]
      : 'Listening locally · remote untested')
  return (
    <span role="status" className="block text-xs">
      {message}
      {attempt && ' · ' + new Date(attempt.at).toLocaleTimeString()}
      {entry.fallbackReason && (
        <span className="block text-status-warning">{entry.fallbackReason}</span>
      )}
    </span>
  )
}

export function ActivePortForwards() {
  const uiText = useInterfaceText()

  const api = desktopApi()
  const { entries, error, busy, act } = useForwards()
  if (!api || (!entries?.length && !error)) return null
  return (
    <div className="studio-browser-settings-section space-y-1 text-xs">
      <h3 className="font-medium">Local port forwards</h3>
      <p>
        Forwards stay open after closing a tab. Stopping a forward leaves the remote service
        running.
      </p>
      {entries?.map((entry) => (
        <div key={entry.id} className="flex items-center justify-between gap-2">
          <span className="break-all">
            {entry.label || entry.runtimeId} · 127.0.0.1:{entry.localPort} → {entry.remoteHost}:
            {entry.remotePort}
            <ForwardStatus entry={entry} />
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label={`Stop forward on port ${entry.localPort}`}
            disabled={busy}
            onClick={() => void act(() => api.stop(entry.id))}
          >
            {uiText('Stop')}
          </Button>
        </div>
      ))}
      {error && <span role="alert">{error}</span>}
    </div>
  )
}

export function BrowserPortForward({
  page,
  runtimeId,
  connection,
  dualStack,
  owner,
}: {
  page: string
  runtimeId: string
  connection: RuntimeConnection
  dualStack?: boolean
  owner: string
}) {
  if (!desktopApi() || runtimePeerAddress(connection)) return null
  const url = new URL(page)
  if (url.username || url.password || !['http:', 'https:'].includes(url.protocol)) return null
  const remoteHost =
    url.hostname === '[::1]'
      ? '::1'
      : url.hostname === 'localhost' && dualStack
        ? 'localhost'
        : ['localhost', '127.0.0.1', '0.0.0.0'].includes(url.hostname)
          ? '127.0.0.1'
          : undefined
  if (!remoteHost || url.port === '0') return null
  const remotePort = Number(url.port || (url.protocol === 'https:' ? 443 : 80))
  return (
    <PortForwardToggle
      key={JSON.stringify([runtimeId, remoteHost, remotePort])}
      runtimeId={runtimeId}
      address={runtimeTransportAddress(connection)}
      token={connection.token}
      remoteHost={remoteHost}
      remotePort={remotePort}
      label={owner}
      page={page}
      supported
    />
  )
}

export function PortForwardToggle({
  runtimeId,
  address,
  token,
  remotePort,
  remoteHost = '127.0.0.1',
  label,
  supported,
  page,
}: Forward & { supported?: boolean; page?: string }) {
  const uiText = useInterfaceText()

  const api = desktopApi()
  const pairing = useMemo(() => ({ runtimeId, address, token }), [runtimeId, address, token])
  const { entries, error, busy, act, report } = useForwards(pairing)
  const [copied, setCopied] = useState('')
  // Auto-restore persisted forward for this remote host/port on mount (#75).
  useEffect(() => {
    if (!supported || !api || !entries) return
    const alreadyActive = entries.some(
      (item) =>
        item.runtimeId === runtimeId &&
        item.remoteHost === remoteHost &&
        item.remotePort === remotePort &&
        item.status === 'listening',
    )
    if (alreadyActive) return
    const saved = loadSavedForwards().some(
      (item) =>
        item.runtimeId === runtimeId &&
        item.remoteHost === remoteHost &&
        item.remotePort === remotePort,
    )
    if (saved) {
      void api.start({ ...pairing, remotePort, remoteHost, label }).then(
        () => window.dispatchEvent(new Event(changed)),
        () => {},
      )
    }
  }, [api, entries, label, pairing, remoteHost, remotePort, runtimeId, supported])
  if (!supported || !api) return null
  const entry = entries?.find(
    (item) =>
      item.runtimeId === runtimeId &&
      item.remoteHost === remoteHost &&
      item.remotePort === remotePort,
  )
  const link = new URL(page ?? 'http://127.0.0.1/')
  link.hostname = '127.0.0.1'
  if (entry) link.port = String(entry.localPort)
  return (
    <div className="inline-flex flex-wrap items-center gap-1 text-xs">
      {entry?.status === 'listening' && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          title={link.href}
          aria-label={`Copy local URL on port ${entry.localPort}`}
          onClick={() =>
            void copyTextToClipboard(link.href).then(() => setCopied(link.href), report)
          }
        >
          {copied === link.href ? uiText('Copied') : uiText('Copy')} 127.0.0.1:{entry.localPort}
        </Button>
      )}
      <Button
        type="button"
        size="sm"
        variant="outline"
        title={
          entry
            ? 'Stop the tunnel only. The remote service stays running.'
            : 'This forward stays open after closing the tab.'
        }
        disabled={busy || (!entries && !error)}
        onClick={() =>
          void act(async () => {
            if (entry) {
              await api.stop(entry.id)
              forgetPortForward({ runtimeId, remoteHost, remotePort })
            } else {
              await api.start({ ...pairing, remotePort, remoteHost, label })
              rememberPortForward({ runtimeId, remoteHost, remotePort, label })
            }
          })
        }
      >
        {entry ? 'Stop forwarding' : `Forward :${remotePort} locally`}
      </Button>
      {entry && <ForwardStatus entry={entry} />}
      {error && (
        <span role="alert" className="text-destructive">
          {error}
        </span>
      )}
    </div>
  )
}
