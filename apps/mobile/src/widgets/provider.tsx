import { useApplicationState } from '../runtime/state/application-state'
import { useEffect, useRef, useMemo, type ReactNode } from 'react'
import { Platform } from 'react-native'
import { requireOptionalNativeModule } from 'expo'
import { aggregateRuntimeTasks, type RuntimeOverview } from '@dovo/protocol'
import { useAppActive } from '../runtime/state/app-active'
import { useRuntimeSelector } from '../runtime/connection/provider'
import { selectWidgetSurfaces, sameWidgetSurfaces } from '../runtime/connection/task-surfaces'
import { useMobilePreferences } from '../runtime/preferences/app-preferences'
import { recordSync } from '../runtime/diagnostics/sync-health'

export function selectActiveWidgetRows(
  overviews: readonly RuntimeOverview[],
  enabled: boolean,
  now = Date.now(),
) {
  return (
    (enabled ? aggregateRuntimeTasks(overviews, now, true) : [])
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
      )
  )
}

export function buildAndroidShortcutsPayload(rows: ReturnType<typeof selectActiveWidgetRows>) {
  const targets = rows.slice(0, 4).map((row) => ({
    id: row.task.id,
    runtimeId: row.runtimeId,
    title: row.task.title,
  }))
  const waitingCount = rows.filter((row) => row.needsInput).length
  const targetsJson = JSON.stringify(targets)
  return { targetsJson, waitingCount, key: `${waitingCount}:${targetsJson}` }
}

export function TaskWidgetProvider({ children }: { children: ReactNode }) {
  const { overviews } = useRuntimeSelector(selectWidgetSurfaces, sameWidgetSurfaces)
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
  const writtenAndroid = useRef('')
  const needsRows =
    active && ((supported && widgetUpdates) || Boolean(androidShareInbox?.publishShortcuts))
  const rows = useMemo(() => selectActiveWidgetRows(overviews, needsRows), [needsRows, overviews])
  const snapshotData = useMemo(
    () => ({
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
    }),
    [rows, overviews],
  )
  const latest = useRef(snapshotData)
  latest.current = snapshotData

  const fingerprint = useMemo(() => {
    if (!supported || !widgetUpdates) return ''
    return JSON.stringify(snapshotData)
  }, [supported, widgetUpdates, snapshotData])

  const androidPayload = useMemo(() => {
    if (!androidShareInbox?.publishShortcuts) return null
    return buildAndroidShortcutsPayload(rows)
  }, [androidShareInbox, rows])

  useEffect(() => {
    if (!active || !androidShareInbox?.publishShortcuts || !androidPayload) return
    if (writtenAndroid.current === androidPayload.key) return
    let disposed = false
    const timer = setTimeout(() => {
      void androidShareInbox
        .publishShortcuts?.(androidPayload.targetsJson, androidPayload.waitingCount)
        .then((success) => {
          if (success === true && !disposed) writtenAndroid.current = androidPayload.key
        })
        .catch(() => {})
    }, 1000)
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [active, androidShareInbox, androidPayload])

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
          recordSync('widget', now.getTime())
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
