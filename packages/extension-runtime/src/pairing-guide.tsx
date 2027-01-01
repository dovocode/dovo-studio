import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect } from 'react'
import { Effect } from 'effect'
import QRCode from 'qrcode'
import {
  pairingInvitation,
  pairingInvitationUrl,
  peerAddress,
  type PeerConfig,
  peerRelayDescription,
} from '@dovo/protocol'
import { clientTaskScope, startPolling } from '@dovo/studio-core'
import { useApplicationState } from '@dovo/studio-core/state'
import {
  Button,
  Input,
  FormField,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { formatPairingCountdown } from './runtime-refinements'
const CUSTOM_ADDRESS = '__custom__'

function friendlyNetworkLabel(name: string, address: string): string {
  const lower = name.toLowerCase()
  if (lower.includes('netbird') || lower.startsWith('wt')) return 'NetBird'
  if (lower.includes('tailscale')) return 'Tailscale'
  if (/^https?:\/\/100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./i.test(address)) return 'VPN'
  if (/^(utun|tun|tap|wg|vpn)/i.test(lower)) return 'VPN'
  return /^(en|eth|wl|wi-fi)/i.test(name) ? 'LAN' : name
}

export function PairingGuide({
  code,
  fallbackAddress,
  pending,
  onEnableNetwork,
  onRegenerate,
  enablingNetwork = false,
}: {
  code: {
    code: string
    expiresAt: string
    addresses?: { name: string; address: string }[]
    peer?: PeerConfig
  }
  fallbackAddress?: string
  pending: boolean
  onEnableNetwork?: () => void
  onRegenerate?: () => void
  enablingNetwork?: boolean
}) {
  const uiText = useInterfaceText()

  const available = [...(code.addresses?.map((item) => item.address) ?? []), fallbackAddress]
  const preferredKey = 'dovo.pairing.interface'
  let preferred: string | undefined
  try {
    preferred = code.addresses?.find(
      (item) => item.name === localStorage.getItem(preferredKey),
    )?.address
  } catch {
    /* Storage may be disabled. */
  }
  const initialAddress =
    [preferred, ...available].find((address) => {
      if (!address) return false
      try {
        pairingInvitation({ ...code, address }, 0)
        return true
      } catch {
        return false
      }
    }) ?? ''
  const [address, setAddress] = useApplicationState(
    code.peer ? peerAddress(code.peer) : initialAddress,
  )
  const [now, setNow] = useApplicationState(Date.now())
  const [qr, setQr] = useApplicationState('')
  const [error, setError] = useApplicationState('')
  const [copied, setCopied] = useApplicationState(false)
  const [copiedAddr, setCopiedAddr] = useApplicationState('')
  const countdown = formatPairingCountdown(code.expiresAt, now)
  const remaining = countdown.remainingSeconds
  useEffect(() => {
    const clock = startPolling(
      Effect.sync(() => setNow(Date.now())),
      { interval: 1000, onError: () => {} },
    )
    return () => {
      void clock.stop()
    }
  }, [])
  useEffect(() => {
    setQr('')
    setError('')
    setCopied(false)
    if (!address) return
    const commands = clientTaskScope()
    void commands.run(
      Effect.tryPromise({
        try: () =>
          QRCode.toDataURL(
            pairingInvitationUrl({
              address,
              code: code.code,
              expiresAt: code.expiresAt,
              ...(code.peer ? { peer: code.peer } : {}),
            }),
            { width: 240, margin: 4 },
          ),
        catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
      }).pipe(
        Effect.tap((value) => Effect.sync(() => setQr(value))),
        Effect.asVoid,
        Effect.catch((cause) => Effect.sync(() => setError(cause.message))),
      ),
    )
    return () => {
      void commands.stop()
    }
  }, [address, code.code, code.expiresAt])
  const copy = async () => {
    try {
      await copyTextToClipboard(
        code.peer
          ? pairingInvitationUrl({
              address,
              code: code.code,
              expiresAt: code.expiresAt,
              peer: code.peer,
            })
          : address,
      )
      setCopied(true)
    } catch {
      setError('Could not copy. Select the address below and copy it manually.')
    }
  }
  const addresses = code.addresses ?? []
  const selectedAddress = addresses.some((item) => item.address === address) ? address : ''
  return (
    <div className="space-y-3 rounded border bg-card p-3">
      <h3 className="text-sm font-medium">Connect your phone</h3>
      <p className="text-xs text-muted-foreground">
        {code.peer
          ? 'Connect over the internet. No VPN, local IP or account required. Keep Dovo open on this computer.'
          : 'Use the same Wi-Fi or VPN on both devices.'}
      </p>
      {!code.peer && !!addresses.length && (
        <div className="space-y-1.5">
          <FormField label="Network address">
            <Select
              value={selectedAddress || CUSTOM_ADDRESS}
              onValueChange={(next) => {
                const selected = addresses.find((item) => item.address === next)
                try {
                  if (selected) localStorage.setItem(preferredKey, selected.name)
                  else localStorage.removeItem(preferredKey)
                } catch {
                  /* The choice still applies to this code. */
                }
                setAddress(next === CUSTOM_ADDRESS ? '' : next)
              }}
            >
              <SelectTrigger aria-label="Network address" className="w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {addresses.map((item) => (
                  <SelectItem key={item.address} value={item.address}>
                    {friendlyNetworkLabel(item.name, item.address)} · {item.address}
                  </SelectItem>
                ))}
                <SelectItem value={CUSTOM_ADDRESS}>Enter another address…</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          <div className="flex flex-wrap gap-1">
            {addresses.map((item) => (
              <Button
                key={item.address}
                type="button"
                size="sm"
                variant="outline"
                className="h-6 px-2 font-mono text-micro"
                onClick={() => {
                  void copyTextToClipboard(item.address)
                    .then(() => {
                      setCopiedAddr(item.address)
                      setTimeout(
                        () => setCopiedAddr((curr) => (curr === item.address ? '' : curr)),
                        1500,
                      )
                    })
                    .catch(() => setError('Could not copy address.'))
                }}
              >
                {copiedAddr === item.address
                  ? 'Copied'
                  : `Copy ${friendlyNetworkLabel(item.name, item.address)}: ${item.address}`}
              </Button>
            ))}
          </div>
        </div>
      )}
      {!code.peer && (!selectedAddress || !addresses.length) && (
        <FormField label="Computer address">
          <Input
            value={address}
            onChange={(event) => setAddress(event.target.value.trim())}
            placeholder="http://your-vpn-address:8787"
          />
        </FormField>
      )}
      {!remaining ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>Code expired. Generate a new pairing code to continue.</span>
          {onRegenerate && (
            <Button size="sm" onClick={onRegenerate}>
              Generate new code
            </Button>
          )}
        </div>
      ) : pending ? (
        <p role="status" className="text-sm">
          Request received — approve your phone above to finish pairing.
        </p>
      ) : !address ? (
        <div className="space-y-2">
          <p role="status" className="text-sm">
            Enable LAN / VPN access or enter a reachable computer address to generate a QR code for
            your phone.
          </p>
          {onEnableNetwork && (
            <Button size="sm" disabled={enablingNetwork} onClick={onEnableNetwork}>
              {enablingNetwork ? 'Enabling LAN / VPN access…' : 'Enable LAN / VPN access'}
            </Button>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-start gap-4">
          {qr && (
            <img
              className="shrink-0"
              src={qr}
              width={208}
              height={208}
              alt="Pairing QR code: opens Dovo with this address and code"
            />
          )}
          <div className="min-w-[160px] flex-1 space-y-3">
            <p className="text-xs text-muted-foreground">
              In Dovo on your phone, open Computers and scan this QR code, review the connection,
              then tap Connect.
            </p>
            <p className="text-xs text-muted-foreground">
              {code.peer
                ? `Direct encrypted internet connection. ${peerRelayDescription(code.peer.relay)}`
                : 'Or enter the address and this code in Computers:'}
            </p>
            <p className="select-all font-mono text-2xl tracking-widest">{code.code}</p>
            <Button size="sm" variant="outline" disabled={!qr} onClick={() => void copy()}>
              {copied ? uiText('Copied') : code.peer ? 'Copy pairing link' : 'Copy address'}
            </Button>
            <p role="status" className="text-xs tabular-nums text-muted-foreground">
              Single use · {countdown.label}
            </p>
          </div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Approve the named phone here when prompted. Pairing grants access to files, agents and
        terminal commands.
      </p>
      {!code.peer && code.addresses?.length === 0 && (
        <p className="text-xs text-muted-foreground">
          No network address is available from this listener. If it listens only on localhost, use
          Enable LAN / VPN access above, or change and restart your externally managed listener. A
          proxy address can be entered above.
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
