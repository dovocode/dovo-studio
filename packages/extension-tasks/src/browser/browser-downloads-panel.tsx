import { Effect } from 'effect'
import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  Download,
  ExternalLink,
  File,
  FileArchive,
  FileCode,
  FileImage,
  FileText,
  FolderOpen,
  Loader2,
  Pause,
  Play,
  RotateCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react'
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

function downloadDisplayName(item: BrowserDownloadItem): string {
  const fromPath = item.filename.split(/[\\/]/).at(-1)?.trim()
  if (fromPath) return fromPath
  try {
    const segment = new URL(item.url).pathname.split('/').filter(Boolean).at(-1)
    if (segment) return decodeURIComponent(segment)
  } catch {
    // Ignore malformed URLs and fall back to status label.
  }
  if (item.state === 'interrupted') {
    return item.error === 'USER_CANCELED' ? 'Canceled download' : 'Interrupted download'
  }
  if (item.state === 'complete') return 'Downloaded file'
  return 'Downloading…'
}

function formatDownloadSource(url: string): string {
  try {
    const parsed = new URL(url)
    const path = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : ''
    return `${parsed.host}${path}`
  } catch {
    return url
  }
}

function DownloadFileIcon({
  name,
  danger,
}: {
  name: string
  danger?: BrowserDownloadItem['danger']
}) {
  if (danger === 'content') {
    return <ShieldAlert size={16} className="text-status-danger" aria-hidden="true" />
  }
  const ext = name.split('.').at(-1)?.toLowerCase() ?? ''
  if (['pdf', 'doc', 'docx', 'txt', 'md', 'rtf', 'csv'].includes(ext)) {
    return <FileText size={16} className="text-ink-accent" aria-hidden="true" />
  }
  if (['zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'dmg', 'pkg'].includes(ext)) {
    return <FileArchive size={16} className="text-ink-secondary" aria-hidden="true" />
  }
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'ico'].includes(ext)) {
    return <FileImage size={16} className="text-ink-secondary" aria-hidden="true" />
  }
  if (['js', 'ts', 'tsx', 'jsx', 'json', 'html', 'css', 'sh', 'py', 'yml', 'yaml'].includes(ext)) {
    return <FileCode size={16} className="text-ink-secondary" aria-hidden="true" />
  }
  return <File size={16} className="text-ink-secondary" aria-hidden="true" />
}

function downloadStatusMeta(item: BrowserDownloadItem): { label: string; className: string } {
  if (item.danger === 'content') {
    return {
      label: 'Blocked',
      className: 'border-status-danger-border bg-status-danger-soft text-status-danger',
    }
  }
  if (item.state === 'complete') {
    return item.exists
      ? {
          label: 'Complete',
          className: 'border-status-success-border bg-status-success-soft text-status-success',
        }
      : {
          label: 'Moved',
          className: 'border-border-hairline bg-surface-l3 text-ink-tertiary',
        }
  }
  if (item.state === 'interrupted') {
    return item.error === 'USER_CANCELED'
      ? {
          label: 'Canceled',
          className: 'border-border-hairline bg-surface-l3 text-ink-tertiary',
        }
      : {
          label: item.canResume ? 'Interrupted · Can resume' : 'Interrupted',
          className: 'border-status-warning-border bg-status-warning-soft text-status-warning',
        }
  }
  return item.paused
    ? {
        label: 'Paused',
        className: 'border-status-warning-border bg-status-warning-soft text-status-warning',
      }
    : {
        label: 'Downloading',
        className: 'border-border-default bg-surface-l3 text-ink-accent',
      }
}

function formatDownloadSize(item: BrowserDownloadItem): string {
  if (item.state === 'complete' && item.totalBytes > 0 && item.bytesReceived === item.totalBytes) {
    return bytes(item.totalBytes)
  }
  return `${bytes(item.bytesReceived)}${item.totalBytes > 0 ? ` / ${bytes(item.totalBytes)}` : ''}`
}

