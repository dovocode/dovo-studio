import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { ChevronDown, Pin } from 'lucide-react'
import { deviceSyncKeySchema } from '@dovo/protocol'
import { useSelectedWorkspace } from '../workspace-selector'
import type { PinControls } from '@dovo/studio-core/browser-pin-sync'
import { Button, Input } from '@dovo/studio-ui'

export function BrowserPinSharing({ pins, computer }: { pins: PinControls; computer: string }) {
  const uiText = useInterfaceText()

  const { request, supportsAuto } = useSelectedWorkspace((store) => ({
    request: store.request,
    supportsAuto: store.snapshot?.deviceSyncKeySupported === true,
  }))
  const [manual, setManual] = useState(false)
  const [autoBusy, setAutoBusy] = useState(false)
  if (!pins.visible) return null
  return (
    <details className="studio-browser-disclosure text-xs">
      <summary className="flex cursor-pointer items-center gap-2.5 px-3.5 py-2.5 font-medium text-ink-primary transition-colors hover:bg-surface-l2/70">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-md border border-border-hairline bg-surface-l1 text-ink-secondary">
          <Pin size={12} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1 truncate">Share pinned tabs</span>
        {(pins.active || pins.autoActive) && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-status-success-border bg-status-success-soft px-2 py-0.5 text-micro font-medium leading-none text-status-success">
            <span className="size-1.5 rounded-full bg-status-success" aria-hidden="true" />
            {pins.active ? uiText('On') : 'Auto'}
          </span>
        )}
        <ChevronDown
          size={13}
          className="studio-browser-disclosure-chevron shrink-0 text-ink-tertiary"
          aria-hidden="true"
        />
      </summary>
      <div className="space-y-2.5 border-t border-border-hairline/70 bg-surface-l1/40 px-3.5 py-3 text-ink-secondary">
        <p className="text-micro leading-relaxed text-ink-tertiary">
          Share full home URLs, including query strings, and unpins between selected profiles. Pages
          stay open and sign-ins stay separate.
        </p>
        {pins.autoSupported && !pins.active && (
          <div className="space-y-1.5 rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l2/50 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-ink-primary">
                {pins.autoEnabled
                  ? `Automatic sync across your machines · ${pins.autoCount}`
                  : 'Automatic cross-machine sync · Off'}
              </span>
              <Button
                size="sm"
                variant={pins.autoEnabled ? 'outline' : 'default'}
                onClick={() => pins.setAutoEnabled(!pins.autoEnabled)}
              >
                {pins.autoEnabled ? 'Turn off' : 'Turn on'}
              </Button>
            </div>
            <p className="text-micro text-ink-tertiary">
              {pins.autoEnabled
                ? 'Pinned tabs and unpins stay synced across all paired computers and phones. Private profiles are never shared.'
                : 'Local pinned tabs stay on this machine only until turned back on.'}
            </p>
          </div>
        )}
        {!pins.active ? (
          <>
            <p className="text-micro text-ink-secondary">
              Start with {pins.label}. Open a tab in each other profile you want to add.
            </p>
            <Button variant="outline" size="sm" disabled={pins.busy} onClick={() => pins.start()}>
              Share between profiles here
            </Button>
            {pins.canSync && supportsAuto && !manual && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  disabled={pins.busy || autoBusy}
                  onClick={() => {
                    setAutoBusy(true)
                    void request('/api/device-sync-key', undefined, deviceSyncKeySchema, 'GET')
                      .then(({ key }) => pins.start('dovo-auto-pins:' + key))
                      .catch(() => {})
                      .finally(() => setAutoBusy(false))
                  }}
                >
                  {autoBusy ? uiText('Connecting…') : 'Sync pinned tabs automatically'}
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
            )}
            {pins.canSync && (!supportsAuto || manual) && (
              <form
                className="flex flex-wrap gap-1.5"
                onSubmit={(event) => {
                  event.preventDefault()
                  const pass = new FormData(event.currentTarget).get('pinPass')
                  event.currentTarget.reset()
                  if (typeof pass === 'string') pins.start(pass)
                }}
              >
                <p className="w-full text-micro text-ink-tertiary">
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
            )}
          </>
        ) : (
          <>
            <p className="text-micro text-ink-tertiary">
              {pins.encrypted
                ? 'Encrypted sync through ' + computer + ' every 15 seconds.'
                : 'Sharing in this window only.'}{' '}
              Closing the browser pane stops sharing.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {pins.profiles.map(({ id, name, joined }) => (
                <Button
                  key={id}
                  size="sm"
                  variant="outline"
                  className="h-auto max-w-full whitespace-normal break-all py-1 text-micro"
                  disabled={pins.busy}
                  onClick={() => pins.toggle(id)}
                >
                  {joined ? 'Leave' : uiText('Add')} · {name}
                </Button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5">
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
        <p role="status" className="text-micro text-ink-secondary">
          {pins.busy
            ? 'Checking pins…'
            : pins.encrypted && !pins.canSync
              ? 'Offline. Pins will sync when reconnected.'
              : pins.status}
        </p>
      </div>
    </details>
  )
}
