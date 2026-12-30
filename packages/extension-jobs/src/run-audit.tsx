import { useState, useRef, useEffect } from 'react'
import {
  runAuditSchema,
  automationReplaySchema,
  automationReplayLines,
  type AutomationReplay,
} from '@dovo/protocol'
import { useSelectedWorkspace } from './workspace-selector'
import { Button } from '@dovo/studio-ui'
import type { Schema } from 'effect'

export function RunAudit({ runId, replayEnabled }: { runId: string; replayEnabled?: boolean }) {
  const { request, connection, connected } = useSelectedWorkspace((store) => ({
    request: store.request,
    connection: store.connection,
    connected: store.connected,
  }))
  const [audit, setAudit] = useState<Schema.Schema.Type<typeof runAuditSchema>>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [replay, setReplay] = useState<AutomationReplay>()
  const [offset, setOffset] = useState(0)
  const generation = useRef(0)
  useEffect(() => {
    generation.current++
    setAudit(undefined)
    setReplay(undefined)
    setError('')
    setBusy(false)
  }, [runId, connection])
  useEffect(
    () => () => {
      generation.current++
    },
    [],
  )
  const load = async (next: number | 'replay', output = false) => {
    const version = ++generation.current
    setBusy(true)
    setError('')
    try {
      if (next === 'replay') {
        if (!output) setReplay(undefined)
        const report = await request(
          '/api/jobs/replay',
          { id: runId, ...(output ? { saveScenario: true } : {}) },
          automationReplaySchema,
        )
        if (version === generation.current) setReplay(report)
        return
      }
      const result = await request(
        '/api/jobs/audit',
        { id: runId, offset: next, output },
        runAuditSchema,
      )
      if (version === generation.current) {
        setAudit(result)
        setOffset(next)
      }
    } catch (cause) {
      if (version === generation.current)
        setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (version === generation.current) setBusy(false)
    }
  }
  return (
    <section
      className="grid gap-2 border-y border-border-hairline p-4 text-xs"
      aria-label="Run audit"
    >
      <p>
        Run audit includes this run's workers. Usage is an estimate, not a subscription bill.
        Retained output loads only when requested.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={!connected || busy}
          onClick={() => void load(0)}
        >
          Load audit
        </Button>
        {replayEnabled && (
          <Button
            size="sm"
            variant="outline"
            disabled={!connected || busy}
            onClick={() => void load('replay')}
          >
            Replay recorded inputs
          </Button>
        )}
        {replayEnabled && replay?.scenarioAvailable && !replay.scenarioSaved && (
          <Button
            size="sm"
            variant="outline"
            disabled={!connected || busy}
            onClick={() => void load('replay', true)}
          >
            Save redacted inputs as a Dry run scenario
          </Button>
        )}
        {audit && (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={!connected || busy}
              onClick={() => void load(offset, true)}
            >
              Load output for this page
            </Button>
            {audit.nextOffset !== undefined && (
              <Button
                size="sm"
                variant="outline"
                disabled={!connected || busy}
                onClick={() => {
                  if (audit.nextOffset !== undefined) void load(audit.nextOffset)
                }}
              >
                Next page
              </Button>
            )}
          </>
        )}
      </div>
      {replayEnabled && replay && (
        <p role="status" className="whitespace-pre-wrap break-words">
          {automationReplayLines(replay).join('\n')}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {audit && (
        <>
          <p className="tabular-nums">
            {audit.tokens} reported tokens ·{' '}
            {audit.threads.some((thread) =>
              thread.turns.some((turn) => turn.estimatedCostUsd === undefined),
            )
              ? `Cost unknown · $${audit.estimatedCostUsd.toFixed(4)} priced usage`
              : `$${audit.estimatedCostUsd.toFixed(4)} estimated`}
            {audit.usageIncomplete ? ' · Some usage is unavailable' : ''}
          </p>
          <p className="tabular-nums">
            Page {Math.floor(offset / 100) + 1}
            {audit.nextOffset !== undefined ? ' · More events available' : ''}. Select and copy this
            JSON to export this page.
          </p>
          <textarea
            readOnly
            aria-label="Run audit JSON"
            className="h-64 w-full rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset p-2 font-mono text-xs"
            value={JSON.stringify(audit, null, 2)}
          />
        </>
      )}
    </section>
  )
}
