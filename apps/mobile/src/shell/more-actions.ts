import { openExtensionPage } from './extension-page-route'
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
})

export function useMoreActions(navigate: StudioNavigation['navigate']): HeaderAction[] {
  const uiText = useInterfaceText()

  const { activeId, botsSupported, artifactsEnabled, dashboardsSupported, pinnedPages } =
    useRuntimeSelector(selectMoreActionsRuntime, sameRuntimeFields)
  const car = useCarMode()
  const { botsOverviewEnabled } = useMobilePreferences()
  const destinations: HeaderAction[] = [
    { label: uiText('Search'), icon: 'search', onPress: () => openQuickOpen() },
    { label: uiText('Threads'), icon: 'tasks', onPress: () => navigate('tasks') },
    ...(!car && botsOverviewEnabled && botsSupported
      ? [{ label: uiText('Bots'), icon: 'bot' as const, onPress: () => navigate('bots') }]
      : []),
    ...(!car
      ? [{ label: uiText('Issues'), icon: 'issues' as const, onPress: () => navigate('issues') }]
      : []),
    ...(!car && artifactsEnabled
      ? [
          {
            label: uiText('Artifacts'),
            icon: 'artifact' as const,
            onPress: () => navigate('artifacts'),
          },
        ]
      : []),
    ...(!car && dashboardsSupported
      ? [
          {
            label: uiText('Dashboards'),
            icon: 'artifact' as const,
            onPress: () => navigate('dashboards'),
          },
        ]
      : []),
    ...(!car && activeId
      ? (pinnedPages ?? []).map((page) => ({
          label: page.title,
          icon: 'artifact' as const,
          onPress: () => openExtensionPage(activeId, page.extensionId, page.pageId),
        }))
      : []),
    { label: uiText('Settings'), icon: 'settings', onPress: () => navigate('settings') },
  ]
  return destinations.map((action) => ({ ...action, overflow: true, group: 'Navigation' }))
}
