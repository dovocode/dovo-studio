import { useEffect, useState } from 'react'
import { Schema } from 'effect'
import { databaseSpaceSchema, databaseSpaceRecoverySchema } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Disclosure, SettingRow, SettingsGroup } from '@dovo/studio-ui'
import { useSelectedWorkspace } from './workspace-selector'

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
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    setSpace(undefined)
    setReview(false)
    setStatus('')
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
    setReview(false)
    try {
      const result = await request(
        '/api/runtime/storage/recover',
        { confirm: true },
        databaseSpaceRecoverySchema,
      )
      setSpace(result.after)
      setStatus(`${uiText('Space recovery finished. Verified backup')}: ${result.backup.path}`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <SettingsGroup
      title={uiText('Database space')}
      description={
        space && `${uiText('Database')}: ${mb(space.fileBytes)} · WAL: ${mb(space.walBytes)}`
      }
    >
      <SettingRow
        label={uiText('Recover database space')}
        description={
          space &&
          `${uiText('Reclaimable pages')}: ${mb(space.reclaimableBytes)} · ${uiText('Disk free')}: ${
            space.freeBytes === null ? uiText('Unavailable') : mb(space.freeBytes)
          }`
        }
      >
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
      </SettingRow>
      <Disclosure className="px-4 py-2.5 text-xs" title={uiText('Database space')}>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {uiText(
            'Recover unused pages without deleting history, settings or pairings. A verified backup needs extra disk space. Finish active work first. Requests pause briefly during recovery.',
          )}
        </p>
      </Disclosure>
      {status && (
        <p role="status" className="px-4 py-2.5 text-xs break-all">
          {status}
        </p>
      )}
      {error && (
        <p role="alert" className="px-4 py-2.5 text-xs text-destructive">
          {error}
        </p>
      )}
    </SettingsGroup>
  )
}
