import { Effect } from 'effect'
import { useEffect, useState } from 'react'
import { Download, FolderOpen } from 'lucide-react'
import { useStudioHost, startPolling } from '@dovo/studio-core'
import type { BrowserCommand, BrowserDownloadItem } from '@dovo/protocol'
import {
  Checkbox,
  Button,
  IconButton,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@dovo/studio-ui'

type Operation = Extract<BrowserCommand, { action: 'downloads' }>['operation']
const bytes = (value: number) =>
  value < 1024
    ? `${Math.max(0, value)} B`
    : value < 1024 * 1024
      ? `${(value / 1024).toFixed(1)} KB`
      : `${(value / 1024 / 1024).toFixed(1)} MB`
export function BrowserDownloadsPanel({
  profileId,
  tabKey,
}: {
  profileId: string
  tabKey: string
}) {
  const { browser } = useStudioHost()
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<BrowserDownloadItem[]>([])
  const [managed, setManaged] = useState(false)
  const [required, setRequired] = useState<boolean | null>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<number | 'folder' | null>(null)
  useEffect(() => {
    if (!open || !browser) return
    let disposed = false
    setItems([])
    setError('')
    const polling = startPolling(
      Effect.tryPromise({
        try: async () => {
          const result = await browser({
            action: 'downloads',
            key: tabKey,
            profileId,
            operation: 'list',
          })
          if (!disposed) {
            setItems(result?.downloads ?? [])
            setRequired(result?.requireDownloadScan)
            setManaged(!!result?.managedDownloadScan)
          }
        },
        catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
      }),
      {
        interval: 700,
        onError: (cause) => {
          if (!disposed) setError(cause.message)
        },
      },
    )
    return () => {
      disposed = true
      void polling.stop()
    }
  }, [browser, profileId, tabKey, open])
  const act = async (operation: Operation, id?: number) => {
    if (!browser || busy !== null) return
    setBusy(id ?? 'folder')
    setError('')
    try {
      const result = await browser({
        action: 'downloads',
        key: tabKey,
        profileId,
        operation,
        ...(id === undefined ? {} : { id }),
      })
      if (result?.downloads) setItems(result.downloads)
      setRequired(result?.requireDownloadScan)
      setManaged(!!result?.managedDownloadScan)
    } catch (cause) {
      setError(String(cause))
    } finally {
      setBusy(null)
    }
  }
  return (
    <>
      <IconButton
        type="button"
        label="Downloads"
        className="shrink-0"
        onClick={() => setOpen(true)}
      >
        <Download size={15} />
      </IconButton>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          <DialogTitle>Downloads</DialogTitle>
          <DialogDescription>
            Files downloaded with this profile. Local checks use installed ClamAV or Microsoft
            Defender. A scan can miss threats.
          </DialogDescription>
          {required !== undefined && (
            <div className="space-y-1">
              {required === null && (
                <p role="alert">Cannot read the scan setting. Choose a setting to reset it.</p>
              )}
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={required === true}
                  disabled={managed || busy !== null}
                  onCheckedChange={(checked) =>
                    void act(checked === true ? 'require-scan' : 'disable-scan')
                  }
                />
                Require a local scan before opening downloads in Dovo
              </label>
              <p className="text-xs text-muted-foreground">
                {managed ? 'Required by browser policy. ' : ''}Applies to all profiles on this
                desktop. When enabled, Dovo blocks opening files if the scanner is unavailable.
              </p>
            </div>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy !== null}
            onClick={() => void act('folder')}
          >
            <FolderOpen size={14} /> Open Downloads folder
          </Button>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          {!items.length && (
            <p className="py-6 text-center text-sm text-muted-foreground">No downloads yet</p>
          )}
          <div className="space-y-3">
            {items.map((item) => (
              <div key={item.id} className="space-y-2 rounded-lg border p-3">
                <p className="truncate text-sm font-medium" title={item.filename}>
                  {item.filename.split(/[\\/]/).at(-1) || 'Downloading…'}
                </p>
                <p className="truncate text-xs text-muted-foreground" title={item.url}>
                  {item.url}
                </p>
                {item.state === 'in_progress' && (
                  <progress
                    className="h-1.5 w-full"
                    aria-label={`Download progress ${item.id}`}
                    value={item.totalBytes > 0 ? item.bytesReceived : undefined}
                    max={item.totalBytes > 0 ? item.totalBytes : undefined}
                  />
                )}
                <p className="text-xs text-muted-foreground">
                  {item.state === 'complete'
                    ? item.exists
                      ? 'Complete'
                      : 'File moved or removed'
                    : item.state === 'interrupted'
                      ? item.error === 'USER_CANCELED'
                        ? 'Canceled'
                        : item.canResume
                          ? 'Interrupted · Can resume'
                          : 'Interrupted'
                      : item.paused
                        ? 'Paused'
                        : 'Downloading'}{' '}
                  · {bytes(item.bytesReceived)}
                  {item.totalBytes > 0 ? ` / ${bytes(item.totalBytes)}` : ''}
                </p>
                {item.state === 'complete' && item.exists && item.danger === 'file' && (
                  <p className="text-xs text-destructive">
                    This file may run code. Review it in its folder before opening.
                  </p>
                )}
                {item.state === 'complete' && (
                  <p
                    role="status"
                    className={
                      item.danger === 'content'
                        ? 'text-xs text-destructive'
                        : 'text-xs text-muted-foreground'
                    }
                  >
                    {item.malwareScan?.status === 'scanning'
                      ? 'Scanning…'
                      : item.malwareScan?.status === 'clean'
                        ? 'No threats detected'
                        : item.danger === 'content'
                          ? 'Threat detected. Opening blocked.'
                          : item.malwareScan?.message || 'Not scanned'}
                    {item.malwareScan?.scanner &&
                      ' · ' +
                        (item.malwareScan.scanner === 'clamav' ? 'ClamAV' : 'Microsoft Defender')}
                  </p>
                )}
                <div className="flex flex-wrap gap-1">
                  {required !== undefined && item.exists && item.state === 'complete' && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy !== null || item.malwareScan?.status === 'scanning'}
                      onClick={() => void act('scan', item.id)}
                    >
                      Scan file
                    </Button>
                  )}
                  {(item.state === 'in_progress'
                    ? ([item.paused ? 'resume' : 'pause', 'cancel'] as const)
                    : item.state === 'interrupted'
                      ? item.canResume && item.error !== 'USER_CANCELED'
                        ? (['resume', 'retry'] as const)
                        : (['retry'] as const)
                      : item.exists
                        ? item.danger === 'file' ||
                          item.danger === 'content' ||
                          item.malwareScan?.status === 'scanning' ||
                          item.malwareScan?.status === 'infected'
                          ? (['reveal'] as const)
                          : (['open', 'reveal'] as const)
                        : []
                  ).map((operation) => (
                    <Button
                      key={operation}
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={busy !== null || (operation === 'resume' && !item.canResume)}
                      onClick={() => void act(operation, item.id)}
                    >
                      {
                        {
                          pause: 'Pause',
                          resume: 'Resume',
                          cancel: 'Cancel',
                          retry: 'Retry',
                          open: 'Open',
                          reveal: 'Show in folder',
                        }[operation]
                      }
                    </Button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
