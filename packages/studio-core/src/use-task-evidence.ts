import { useCallback, useEffect, useState } from 'react'
import {
  createRuntimeClient,
  taskEvidenceSchema,
  responses,
  resolveRevisionChecks,
  type RuntimeConnection,
  type TaskEvidence,
} from '@dovo/protocol'

export function useTaskEvidence(
  connection: RuntimeConnection | null | undefined,
  taskId: string,
  version: string,
  enabled: boolean,
  autoLoad: string | false | undefined,
) {
  const [openTask, setOpenTask] = useState<string>()
  const [limit, setLimit] = useState(50)
  const owner = JSON.stringify([connection?.address, connection?.token, taskId])
  const expanded = enabled && owner === openTask
  useEffect(() => {
    if (!expanded) setOpenTask(undefined)
  }, [expanded])
  const [refresh, setRefresh] = useState(0)
  const [result, setResult] = useState<{ scope: string; data?: TaskEvidence; error?: string }>()
  const [saving, setSaving] = useState(false)
  const revision = (!expanded && autoLoad) || undefined
  const scope = JSON.stringify([
    connection?.address,
    connection?.token,
    taskId,
    version,
    refresh,
    revision,
    autoLoad,
    expanded ? limit : 0,
  ])
  const current = enabled && result?.scope === scope ? result : undefined
  const load = enabled && (expanded || autoLoad)
  useEffect(() => {
    if (!connection || !load) return
    const controller = new AbortController()
    const query = revision
      ? '&revision=' + encodeURIComponent(revision)
      : '&limit=' + limit + (autoLoad ? '&proofRevision=' + encodeURIComponent(autoLoad) : '')
    void createRuntimeClient(connection)
      .request(
        '/api/tasks/evidence?taskId=' + encodeURIComponent(taskId) + query,
        undefined,
        taskEvidenceSchema,
        { method: 'GET', signal: controller.signal },
      )
      .then(
        (data) => {
          if (!controller.signal.aborted && data.taskId === taskId) setResult({ scope, data })
        },
        () => {
          if (!controller.signal.aborted)
            setResult({ scope, error: 'Could not load check and action history.' })
        },
      )
    return () => controller.abort()
  }, [scope, taskId, load, connection, revision, autoLoad, limit])
  const review = async (actionId: string, reviewed: boolean) => {
    if (!connection || !current?.data || saving) return
    setSaving(true)
    try {
      await createRuntimeClient(connection).request(
        '/api/tasks/receipt-review',
        { taskId, actionId, reviewed },
        responses.ok,
      )
      setRefresh((n) => n + 1)
    } catch {
      setResult({ ...current, error: 'Could not confirm the review. Refresh to check its status.' })
    } finally {
      setSaving(false)
    }
  }
  const data = current?.data
  const unresolved =
    data?.unresolved ??
    data?.receipts.filter(
      (r) => r.status === 'outcome_unknown' && !data.reviewed.includes(r.actionId),
    ).length
  const setExpanded = useCallback(
    (open: boolean) => {
      setLimit(50)
      setOpenTask(open ? owner : undefined)
    },
    [owner],
  )
  return {
    expanded,
    setExpanded,
    unresolved,
    loadMore: () => setLimit((n) => n + 50),
    data,
    error: current?.error,
    saving,
    review,
    reload: () => setRefresh((n) => n + 1),
  }
}

export function evidenceLines(data: TaskEvidence) {
  return [
    ...data.priorFailures.map((row) =>
      [row.project, row.path, row.command, row.count + ' recorded failures', row.lastFailure].join(
        ' · ',
      ),
    ),
    ...data.connectors.map((c) =>
      [
        c.label,
        c.status,
        c.consecutiveErrors ? String(c.consecutiveErrors) + ' consecutive errors' : '',
      ]
        .filter(Boolean)
        .join(' · '),
    ),
    ...data.events.map((e) =>
      [
        e.connector,
        e.id.slice(0, 8),
        e.status,
        'Current access: ' + e.currentAccess,
        e.revision,
        e.updatedAt,
      ].join(' · '),
    ),
    ...data.checks.map((c) =>
      [c.status, c.command, c.revision.slice(0, 7), c.verifiedAt].join(' · '),
    ),
  ]
}

export function currentEvidenceChecks(data?: TaskEvidence) {
  return data && resolveRevisionChecks(data.proofChecks ?? data.checks, { tieBreaker: 'first' })
}
