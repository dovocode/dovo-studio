import { useCallback, useEffect, useState } from 'react'
import { ChevronDown, CircleCheck, CircleX } from 'lucide-react'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { LockedUseEnrolledDevice } from '@dovo/protocol'
import { Button, SettingRow, SettingsGroup } from '@dovo/studio-ui'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  describeLockedUseEvent,
  firstFailedCheck,
  lockedUseAuditSchema,
  lockedUseSelfTestSchema,
  panicRelockSchema,
  type LockedUseEvent,
  type LockedUseSelfTest,
} from './model'

const selectLockedUse = (store: WorkspaceContextValue) => ({
  request: store.request,
  connected: store.connected,
  supported: store.snapshot?.lockedUseSelfTestSupported === true,
  tasks: store.workspace.tasks,
})

const tones = {
  normal: '',
  success: 'text-status-success',
  danger: 'text-destructive',
}

/** Self-test, emergency relock and history for agents that work on a locked or private desktop. */
export function LockedUsePanel({
  devices,
  inUse,
}: {
  devices: readonly LockedUseEnrolledDevice[]
  inUse: boolean
}) {
  const uiText = useInterfaceText()
  const { request, connected, supported, tasks } = useSelectedWorkspace(selectLockedUse)
  const [busy, setBusy] = useState<'test' | 'relock'>()
  const [test, setTest] = useState<LockedUseSelfTest>()
  const [events, setEvents] = useState<readonly LockedUseEvent[]>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const loadEvents = useCallback(async () => {
    const { events } = await request('/api/locked-use/audit', { limit: 20 }, lockedUseAuditSchema)
    setEvents(events)
  }, [request])
  // A grant that starts or ends adds a line, so read again when that changes.
  useEffect(() => {
    if (supported && connected) void loadEvents().catch(() => {})
  }, [supported, connected, loadEvents, inUse])

  if (!supported) return null
  const run = async (action: 'test' | 'relock', work: () => Promise<void>) => {
    setBusy(action)
    setError('')
    setNotice('')
    try {
      await work()
      await loadEvents()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(undefined)
    }
  }
  const selfTest = () =>
    run('test', async () => {
      setTest(await request('/api/locked-use/self-test', {}, lockedUseSelfTestSchema))
    })
  const relock = () =>
    run('relock', async () => {
      const result = await request('/api/locked-use/panic-relock', {}, panicRelockSchema)
      if (!result.relocked)
        throw new Error(uiText('Relock is not confirmed. Lock this computer by hand now.'))
      setNotice(
        uiText('Locked again. Grants are revoked and {value0} runs were stopped.', {
          value0: result.cancelledRuns,
        }),
      )
    })
  const failed = test && firstFailedCheck(test)
  return (
    <SettingsGroup title={uiText('Locked computer use checks')}>
      <SettingRow
        label={uiText('Test before you step away')}
        description={uiText(
          'Checks each stage of locked computer use. It does not unlock this computer.',
        )}
      >
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!connected || !!busy}
            onClick={() => void selfTest()}
          >
            {busy === 'test' ? uiText('Testing…') : uiText('Test locked computer use')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="text-destructive hover:bg-status-danger-soft hover:text-destructive"
            disabled={!connected || !!busy}
            onClick={() => void relock()}
          >
            {busy === 'relock' ? uiText('Relocking…') : uiText('Relock & revoke now')}
          </Button>
        </div>
      </SettingRow>
      {test && (
        <div className="space-y-2 px-4 py-3 text-xs" aria-live="polite">
          <p className={test.ok ? tones.success : tones.danger}>
            {test.ok
              ? uiText('All checks passed.')
              : uiText('Repair "{value0}" first, then test again.', {
                  value0: uiText(failed?.label ?? ''),
                })}{' '}
            <time dateTime={test.testedAt} className="text-muted-foreground">
              {new Date(test.testedAt).toLocaleTimeString()}
            </time>
          </p>
          <ul className="space-y-1.5">
            {test.checks.map((check) => (
              <li key={check.id} className="flex items-start gap-2">
                {check.status === 'pass' ? (
                  <CircleCheck
                    size={14}
                    className="mt-px shrink-0 text-status-success"
                    aria-hidden="true"
                  />
                ) : (
                  <CircleX
                    size={14}
                    className="mt-px shrink-0 text-destructive"
                    aria-hidden="true"
                  />
                )}
                <span className="min-w-0">
                  {uiText(check.label)}
                  <span className="text-muted-foreground">
                    {' · '}
                    {check.status === 'pass' ? uiText('Passed') : uiText('Failed')}
                  </span>
                  {check.status === 'fail' && <span className="block">{uiText(check.detail)}</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {notice && (
        <p role="status" className="px-4 py-2.5 text-xs">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="px-4 py-2.5 text-xs text-destructive">
          {error}
        </p>
      )}
      <details className="studio-disclosure px-4 py-2.5 text-xs">
        <summary className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <ChevronDown aria-hidden="true" />
          <span>
            {uiText('Unlock and relock history')}
            {events && ` (${events.length})`}
          </span>
        </summary>
        {events?.length ? (
          <ol className="max-h-56 divide-y divide-border-hairline overflow-y-auto">
            {events.map((event) => {
              const { label, tone, actor, subject } = describeLockedUseEvent(event, {
                devices,
                tasks,
              })
              return (
                <li key={event.id} className="flex flex-wrap gap-x-2 py-1.5">
                  <span className={tones[tone]}>{uiText(label)}</span>
                  {subject && <span className="min-w-0 truncate">{subject}</span>}
                  <span className="ml-auto text-muted-foreground">
                    {actor && `${actor} · `}
                    <time dateTime={event.timestamp}>
                      {new Date(event.timestamp).toLocaleString()}
                    </time>
                  </span>
                </li>
              )
            })}
          </ol>
        ) : (
          <p className="text-muted-foreground">
            {uiText('No agent has unlocked this computer yet.')}
          </p>
        )}
      </details>
    </SettingsGroup>
  )
}
