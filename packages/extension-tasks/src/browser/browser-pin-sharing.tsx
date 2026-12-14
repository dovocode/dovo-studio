import type { PinControls } from '@dovo/studio-core/browser-pin-sync'
import { Button, Input } from '@dovo/studio-ui'

export function BrowserPinSharing({ pins, computer }: { pins: PinControls; computer: string }) {
  if (!pins.visible) return null
  return (
    <details className="space-y-2 rounded-md border p-2 text-xs">
      <summary className="cursor-pointer font-medium">
        Share pinned tabs{pins.active ? ' · On' : ''}
      </summary>
      <p>
        Share full home URLs, including query strings, and unpins between selected profiles. Pages
        stay open and sign-ins stay separate.
      </p>
      {!pins.active ? (
        <>
          <p>Start with {pins.label}. Open a tab in each other profile you want to add.</p>
          <Button variant="outline" size="sm" disabled={pins.busy} onClick={() => pins.start()}>
            Share between profiles here
          </Button>
          {pins.canSync && (
            <form
              className="flex flex-wrap gap-1"
              onSubmit={(event) => {
                event.preventDefault()
                const pass = new FormData(event.currentTarget).get('pinPass')
                event.currentTarget.reset()
                if (typeof pass === 'string') pins.start(pass)
              }}
            >
              <p className="w-full">
                For encrypted sync through {computer}, enter the same separate passphrase on each
                device. Use at least 12 characters.
              </p>
              <Input
                aria-label="Pinned tabs passphrase"
                name="pinPass"
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={512}
                required
                disabled={pins.busy}
              />
              <Button size="sm" type="submit" disabled={pins.busy}>
                Sync pinned tabs
              </Button>
            </form>
          )}
        </>
      ) : (
        <>
          <p>
            {pins.encrypted
              ? 'Encrypted sync through ' + computer + ' every 15 seconds.'
              : 'Sharing in this window only.'}{' '}
            Closing the browser pane stops sharing.
          </p>
          <div className="flex flex-wrap gap-1">
            {pins.profiles.map(({ id, name, joined }) => (
              <Button
                key={id}
                size="sm"
                variant="outline"
                className="h-auto max-w-full whitespace-normal break-all"
                disabled={pins.busy}
                onClick={() => pins.toggle(id)}
              >
                {joined ? 'Leave' : 'Add'} · {name}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1">
            <Button
              size="sm"
              variant="outline"
              disabled={pins.busy || (pins.encrypted && !pins.canSync)}
              onClick={pins.sync}
            >
              Update pins now
            </Button>
            <Button size="sm" variant="outline" onClick={pins.stop}>
              Stop sharing pins
            </Button>
            {pins.canRemove && (
              <Button size="sm" variant="ghost" disabled={pins.busy} onClick={pins.remove}>
                Remove shared pins
              </Button>
            )}
          </div>
        </>
      )}
      <p role="status">
        {pins.busy
          ? 'Checking pins…'
          : pins.encrypted && !pins.canSync
            ? 'Offline. Pins will sync when reconnected.'
            : pins.status}
      </p>
    </details>
  )
}
