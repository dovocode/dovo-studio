import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { createRuntimeClient } from '@dovo/protocol'
import { useConfirmation, useStudioHost } from '@dovo/studio-core'
import { Button, Checkbox, ChoicePicker, SettingRow, SettingsGroup } from '@dovo/studio-ui'
import { useEffect, useEffectEvent, useState } from 'react'
import { errorText } from '../computer-settings/apply-to-computers'
import { DatabaseSpace } from '../database-space'
import { HostPage } from '../host-page'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  cleanupEffect,
  retentionDays,
  storageBreakdownSchema,
  storageCategories,
  storageCleanupSchema,
  storageSize,
  type StorageBreakdown,
  type StorageCleanup,
} from './storage-model'

/** Reading every page of a large database can take longer than a normal request. */
const timeoutMs = 300_000

export default function StorageView({ entityId }: { entityId?: string }) {
  const uiText = useInterfaceText()
  return (
    <HostPage
      initialRuntimeId={entityId}
      title={uiText('Storage & cleanup')}
      description={uiText('See what the Dovo database on this computer holds and make it smaller.')}
    >
      <Storage />
    </HostPage>
  )
}

function Storage() {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const { connection, connected, activeRuntimeId, supported, recoverySupported } =
    useSelectedWorkspace((store) => ({
      connection: store.connection,
      connected: store.connected,
      activeRuntimeId: store.activeRuntimeId,
      supported: store.snapshot?.storageCleanupSupported === true,
      recoverySupported: store.snapshot?.databaseSpaceRecoverySupported === true,
    }))
  const links = [
    { viewId: 'activity', label: uiText('Activity history') },
    { viewId: 'worktrees', label: uiText('Worktrees') },
    { viewId: 'artifact-settings', label: uiText('Artifacts') },
  ]
  return (
    <>
      {supported && connection && connected ? (
        <DatabaseCleanup key={`${connection.address}:${activeRuntimeId}`} />
      ) : (
        <p
          role="status"
          className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2 px-4 py-3 text-xs text-muted-foreground"
        >
          {connected
            ? uiText('Update Dovo on this computer to see and clean up its database.')
            : uiText('Reconnect this computer to see and clean up its database.')}
        </p>
      )}
      {recoverySupported && <DatabaseSpace />}
      <SettingsGroup title={uiText('Other storage')}>
        <div className="flex flex-wrap gap-2 px-4 py-3">
          {links.map(({ viewId, label }) => (
            <Button
              key={viewId}
              size="sm"
              variant="outline"
              onClick={() => host.navigate({ viewId, entityId: activeRuntimeId ?? undefined })}
            >
              {label}
            </Button>
          ))}
        </div>
      </SettingsGroup>
    </>
  )
}

