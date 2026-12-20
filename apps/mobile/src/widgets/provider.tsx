import { useApplicationState } from '../runtime/state/application-state'
import { useEffect, useRef, useMemo, type ReactNode } from 'react'
import { Platform } from 'react-native'
import { requireOptionalNativeModule } from 'expo'
import { aggregateRuntimeTasks } from '@dovo/protocol'
import { useAppActive } from '../runtime/state/app-active'
import { useRuntimeSelector } from '../runtime/connection/provider'
import { selectTaskSurfaces, sameTaskSurfaces } from '../runtime/connection/task-surfaces'
import { useMobilePreferences } from '../runtime/preferences/app-preferences'

export function TaskWidgetProvider({ children }: { children: ReactNode }) {
  const { overviews } = useRuntimeSelector(selectTaskSurfaces, sameTaskSurfaces)
  const { widgetUpdates } = useMobilePreferences()
  const active = useAppActive()
  const [supported] = useApplicationState(
    () => Platform.OS === 'ios' && !!requireOptionalNativeModule('ExpoWidgets'),
  )
  const [androidShareInbox] = useApplicationState(() =>
    Platform.OS === 'android'
      ? requireOptionalNativeModule<{
          publishShortcuts?: (targetsJson: string, waitingCount: number) => Promise<boolean>
        }>('DovoShareInbox')
      : null,
  )
  const written = useRef('')
  const latest = useRef<{
    running: number
    waiting: number
    items: { title: string; status: string; url: string; project?: string; computer?: string }[]
    launcher: { online: number; total: number }
  }>({
    running: 0,
    waiting: 0,
    items: [],
    launcher: { online: 0, total: 0 },
  })
  const rows = useMemo(
    () =>
      (active && supported && widgetUpdates
        ? aggregateRuntimeTasks(overviews, Date.now(), true)
        : []
      )
        .filter(
          (row) =>
            !row.task.archived &&
            !row.task.archivedAt &&
            (row.task.status === 'running' || row.needsInput),
        )
        // Use creation order within each priority so text timestamps cannot reshuffle the widget.
        .sort(
          (a, b) =>
            Number(b.needsInput) - Number(a.needsInput) ||
            Number(!!b.task.pinned) - Number(!!a.task.pinned) ||
            b.task.createdAt.localeCompare(a.task.createdAt) ||
            a.key.localeCompare(b.key),
        ),
    [active, supported, widgetUpdates, overviews],
  )
  latest.current = {
    running: rows.filter((row) => row.task.status === 'running').length,
    waiting: rows.filter((row) => row.needsInput).length,
    items: rows.slice(0, 5).map((row) => ({
      title: row.task.title,
      status: row.needsInput ? 'Needs input' : 'Working',
      url: `dovo://thread/${encodeURIComponent(row.runtimeId)}/${encodeURIComponent(row.task.id)}`,
      project: row.projectName,
      computer: row.runtimeName,
    })),
    launcher: {
      online: overviews.filter((entry) => entry.connected).length,
      total: overviews.length,
    },
  }
  const fingerprint = JSON.stringify(latest.current)
  useEffect(() => {
    if (!active || !androidShareInbox?.publishShortcuts) return
    const targets = rows.slice(0, 4).map((row) => ({
      id: row.task.id,
      title: row.task.title,
    }))
    const waitingCount = rows.filter((row) => row.needsInput).length
    void androidShareInbox.publishShortcuts(JSON.stringify(targets), waitingCount).catch(() => {})
  }, [active, androidShareInbox, rows])

  useEffect(() => {
    if (!active || !supported || !widgetUpdates) return
    if (written.current === fingerprint) return
    // Streaming text does not change the widget. Coalesce bursts of actual status changes.
    let disposed = false
    const timer = setTimeout(() => {
      void Promise.all([import('./tasks-widget'), import('./launcher-widget')])
        .then(([tasksWidget, launcherWidget]) => {
          if (disposed) return
          const now = new Date()
          const updatedLabel = `as of ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
          const { launcher, ...tasksSnapshot } = latest.current
          tasksWidget.default.updateSnapshot({ ...tasksSnapshot, updatedLabel })
          launcherWidget.default.updateSnapshot({ ...launcher, updatedLabel })
          if (!disposed) written.current = fingerprint
        })
        .catch((error: unknown) => console.error('Could not update task widget', error))
    }, 1000)
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [active, supported, fingerprint, widgetUpdates])
  return children
}
