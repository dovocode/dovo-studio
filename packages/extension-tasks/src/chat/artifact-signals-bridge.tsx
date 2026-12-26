import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useCallback, useEffect, useMemo, useState, type RefObject } from 'react'
import {
  mdxSignalDispatchResponseSchema,
  type MdxSignalDispatchResponse,
  type MdxSignalEntry,
} from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { Button } from '@dovo/studio-ui'

const EMPTY_SIGNALS: readonly MdxSignalEntry[] = []

const selectArtifactSignalsState = (store: WorkspaceContextValue) => ({
  request: store.request,
  connected: store.connected,
  mdxSignalsSupported: store.snapshot?.mdxSignalsSupported === true,
  mdxSignals: store.snapshot?.mdxSignals,
})

interface PendingArtifactSignalAction {
  id: string
  key: string
  event: string
  payload?: unknown
  message?: string
}

interface ArtifactSignalBridgeResult {
  onIframeLoad: () => void
  pendingAction: PendingArtifactSignalAction | null
  confirmBusy: boolean
  confirmPendingAction: () => void
  cancelPendingAction: () => void
}

function postToIframe(iframe: HTMLIFrameElement | null, message: unknown): void {
  try {
    iframe?.contentWindow?.postMessage(message, '*')
  } catch {
    // Ignore detached iframe windows.
  }
}

export function useArtifactSignalBridge(
  taskId: string | undefined,
  iframeRef: RefObject<HTMLIFrameElement | null>,
): ArtifactSignalBridgeResult {
  const { request, connected, mdxSignalsSupported, mdxSignals } = useSelectedWorkspace(
    selectArtifactSignalsState,
  )
  const [pendingAction, setPendingAction] = useState<PendingArtifactSignalAction | null>(null)
  const [confirmBusy, setConfirmBusy] = useState(false)

  const taskSignals = useMemo(() => {
    if (!taskId || !mdxSignals?.length) return EMPTY_SIGNALS
    const filtered = mdxSignals.filter((entry) => entry.taskId === taskId)
    return filtered.length > 0 ? filtered : EMPTY_SIGNALS
  }, [mdxSignals, taskId])

  const syncSignals = useCallback(() => {
    postToIframe(iframeRef.current, {
      type: 'dovo:signals',
      supported: mdxSignalsSupported && connected,
      signals: taskSignals,
    })
  }, [connected, iframeRef, mdxSignalsSupported, taskSignals])

  useEffect(() => {
    syncSignals()
  }, [syncSignals])

  const sendResult = useCallback(
    (id: string, result: { ok: boolean; error?: string } & Partial<MdxSignalDispatchResponse>) => {
      postToIframe(iframeRef.current, {
        type: 'dovo:signal-action-result',
        id,
        result,
      })
    },
    [iframeRef],
  )

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const targetWindow = iframeRef.current?.contentWindow
      if (!targetWindow || event.source !== targetWindow) return
      const data = event.data
      if (!data || typeof data !== 'object') return
      const record = data as Record<string, unknown>
      if (record.type === 'dovo:signals-ready') {
        syncSignals()
        return
      }
      if (record.type !== 'dovo:signal-action') return
      const id = typeof record.id === 'string' ? record.id : ''
      const key = typeof record.key === 'string' ? record.key : ''
      const eventName = typeof record.event === 'string' ? record.event : ''
      if (!id || !key || !eventName) return
      if (!taskId || !mdxSignalsSupported || !connected) {
        sendResult(id, { ok: false, error: 'Live signals are unavailable on this computer.' })
        return
      }
      const payload = record.payload
      void request(
        '/api/mdx-signals/dispatch',
        {
          taskId,
          key,
          event: eventName,
          ...(payload !== undefined ? { payload } : {}),
          confirmed: false,
        },
        mdxSignalDispatchResponseSchema,
      )
        .then((response) => {
          if (response.requiresConfirmation) {
            setPendingAction((previous) => {
              if (previous) {
                sendResult(previous.id, { ok: false, error: 'Superseded by a newer action.' })
              }
              return {
                id,
                key,
                event: eventName,
                payload,
                message: response.summary,
              }
            })
            return
          }
          sendResult(id, response)
        })
        .catch((cause: unknown) => {
          sendResult(id, {
            ok: false,
            error: cause instanceof Error ? cause.message : String(cause),
          })
        })
    }
    window.addEventListener('message', handleMessage)
    return () => window.removeEventListener('message', handleMessage)
  }, [connected, iframeRef, mdxSignalsSupported, request, sendResult, syncSignals, taskId])

  const confirmPendingAction = useCallback(() => {
    if (!pendingAction || !taskId || confirmBusy) return
    const action = pendingAction
    setConfirmBusy(true)
    void request(
      '/api/mdx-signals/dispatch',
      {
        taskId,
        key: action.key,
        event: action.event,
        ...(action.payload !== undefined ? { payload: action.payload } : {}),
        confirmed: true,
      },
      mdxSignalDispatchResponseSchema,
    )
      .then((response) => {
        sendResult(action.id, response)
      })
      .catch((cause: unknown) => {
        sendResult(action.id, {
          ok: false,
          error: cause instanceof Error ? cause.message : String(cause),
        })
      })
      .finally(() => {
        setConfirmBusy(false)
        setPendingAction(null)
      })
  }, [confirmBusy, pendingAction, request, sendResult, taskId])

  const cancelPendingAction = useCallback(() => {
    if (!pendingAction || confirmBusy) return
    sendResult(pendingAction.id, { ok: false, error: 'Action cancelled' })
    setPendingAction(null)
  }, [confirmBusy, pendingAction, sendResult])

  return {
    onIframeLoad: syncSignals,
    pendingAction,
    confirmBusy,
    confirmPendingAction,
    cancelPendingAction,
  }
}

export function ArtifactSignalConfirmationBanner({
  pendingAction,
  confirmBusy,
  onConfirm,
  onCancel,
}: {
  pendingAction: PendingArtifactSignalAction | null
  confirmBusy: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const uiText = useInterfaceText()

  if (!pendingAction) return null
  return (
    <div
      role="alertdialog"
      aria-label="Confirm artifact action"
      className="flex flex-wrap items-center justify-between gap-2 border-t border-border-hairline bg-surface-l2 px-3.5 py-2 text-xs"
    >
      <span className="min-w-0 flex-1 text-ink-secondary">
        {pendingAction.message ||
          `Confirm action "${pendingAction.event}" on signal "${pendingAction.key}"?`}
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        <Button size="sm" variant="default" disabled={confirmBusy} onClick={onConfirm}>
          {confirmBusy ? 'Running…' : uiText('Confirm')}
        </Button>
        <Button size="sm" variant="outline" disabled={confirmBusy} onClick={onCancel}>
          {uiText('Cancel')}
        </Button>
      </span>
    </div>
  )
}
