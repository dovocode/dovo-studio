import { createRoute, useRouter, type HistoryState } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { pullHash, pullLocation, type PullLocation } from '../pull-location'
import { Route as rootRoute } from './__root'
import { Workbench, type WorkbenchLocation } from '@dovo/studio-shell'
import { tasksExtension } from '@dovo/extension-tasks'
import { scmExtension } from '@dovo/extension-scm'
import { agentsExtension } from '@dovo/extension-agents'
import { jobsExtension } from '@dovo/extension-jobs'
import { runtimeExtension } from '@dovo/extension-runtime'
const extensions = [tasksExtension, scmExtension, agentsExtension, jobsExtension, runtimeExtension]
const sections = new Set(
  extensions.flatMap((extension) =>
    extension.views.filter((view) => !view.navigationGroup).map((view) => view.id),
  ),
)
type WorkbenchSearch = {
  section?: string
  entity?: string
  settings?: string
  thread?: string
  computer?: string
  profile?: string
}
type WorkbenchHistoryState = HistoryState & { dovoPull?: PullLocation }

const settingsSectionIds = new Set([
  'appearance',
  ...extensions.flatMap((extension) =>
    extension.views.filter((view) => view.navigationGroup === 'settings').map((view) => view.id),
  ),
])

function validateSearch(search: Record<string, unknown>): WorkbenchSearch {
  const id = (value: unknown, limit = 200) =>
    typeof value === 'string' && value.length <= limit && value.trim() === value && value.length
      ? value
      : undefined
  const thread = id(search.thread)
  const computer = id(search.computer)
  const profile = id(search.profile)
  const section = id(search.section)
  const entity = id(search.entity, 400)
  const settings = id(search.settings)
  if (thread && computer) return { thread, computer }
  if (thread && profile) return { thread, profile }
  if (settings && (settings === 'settings' || settingsSectionIds.has(settings))) {
    return { settings, ...(entity ? { entity } : {}) }
  }
  if (section && (sections.has(section) || settingsSectionIds.has(section))) {
    if (section === 'tasks' && !entity) return {}
    return { section, ...(entity ? { entity } : {}) }
  }
  return {}
}
function location(
  search: WorkbenchSearch,
  { state, hash }: { state: unknown; hash: string },
): WorkbenchLocation {
  if (search.thread && search.computer)
    return { kind: 'thread', threadId: search.thread, runtimeIdentity: search.computer }
  if (search.thread && search.profile)
    return { kind: 'thread', threadId: search.thread, runtimeId: search.profile }
  if (search.settings) {
    return {
      kind: 'section',
      viewId: search.settings,
      settings: search.settings,
      ...(search.entity ? { entityId: search.entity } : {}),
    }
  }
  if (search.section === 'pulls') {
    const pull = pullLocation(state, hash)
    if (pull) return pull
  }
  return {
    kind: 'section',
    viewId: search.section ?? 'tasks',
    ...(search.entity ? { entityId: search.entity } : {}),
  }
}
function searchFor(target: WorkbenchLocation): WorkbenchSearch {
  if (target.kind === 'pull') return { section: 'pulls' }
  if (target.kind === 'thread')
    return target.runtimeIdentity
      ? { thread: target.threadId, computer: target.runtimeIdentity }
      : { thread: target.threadId, profile: target.runtimeId }
  if (target.settings || settingsSectionIds.has(target.viewId)) {
    return {
      settings: target.settings ?? target.viewId,
      ...(target.entityId ? { entity: target.entityId } : {}),
    }
  }
  if (sections.has(target.viewId)) {
    if (target.viewId === 'tasks' && !target.entityId) return {}
    return {
      section: target.viewId,
      ...(target.entityId ? { entity: target.entityId } : {}),
    }
  }
  return {}
}
export const Route = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  validateSearch,
  component: WebWorkbench,
})

function WebWorkbench() {
  const search = validateSearch(Route.useSearch())
  const router = useRouter()
  const [initial, setInitial] = useState(() =>
    search.thread || search.section || search.settings
      ? location(search, router.state.location)
      : undefined,
  )
  const travel = useRef<(target: WorkbenchLocation) => Promise<boolean>>(undefined)
  useEffect(
    () =>
      router.history.block({
        enableBeforeUnload: false,
        blockerFn: async ({ action, nextLocation }) => {
          if (action === 'PUSH' || action === 'REPLACE') return false
          const next = router.parseLocation(nextLocation)
          const [, , route] = router.getMatchedRoutes(next.pathname)
          if (route?.id !== '/') return false
          const target = location(validateSearch(next.search), next)
          if (travel.current) return !(await travel.current(target))
          setInitial(target)
          return false
        },
      }),
    [router],
  )
  const webHistory = useMemo(
    () => ({
      initial,
      write: (target: WorkbenchLocation, replace: boolean) => {
        const search = searchFor(target)
        const state: WorkbenchHistoryState = target.kind === 'pull' ? { dovoPull: target } : {}
        const hash = target.kind === 'pull' ? pullHash(target) : ''
        const current = router.latestLocation
        if (
          current.hash === hash &&
          JSON.stringify(validateSearch(current.search)) === JSON.stringify(search) &&
          JSON.stringify(pullLocation(current.state)) === JSON.stringify(pullLocation(state))
        )
          return
        void router.navigate({
          to: '/',
          search,
          state,
          hash,
          replace,
          resetScroll: false,
          hashScrollIntoView: false,
        })
      },
      listen: (listener: (target: WorkbenchLocation) => Promise<boolean>) => {
        travel.current = listener
        return () => {
          if (travel.current === listener) travel.current = undefined
        }
      },
      back: () => {
        if (!router.history.canGoBack()) return false
        router.history.back()
        return true
      },
    }),
    [initial, router],
  )
  return <Workbench extensions={extensions} webHistory={webHistory} />
}
