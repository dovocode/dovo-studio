import type { RuntimeOverview, WorkspaceContextValue } from '@dovo/studio-core'
import { useEffect, type MouseEvent } from 'react'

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
  useEffect(() => {
    if (enabled) void window.dovo.updateTray(closeToTray, running, waiting).catch(console.error)
  }, [enabled, closeToTray, running, waiting])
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
