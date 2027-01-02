import { useRef, useState } from 'react'
import { randomUUID } from '@dovo/protocol'
import { useStudioHost, type Task, type WorkspaceContextValue } from '@dovo/studio-core'
import { resolveDecision } from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'
import { useSelectedWorkspace } from '../workspace-selector'

const selectDecisionDeckPauseWorkspace = (store: WorkspaceContextValue) => ({
  request: store.request,
  snapshot: store.snapshot,
  connected: store.connected,
})

/** Unattended turns or verification on this thread are paused in the Decision Deck. */
export function DecisionDeckPauseNotice({ task }: { task: Task }) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const { request, snapshot, connected } = useSelectedWorkspace(selectDecisionDeckPauseWorkspace)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pendingRequestRef = useRef<{ itemId: string; requestId: string } | null>(null)
  const pause = task.decisionDeckPause
  if (!pause) return null
  const detail = pause.summary && pause.summary !== pause.title ? pause.summary : ''
  const continueWork = () => {
    setBusy(true)
    setError('')
    const requestId =
      pendingRequestRef.current?.itemId === pause.itemId
        ? pendingRequestRef.current.requestId
        : randomUUID()
    pendingRequestRef.current = { itemId: pause.itemId, requestId }
    void resolveDecision(
      { request, snapshot, uiText },
      { itemId: pause.itemId, requestId, decision: 'approve' },
    )
      .then((result) => {
        if (result.status === 'unavailable') throw new Error(result.message)
        pendingRequestRef.current = null
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusy(false))
  }
  return (
    <div
      role="status"
      className="mx-auto flex w-full max-w-[var(--chat-max)] flex-wrap items-center gap-2 px-5 py-2 text-xs text-muted-foreground"
    >
      <span className="min-w-0 flex-1 break-words">
        {[
          uiText('Paused in Decision Deck: {value0}.', { value0: pause.title }),
          detail,
          uiText('Continue work clears the pause and resumes held messages.'),
        ]
          .filter(Boolean)
          .join(' ')}
      </span>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button size="sm" variant="outline" disabled={!connected || busy} onClick={continueWork}>
          {busy ? uiText('Continuing…') : uiText('Continue work')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => host.navigate({ viewId: 'decision-deck' })}
        >
          {uiText('Open Decision Deck')}
        </Button>
      </div>
      {error && <span role="alert">{error}</span>}
    </div>
  )
}
