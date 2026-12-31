import { useEffect, useState } from 'react'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@dovo/studio-ui'
import { type BrowserBridge, type BrowserResource, browserTabCategory } from '@dovo/protocol'
import type { BrowserTab } from './shared-browser-tabs'

export function BrowserResources({
  browser,
  tabs,
  active,
  nativeKey,
  onSelect,
  onSettle,
  onClose,
}: {
  browser: BrowserBridge
  tabs: readonly BrowserTab[]
  active: string
  nativeKey: (id: string) => string
  onSelect: (tab: BrowserTab) => void
  onSettle: (tab: BrowserTab) => Promise<void>
  onClose: () => void
}) {
  const [rows, setRows] = useState<BrowserResource[]>([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  useEffect(() => {
    let disposed = false
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      try {
        const result = await browser({
          action: 'browser-resources',
          key: 'studio-browser-resources',
        })
        if (!result?.resources) throw new Error('Update the desktop app to view browser resources.')
        if (!disposed) {
          setRows(result.resources)
          setError('')
        }
      } catch (cause) {
        if (!disposed) setError(String(cause))
      }
      if (!disposed) timer = setTimeout(refresh, 2000)
    }
    void refresh()
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [browser])
  const byKey = new Map(tabs.map((tab) => [nativeKey(tab.id), tab]))
  const sorted = [...rows].sort((a, b) => b.workingSetKiB - a.workingSetKiB)
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="flex flex-col overflow-hidden sm:max-w-xl">
        <DialogTitle>Browser task manager</DialogTitle>
        <DialogDescription>
          Live local tabs in this window. CPU and memory belong to the renderer process. Tabs with
          the same process ID share these numbers. Private tabs are excluded.
        </DialogDescription>
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        <div className="min-h-0 flex-1 space-y-2 overflow-auto">
          {!rows.length && !error && (
            <p className="text-sm text-muted-foreground">No active renderers to show.</p>
          )}
          {sorted.map((row) => {
            const tab = byKey.get(row.key)
            if (!tab) return null
            return (
              <div key={row.key} className="flex items-center gap-2 rounded-md border p-2 text-sm">
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left"
                  onClick={() => {
                    onSelect(tab)
                    onClose()
                  }}
                >
                  <span className="block truncate">{tab.title || tab.url}</span>
                  <span className="text-xs text-muted-foreground">
                    PID {row.pid} · {(row.workingSetKiB / 1024).toFixed(1)} MB ·{' '}
                    {row.cpu.toFixed(1)}% CPU
                  </span>
                </button>
                {active !== tab.id &&
                  !tab.pinned &&
                  !tab.previewOf &&
                  browserTabCategory(tab) === 'active' && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setNotice('')
                        void onSettle(tab).catch((cause) =>
                          setNotice(cause instanceof Error ? cause.message : String(cause)),
                        )
                      }}
                    >
                      Settle
                    </Button>
                  )}
              </div>
            )
          })}
        </div>
      </DialogContent>
    </Dialog>
  )
}
