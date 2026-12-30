import { orderNavItems } from '@dovo/protocol'
import type { StudioView, StudioViewProps } from '@dovo/studio-core'
import { createContext, type ComponentType } from 'react'

type RailView = Pick<StudioView, 'id' | 'navigationGroup'>
export type RailPreferences = {
  hiddenNavSections?: readonly string[]
  navSectionOrder?: readonly string[]
}

const workspaceSections = new Set([
  'workspace',
  'tasks',
  'bots',
  'browser',
  'terminals',
  'dashboards',
  'artifacts',
])

function railGroup(view: RailView) {
  return workspaceSections.has(view.id) ? 'workspace' : 'tools'
}

/** The active home workspace section (Threads or Workspace) cannot be hidden. */
export const railSectionHideable = (id: string) => id !== 'tasks' && id !== 'workspace'

function effectiveNavOrder(navSectionOrder: readonly string[] = []): readonly string[] {
  if (!navSectionOrder.length) return navSectionOrder
  const hasWorkspace = navSectionOrder.includes('workspace')
  if (!hasWorkspace) return ['workspace', ...navSectionOrder]
  if (!navSectionOrder.includes('tasks'))
    return navSectionOrder.flatMap((id) => (id === 'workspace' ? ['workspace', 'tasks'] : [id]))
  return navSectionOrder
}

/** The rail's sections in the order it draws them, including sections the user hid. */
export function railGroups<T extends RailView>(
  views: readonly T[],
  navSectionOrder: readonly string[] = [],
): T[][] {
  const ordered = orderNavItems(
    views.filter((view) => !view.navigationGroup),
    effectiveNavOrder(navSectionOrder),
  )
  return (['workspace', 'tools'] as const)
    .map((group) => ordered.filter((view) => railGroup(view) === group))
    .filter((group) => group.length > 0)
}

/** What the rail shows now. A hidden section stays while it is open. */
export function visibleRailGroups<T extends RailView>(
  views: readonly T[],
  { hiddenNavSections = [], navSectionOrder = [] }: RailPreferences,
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

/** Views of other extensions that a settings page can show inside one of its sections. */
export const EmbeddedViewsContext = createContext<
  ReadonlyMap<string, ComponentType<StudioViewProps>>
>(new Map())
