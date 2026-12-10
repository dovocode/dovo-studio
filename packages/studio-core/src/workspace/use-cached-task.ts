import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  cachedThread,
  cachedRuntimeThread,
  recentRuntimeThread,
  rememberRecentRuntimeThread,
  runtimeSnapshotCacheSchema,
  retryRuntimeSync,
  type Task,
} from '@dovo/protocol'
import { type WorkspaceContextValue } from './context'
import { sameWorkspaceFields, useWorkspaceSelector } from './selector'

export function useCachedTask(summary: Task | undefined) {
  const id = summary?.id
  const select = useCallback(
    (value: WorkspaceContextValue) => {
      const live =
        !!id && (!value.snapshot?.detailTaskIds || value.snapshot.detailTaskIds.includes(id))
      const unauthorized =
        value.runtimes?.find((entry) => entry.profile.id === value.activeRuntimeId)?.unauthorized ??
        false
      return {
        live,
        readCache: value.readCache,
        connection: value.connection,
        connected: value.connected,
        activeRuntimeId: value.activeRuntimeId,
        profiles: value.runtimeRegistry.profiles,
        refreshRuntime: value.refreshRuntime,
        unauthorized,
      }
    },
    [id],
  )
  const {
    live,
    readCache,
    connection,
    connected,
    activeRuntimeId,
    profiles,
    refreshRuntime,
    unauthorized,
  } = useWorkspaceSelector(select, sameWorkspaceFields)
  const [recovery, setRecovery] = useState<{ busy: boolean; error: string } | null>(null)
  const recoveryAttempt = useRef(0)
  const [retryVersion, setRetryVersion] = useState(0)
  const [cached, setCached] = useState<{ cache: typeof readCache; task: Task } | null>(null)
  const [failure, setFailure] = useState<{
    cache: typeof readCache
    id: string
    error: string
  } | null>(null)
  // Populate synchronous in-memory LRU while live so returning to recent threads paints on frame 0.
  useEffect(() => {
    if (live && summary && readCache && !readCache.closed) {
      rememberRecentRuntimeThread(readCache, summary)
    }
  }, [live, summary, readCache])
  const replica =
    id && readCache && !readCache.closed
      ? (cachedRuntimeThread(readCache, id) ?? recentRuntimeThread(readCache, id))
      : undefined
  const retained = useMemo(
    () => (!live && summary && replica ? cachedThread(summary, replica) : summary),
    [summary, live, replica],
  )
  const retainedHistory = retained !== summary
  useEffect(() => {
    if (!id || !readCache || readCache.closed || live || retainedHistory) return
    let stopped = false
    void readCache
      .read('snapshot', runtimeSnapshotCacheSchema)
      .then((entry) => {
        const snapshot = entry?.value.snapshot
        const task = snapshot?.workspace.tasks.find((task) => task.id === id)
        if (!stopped && task && (!snapshot?.detailTaskIds || snapshot.detailTaskIds.includes(id))) {
          rememberRecentRuntimeThread(readCache, task)
          setCached({ cache: readCache, task })
        }
      })
      .catch((error: unknown) => {
        if (!stopped)
          setFailure({
            cache: readCache,
            id,
            error: error instanceof Error ? error.message : String(error),
          })
      })
    return () => {
      stopped = true
    }
  }, [id, summary?.historyRevision, readCache, live, retainedHistory, retryVersion])
  useEffect(() => {
    recoveryAttempt.current++
    setRecovery(null)
    return () => {
      recoveryAttempt.current++
    }
  }, [readCache, id, connection, connected])
  const retry = useCallback(() => {
    const attempt = ++recoveryAttempt.current
    setFailure(null)
    setRecovery({ busy: true, error: '' })
    setRetryVersion((value) => value + 1)
    if (connection) retryRuntimeSync(connection)
    const profile = profiles.find((entry) => entry.id === activeRuntimeId)
    if (profile && id) {
      void refreshRuntime(profile).then(
        () => {
          if (attempt === recoveryAttempt.current) setRecovery(null)
        },
        (error: unknown) => {
          if (attempt === recoveryAttempt.current)
            setRecovery({
              busy: false,
              error: error instanceof Error ? error.message : String(error),
            })
        },
      )
    } else setRecovery(null)
  }, [id, connection, activeRuntimeId, profiles, refreshRuntime])
  const available =
    !!summary && !readCache?.closed && cached?.cache === readCache && cached.task.id === summary.id
  const saved = available ? cached?.task : undefined
  const task = useMemo(
    () =>
      retainedHistory
        ? retained
        : summary && !live && saved
          ? cachedThread(summary, saved)
          : summary,
    [summary, live, retained, retainedHistory, saved],
  )
  const loaded = live || task !== summary
  return {
    task,
    loaded,
    error: !loaded && failure?.cache === readCache && failure.id === id ? failure.error : '',
    retry,
    retrying: recovery?.busy ?? false,
    retryError: recovery?.error ?? '',
    unauthorized,
  }
}
