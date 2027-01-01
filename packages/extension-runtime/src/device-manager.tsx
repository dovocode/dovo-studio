import { DesktopNetwork } from './desktop-network'
import { PairingGuide } from './pairing-guide'
import { ConnectSettings } from './connect-settings'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useApplicationState } from '@dovo/studio-core/state'
import { useEffect, useMemo, useRef, useState } from 'react'
import { responses, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from './workspace-selector'
import { Badge, Button, Checkbox, Input } from '@dovo/studio-ui'
import { runtimeReachability, type PeerConfig } from '@dovo/protocol'
import { filterPairedDevices, otherActiveDevices } from './runtime-refinements'
function selectDeviceManagerWorkspace(store: WorkspaceContextValue) {
  return {
    owner: store.snapshot?.owner,
    runtimeHost: store.snapshot?.runtimeHost,
    pendingDevices: store.snapshot?.pendingDevices,
    pendingPeerUpgrades: store.snapshot?.pendingPeerUpgrades,
    devices: store.snapshot?.devices,
    request: store.request,
    connected: store.connected,
    syncError: store.syncError,
    connection: store.connection,
    activeRuntimeId: store.activeRuntimeId,
    runtimeRegistry: store.runtimeRegistry,
    refreshRuntime: store.refreshRuntime,
  }
}

/** `connectPhone` starts pairing immediately, for entry points that exist only to pair. */
export function DeviceManager({ connectPhone = false }: { connectPhone?: boolean }) {
  const uiText = useInterfaceText()
  const {
    owner,
    runtimeHost,
    pendingDevices,
    pendingPeerUpgrades,
    devices,
    request,
    connected,
    syncError,
    connection,
    activeRuntimeId,
    runtimeRegistry,
    refreshRuntime,
  } = useSelectedWorkspace(selectDeviceManagerWorkspace)
  const currentDeviceId = devices?.find(
    (device) => !device.revokedAt && runtimeHost && device.name === runtimeHost,
  )?.id
  const [deviceQuery, setDeviceQuery] = useState('')
  const [hideRevoked, setHideRevoked] = useState(false)
  const [confirmRevokeOthers, setConfirmRevokeOthers] = useState(false)
  const visibleDevices = useMemo(
    () => filterPairedDevices(devices ?? [], deviceQuery, hideRevoked),
    [devices, deviceQuery, hideRevoked],
  )
  const revocableOthers = useMemo(
    () => otherActiveDevices(devices ?? [], currentDeviceId),
    [devices, currentDeviceId],
  )
  const profile = runtimeRegistry.profiles.find((entry) => entry.id === activeRuntimeId)
  const runtimeNetworkBridge =
    typeof window !== 'undefined' &&
    'dovo' in window &&
    window.dovo &&
    typeof window.dovo === 'object' &&
    'runtimeNetwork' in window.dovo &&
    typeof window.dovo.runtimeNetwork === 'function'
      ? (window.dovo.runtimeNetwork as (address: string, enabled?: boolean) => Promise<unknown>)
      : undefined
  const [code, setCode] = useApplicationState<{
      code: string
      addresses?: { name: string; address: string }[]
      expiresAt: string
      peer?: PeerConfig
    } | null>(null),
    [error, setError] = useApplicationState(''),
    [notice, setNotice] = useApplicationState(''),
    [busy, setBusy] = useApplicationState(false)
  const pending = useRef(false)
  const act = (action: () => Promise<unknown>) => {
    if (!connected || pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    setNotice('')
    void action()
      .then(async () => {
        if (profile) await refreshRuntime(profile)
      })
      .catch((error) => setError(String(error)))
      .finally(() => {
        pending.current = false
        setBusy(false)
      })
  }
  const started = useRef(false)
  useEffect(() => {
    if (!connectPhone || started.current || !connected || !owner) return
    started.current = true
    act(async () => setCode(await request('/api/pair/code', {}, responses.pairCode)))
  }, [connectPhone, connected, owner])
  return (
    <article className="space-y-3 rounded-md border p-3">
      <ConnectSettings key={activeRuntimeId} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-medium">Trusted devices</h2>
            {owner && (
              <Badge variant="secondary" className="h-5 px-1.5 text-micro font-normal">
                This computer (Host owner)
              </Badge>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Phones and clients paired with this computer. Revoking a device removes its access.
          </p>
        </div>
        {owner && (
          <Button
            size="sm"
            disabled={!connected || busy}
            onClick={() =>
              act(async () => setCode(await request('/api/pair/code', {}, responses.pairCode)))
            }
          >
            {code ? 'Generate new pairing code' : 'Pair LAN / VPN device'}
          </Button>
        )}
      </div>
      {owner && (
        <DesktopNetwork
          onChanged={async (moved) => {
            if (moved) {
              setCode(null)
              return
            }
            if (profile) await refreshRuntime(profile)
            setCode(await request('/api/pair/code', {}, responses.pairCode))
          }}
        />
      )}
      {pendingDevices?.map((device) => (
        <div key={device.id} className="flex items-center justify-between gap-3 rounded border p-3">
          <span className="text-xs">
            {device.name} requests full access to files, agents, and terminal commands on this
            computer
          </span>
          <div className="flex gap-2">
            <Button
              size="sm"
              aria-label={`Approve ${device.name}`}
              disabled={!connected || busy}
              onClick={() =>
                act(() =>
                  request(
                    '/api/pair/approve',
                    {
                      id: device.id,
                      allow: true,
                    },
                    responses.ok,
                  ).then(() => {
                    setCode(null)
                    setNotice('Approval sent. Finish saving the connection on your phone.')
                  }),
                )
              }
            >
              Approve
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-label={`Deny ${device.name}`}
              disabled={!connected || busy}
              onClick={() =>
                act(() =>
                  request(
                    '/api/pair/approve',
                    {
                      id: device.id,
                      allow: false,
                    },
                    responses.ok,
                  ).then(() => {
                    setCode(null)
                    setNotice(
                      'Pairing request denied. Generate a new code if you want to try again.',
                    )
                  }),
                )
              }
            >
              Deny
            </Button>
          </div>
        </div>
      ))}
      {owner &&
        pendingPeerUpgrades?.map((upgrade) => (
          <div key={upgrade.id} className="space-y-2 rounded border p-3 text-xs">
            <p>
              <strong>{upgrade.name}</strong> requests internet access using its existing pairing.
              No new access to files or tools is granted.
            </p>
            <p className="text-muted-foreground">
              {upgrade.relay === 'custom'
                ? 'Direct first, with the configured computer or organization TURN relay as fallback.'
                : upgrade.relay === 'dovo'
                  ? 'Allows Dovo relay fallback: encrypted traffic may pass through Dovo servers. Operator approval is also required.'
                  : 'Direct WebRTC only. No relay will carry your content.'}
            </p>
            <div className="flex gap-2">
              {[true, false].map((allow) => (
                <Button
                  key={String(allow)}
                  size="sm"
                  variant={allow ? 'default' : 'outline'}
                  disabled={!connected || busy}
                  aria-label={`${allow ? 'Approve' : 'Deny'} internet access for ${upgrade.name}`}
                  onClick={() =>
                    act(async () => {
                      await request(
                        '/api/runtime/peer/upgrade/approve',
                        { id: upgrade.id, allow },
                        responses.ok,
                      )
                      setNotice(
                        allow
                          ? 'Internet access approved. Your phone will finish connecting.'
                          : 'Internet access denied. Your existing pairing still works.',
                      )
                    })
                  }
                >
                  {allow ? 'Approve internet access' : 'Deny'}
                </Button>
              ))}
            </div>
          </div>
        ))}
      {code && (
        <PairingGuide
          key={code.code}
          code={code}
          fallbackAddress={profile?.connection.address}
          pending={!!pendingDevices?.length}
          enablingNetwork={busy}
          onRegenerate={
            owner && connected
              ? () =>
                  act(async () => setCode(await request('/api/pair/code', {}, responses.pairCode)))
              : undefined
          }
          onEnableNetwork={
            runtimeNetworkBridge && connection
              ? () =>
                  act(async () => {
                    await runtimeNetworkBridge(connection.address, true)
                    if (profile) await refreshRuntime(profile)
                    setCode(await request('/api/pair/code', {}, responses.pairCode))
                  })
              : undefined
          }
        />
      )}

      {!!devices?.length && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Input
            aria-label="Filter paired devices"
            placeholder="Filter paired devices…"
            value={deviceQuery}
            onChange={(event) => setDeviceQuery(event.target.value)}
            className="h-7.5 min-w-44 flex-1 text-xs"
          />
          <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <Checkbox
              checked={hideRevoked}
              onCheckedChange={(checked) => setHideRevoked(checked === true)}
            />
            Hide revoked
          </label>
          {owner &&
            revocableOthers.length > 0 &&
            (confirmRevokeOthers ? (
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="destructive"
                  className="h-7.5 text-xs"
                  disabled={!connected || busy}
                  onClick={() => {
                    const targets = revocableOthers.map((d) => d.id)
                    setConfirmRevokeOthers(false)
                    act(async () => {
                      for (const id of targets) {
                        await request('/api/devices/revoke', { id }, responses.ok)
                      }
                      setNotice(
                        `Revoked ${targets.length} other ${targets.length === 1 ? 'device' : 'devices'}.`,
                      )
                    })
                  }}
                >
                  Confirm revoke ({revocableOthers.length})
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7.5 text-xs"
                  onClick={() => setConfirmRevokeOthers(false)}
                >
                  Cancel
                </Button>
              </div>
            ) : (
              <Button
                size="sm"
                variant="outline"
                className="h-7.5 text-xs text-destructive hover:text-destructive"
                disabled={!connected || busy}
                onClick={() => setConfirmRevokeOthers(true)}
              >
                Revoke all other devices ({revocableOthers.length})
              </Button>
            ))}
        </div>
      )}

      {visibleDevices.map((device) => {
        const isCurrent = Boolean(currentDeviceId && device.id === currentDeviceId)
        return (
          <div
            key={device.id}
            className="flex flex-wrap items-center justify-between gap-2 border-b py-2 text-xs"
          >
            <span className="flex min-w-0 flex-wrap items-center gap-1.5 break-words">
              <span>
                {device.name} · {device.revokedAt ? 'Revoked' : 'Trusted'}
              </span>
              {isCurrent && (
                <Badge variant="secondary" className="h-4.5 px-1.5 text-micro font-normal">
                  This device
                </Badge>
              )}
            </span>
            {owner && !device.revokedAt && !isCurrent && (
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Revoke access for ${device.name}`}
                title="Remove this device’s permission to access the host"
                disabled={!connected || busy}
                onClick={() =>
                  act(() =>
                    request(
                      '/api/devices/revoke',
                      {
                        id: device.id,
                      },
                      responses.ok,
                    ),
                  )
                }
              >
                Revoke
              </Button>
            )}
          </div>
        )
      })}
      {!!devices?.length && !visibleDevices.length && (
        <p className="text-xs text-muted-foreground">No paired devices match the current filter.</p>
      )}
      {!devices && (
        <p role="status" className="text-xs text-muted-foreground">
          {runtimeReachability({ connected, error: syncError }) === 'offline'
            ? 'Reconnect this computer to see its paired devices.'
            : uiText('Connecting…')}
        </p>
      )}
      {devices?.length === 0 && (
        <p className="text-xs text-muted-foreground">
          No paired devices yet. Generate a code on the desktop host, then enter it on the
          connecting device.
        </p>
      )}
      {notice && (
        <p role="status" className="text-xs text-muted-foreground">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </article>
  )
}
