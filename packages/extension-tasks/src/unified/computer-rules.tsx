import { useEffect, useState } from 'react'
import {
  mutableArray,
  mutableStruct,
  precedentRuleSchema,
  responses,
  threadTreatySchema,
  type CapabilityLease,
  type PrecedentRule,
  type ThreadTreaty,
} from '@dovo/protocol'
import { listLeases, revokeLease } from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'
import { CapabilityLeaseBadge } from '@dovo/studio-ui/lease-badge'
import type { TaskSource } from '../list/task-collection'
import { useTaskActionStore } from '../list/task-row-actions'

export function activeLeases(leases: readonly CapabilityLease[], nowMs: number) {
  return leases.filter((lease) => !lease.revokedAt && Date.parse(lease.expiresAt) > nowMs)
}

/** Agreements between threads, deny-only rules and timed permissions on one computer. */
export function ComputerRules({ source }: { source: TaskSource }) {
  const uiText = useInterfaceText()
  const { request } = useTaskActionStore()
  const [precedents, setPrecedents] = useState<PrecedentRule[]>([])
  const [treaties, setTreaties] = useState<ThreadTreaty[]>([])
  const [leases, setLeases] = useState<CapabilityLease[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const showPrecedents = source.snapshot?.precedentsSupported === true
  const showTreaties = source.snapshot?.treatiesSupported === true
  const showLeases = source.snapshot?.capabilityLeasesSupported === true
  const revision = source.snapshot?.revision
  useEffect(() => {
    let current = true
    function report(cause: unknown) {
      if (current) setError(cause instanceof Error ? cause.message : String(cause))
    }
    if (showPrecedents)
      void request(
        '/api/trust-ledger/precedents',
        undefined,
        mutableStruct({ precedents: mutableArray(precedentRuleSchema) }),
        'GET',
      )
        .then((result) => {
          if (current) setPrecedents(result.precedents)
        })
        .catch(report)
    if (showTreaties)
      void request(
        '/api/tasks/treaties',
        undefined,
        mutableStruct({ treaties: mutableArray(threadTreatySchema) }),
        'GET',
      )
        .then((result) => {
          if (current) setTreaties(result.treaties)
        })
        .catch(report)
    return () => {
      current = false
    }
  }, [request, showPrecedents, showTreaties])
  useEffect(() => {
    if (!showLeases) return
    let current = true
    listLeases({ request, snapshot: source.snapshot, uiText })
      .then((result) => {
        if (current && result.status === 'ready') setLeases(result.data.leases)
      })
      .catch((cause: unknown) => {
        if (current) setError(cause instanceof Error ? cause.message : String(cause))
      })
    return () => {
      current = false
    }
  }, [request, showLeases, revision])

  async function update(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  async function decide(id: string, status: 'signed' | 'declined') {
    const { treaty } = await request(
      '/api/tasks/treaties/decide',
      { id, status },
      mutableStruct({ treaty: threadTreatySchema }),
    )
    setTreaties((prev) => prev.map((t) => (t.id === id ? treaty : t)))
  }
  async function revoke(id: string) {
    await request('/api/trust-ledger/precedents/revoke', { id }, responses.ok)
    setPrecedents((prev) => prev.filter((p) => p.id !== id))
  }
  async function endLease(id: string) {
    const result = await revokeLease({ request, snapshot: source.snapshot, uiText }, id)
    if (result.status === 'unavailable') throw new Error(result.message)
    setLeases((prev) => prev.filter((lease) => lease.id !== id))
  }
  const shownLeases = activeLeases(leases, Date.now())
  const title = (label: string, count: number) => (
    <h2 className="text-xs font-medium text-ink-tertiary">
      {label} ({count}) · {source.name}
    </h2>
  )
  return (
    <>
      {error && (
        <p role="alert" className="text-xs text-status-error">
          {error}
        </p>
      )}
      {showLeases && shownLeases.length > 0 && (
        <div className="flex flex-col gap-1">
          {title(uiText('Timed permissions'), shownLeases.length)}
          <div className="flex flex-wrap gap-1.5">
            {shownLeases.map((lease) => (
              <CapabilityLeaseBadge
                key={lease.id}
                lease={lease}
                busy={busy}
                onRevoke={() => void update(() => endLease(lease.id))}
              />
            ))}
          </div>
        </div>
      )}
      {showTreaties && treaties.length > 0 && (
        <div className="flex flex-col gap-1">
          {title(uiText('Treaties'), treaties.length)}
          {treaties.map((treaty) => (
            <div
              key={treaty.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-border-hairline bg-card/70 px-3 py-2 text-xs"
            >
              <div className="min-w-0 flex-1 break-words">
                {treaty.summary} · <span className="text-muted-foreground">{treaty.status}</span>
                <div className="font-mono">{treaty.filePath}</div>
                {[
                  { id: treaty.threadAId, paths: treaty.threadAOwnedPaths },
                  { id: treaty.threadBId, paths: treaty.threadBOwnedPaths },
                ].map(({ id, paths }) => (
                  <div key={id}>
                    {source.workspace.tasks.find((t) => t.id === id)?.title ?? id} ·{' '}
                    {paths.join(', ') || 'None'}
                  </div>
                ))}
              </div>
              {treaty.status === 'proposed' && (
                <div className="flex shrink-0 gap-1">
                  <Button
                    type="button"
                    disabled={busy}
                    size="sm"
                    variant="secondary"
                    onClick={() => void update(() => decide(treaty.id, 'signed'))}
                  >
                    {uiText('Sign')}
                  </Button>
                  <Button
                    type="button"
                    disabled={busy}
                    size="sm"
                    variant="ghost"
                    onClick={() => void update(() => decide(treaty.id, 'declined'))}
                  >
                    {uiText('Decline')}
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {showPrecedents && precedents.length > 0 && (
        <div className="flex flex-col gap-1">
          {title(uiText('Precedents (deny-only)'), precedents.length)}
          {precedents.map((rule) => (
            <div
              key={rule.id}
              className="flex items-center justify-between gap-2 rounded-md border border-border/70 px-2.5 py-1.5 text-xs"
            >
              <span className="min-w-0 flex-1 break-words">
                [{rule.category}] {rule.rationale}
              </span>
              <Button
                type="button"
                disabled={busy}
                size="sm"
                variant="ghost"
                onClick={() => void update(() => revoke(rule.id))}
              >
                {uiText('Revoke')}
              </Button>
            </div>
          ))}
        </div>
      )}
    </>
  )
}
