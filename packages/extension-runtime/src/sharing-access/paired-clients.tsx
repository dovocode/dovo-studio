import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { responses, runtimeComputerName, type RuntimeOverview } from '@dovo/protocol'
import { useConfirmation } from '@dovo/studio-core'
import { Button, Checkbox, SettingsGroup } from '@dovo/studio-ui'
import { useState } from 'react'
import { errorText } from '../computer-settings/apply-to-computers'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  formatExpiryCountdown,
  pairedClients,
  revocableAccess,
  type SharingComputer,
} from './sharing-model'

/** Every paired phone, laptop and browser, with the computers it can reach. */
export function PairedClients({ runtimes }: { runtimes: readonly RuntimeOverview[] }) {
  const uiText = useInterfaceText()
  const { readRuntime, refreshRuntime } = useSelectedWorkspace((store) => ({
    readRuntime: store.readRuntime,
    refreshRuntime: store.refreshRuntime,
  }))
  const [showRevoked, setShowRevoked] = useState(false)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<readonly string[]>([])
  const computers = runtimes.map((entry): SharingComputer => ({
    id: entry.profile.id,
    name: runtimeComputerName(entry),
    connected: entry.connected,
    owner: entry.snapshot?.owner === true,
    devices: entry.snapshot?.devices ?? [],
  }))
  const clients = pairedClients(computers, { showRevoked })
  const chosen = revocableAccess(
    clients.filter(({ name }) => selected.has(name)),
    computers,
  )
  const pending = runtimes.flatMap((entry) =>
    entry.snapshot?.owner && entry.connected
      ? entry.snapshot.pendingDevices.map((device) => ({ entry, device }))
      : [],
  )
  const hidden = computers.filter(({ owner }) => !owner)
  const confirm = useConfirmation(JSON.stringify([chosen, busy]))
  /** Runs every request on its own, then reads each changed computer once. */
  const run = async (
    requests: readonly { computerId: string; label: string; path: string; input: unknown }[],
  ) => {
    setBusy(true)
    const results = await Promise.allSettled(
      requests.map(async ({ computerId, path, input }) => {
        const target = runtimes.find((entry) => entry.profile.id === computerId)
        if (!target?.connected) throw new Error('Reconnect this computer first.')
        await readRuntime(target.profile, path, input, responses.ok, 'POST')
      }),
    )
    const changed = new Set(requests.map(({ computerId }) => computerId))
    await Promise.allSettled(
      runtimes
        .filter((entry) => changed.has(entry.profile.id))
        .map((entry) => refreshRuntime(entry.profile)),
    )
    setErrors(
      results.flatMap((result, index) =>
        result.status === 'rejected'
          ? [`${requests[index]!.label}: ${errorText(result.reason)}`]
          : [],
      ),
    )
    setBusy(false)
  }
  const revoke = async (access: typeof chosen) => {
    const accepted = await confirm({
      title:
        access.length === 1
          ? uiText('Revoke this access?')
          : uiText('Revoke {value0} access entries?', { value0: access.length }),
      description: uiText(
        'A revoked device disconnects now. It needs a new pairing code to return.',
      ),
      details: access
        .map(({ device, computerName }) => `${device.name} · ${computerName}`)
        .join('\n'),
      confirmLabel: uiText('Revoke access'),
      destructive: true,
    })
    if (!accepted) return
    await run(
      access.map(({ device, computerId, computerName }) => ({
        computerId,
        label: `${device.name} · ${computerName}`,
        path: '/api/devices/revoke',
        input: { id: device.id },
      })),
    )
    setSelected(new Set())
  }
  const denyAllPending = async () => {
    if (!pending.length) return
    const accepted = await confirm({
      title: `Deny ${pending.length} provisional pairing request(s)?`,
      description: 'Pending devices will be rejected and must request a new pairing code.',
      details: pending
        .map(({ entry, device }) => `${device.name} · ${runtimeComputerName(entry)}`)
        .join('\n'),
      confirmLabel: 'Deny all pending',
      destructive: true,
    })
    if (!accepted) return
    await run(
      pending.map(({ entry, device }) => ({
        computerId: entry.profile.id,
        label: device.name,
        path: '/api/pair/approve',
        input: { id: device.id, allow: false },
      })),
    )
  }
  const nowMs = Date.now()
  return (
    <SettingsGroup
      title={uiText('Paired clients')}
      description={uiText('Each paired client has full access to files, agents and terminals.')}
    >
      {pending.length > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l3/70 px-4 py-2 text-xs">
          <span className="font-medium">
            {pending.length} provisional pairing requests awaiting approval
          </span>
          <Button
            size="sm"
            variant="outline"
            className="text-destructive hover:bg-status-danger-soft hover:text-destructive"
            disabled={busy}
            onClick={() => void denyAllPending()}
          >
            Deny all pending ({pending.length})
          </Button>
        </div>
      )}
      {pending.map(({ entry, device }) => (
        <div
          key={`${entry.profile.id}:${device.id}`}
          className="flex flex-wrap items-center justify-between gap-3 bg-surface-l3/50 px-4 py-2.5 text-xs"
        >
          <p className="min-w-0 flex-1 break-words">
            {uiText('{value0} wants to pair with {value1}.', {
              value0: device.name,
              value1: runtimeComputerName(entry),
            })}{' '}
            <span className="text-muted-foreground">
              ({formatExpiryCountdown(device.expiresAt, nowMs)})
            </span>
          </p>
          <div className="flex gap-2">
            {[true, false].map((allow) => (
              <Button
                key={String(allow)}
                size="sm"
                variant={allow ? 'default' : 'outline'}
                disabled={busy}
                aria-label={
                  allow
                    ? uiText('Approve {value0}', { value0: device.name })
                    : uiText('Deny {value0}', { value0: device.name })
                }
                onClick={() =>
                  void run([
                    {
                      computerId: entry.profile.id,
                      label: device.name,
                      path: '/api/pair/approve',
                      input: { id: device.id, allow },
                    },
                  ])
                }
              >
                {allow ? uiText('Approve') : uiText('Deny')}
              </Button>
            ))}
          </div>
        </div>
      ))}
      <div className="flex min-h-10 flex-wrap items-center justify-between gap-3 px-4 py-2 text-xs">
        <label className="flex items-center gap-2">
          <Checkbox
            checked={showRevoked}
            onCheckedChange={(checked) => setShowRevoked(checked === true)}
          />
          {uiText('Show revoked clients')}
        </label>
        {chosen.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            className="text-destructive hover:bg-status-danger-soft hover:text-destructive"
            disabled={busy}
            onClick={() => void revoke(chosen)}
          >
            {uiText('Revoke selected ({value0})', { value0: chosen.length })}
          </Button>
        )}
      </div>
      {clients.map((client) => {
        const revocable = revocableAccess([client], computers)
        const isSelected = selected.has(client.name) && !!revocable.length
        return (
          <div
            key={client.name}
            className={`flex items-start gap-3 px-4 py-3 text-xs ${isSelected ? 'studio-nav-selected rounded-none' : ''}`}
          >
            <Checkbox
              className="mt-0.5"
              aria-label={uiText('Select {value0}', { value0: client.name })}
              checked={isSelected}
              disabled={busy || !revocable.length}
              onCheckedChange={(checked) =>
                setSelected((current) => {
                  const others = [...current].filter((name) => name !== client.name)
                  return new Set(checked === true ? [...others, client.name] : others)
                })
              }
            />
            <div className="min-w-0 flex-1">
              <p className="font-medium break-words">{client.name}</p>
              <ul className="mt-1.5 grid gap-1">
                {client.access.map((access) => (
                  <li
                    key={`${access.computerId}:${access.device.id}`}
                    className="flex min-h-7 flex-wrap items-center justify-between gap-x-3"
                  >
                    <span className="min-w-0 break-words text-muted-foreground">
                      {access.computerName}
                      {' · '}
                      {access.device.revokedAt
                        ? uiText('Revoked {value0}', {
                            value0: new Date(access.device.revokedAt).toLocaleDateString(),
                          })
                        : uiText('Trusted since {value0}', {
                            value0: new Date(access.device.createdAt).toLocaleDateString(),
                          })}
                    </span>
                    {revocable.some(({ device }) => device.id === access.device.id) && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-muted-foreground hover:text-destructive"
                        disabled={busy}
                        aria-label={uiText('Revoke {value0} on {value1}', {
                          value0: client.name,
                          value1: access.computerName,
                        })}
                        onClick={() => void revoke([access])}
                      >
                        {uiText('Revoke')}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )
      })}
      {!clients.length && (
        <p className="px-4 py-4 text-xs text-muted-foreground">
          {uiText('No paired clients on the computers shown.')}
        </p>
      )}
      {!!hidden.length && (
        <p className="px-4 py-2.5 text-xs leading-relaxed text-muted-foreground">
          {uiText(
            '{value0}: only this app is listed. Open Dovo on that computer to see and revoke its other clients.',
            { value0: hidden.map(({ name }) => name).join(', ') },
          )}
        </p>
      )}
      {errors.map((error) => (
        <p key={error} role="alert" className="px-4 py-2.5 text-xs text-destructive">
          {error}
        </p>
      ))}
    </SettingsGroup>
  )
}
