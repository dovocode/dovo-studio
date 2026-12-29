import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useMemo, useState } from 'react'
import { Schema } from 'effect'
import { Check } from 'lucide-react'
import { threadWaitBarrierListResponseSchema, type ThreadWaitBarrier } from '@dovo/protocol'
import { useStudioHost } from '@dovo/studio-core'
import { Button, cn } from '@dovo/studio-ui'
import { useFleetSources } from '../bots/orchestrator/use-orchestrator'
import { useSelectedWorkspace } from '../workspace-selector'
import { barrierTargets, waitingBarriers, type BarrierTargetState } from './barrier-targets'

const none: readonly ThreadWaitBarrier[] = []
const modeLabels = {
  all: 'Wait for all',
  any: 'Wait for any',
  'all-ready-now': 'Wait until all are ready',
} satisfies Record<ThreadWaitBarrier['mode'], string>
const targetLabels = {
  done: 'Done',
  running: 'Running',
  failed: 'Failed',
  idle: 'Not started',
  offline: 'Offline',
} satisfies Record<BarrierTargetState, string>
const targetDots: Record<BarrierTargetState, string> = {
  done: 'bg-status-success',
  running: 'bg-status-info',
  failed: 'bg-status-error',
  idle: 'bg-muted-foreground/60',
  offline: 'bg-muted-foreground/40',
}

/** Snapshots carry barriers from agents and other clients. Older computers need a read. */
function useWaitingBarriers() {
  const { supported, streamed, connected, request } = useSelectedWorkspace((store) => ({
    supported: store.snapshot?.threadBarriersSupported === true,
    streamed: store.snapshot?.threadBarrierSnapshotsSupported
      ? (store.snapshot.activeBarriers ?? none)
      : undefined,
    connected: store.connected,
    request: store.request,
  }))
  const [loaded, setLoaded] = useState(none)
  const reads = supported && connected && !streamed
  useEffect(() => {
    if (!reads) return
    let active = true
    const load = () => {
      void request('/api/tasks/barriers/list', {}, threadWaitBarrierListResponseSchema)
        .then((result) => {
          if (active) setLoaded(result.barriers)
        })
        .catch(() => undefined)
    }
    load()
    window.addEventListener('dovo:barriers-changed', load)
    return () => {
      active = false
      window.removeEventListener('dovo:barriers-changed', load)
    }
  }, [reads, request])
  return { barriers: waitingBarriers(streamed ?? loaded), connected, request }
}

/** Active wait barriers in the sidebar. Renders nothing while no barrier waits. */
export function ActiveBarriersPill() {
  const { barriers, connected, request } = useWaitingBarriers()
  return barriers.length ? (
    <WaitingBarriers barriers={barriers} connected={connected} request={request} />
  ) : null
}

function WaitingBarriers({ barriers, connected, request }: ReturnType<typeof useWaitingBarriers>) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const { sources, activeRuntimeId } = useFleetSources()
  const [expanded, setExpanded] = useState(false)
  const [error, setError] = useState('')
  const rows = useMemo(
    () =>
      barriers.map((barrier) => ({
        barrier,
        targets: barrierTargets(barrier, sources, activeRuntimeId),
      })),
    [barriers, sources, activeRuntimeId],
  )
  const act = (path: string, barrierId: string) => {
    setError('')
    void request(path, { barrierId }, Schema.Unknown)
      .then(() => window.dispatchEvent(new CustomEvent('dovo:barriers-changed')))
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
  }
  return (
    <section
      aria-label={uiText('Waiting barriers')}
      className="mx-2 my-1 rounded-md border border-border bg-muted/25 px-2 py-1.5 text-micro"
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        className="flex w-full items-center justify-between gap-2 text-left font-medium text-foreground"
      >
        <span>{uiText('Waiting barriers ({value0})', { value0: barriers.length })}</span>
        <span className="text-muted-foreground">{expanded ? uiText('Hide') : uiText('Show')}</span>
      </button>
      {expanded && (
        <ul className="mt-1.5 space-y-1.5 border-t border-border/60 pt-1.5">
          {rows.map(({ barrier, targets }) => (
            <li key={barrier.id} className="space-y-1 rounded bg-background p-1.5">
              <p className="truncate font-medium text-foreground">
                {barrier.action.kind === 'new-thread'
                  ? barrier.action.title || uiText('Follow-up thread')
                  : uiText('Follow-up prompt')}
              </p>
              <p className="text-muted-foreground tabular-nums">
                {uiText(modeLabels[barrier.mode])} ·{' '}
                {uiText('{value0} of {value1} done', {
                  value0: targets.filter((target) => target.state === 'done').length,
                  value1: targets.length,
                })}
              </p>
              <ul>
                {targets.map((target) => (
                  <li key={target.key} data-barrier-target={target.state}>
                    <button
                      type="button"
                      className="flex w-full min-w-0 items-center gap-1.5 rounded py-0.5 text-left hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-primary"
                      onClick={() =>
                        host.openThread
                          ? void host.openThread({
                              runtimeId: target.runtimeId,
                              threadId: target.threadId,
                              title: target.title,
                            })
                          : host.navigate({ viewId: 'tasks', entityId: target.threadId })
                      }
                    >
                      {target.state === 'done' ? (
                        <Check aria-hidden="true" className="size-3 shrink-0 text-status-success" />
                      ) : (
                        <span
                          aria-hidden="true"
                          className={cn(
                            'mx-0.5 size-2 shrink-0 rounded-full',
                            targetDots[target.state],
                          )}
                        />
                      )}
                      <span className="min-w-0 flex-1 truncate">{target.title}</span>
                      <span className="shrink-0 text-muted-foreground">
                        {uiText(targetLabels[target.state])}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-6 px-1.5 text-micro"
                  disabled={!connected}
                  onClick={() => act('/api/tasks/barriers/trigger-now', barrier.id)}
                >
                  {uiText('Run now')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-1.5 text-micro"
                  disabled={!connected}
                  onClick={() => act('/api/tasks/barriers/cancel', barrier.id)}
                >
                  {uiText('Cancel')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="pt-1 text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}
