import { useState } from 'react'
import type { MeshwareChannel, MeshwarePeerGrant } from '@dovo/protocol'
import { fleetFeatureAccess } from '@dovo/studio-core/fleet-capabilities'
import {
  issueMeshwarePeerGrant,
  listMeshwareChannels,
  readPeerSyncStatus,
  revokeMeshwarePeerGrant,
  rollbackMeshwareKernel,
  subscribeMeshwarePeerSync,
  unsubscribeMeshwarePeerSync,
  type PeerSyncStatusData,
} from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFleetClient, useFleetRead } from '@dovo/studio-core/use-fleet'
import {
  Button,
  FormField,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { peerAddress } from './peer-address'
import { ReadStatus } from './read-status'
import { TacticCommonsReview } from './tactic-commons-review'
import { useFleetAction } from './use-fleet-action'

export const activeGrants = (
  grants: readonly MeshwarePeerGrant[],
  channelId: string,
  nowMs: number,
) =>
  grants.filter(
    (grant) =>
      grant.channelId === channelId && !grant.revokedAt && Date.parse(grant.expiresAt) > nowMs,
  )

export function PeerChannelsReview({ revision }: { revision: string }) {
  const uiText = useInterfaceText()
  const client = useFleetClient()
  const access = fleetFeatureAccess(client.snapshot, 'proof-carrying-protocols', uiText)
  return (
    <div className="grid gap-5 text-xs">
      <section className="grid gap-2">
        <h3 className="font-semibold text-ink-primary">{uiText('Shared channels')}</h3>
        {access.available ? (
          <Channels revision={revision} />
        ) : (
          <p role="status" className="text-muted-foreground">
            {access.message}
          </p>
        )}
      </section>
      <TacticCommonsReview revision={revision} />
    </div>
  )
}

function Channels({ revision }: { revision: string }) {
  const uiText = useInterfaceText()
  const client = useFleetClient()
  const { busy, error, run } = useFleetAction()
  const [token, setToken] = useState<{ label: string; value: string }>()
  const [rolledBack, setRolledBack] = useState<{
    channelId: string
    version: number
    previousKernelId: string
  }>()
  const meshware = useFleetRead('meshware', 'channels', listMeshwareChannels, { revision })
  const sync = useFleetRead('peer-sync', 'status', readPeerSyncStatus, { revision })
  const disabled = busy || !client.connected

  const issueGrant = (channel: MeshwareChannel) => {
    const lens = channel.lenses.find(({ id }) => id === 'client-lens') ?? channel.lenses[0]
    if (!lens) return
    void run(
      () =>
        issueMeshwarePeerGrant(client, {
          channelId: channel.id,
          actorId: channel.actorIds[1] ?? channel.actorIds[0] ?? 'client',
          lensId: lens.id,
          label: `${channel.name} counterparty`,
          durationHours: 72,
        }),
      ({ grant, grantToken }) => {
        setToken({ label: grant.label, value: grantToken })
        meshware.reload()
      },
    )
  }
  const moveKernel = (channel: MeshwareChannel, kernelId?: string) =>
    void run(
      () => rollbackMeshwareKernel(client, channel.id, kernelId),
      ({ kernel }) => {
        setRolledBack(
          kernelId
            ? undefined
            : {
                channelId: channel.id,
                version: kernel.version,
                previousKernelId: channel.kernelId,
              },
        )
        meshware.reload()
      },
    )
  return (
    <>
      {(error || sync.error) && (
        <p role="alert" className="break-words text-destructive">
          {error || sync.error}
        </p>
      )}
      {token && (
        <div className="grid gap-1.5 rounded-md border border-border-hairline bg-surface-inset/70 p-2.5">
          <div className="font-semibold text-ink-primary">
            {uiText('One-time access token')} ({token.label})
          </div>
          <code className="break-all rounded bg-surface-inset/70 p-1.5 text-micro">
            {token.value}
          </code>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => void copyTextToClipboard(token.value)}
            >
              {uiText('Copy token')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setToken(undefined)}>
              {uiText('Dismiss')}
            </Button>
          </div>
        </div>
      )}
      <ReadStatus state={meshware}>
        {({ channels, grants = [] }) =>
          channels.length ? (
            channels.map((channel) => (
              <div
                key={channel.id}
                className="grid gap-2 rounded-md border border-border-hairline p-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-ink-primary">{channel.name}</span>
                  <span className="text-muted-foreground">
                    {channel.operationCount} {uiText('changes')} · {channel.lenses.length}{' '}
                    {uiText('views')}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={disabled || !channel.lenses.length}
                    onClick={() => issueGrant(channel)}
                  >
                    {uiText('Give a peer access')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={disabled}
                    onClick={() => moveKernel(channel)}
                  >
                    {uiText('Roll back')}
                  </Button>
                  {!channel.lenses.length && (
                    <span className="text-muted-foreground">
                      {uiText(
                        'Ask an agent to add a view of this channel before you give a peer access.',
                      )}
                    </span>
                  )}
                </div>
                {rolledBack?.channelId === channel.id && (
                  <p role="status" className="flex flex-wrap items-center gap-2">
                    {uiText('Rolled back to channel version {version}.', {
                      version: rolledBack.version,
                    })}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={disabled}
                      onClick={() => moveKernel(channel, rolledBack.previousKernelId)}
                    >
                      {uiText('Undo')}
                    </Button>
                  </p>
                )}
                {activeGrants(grants, channel.id, Date.now()).map((grant) => (
                  <div key={grant.id} className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1 break-words">
                      {grant.label} ({grant.actorId} / {grant.lensId})
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={disabled}
                      onClick={() =>
                        void run(() => revokeMeshwarePeerGrant(client, grant.id), meshware.reload)
                      }
                    >
                      {uiText('Revoke')}
                    </Button>
                  </div>
                ))}
                {!sync.unavailable && sync.data && (
                  <ChannelSync
                    channel={channel}
                    status={sync.data}
                    disabled={disabled}
                    onSubscribe={(input) =>
                      run(
                        () =>
                          subscribeMeshwarePeerSync(client, { channelId: channel.id, ...input }),
                        sync.reload,
                      )
                    }
                    onUnsubscribe={(peerUrl) =>
                      void run(
                        () => unsubscribeMeshwarePeerSync(client, channel.id, peerUrl),
                        sync.reload,
                      )
                    }
                  />
                )}
              </div>
            ))
          ) : (
            <p className="text-muted-foreground">
              {uiText(
                'No shared channels yet. Share a protocol from the Browser toolbar to create one.',
              )}
            </p>
          )
        }
      </ReadStatus>
    </>
  )
}

export function ChannelSync({
  channel,
  status: { config, discoveredPeers },
  disabled,
  onSubscribe,
  onUnsubscribe,
}: {
  channel: Pick<MeshwareChannel, 'id' | 'actorIds'>
  status: Pick<PeerSyncStatusData, 'config' | 'discoveredPeers'>
  disabled: boolean
  onSubscribe: (input: { peerUrl: string; actorId: string; peerToken: string }) => Promise<boolean>
  onUnsubscribe: (peerUrl: string) => void
}) {
  const uiText = useInterfaceText()
  const [address, setAddress] = useState('')
  const [token, setToken] = useState('')
  const [picked, setPicked] = useState('')
  const subscriptions = config.meshwareSubscriptions.filter(
    (entry) => entry.channelId === channel.id,
  )
  const peerUrl = peerAddress(address)
  const actorId = picked || channel.actorIds[0] || ''
  const listId = `peers-${channel.id}`
  return (
    <div className="grid gap-2 border-t border-border-hairline pt-2">
      <h4 className="font-medium text-ink-primary">{uiText('Peer sync')}</h4>
      {subscriptions.map((entry) => (
        <div key={entry.peerUrl} className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1 break-all">
            {entry.peerUrl} ({entry.actorId})
          </span>
          <Button
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={() => onUnsubscribe(entry.peerUrl)}
          >
            {uiText('Unsubscribe')}
          </Button>
        </div>
      ))}
      {subscriptions.length > 0 && !config.enabled && (
        <p className="text-muted-foreground">
          {uiText('Background sync is off, so this channel does not update by itself.')}
        </p>
      )}
      <form
        className="grid gap-2 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (disabled || !peerUrl || !token.trim() || !actorId) return
          void onSubscribe({ peerUrl, actorId, peerToken: token.trim() }).then((saved) => {
            if (saved) setToken('')
          })
        }}
      >
        <FormField label={uiText('Peer address')}>
          <Input
            list={listId}
            placeholder="http://100.64.0.10:4319"
            autoCapitalize="none"
            spellCheck={false}
            value={address}
            onChange={(event) => setAddress(event.target.value)}
          />
          <datalist id={listId}>
            {discoveredPeers.map((peer) => (
              <option key={peer.id} value={peer.address}>
                {peer.name}
              </option>
            ))}
          </datalist>
        </FormField>
        <FormField label={uiText('Access token from the peer')}>
          <Input
            type="password"
            autoComplete="off"
            value={token}
            onChange={(event) => setToken(event.target.value)}
          />
        </FormField>
        {channel.actorIds.length > 1 && (
          <FormField label={uiText('Peer actor')}>
            <Select value={actorId} onValueChange={setPicked}>
              <SelectTrigger aria-label={uiText('Peer actor')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {channel.actorIds.map((id) => (
                  <SelectItem key={id} value={id}>
                    {id}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
        )}
        <div className="flex items-end">
          <Button
            type="submit"
            size="sm"
            variant="outline"
            disabled={disabled || !peerUrl || !token.trim() || !actorId}
          >
            {uiText('Subscribe')}
          </Button>
        </div>
      </form>
    </div>
  )
}
