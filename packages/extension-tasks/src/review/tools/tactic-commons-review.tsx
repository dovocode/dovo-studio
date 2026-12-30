import { useState } from 'react'
import type { TacticCapsule, TacticPeerTrust } from '@dovo/protocol'
import {
  listTacticCommons,
  revokeTacticCommonsPeer,
  syncTacticCommonsPeer,
  trustTacticCommonsPeer,
} from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFleetClient, useFleetRead } from '@dovo/studio-core/use-fleet'
import { Button, Disclosure, FormField, Input } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { tacticBundleUrl } from './peer-address'
import { ReadStatus } from './read-status'
import { useFleetAction } from './use-fleet-action'

type NewPeer = Pick<TacticPeerTrust, 'peerId' | 'label' | 'publicKeyBase64'> &
  Partial<Pick<TacticPeerTrust, 'maxImportsPerHour'>>

/** The computer resets these fields on import, so only its own checks can set them. */
export const locallyVerified = (capsule: TacticCapsule) =>
  capsule.verifiedRedOnBase && capsule.verifiedGreenCount >= 2 && capsule.privateSuitePassed

export function TacticCommonsReview({ revision }: { revision: string }) {
  const uiText = useInterfaceText()
  const client = useFleetClient()
  const { busy, error, run } = useFleetAction()
  const [notice, setNotice] = useState('')
  const commons = useFleetRead('tactic-commons', 'all', listTacticCommons, { revision })
  const canSync = client.snapshot?.proofCarryingProtocolsSupported === true
  const disabled = busy || !client.connected
  const trust = (input: NewPeer) =>
    run(
      () =>
        trustTacticCommonsPeer(client, {
          peerId: input.peerId,
          name: input.label,
          publicKeyBase64: input.publicKeyBase64,
          maxImportsPerHour: input.maxImportsPerHour,
        }),
      commons.reload,
    )
  return (
    <section className="grid gap-2">
      <h3 className="font-semibold text-ink-primary">{uiText('Shared fixes')}</h3>
      {error && (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-muted-foreground">
          {notice}
        </p>
      )}
      <ReadStatus state={commons}>
        {({ capsules, trustedPeers = [], publicKeyBase64 }) => (
          <>
            {publicKeyBase64 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{uiText('Public key of this computer')}</span>
                <code className="min-w-0 flex-1 truncate text-micro" title={publicKeyBase64}>
                  {publicKeyBase64}
                </code>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void copyTextToClipboard(publicKeyBase64)}
                >
                  {uiText('Copy public key')}
                </Button>
              </div>
            )}
            <VerifiedCapsules capsules={capsules} />
            {canSync && (
              <>
                <TrustedPeers
                  peers={trustedPeers}
                  disabled={disabled}
                  onTrust={trust}
                  onRevoke={(peerId) =>
                    void run(() => revokeTacticCommonsPeer(client, peerId), commons.reload)
                  }
                />
                <SyncBundle
                  disabled={disabled}
                  onSync={(url, token) => {
                    setNotice('')
                    return run(
                      () => syncTacticCommonsPeer(client, url, token),
                      ({ admitted, rejected }) => {
                        setNotice(
                          uiText(
                            'Imported {admitted} fixes and rejected {rejected}. This computer checks imported fixes before use.',
                            { admitted: admitted.length, rejected: rejected.length },
                          ),
                        )
                        commons.reload()
                      },
                    )
                  }}
                />
              </>
            )}
          </>
        )}
      </ReadStatus>
    </section>
  )
}

export function VerifiedCapsules({ capsules }: { capsules: readonly TacticCapsule[] }) {
  const uiText = useInterfaceText()
  const verified = capsules.filter(locallyVerified)
  const waiting = capsules.length - verified.length
  return (
    <div className="grid gap-1.5">
      <h4 className="font-medium text-ink-primary">
        {uiText('Verified fixes')} ({verified.length})
      </h4>
      {verified.map((capsule) => (
        <div key={capsule.id} className="rounded-md border border-border-hairline p-2">
          {capsule.errorClass} · {capsule.language}
        </div>
      ))}
      {waiting > 0 && (
        <p className="text-muted-foreground">
          {uiText('{count} fixes are not verified on this computer yet.', { count: waiting })}
        </p>
      )}
    </div>
  )
}

export function TrustedPeers({
  peers,
  disabled,
  onTrust,
  onRevoke,
}: {
  peers: readonly TacticPeerTrust[]
  disabled: boolean
  onTrust: (input: NewPeer) => Promise<boolean>
  onRevoke: (peerId: string) => void
}) {
  const uiText = useInterfaceText()
  const [peerId, setPeerId] = useState('')
  const [publicKey, setPublicKey] = useState('')
  return (
    <div className="grid gap-1.5">
      <h4 className="font-medium text-ink-primary">{uiText('Trusted peers')}</h4>
      {peers.map((peer) => {
        const trusted = peer.trusted && !peer.revokedAt
        return (
          <div key={peer.peerId} className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 break-words">
              {peer.label}
              {!trusted && ` · ${uiText('Revoked')}`}
            </span>
            <Button
              size="sm"
              variant="ghost"
              disabled={disabled}
              onClick={() => (trusted ? onRevoke(peer.peerId) : void onTrust(peer))}
            >
              {trusted ? uiText('Revoke') : uiText('Trust again')}
            </Button>
          </div>
        )
      })}
      <Disclosure title={uiText('Trust a peer')}>
        <form
          className="grid gap-2 pt-2 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (disabled || !peerId.trim() || !publicKey.trim()) return
            void onTrust({
              peerId: peerId.trim(),
              label: peerId.trim(),
              publicKeyBase64: publicKey.trim(),
            }).then((saved) => {
              if (!saved) return
              setPeerId('')
              setPublicKey('')
            })
          }}
        >
          <FormField label={uiText('Peer ID')}>
            <Input value={peerId} onChange={(event) => setPeerId(event.target.value)} />
          </FormField>
          <FormField label={uiText('Public key of the peer')}>
            <Input value={publicKey} onChange={(event) => setPublicKey(event.target.value)} />
          </FormField>
          <Button
            type="submit"
            size="sm"
            variant="outline"
            className="justify-self-start"
            disabled={disabled || !peerId.trim() || !publicKey.trim()}
          >
            {uiText('Trust peer')}
          </Button>
        </form>
      </Disclosure>
    </div>
  )
}

function SyncBundle({
  disabled,
  onSync,
}: {
  disabled: boolean
  onSync: (url: string, token?: string) => Promise<boolean>
}) {
  const uiText = useInterfaceText()
  const [address, setAddress] = useState('')
  const [token, setToken] = useState('')
  const url = tacticBundleUrl(address)
  return (
    <form
      className="grid gap-2 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (disabled || !url) return
        void onSync(url, token.trim() || undefined).then((synced) => {
          if (synced) setToken('')
        })
      }}
    >
      <FormField label={uiText('Peer or mirror address')}>
        <Input
          placeholder="http://100.64.0.10:4319"
          autoCapitalize="none"
          spellCheck={false}
          value={address}
          onChange={(event) => setAddress(event.target.value)}
        />
      </FormField>
      <FormField label={uiText('Access token, if the peer needs one')}>
        <Input
          type="password"
          autoComplete="off"
          value={token}
          onChange={(event) => setToken(event.target.value)}
        />
      </FormField>
      <Button
        type="submit"
        size="sm"
        variant="outline"
        className="justify-self-start"
        disabled={disabled || !url}
      >
        {uiText('Import fixes')}
      </Button>
    </form>
  )
}
