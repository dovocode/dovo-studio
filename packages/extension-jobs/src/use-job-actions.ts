import { useApplicationState } from '@dovo/studio-core/state'
import { useRef } from 'react'
import { responses } from '@dovo/studio-core'
import { useSelectedWorkspace } from './workspace-selector'
import type { JobRun } from '@dovo/protocol'
import {
  acknowledgeAutomationStart,
  automationStartRequest,
  pendingAutomationStart,
} from './automation-starts'
export function useJobActions() {
  const { request, flush, connection } = useSelectedWorkspace((store) => ({
    request: store.request,
    flush: store.flush,
    connection: store.connection,
  }))
  const [error, setError] = useApplicationState('')
  const [busy, setBusy] = useApplicationState(false)
  const [webhook, setWebhook] = useApplicationState<{
    scope: string
    path: string
    secret: string
  } | null>(null)
  const lock = useRef(false)
  const latestConnection = useRef(connection)
  latestConnection.current = connection
  const key = (id: string) => `${connection?.address}\0${connection?.token}\0${id}`
  const act = async (fn: () => Promise<unknown>) => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await flush()
      if (latestConnection.current !== connection)
        throw new Error('Computer changed. Try again on the selected computer.')
      await fn()
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return {
    busy,
    error,
    webhook: (id: string) => (webhook?.scope === key(id) ? webhook : null),
    act,
    pendingStart: (id: string) => !!connection && !!pendingAutomationStart(connection, id),
    start: (id: string, select: (id: string) => void) =>
      act(async () => {
        if (!connection) throw new Error('Connect to this computer before starting an automation.')
        const requestId = automationStartRequest(connection, id)
        const run = await request(
          '/api/jobs/run',
          {
            id,
            requestId,
          },
          responses.job,
        )
        acknowledgeAutomationStart(connection, id, requestId)
        select(run.id)
      }),
    remove: (id: string, onDeleted: () => void) =>
      act(async () => {
        if (!connection) throw new Error('Connect to this computer before deleting an automation.')
        await request('/api/jobs/delete', { id }, responses.ok)
        onDeleted()
      }),
    retry: (id: string, select: (id: string) => void) =>
      act(async () => {
        const run = await request(
          '/api/jobs/retry',
          {
            id,
          },
          responses.job,
        )
        select(run.id)
      }),
    review: (run: JobRun, allow: boolean, reason?: string) =>
      act(() =>
        request(
          '/api/jobs/review',
          {
            id: run.id,
            allow,
            reason,
            nodeId: run.waitingNodeId,
            attempt: run.steps?.find((step) => step.nodeId === run.waitingNodeId)?.attempt ?? 1,
          },
          responses.ok,
        ),
      ),
    control: (id: string, action: 'pause' | 'resume' | 'cancel') =>
      act(() => request(`/api/jobs/${action}`, { id }, responses.ok)),
    rotateWebhook: (id: string) =>
      act(async () => {
        const credential = await request(
          '/api/jobs/webhook-secret',
          {
            id,
          },
          responses.webhook,
        )
        setWebhook({
          scope: key(id),
          ...credential,
        })
      }),
  }
}
export type JobActions = ReturnType<typeof useJobActions>
