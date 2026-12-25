import { orderNavItems } from '@dovo/protocol'
import type { StudioView } from '@dovo/studio-core'
import { createContext } from 'react'

type RailView = Pick<StudioView, 'id' | 'navigationGroup'>
export type RailPreferences = {
  hiddenNavSections: readonly string[]
  navSectionOrder: readonly string[]
}

const workspaceSections = new Set([
  'tasks',
  'bots',
  'browser',
  'terminals',
  'dashboards',
  'artifacts',
])

/** Unified is an optional extra mode above the standalone workspaces; it never replaces them. */
function railGroup(view: RailView) {
  if (view.id === 'workspace') return 'unified'
  return workspaceSections.has(view.id) ? 'workspace' : 'tools'
}

/** Threads is the home section, so it cannot be hidden. */
export const railSectionHideable = (id: string) => id !== 'tasks'

/** The rail's sections in the order it draws them, including sections the user hid. */
export function railGroups<T extends RailView>(
  views: readonly T[],
  navSectionOrder: readonly string[],
): T[][] {
  const ordered = orderNavItems(
    views.filter((view) => !view.navigationGroup),
    navSectionOrder,
  )
  return (['unified', 'workspace', 'tools'] as const)
    .map((group) => ordered.filter((view) => railGroup(view) === group))
    .filter((group) => group.length > 0)
}

/** What the rail shows now. A hidden section stays while it is open. */
export function visibleRailGroups<T extends RailView>(
  views: readonly T[],
  { hiddenNavSections, navSectionOrder }: RailPreferences,
  activeId: string,
) {
  const hidden = new Set(hiddenNavSections)
  return railGroups(
    views.filter(
      (view) => !railSectionHideable(view.id) || view.id === activeId || !hidden.has(view.id),
    ),
    navSectionOrder,
  )
}

/** Swaps two sections and keeps the saved position of sections that are unavailable now. */
export function swapRailSections(
  views: readonly RailView[],
  navSectionOrder: readonly string[],
  first: string,
  second: string,
) {
  const shown = railGroups(views, navSectionOrder).flatMap((group) => group.map((view) => view.id))
  const known = new Set(navSectionOrder)
  return [...navSectionOrder, ...shown.filter((id) => !known.has(id))].map((id) =>
    id === first ? second : id === second ? first : id,
  )
}

/** Sections this app and its computers offer, for the rail editor in Appearance settings. */
export const RailViewsContext = createContext<readonly StudioView[]>([])
