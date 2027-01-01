import { useCallback, useEffect, useState } from 'react'
import { Schema } from 'effect'
import { databaseSpaceSchema, databaseSpaceRecoverySchema } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Disclosure, SettingRow, SettingsGroup } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { Check, Copy, RefreshCw } from 'lucide-react'
import { useSelectedWorkspace } from './workspace-selector'
import { computeDatabaseSpaceBreakdown } from './runtime-refinements'

const mb = (value: number) => `${(value / 1024 / 1024).toFixed(1)} MB`
export function DatabaseSpace() {
  const { request, connected } = useSelectedWorkspace((store) => ({
    request: store.request,
    connected: store.connected,
  }))
  const uiText = useInterfaceText()
  const [space, setSpace] = useState<Schema.Schema.Type<typeof databaseSpaceSchema>>()
  const [review, setReview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [status, setStatus] = useState('')
  const [backupPath, setBackupPath] = useState('')
  const [copiedBackup, setCopiedBackup] = useState(false)
  const [error, setError] = useState('')
  const loadSpace = useCallback(async () => {
    if (!connected) return
    setRefreshing(true)
    setError('')
    try {
      const result = await request('/api/runtime/storage', {}, databaseSpaceSchema)
      setSpace(result)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setRefreshing(false)
    }
  }, [connected, request])
  useEffect(() => {
    let active = true
    setSpace(undefined)
    setReview(false)
    setStatus('')
    setBackupPath('')
    setError('')
    if (connected)
      void request('/api/runtime/storage', {}, databaseSpaceSchema).then(
        (result) => {
          if (active) setSpace(result)
        },
        (cause) => {
          if (active) setError(String(cause))
        },
      )
    return () => {
      active = false
    }
  }, [connected, request])
  const recover = async () => {
    setBusy(true)
    setError('')
    setStatus('')
    setBackupPath('')
    setReview(false)
    try {
      const result = await request(
        '/api/runtime/storage/recover',
        { confirm: true },
        databaseSpaceRecoverySchema,
      )
      setSpace(result.after)
      setBackupPath(result.backup.path)
      setStatus(`${uiText('Space recovery finished. Verified backup')}: ${result.backup.path}`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  const breakdown = space ? computeDatabaseSpaceBreakdown(space) : null
  return (
    <SettingsGroup
      title={uiText('Database space')}
      description={
        space && `${uiText('Database')}: ${mb(space.fileBytes)} · WAL: ${mb(space.walBytes)}`
      }
    >
      {breakdown && breakdown.totalBytes > 0 && (
        <div className="space-y-1.5 px-4 pt-3 text-xs">
          <div
            aria-label="Database space breakdown"
            className="flex h-2 w-full overflow-hidden rounded-full bg-surface-l2"
          >
            <div
              className="bg-primary"
              style={{ width: `${breakdown.activePct}%` }}
              title={`Active DB: ${mb(breakdown.activeBytes)}`}
            />
            <div
              className="bg-status-info"
              style={{ width: `${breakdown.walPct}%` }}
              title={`WAL: ${mb(breakdown.walBytes)}`}
            />
            <div
              className="bg-status-warning"
              style={{ width: `${breakdown.reclaimablePct}%` }}
              title={`Reclaimable: ${mb(breakdown.reclaimableBytes)}`}
            />
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-micro tabular-nums text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-primary" />
              Active DB: {mb(breakdown.activeBytes)} ({Math.round(breakdown.activePct)}%)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-status-info" />
              WAL: {mb(breakdown.walBytes)} ({Math.round(breakdown.walPct)}%)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-status-warning" />
              Reclaimable: {mb(breakdown.reclaimableBytes)} ({Math.round(breakdown.reclaimablePct)}
              %)
            </span>
          </div>
        </div>
      )}
      <SettingRow
        label={uiText('Recover database space')}
        description={
          space &&
          `${uiText('Reclaimable pages')}: ${mb(space.reclaimableBytes)} · ${uiText('Disk free')}: ${
            space.freeBytes === null ? uiText('Unavailable') : mb(space.freeBytes)
          }`
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="gap-1"
            disabled={!connected || busy || refreshing}
            onClick={() => void loadSpace()}
          >
            <RefreshCw
              aria-hidden="true"
              className={`size-3.5 ${refreshing ? 'animate-spin' : ''}`}
            />
            {uiText('Refresh')}
          </Button>
          {review ? (
            <div
              role="group"
              aria-label={uiText('Confirm space recovery')}
              className="flex flex-wrap gap-2"
            >
              <Button size="sm" onClick={() => void recover()} disabled={busy || !connected}>
                {uiText('Create backup and recover')}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setReview(false)}>
                {uiText('Cancel')}
              </Button>
            </div>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={!connected || busy || !space?.persistent || !space.reclaimableBytes}
              onClick={() => setReview(true)}
            >
              {uiText(busy ? 'Recovering space…' : 'Recover database space')}
            </Button>
          )}
        </div>
      </SettingRow>
      <Disclosure className="px-4 py-2.5 text-xs" title={uiText('Database space')}>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {uiText(
            'Recover unused pages without deleting history, settings or pairings. A verified backup needs extra disk space. Finish active work first. Requests pause briefly during recovery.',
          )}
        </p>
      </Disclosure>
      {status && (
        <div role="status" className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-xs">
          <span className="min-w-0 flex-1 break-all">{status}</span>
          {backupPath && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 shrink-0 gap-1 px-2 text-xs"
              onClick={() => {
                void copyTextToClipboard(backupPath)
                  .then(() => {
                    setCopiedBackup(true)
                    setTimeout(() => setCopiedBackup(false), 1500)
                  })
                  .catch(() => {})
              }}
            >
              {copiedBackup ? (
                <Check aria-hidden="true" className="size-3 text-status-success" />
              ) : (
                <Copy aria-hidden="true" className="size-3" />
              )}
              {copiedBackup ? 'Copied path' : 'Copy backup path'}
            </Button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="px-4 py-2.5 text-xs text-destructive">
          {error}
        </p>
      )}
    </SettingsGroup>
  )
}
