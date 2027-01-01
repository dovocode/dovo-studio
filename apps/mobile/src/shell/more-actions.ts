import { orderNavItems } from '@dovo/protocol'
import { useCompanionCopy } from './companion-copy'
import { openExtensionPage } from './extension-page-route'
import { openSovereignApp } from '../sovereign-apps/sovereign-app-route'
import type { NavDestinationId } from './nav-destinations'
import { openQuickOpen } from './quick-open'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  sameRuntimeFields,
  useRuntimeSelector,
  type useRuntime,
} from '../runtime/connection/provider'
import { useCarMode, useMobilePreferences } from '../runtime/preferences/app-preferences'
import type { HeaderAction } from '../ui/layout/screen-header'
import type { StudioNavigation } from './navigation'

type RuntimeValue = ReturnType<typeof useRuntime>
const selectMoreActionsRuntime = (runtime: RuntimeValue) => ({
  activeId: runtime.activeId,
  botsSupported: runtime.overviews.some((entry) => entry.snapshot?.botsSupported),
  artifactsEnabled: runtime.overviews.some((entry) => entry.snapshot?.artifactsEnabled),
  dashboardsSupported: runtime.overviews.some((entry) => entry.snapshot?.dashboardsSupported),
  pinnedPages: runtime.snapshot?.studioExtensionPinnedPages,
  pinnedSovereignApps: runtime.snapshot?.pinnedSovereignApps,
})

export function useMoreActions(navigate: StudioNavigation['navigate']): HeaderAction[] {
  const uiText = useInterfaceText()
  const copy = useCompanionCopy()

  const {
    activeId,
    botsSupported,
    artifactsEnabled,
    dashboardsSupported,
    pinnedPages,
    pinnedSovereignApps,
  } = useRuntimeSelector(selectMoreActionsRuntime, sameRuntimeFields)
  const car = useCarMode()
  const { botsOverviewEnabled, hiddenNavSections, navSectionOrder, unifiedWorkspaceEnabled } =
    useMobilePreferences()
  const hidden = new Set(hiddenNavSections)
  const orderedDestinations = orderNavItems(
    [
      {
        id: 'tasks' satisfies NavDestinationId,
        label: uiText('Threads'),
        icon: 'tasks' as const,
        onPress: () => navigate('tasks'),
      },
      ...(!car && botsOverviewEnabled && botsSupported && !hidden.has('bots')
        ? [
            {
              id: 'bots' satisfies NavDestinationId,
              label: uiText('Bots'),
              icon: 'bot' as const,
              onPress: () => navigate('bots'),
            },
          ]
        : []),
      ...(!car && !hidden.has('issues')
        ? [
            {
              id: 'issues' satisfies NavDestinationId,
              label: uiText('Issues'),
              icon: 'issues' as const,
              onPress: () => navigate('issues'),
            },
          ]
        : []),
      ...(!car && artifactsEnabled && !hidden.has('artifacts')
        ? [
            {
              id: 'artifacts' satisfies NavDestinationId,
              label: uiText('Artifacts'),
              icon: 'artifact' as const,
              onPress: () => navigate('artifacts'),
            },
          ]
        : []),
      ...(!car && dashboardsSupported && !hidden.has('dashboards')
        ? [
            {
              id: 'dashboards' satisfies NavDestinationId,
              label: uiText('Dashboards'),
              icon: 'artifact' as const,
              onPress: () => navigate('dashboards'),
            },
          ]
        : []),
    ],
    navSectionOrder,
  )
  const destinations: HeaderAction[] = [
    { label: uiText('Search'), icon: 'search', onPress: () => openQuickOpen('search') },
    { label: copy.quickAi, icon: 'magic', onPress: () => openQuickOpen('ai') },
    // Unified keeps its place directly after Threads, wherever Threads is ordered.
    ...orderedDestinations.flatMap(({ id, ...action }) =>
      id === 'tasks' && !car && unifiedWorkspaceEnabled
        ? [
            action,
            {
              label: uiText('Workspace'),
              icon: 'stack' as const,
              onPress: () => navigate('workspace'),
            },
          ]
        : [action],
    ),
    ...(!car && activeId
      ? (pinnedPages ?? []).map((page) => ({
          label: page.title,
          icon: 'artifact' as const,
          onPress: () => openExtensionPage(activeId, page.extensionId, page.pageId),
        }))
      : []),
    ...(!car && activeId
      ? (pinnedSovereignApps ?? [])
          .filter((app) => app.pinnedMobile)
          .map((app) => ({
            label: app.name,
            icon: 'artifact' as const,
            onPress: () => openSovereignApp(app.id, activeId),
          }))
      : []),
    { label: uiText('Settings'), icon: 'settings', onPress: () => navigate('settings') },
  ]
  return destinations.map((action) => ({ ...action, overflow: true, group: 'Navigation' }))
}
