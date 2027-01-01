import { useEffect, useState } from 'react'
import type { MessageProcessor } from '@a2ui/web_core'
import {
  a2uiEvent,
  a2uiInputValues,
  a2uiProcessor,
  a2uiValidateInputs,
  type A2uiValues,
} from '@dovo/protocol/a2ui'
import { surfaceCatalog } from './catalog'
import { microToolMessages } from './micro-tool'
import { actionErrorContext, disabledContext } from './surface-context'
import { ActionFeedback } from './basic-components'
import { SurfaceErrorBoundary, SurfaceView } from './surface-view'

export type UiText = (text: string, values?: Record<string, string | number>) => string
export type MicroToolAction = ReturnType<typeof a2uiEvent> & { values: A2uiValues }
export type MicroToolPin = {
  pinned: boolean
  busy: boolean
  onChange: (pinned: boolean) => void
}
type Pending = { action: MicroToolAction; phase: 'review' | 'running' }

const errorText = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

/** A button in the tool only proposes an action. It runs after the person approves it. */
export function MicroTool({
  source,
  uiText,
  pin,
  onAction,
}: {
  source: string
  uiText: UiText
  pin?: MicroToolPin
  /** Absent when Studio cannot run actions, for example while the computer is offline. */
  onAction?: (action: MicroToolAction) => Promise<string>
}) {
  const [processor, setProcessor] = useState<MessageProcessor>()
  const [pending, setPending] = useState<Pending>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    setPending(undefined)
    setNotice('')
    setError('')
    let current: MessageProcessor | undefined
    try {
      const next = a2uiProcessor(microToolMessages(source), surfaceCatalog, (event) => {
        a2uiValidateInputs(next)
        setNotice('')
        setError('')
        setPending({
          action: {
            ...a2uiEvent(next, event.surfaceId, event.sourceComponentId),
            values: a2uiInputValues(next),
          },
          phase: 'review',
        })
      })
      current = next
      setProcessor(next)
    } catch (cause) {
      setProcessor(undefined)
      setError(errorText(cause))
    }
    return () => current?.dispose()
  }, [source])

  const approve = async ({ action }: Pending) => {
    if (!onAction) return
    setPending({ action, phase: 'running' })
    setError('')
    try {
      setNotice(await onAction(action))
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setPending(undefined)
    }
  }
  return (
    <>
      {pin && <PinTool {...pin} uiText={uiText} />}
      <ActionFeedback error={error}>
        <actionErrorContext.Provider value={(cause) => setError(errorText(cause))}>
          <disabledContext.Provider value={!!pending || !onAction}>
            {processor &&
              [...processor.model.surfacesMap.values()].map((surface) => (
                <SurfaceErrorBoundary key={surface.id} resetKey={source}>
                  <SurfaceView surface={surface} />
                </SurfaceErrorBoundary>
              ))}
          </disabledContext.Provider>
        </actionErrorContext.Provider>
      </ActionFeedback>
      {pending && (
        <ApproveAction
          {...pending}
          uiText={uiText}
          onApprove={() => void approve(pending)}
          onCancel={() => setPending(undefined)}
        />
      )}
      {notice && <p role="status">{notice}</p>}
    </>
  )
}

export function PinTool({ pinned, busy, onChange, uiText }: MicroToolPin & { uiText: UiText }) {
  return (
    <p>
      <button
        type="button"
        className="secondary"
        aria-pressed={pinned}
        disabled={busy}
        onClick={() => onChange(!pinned)}
      >
        {pinned ? uiText('Remove from Studio tools') : uiText('Pin as Studio tool')}
      </button>
    </p>
  )
}

export function ApproveAction({
  action,
  phase,
  uiText,
  onApprove,
  onCancel,
}: Pending & { uiText: UiText; onApprove: () => void; onCancel: () => void }) {
  const inputs = Object.values(action.values).flatMap((fields) => Object.entries(fields))
  const details = [...Object.entries(action.context), ...inputs]
  return (
    <section className="card" aria-label={uiText('Approve action')}>
      <h2>{uiText('Run {action}?', { action: action.name })}</h2>
      {details.length > 0 && (
        <ul>
          {details.map(([key, value], index) => (
            <li key={index}>
              {key}: {typeof value === 'string' ? value : JSON.stringify(value)}
            </li>
          ))}
        </ul>
      )}
      <div className="footer">
        <button type="button" disabled={phase === 'running'} onClick={onApprove}>
          {phase === 'running' ? uiText('Running…') : uiText('Approve and run')}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={phase === 'running'}
          onClick={onCancel}
        >
          {uiText('Cancel')}
        </button>
      </div>
    </section>
  )
}
