import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import {
  browserTransferVault,
  browserTransferResult,
  deviceSyncKeySchema,
  type BrowserTransfer,
  type BrowserLinks,
  type browserTransferRequest,
} from '@dovo/protocol'
import { useSelectedWorkspace } from '../workspace-selector'
import { Button, Input } from '@dovo/studio-ui'
import type { BookmarkLink } from './bookmark-transfer'

type Vault = Awaited<ReturnType<typeof browserTransferVault>>
type Connection = { key: Vault; snapshot: BrowserTransfer; content?: BrowserLinks }

export function BrowserLinkTransfer({
  runtimeId,
  bookmarks,
  tabs,
  review,
}: {
  runtimeId: string
  bookmarks: BookmarkLink[]
  tabs: BookmarkLink[]
  review: (links?: BookmarkLink[]) => void
}) {
  const uiText = useInterfaceText()

  const { request, connected, supportsAuto, runtimeHost } = useSelectedWorkspace((store) => ({
    request: store.request,
    connected: store.connected,
    supportsAuto: store.snapshot?.deviceSyncKeySupported === true,
    runtimeHost: store.snapshot?.runtimeHost,
  }))
  const [session, updateSession] = useState<Connection>()
  function setSession(next?: Connection) {
    review()
    updateSession(next)
  }
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [manual, setManual] = useState(false)
  const exchange = (input: typeof browserTransferRequest.Type) =>
    request('/api/browser/transfer', input, browserTransferResult)
  const run = async (action: () => Promise<void>) => {
    setMessage('')
    setBusy(true)
    try {
      await action()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }
  async function refresh(key: Vault) {
    const snapshot = await exchange({ action: 'read', vault: key.vault })
    setSession({ key, snapshot, content: snapshot ? key.open(snapshot) : undefined })
  }
  function send({ key, snapshot }: Connection, data: BrowserLinks) {
    void run(async () => {
      const updated = await exchange({
        action: 'save',
        vault: key.vault,
        box: key.seal(data),
        previous: snapshot?.version ?? null,
      })
      if (!updated) throw new Error('Check the latest copy before trying again.')
      setSession({ key, snapshot: updated, content: key.open(updated) })
      setMessage('Encrypted copy saved.')
    })
  }
  return (
    <div className="space-y-2 border-t pt-2">
      <p className="font-medium">Encrypted transfer · {runtimeHost ?? 'Active computer'}</p>
      <p className="text-muted-foreground">
        Transfer titles, full URLs and folders to another device paired with this computer. Each
        passphrase holds one copy for 7 days. Use the same separate passphrase on both devices.
      </p>
      {!session ? (
        supportsAuto && !manual ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              disabled={busy || !connected}
              onClick={() =>
                void run(async () => {
                  const { key } = await request(
                    '/api/device-sync-key',
                    undefined,
                    deviceSyncKeySchema,
                    'GET',
                  )
                  await refresh(await browserTransferVault('dovo-auto-transfer:' + key, runtimeId))
                })
              }
            >
              {busy ? uiText('Checking…') : 'Check transfer'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-micro text-ink-tertiary"
              onClick={() => setManual(true)}
            >
              Use custom passphrase
            </Button>
          </div>
        ) : (
          <form
            className="flex flex-wrap items-center gap-1"
            onSubmit={(event) => {
              event.preventDefault()
              const form = event.currentTarget
              const pass = new FormData(form).get('passphrase')
              if (typeof pass !== 'string') return
              form.reset()
              void run(async () => refresh(await browserTransferVault(pass, runtimeId)))
            }}
          >
            <Input
              name="passphrase"
              aria-label="Browser transfer passphrase"
              placeholder="12+ character passphrase"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={512}
              required
              disabled={busy}
            />
            <Button type="submit" variant="outline" size="sm" disabled={busy || !connected}>
              Check transfer
            </Button>
            {supportsAuto && (
              <Button
                size="sm"
                type="button"
                variant="ghost"
                className="text-micro text-ink-tertiary"
                onClick={() => setManual(false)}
              >
                Use automatic sync
              </Button>
            )}
          </form>
        )
      ) : (
        <>
          {session.content && session.snapshot ? (
            <p>
              {session.content.links.length}{' '}
              {session.content.links.length === 1
                ? session.content.kind.slice(0, -1)
                : session.content.kind}{' '}
              · Expires {new Date(session.snapshot.expires).toLocaleString()}
            </p>
          ) : (
            <p>No saved copy for this passphrase.</p>
          )}
          <div className="flex flex-wrap gap-1">
            {session.content && (
              <Button size="sm" disabled={busy} onClick={() => review(session.content!.links)}>
                Review for import
              </Button>
            )}
            {(['bookmarks', 'tabs'] as const).map((kind) => {
              const links = kind === 'bookmarks' ? bookmarks : tabs
              return (
                <Button
                  key={kind}
                  size="sm"
                  variant="outline"
                  disabled={!connected || busy || !links.length}
                  onClick={() => send(session, { kind, links })}
                >
                  {session.snapshot ? 'Replace with' : 'Send'} {links.length}{' '}
                  {links.length === 1 ? kind.slice(0, -1) : kind}
                </Button>
              )
            })}
            <Button
              size="sm"
              variant="ghost"
              disabled={busy || !connected}
              onClick={() => void run(() => refresh(session.key))}
            >
              {uiText('Refresh')}
            </Button>
            {session.snapshot && (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy || !connected}
                onClick={() =>
                  void run(async () => {
                    await exchange({
                      action: 'remove',
                      vault: session.key.vault,
                      previous: session.snapshot!.version,
                    })
                    setSession({ key: session.key, snapshot: null })
                  })
                }
              >
                Remove transfer
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setSession(undefined)
                setMessage('')
              }}
            >
              Lock
            </Button>
          </div>
        </>
      )}
      {(busy || message) && <p role="status">{busy ? 'Checking transfer…' : message}</p>}
    </div>
  )
}
