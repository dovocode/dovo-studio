import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState } from 'react'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@dovo/studio-ui'
import type { BrowserBridge, BrowserCommand, BrowserWebApp } from '@dovo/protocol'

export function WebApps({
  browser,
  tabKey,
  profileId,
  onClose,
}: {
  browser: BrowserBridge
  tabKey: string
  profileId: string
  onClose: () => void
}) {
  const uiText = useInterfaceText()

  const [apps, setApps] = useState<BrowserWebApp[]>([])
  const [candidate, setCandidate] = useState<BrowserWebApp>()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const live = useRef(false)
  async function run(
    operation: Extract<BrowserCommand, { action: 'web-apps' }>['operation'],
    app?: BrowserWebApp,
  ) {
    setBusy(true)
    setNotice('')
    try {
      const reply = await browser({ action: 'web-apps', operation, key: tabKey, profileId, app })
      if (!live.current) return
      if (!reply?.webApps) throw new Error('This desktop version cannot manage web apps.')
      if (reply.webAppCanceled) {
        setNotice(operation === 'install-system' ? 'Installation canceled.' : 'Uninstall canceled.')
        return
      }
      setApps(reply.webApps)
      setCandidate(reply.candidate)
      if (operation === 'install') setNotice('Installed in this Dovo profile.')
      if (operation === 'remove') setNotice('App removed. Chrome data was kept.')
      if (
        operation === 'install-system' &&
        reply.webApps.some((row) => row.manifestId === app?.manifestId)
      )
        setNotice('Installed. Open the app from your computer’s app launcher.')
      if (
        operation === 'uninstall-system' &&
        !reply.webApps.some((row) => row.manifestId === app?.manifestId)
      )
        setNotice('Uninstalled from this computer.')
    } catch (error) {
      if (live.current) setNotice(error instanceof Error ? error.message : String(error))
    } finally {
      if (live.current) setBusy(false)
    }
  }
  useEffect(() => {
    live.current = true
    void run('list')
    return () => {
      live.current = false
    }
  }, [])
  return (
    <Dialog
      open
      onOpenChange={(visible) => {
        if (!visible) onClose()
      }}
    >
      <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
        <DialogTitle className="shrink-0">Web apps</DialogTitle>
        <DialogDescription className="shrink-0">
          Save a site in Dovo or install it in your computer’s app launcher. Each option uses
          separate Google Chrome data. Close installed apps before making changes.
        </DialogDescription>
        <Button className="shrink-0" disabled={busy} onClick={() => void run('inspect')}>
          Check this site
        </Button>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
          {candidate && (
            <div className="space-y-2 rounded-md border p-3 text-sm">
              <p className="break-all">
                {candidate.name} · {candidate.url}
              </p>
              {!apps.some((row) => !row.manifestId && row.url === candidate.url) && (
                <Button size="sm" disabled={busy} onClick={() => void run('install', candidate)}>
                  Install in Dovo
                </Button>
              )}
              {candidate.manifestId && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void run('install-system', candidate)}
                >
                  Install on computer
                </Button>
              )}
            </div>
          )}
          {notice && (
            <p className="text-sm" role="status">
              {notice}
            </p>
          )}
          {apps.map((app) => (
            <div
              key={app.manifestId ? 'system:' + app.manifestId : app.url}
              className="space-y-1 text-sm"
            >
              <p className="break-all">
                {app.name} · {app.url}
              </p>
              {app.manifestId ? (
                <>
                  <p>Open from your computer’s app launcher.</p>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void run('uninstall-system', app)}
                  >
                    Uninstall from computer
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void run('launch', app)}
                  >
                    Launch
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void run('remove', app)}
                  >
                    {uiText('Remove')}
                  </Button>
                </>
              )}
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
