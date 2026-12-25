import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState } from 'react'
import { Schema } from 'effect'
import type { ThreadWaitBarrier } from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'

/**
 * Compact sidebar pill showing all active workspace Wait Barriers.
 * Renders nothing when 0 barriers are waiting so the sidebar stays uncluttered.
 */
export function ActiveBarriersPill({
  supported,
  connected,
  request,
}: {
  supported: boolean
  connected: boolean
  request: (path: string, body: unknown, schema: typeof Schema.Unknown) => Promise<unknown>
}) {
  const uiText = useInterfaceText()

  const [barriers, setBarriers] = useState<ThreadWaitBarrier[]>([])
  const [expanded, setExpanded] = useState(false)
  const requestRef = useRef(request)
  requestRef.current = request

  useEffect(() => {
    if (!supported || !connected) return
    let active = true
    const load = () => {
      void requestRef
        .current('/api/tasks/barriers/list', {}, Schema.Unknown)
        .then((res) => {
          if (!active) return
          const list = ((res as { barriers?: ThreadWaitBarrier[] })?.barriers ?? []).filter(
            (b) => b.status === 'waiting',
          )
          setBarriers((prev) =>
            prev.length === 0 && list.length === 0
              ? prev
              : JSON.stringify(prev) === JSON.stringify(list)
                ? prev
                : list,
          )
        })
        .catch(() => undefined)
    }
    load()
    const onChanged = () => load()
    window.addEventListener('dovo:barriers-changed', onChanged)
    return () => {
      active = false
      window.removeEventListener('dovo:barriers-changed', onChanged)
    }
  }, [supported, connected])

  if (!supported || barriers.length === 0) return null

  return (
    <div className="mx-2 my-1 rounded-md border border-border bg-muted/25 px-2 py-1.5 text-micro">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-2 text-left font-medium text-foreground"
      >
        <span>Waiting barriers ({barriers.length})</span>
        <span className="text-micro text-muted-foreground">
          {expanded ? uiText('Hide') : uiText('Show')}
        </span>
      </button>
      {expanded && (
        <div className="mt-1.5 space-y-1.5 border-t border-border/60 pt-1.5">
          {barriers.map((barrier) => (
            <div key={barrier.id} className="space-y-1 rounded bg-background p-1.5">
              <div className="truncate font-medium text-foreground">
                {barrier.action.kind === 'new-thread'
                  ? barrier.action.title || 'Follow-up thread'
                  : 'Follow-up prompt'}
              </div>
              <div className="text-micro text-muted-foreground">
                {barrier.mode.toUpperCase()} · {barrier.targets.length} thread(s)
              </div>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-5 px-1.5 text-micro"
                  onClick={() => {
                    void request(
                      '/api/tasks/barriers/trigger-now',
                      { barrierId: barrier.id },
                      Schema.Unknown,
                    )
                      .then(() => window.dispatchEvent(new CustomEvent('dovo:barriers-changed')))
                      .catch(() => undefined)
                  }}
                >
                  Run now
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-5 px-1.5 text-micro"
                  onClick={() => {
                    void request(
                      '/api/tasks/barriers/cancel',
                      { barrierId: barrier.id },
                      Schema.Unknown,
                    )
                      .then(() => window.dispatchEvent(new CustomEvent('dovo:barriers-changed')))
                      .catch(() => undefined)
                  }}
                >
                  {uiText('Cancel')}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
