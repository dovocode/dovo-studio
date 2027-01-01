import { useCallback, useEffect, useState } from 'react'
import { Check, ChevronDown, CircleCheck, CircleX, Copy } from 'lucide-react'
import { useStudioHost, type WorkspaceContextValue } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { LockedUseEnrolledDevice } from '@dovo/protocol'
import { Button, Checkbox, SettingRow, SettingsGroup } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  formatLockedUseAuditCsv,
  formatLockedUseAuditJson,
  readConfirmRelockPref,
  writeConfirmRelockPref,
} from '../runtime-refinements'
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
  activeRuntimeId: store.activeRuntimeId,
  runtimeRegistry: store.runtimeRegistry,
  switchRuntime: store.switchRuntime,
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
  const host = useStudioHost()
  const { request, connected, supported, tasks, activeRuntimeId, runtimeRegistry, switchRuntime } =
    useSelectedWorkspace(selectLockedUse)
  const [busy, setBusy] = useState<'test' | 'relock'>()
  const [test, setTest] = useState<LockedUseSelfTest>()
  const [events, setEvents] = useState<readonly LockedUseEvent[]>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const getStorage = () => {
    try {
      return typeof window !== 'undefined' ? window.localStorage : null
    } catch {
      return null
    }
  }
  const [confirmRelock, setConfirmRelock] = useState(() => readConfirmRelockPref(getStorage()))
  const [relockConfirmPending, setRelockConfirmPending] = useState(false)
  const [copiedAudit, setCopiedAudit] = useState<'json' | 'csv' | ''>('')
  const openThread = async (taskId: string) => {
    if (activeRuntimeId && activeRuntimeId !== runtimeRegistry.activeId) {
      await switchRuntime(activeRuntimeId)
    }
    host.navigate({ viewId: 'tasks', entityId: taskId })
  }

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
          {relockConfirmPending ? (
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={!connected || !!busy}
                onClick={() => {
                  setRelockConfirmPending(false)
                  void relock()
                }}
              >
                Confirm relock now
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setRelockConfirmPending(false)}
              >
                {uiText('Cancel')}
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="text-destructive hover:bg-status-danger-soft hover:text-destructive"
              disabled={!connected || !!busy}
              onClick={() => {
                if (confirmRelock) setRelockConfirmPending(true)
                else void relock()
              }}
            >
              {busy === 'relock' ? uiText('Relocking…') : uiText('Relock & revoke now')}
            </Button>
          )}
        </div>
      </SettingRow>
      <div className="px-4 pb-2">
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
          <Checkbox
            checked={confirmRelock}
            onCheckedChange={(checked) => {
              const next = checked === true
              setConfirmRelock(next)
              setRelockConfirmPending(false)
              writeConfirmRelockPref(getStorage(), next)
            }}
          />
          Confirm before relock (leave off for instant panic relock)
        </label>
      </div>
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
          <div className="space-y-2 pt-2">
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-6.5 gap-1 px-2 text-micro"
                onClick={() => {
                  void copyTextToClipboard(formatLockedUseAuditJson(events, { devices, tasks }))
                    .then(() => {
                      setCopiedAudit('json')
                      setTimeout(() => setCopiedAudit(''), 1500)
                    })
                    .catch(() => {})
                }}
              >
                {copiedAudit === 'json' ? (
                  <Check aria-hidden="true" className="size-3 text-status-success" />
                ) : (
                  <Copy aria-hidden="true" className="size-3" />
                )}
                {copiedAudit === 'json' ? 'Copied JSON' : 'Copy JSON'}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-6.5 gap-1 px-2 text-micro"
                onClick={() => {
                  void copyTextToClipboard(formatLockedUseAuditCsv(events, { devices, tasks }))
                    .then(() => {
                      setCopiedAudit('csv')
                      setTimeout(() => setCopiedAudit(''), 1500)
                    })
                    .catch(() => {})
                }}
              >
                {copiedAudit === 'csv' ? (
                  <Check aria-hidden="true" className="size-3 text-status-success" />
                ) : (
                  <Copy aria-hidden="true" className="size-3" />
                )}
                {copiedAudit === 'csv' ? 'Copied CSV' : 'Copy CSV'}
              </Button>
            </div>
            <ol className="divide-y divide-border-hairline">
              {events.map((event) => {
                const { label, tone, actor, subject } = describeLockedUseEvent(event, {
                  devices,
                  tasks,
                })
                const matchedTask = event.detail
                  ? tasks.find((task) => task.id === event.detail)
                  : undefined
                return (
                  <li key={event.id} className="flex flex-wrap gap-x-2 py-1.5">
                    <span className={tones[tone]}>{uiText(label)}</span>
                    {subject &&
                      (matchedTask ? (
                        <button
                          type="button"
                          onClick={() => void openThread(matchedTask.id)}
                          className="min-w-0 truncate text-left text-primary underline underline-offset-2 hover:text-primary/80"
                        >
                          {subject}
                        </button>
                      ) : (
                        <span className="min-w-0 truncate">{subject}</span>
                      ))}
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
          </div>
        ) : (
          <p className="text-muted-foreground">
            {uiText('No agent has unlocked this computer yet.')}
          </p>
        )}
      </details>
    </SettingsGroup>
  )
}
