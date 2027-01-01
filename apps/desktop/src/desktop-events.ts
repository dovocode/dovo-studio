import type { RuntimeOverview, WorkspaceContextValue } from '@dovo/studio-core'
import { useEffect, useMemo, type MouseEvent } from 'react'

type TrayWaitingThread = { id: string; title: string; runtimeId: string }

export function useDesktopTray(
  runtimes: readonly RuntimeOverview[],
  waiting: number,
  enabled: boolean,
  closeToTray: boolean,
) {
  const running = closeToTray
    ? runtimes.reduce(
        (count, entry) =>
          count +
          (entry.snapshot?.workspace.tasks.filter(
            (task) => task.status === 'running' && !task.replica,
          ).length ?? 0),
        0,
      )
    : 0
  const waitingThreads = useMemo<TrayWaitingThread[]>(() => {
    if (!closeToTray) return []
    const items: TrayWaitingThread[] = []
    const seen = new Set<string>()
    for (const entry of runtimes) {
      const snapshot = entry.snapshot
      if (!snapshot) continue
      const runtimeId = entry.profile.id
      const waitingIds = new Set<string>()
      for (const approval of snapshot.approvals ?? []) {
        if (approval.taskId) waitingIds.add(approval.taskId)
      }
      for (const question of snapshot.questions ?? []) {
        if (question.routing !== 'parent' && question.taskId) waitingIds.add(question.taskId)
      }
      for (const secureInput of snapshot.secureInputs ?? []) {
        if (secureInput.taskId) waitingIds.add(secureInput.taskId)
      }
      for (const task of snapshot.workspace.tasks) {
        if (task.replica) continue
        if (!waitingIds.has(task.id)) continue
        const key = `${runtimeId}:${task.id}`
        if (seen.has(key)) continue
        seen.add(key)
        items.push({
          id: task.id,
          title: task.title.trim() || 'Untitled thread',
          runtimeId,
        })
        if (items.length >= 6) return items
      }
    }
    return items
  }, [closeToTray, runtimes])
  const waitingThreadsKey = useMemo(() => JSON.stringify(waitingThreads), [waitingThreads])
  useEffect(() => {
    if (enabled)
      void window.dovo
        .updateTray(closeToTray, running, waiting, waitingThreads)
        .catch(console.error)
  }, [enabled, closeToTray, running, waiting, waitingThreadsKey])
}

export function localFileAddress(store: WorkspaceContextValue) {
  if (store.localRuntimeId && store.activeRuntimeId === store.localRuntimeId)
    return store.connection?.address
}

export function desktopFileMenu(event: MouseEvent, address: string | undefined, path: string) {
  if (!address) return
  event.preventDefault()
  void window.dovo.fileMenu(address, path).catch(console.error)
}