function DatabaseCleanup() {
  const uiText = useInterfaceText()
  const connection = useSelectedWorkspace((store) => store.connection)
  const [breakdown, setBreakdown] = useState<StorageBreakdown>()
  const [days, setDays] = useState<(typeof retentionDays)[number]>(90)
  const [vacuum, setVacuum] = useState(true)
  const [estimate, setEstimate] = useState<StorageCleanup>()
  const [result, setResult] = useState<StorageCleanup>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const confirm = useConfirmation(JSON.stringify([days, vacuum, busy]))
  const client = connection ? createRuntimeClient(connection) : undefined
  const read = () =>
    client!.request('/api/storage/breakdown', {}, storageBreakdownSchema, { timeoutMs })
  const cleanup = (input: {
    dryRun: boolean
    pruneToolPayloadsOlderThanDays: number
    vacuum?: boolean
  }) => client!.request('/api/storage/cleanup', input, storageCleanupSchema, { timeoutMs })
  const load = useEffectEvent(() =>
    read().then(setBreakdown, (cause) => setError(errorText(cause))),
  )
  useEffect(() => {
    void load()
  }, [])
  const preview = useEffectEvent((isCurrent: () => boolean) =>
    cleanup({ dryRun: true, pruneToolPayloadsOlderThanDays: days }).then(
      (next) => isCurrent() && setEstimate(next),
      (cause) => isCurrent() && setError(errorText(cause)),
    ),
  )
  useEffect(() => {
    let current = true
    setEstimate(undefined)
    void preview(() => current)
    return () => {
      current = false
    }
  }, [days, result])
  const run = async () => {
    if (!estimate) return
    const accepted = await confirm({
      title: uiText('Remove old tool output?'),
      description: uiText(
        '{value0} tool calls older than {value1} days lose their input and output. This cannot be undone.',
        { value0: estimate.prunedRows.toLocaleString(), value1: days },
      ),
      details: uiText('Messages, file changes, images and artifacts stay readable.'),
      confirmLabel: uiText('Remove tool output'),
      destructive: true,
    })
    if (!accepted) return
    setBusy(true)
    setError('')
    try {
      setResult(await cleanup({ dryRun: false, pruneToolPayloadsOlderThanDays: days, vacuum }))
      setBreakdown(await read())
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }
  const categories = storageCategories(breakdown?.tables ?? [])
  return (
    <>
      <SettingsGroup
        title={uiText('What uses space')}
        description={
          breakdown &&
          uiText('Database {value0} · Write-ahead log {value1}', {
            value0: storageSize(breakdown.dbBytes),
            value1: storageSize(breakdown.walBytes),
          })
        }
      >
        {!breakdown && !error && (
          <p role="status" className="px-4 py-4 text-xs text-muted-foreground">
            {uiText('Measuring the database. This can take a minute.')}
          </p>
        )}
        {!!categories.length && (
          <ul className="grid gap-3 px-4 py-4 text-xs">
            {categories.map(({ label, bytes, share }) => (
              <li key={label} className="grid gap-1.5">
                <span className="flex justify-between gap-3">
                  <span>{uiText(label)}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {storageSize(bytes)} · {Math.round(share * 100)}%
                  </span>
                </span>
                <span aria-hidden className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <span
                    className="block h-full rounded-full bg-primary"
                    style={{ width: `${Math.max(share * 100, 0.5)}%` }}
                  />
                </span>
              </li>
            ))}
          </ul>
        )}
      </SettingsGroup>
      <SettingsGroup
        title={uiText('Old tool output')}
        description={uiText(
          'Commands and file reads can store large results. Nothing is removed until you confirm.',
        )}
      >
        <SettingRow
          label={uiText('Remove tool output older than')}
          description={uiText('Messages, file changes, images and artifacts stay readable.')}
        >
          <ChoicePicker
            aria-label={uiText('Remove tool output older than')}
            className="w-36"
            value={String(days)}
            disabled={busy}
            onValueChange={(value) =>
              setDays(retentionDays.find((entry) => String(entry) === value) ?? days)
            }
          >
            {retentionDays.map((entry) => (
              <option key={entry} value={String(entry)}>
                {uiText('{value0} days', { value0: entry })}
              </option>
            ))}
          </ChoicePicker>
        </SettingRow>
        <SettingRow
          label={uiText('Return free space to the disk')}
          description={uiText('Shrinks the database file a little after each cleanup.')}
        >
          <Checkbox
            aria-label={uiText('Return free space to the disk')}
            checked={vacuum}
            disabled={busy}
            onCheckedChange={(checked) => setVacuum(checked === true)}
          />
        </SettingRow>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
          <p role="status" className="min-w-0 flex-1 text-muted-foreground">
            {!estimate
              ? uiText('Estimating…')
              : estimate.prunedRows
                ? uiText('{value0} tool calls, about {value1}.', {
                    value0: estimate.prunedRows.toLocaleString(),
                    value1: storageSize(estimate.estimatedReclaimedBytes),
                  })
                : uiText('No tool output is older than {value0} days.', { value0: days })}
          </p>
          <Button
            size="sm"
            variant="outline"
            className="text-destructive hover:bg-status-danger-soft hover:text-destructive"
            disabled={busy || !estimate?.prunedRows}
            onClick={() => void run()}
          >
            {busy ? uiText('Removing…') : uiText('Remove old tool output…')}
          </Button>
        </div>
        {result && (
          <p role="status" className="px-4 py-3 text-xs">
            {uiText('Removed the output of {value0} tool calls.', {
              value0: result.prunedRows.toLocaleString(),
            })}{' '}
            <CleanupEffect result={result} />
          </p>
        )}
        {error && (
          <p role="alert" className="px-4 py-3 text-xs text-destructive">
            {error}
          </p>
        )}
      </SettingsGroup>
    </>
  )
}

function CleanupEffect({ result }: { result: StorageCleanup }) {
  const uiText = useInterfaceText()
  const effect = cleanupEffect(result)
  if (effect.kind === 'unchanged')
    return uiText('The free space stays in the file and is used for new data.')
  if (effect.kind === 'smaller')
    return uiText('The database file is {value0} smaller.', { value0: effect.freed })
  return uiText('Storage went from {value0} to {value1}.', {
    value0: effect.before,
    value1: effect.after,
  })
}