function operationIcon(operation: 'pause' | 'resume' | 'cancel' | 'retry' | 'open' | 'reveal') {
  switch (operation) {
    case 'pause':
      return <Pause size={12} aria-hidden="true" />
    case 'resume':
      return <Play size={12} aria-hidden="true" />
    case 'cancel':
      return <X size={12} aria-hidden="true" />
    case 'retry':
      return <RotateCw size={12} aria-hidden="true" />
    case 'open':
      return <ExternalLink size={12} aria-hidden="true" />
    case 'reveal':
      return <FolderOpen size={12} aria-hidden="true" />
  }
}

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
  const activeCount = items.filter((item) => item.state === 'in_progress').length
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
        <DialogContent className="studio-menu-surface flex max-h-[85dvh] min-w-0 flex-col gap-0 overflow-hidden rounded-[var(--radius-overlay)] border-border-default bg-[var(--surface-overlay-effective)] p-0 text-ink-primary shadow-[var(--skin-shadow-elevation-4)] sm:max-w-xl">
          <header className="flex shrink-0 items-center gap-3 border-b border-border-hairline bg-surface-l2/60 px-5 py-4 pr-16">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l3 text-ink-accent">
              <Download size={15} aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <DialogTitle className="pr-0 text-sm font-semibold tracking-tight text-ink-primary">
                Downloads
              </DialogTitle>
              <DialogDescription className="truncate text-xs text-ink-tertiary">
                Files downloaded with this profile.
              </DialogDescription>
            </div>
            {items.length > 0 && (
              <span className="shrink-0 rounded-full border border-border-hairline bg-surface-l3 px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-ink-secondary">
                {items.length} {items.length === 1 ? 'file' : 'files'}
              </span>
            )}
          </header>

          <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto overflow-x-hidden p-4 [&>*]:min-w-0">
            {required !== undefined && (
              <div className="space-y-1.5 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/45 px-3.5 py-3">
                {required === null && (
                  <p role="alert" className="text-xs font-medium text-status-danger">
                    Cannot read the scan setting. Choose a setting to reset it.
                  </p>
                )}
                <label className="flex cursor-pointer items-start gap-2.5 text-xs font-medium leading-5 text-ink-primary">
                  <Checkbox
                    className="mt-0.5 shrink-0"
                    checked={required === true}
                    disabled={managed || busy !== null}
                    onCheckedChange={(checked) =>
                      void act(checked === true ? 'require-scan' : 'disable-scan')
                    }
                  />
                  <span className="min-w-0 flex-1">
                    Require a local scan before opening downloads in Dovo
                  </span>
                </label>
                <p className="pl-6 text-[11px] leading-relaxed text-ink-tertiary">
                  {managed ? 'Required by browser policy. ' : ''}Uses installed ClamAV or Microsoft
                  Defender across all profiles on this desktop. Scans can miss threats; when
                  enabled, opening is blocked if the scanner is unavailable.
                </p>
              </div>
            )}

            {error && (
              <p
                role="alert"
                className="rounded-[var(--radius-inner)] border border-status-danger-border bg-status-danger-soft px-3 py-2 text-xs text-status-danger"
              >
                {error}
              </p>
            )}

            {!items.length ? (
              <div className="flex flex-col items-center justify-center gap-2 rounded-[var(--radius-card)] border border-dashed border-border-hairline bg-surface-l2/20 px-4 py-10 text-center">
                <span className="flex size-10 items-center justify-center rounded-full border border-border-hairline bg-surface-l2 text-ink-tertiary">
                  <Download size={16} aria-hidden="true" />
                </span>
                <p className="text-xs font-medium text-ink-secondary">No downloads yet</p>
                <p className="max-w-xs text-[11px] text-ink-tertiary">
                  Files you download in this browser profile will appear here.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {items.map((item) => {
                  const displayName = downloadDisplayName(item)
                  const source = formatDownloadSource(item.url)
                  const status = downloadStatusMeta(item)
                  const percent =
                    item.state === 'in_progress' && item.totalBytes > 0
                      ? Math.min(100, Math.round((item.bytesReceived / item.totalBytes) * 100))
                      : undefined
                  const operations =
                    item.state === 'in_progress'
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
                          : ([] as const)

                  return (
                    <div
                      key={item.id}
                      className="min-w-0 space-y-2.5 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/35 p-3.5 transition-colors hover:border-border-default/80 hover:bg-surface-l2/55"
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l1">
                          <DownloadFileIcon name={displayName} danger={item.danger} />
                        </span>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex min-w-0 items-center gap-2">
                            <p
                              className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink-primary"
                              title={item.filename || displayName}
                            >
                              {displayName}
                            </p>
                            <span
                              className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium leading-none ${status.className}`}
                            >
                              {status.label}
                            </span>
                          </div>
                          <p className="truncate text-[11px] text-ink-tertiary" title={item.url}>
                            {source}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-0.5 text-[11px] tabular-nums text-ink-secondary">
                            <span>{formatDownloadSize(item)}</span>
                            {item.state === 'complete' && !item.exists && (
                              <>
                                <span aria-hidden="true" className="text-ink-tertiary">
                                  ·
                                </span>
                                <span className="text-ink-tertiary">File moved or removed</span>
                              </>
                            )}
                            {item.state === 'complete' && (
                              <>
                                <span aria-hidden="true" className="text-ink-tertiary">
                                  ·
                                </span>
                                <span
                                  role="status"
                                  className={
                                    item.danger === 'content'
                                      ? 'inline-flex items-center gap-1 font-medium text-status-danger'
                                      : item.malwareScan?.status === 'clean'
                                        ? 'inline-flex items-center gap-1 text-status-success'
                                        : 'inline-flex items-center gap-1 text-ink-tertiary'
                                  }
                                >
                                  {item.malwareScan?.status === 'scanning' ? (
                                    <Loader2
                                      size={11}
                                      className="animate-spin"
                                      aria-hidden="true"
                                    />
                                  ) : item.malwareScan?.status === 'clean' ? (
                                    <ShieldCheck size={11} aria-hidden="true" />
                                  ) : item.danger === 'content' ? (
                                    <ShieldAlert size={11} aria-hidden="true" />
                                  ) : (
                                    <Shield size={11} aria-hidden="true" />
                                  )}
                                  {item.malwareScan?.status === 'scanning'
                                    ? 'Scanning…'
                                    : item.malwareScan?.status === 'clean'
                                      ? 'No threats detected'
                                      : item.danger === 'content'
                                        ? 'Threat detected. Opening blocked.'
                                        : item.malwareScan?.message || 'Not scanned'}
                                  {item.malwareScan?.scanner &&
                                    ' · ' +
                                      (item.malwareScan.scanner === 'clamav'
                                        ? 'ClamAV'
                                        : 'Microsoft Defender')}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      {item.state === 'in_progress' && (
                        <div className="space-y-1">
                          <div
                            role="progressbar"
                            aria-label={`Download progress ${item.id}`}
                            aria-valuemin={0}
                            aria-valuemax={item.totalBytes > 0 ? item.totalBytes : undefined}
                            aria-valuenow={item.totalBytes > 0 ? item.bytesReceived : undefined}
                            className="h-1.5 w-full overflow-hidden rounded-full bg-surface-l3"
                          >
                            <div
                              className={
                                percent !== undefined
                                  ? 'h-full rounded-full bg-ink-accent transition-[width] duration-200'
                                  : 'h-full w-1/3 animate-pulse rounded-full bg-ink-accent/80'
                              }
                              style={percent !== undefined ? { width: `${percent}%` } : undefined}
                            />
                          </div>
                        </div>
                      )}

                      {item.state === 'complete' && item.exists && item.danger === 'file' && (
                        <p className="flex items-start gap-1.5 rounded-[var(--radius-inner)] border border-status-warning-border bg-status-warning-soft px-2.5 py-1.5 text-[11px] text-status-warning">
                          <AlertTriangle size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
                          <span>
                            This file may run code. Review it in its folder before opening.
                          </span>
                        </p>
                      )}

                      {(operations.length > 0 ||
                        (required !== undefined && item.exists && item.state === 'complete')) && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          {operations.map((operation, index) => (
                            <Button
                              key={operation}
                              type="button"
                              size="sm"
                              variant={
                                index === 0 &&
                                (operation === 'open' ||
                                  operation === 'retry' ||
                                  operation === 'resume')
                                  ? 'secondary'
                                  : 'outline'
                              }
                              className="h-7 gap-1.5 rounded-[var(--radius-control)] px-2.5 text-[11px]"
                              disabled={
                                busy !== null || (operation === 'resume' && !item.canResume)
                              }
                              onClick={() => void act(operation, item.id)}
                            >
                              {operationIcon(operation)}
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
                          {required !== undefined && item.exists && item.state === 'complete' && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-7 gap-1.5 rounded-[var(--radius-control)] px-2.5 text-[11px] text-ink-secondary hover:text-ink-primary"
                              disabled={busy !== null || item.malwareScan?.status === 'scanning'}
                              onClick={() => void act('scan', item.id)}
                            >
                              <ShieldCheck size={12} aria-hidden="true" />
                              Scan file
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-border-hairline bg-surface-l1/60 px-5 py-3">
            <span className="truncate text-[11px] text-ink-tertiary">
              {activeCount > 0
                ? `${activeCount} active ${activeCount === 1 ? 'download' : 'downloads'}`
                : 'Saved to your Downloads folder'}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 shrink-0 gap-1.5 rounded-[var(--radius-control)] px-2.5 text-xs"
              disabled={busy !== null}
              onClick={() => void act('folder')}
            >
              <FolderOpen size={13} aria-hidden="true" />
              Open Downloads folder
            </Button>
          </footer>
        </DialogContent>
      </Dialog>
    </>
  )
}
