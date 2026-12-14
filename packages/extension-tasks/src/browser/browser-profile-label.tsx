import {
  useAppPreferences,
  useRemoteBrowserProfiles,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import type { BrowserTab } from './shared-browser-tabs'
import { isPrivateBrowserProfile } from '@dovo/protocol'

/** Resolve each tab against its own computer, including tabs on inactive runtimes. */
export function useBrowserProfileDetails(tab: BrowserTab) {
  const ownerProfile = useSelectedWorkspace((store: WorkspaceContextValue) =>
    tab.kind === 'remote'
      ? store.runtimes?.find((runtime) => runtime.profile.id === tab.runtimeId)?.profile
      : undefined,
  )
  const preferences = useAppPreferences()
  const remote = useRemoteBrowserProfiles(ownerProfile, tab.kind === 'remote' && !!ownerProfile)
  const profiles =
    tab.kind === 'web' ? preferences.browserProfiles : ownerProfile ? remote.profiles : undefined
  const profile = profiles?.find((profile) => profile.id === tab.profileId)
  return {
    emoji: isPrivateBrowserProfile(tab.profileId) ? '🔒' : profile?.emoji,
    name: isPrivateBrowserProfile(tab.profileId)
      ? 'Private · temporary'
      : (profile?.name ??
        (tab.profileId === 'default'
          ? 'Default'
          : remote.loading && tab.kind === 'remote' && ownerProfile
            ? 'Loading profile…'
            : 'Unavailable profile')),
  }
}

export function useBrowserProfileName(tab: BrowserTab) {
  return useBrowserProfileDetails(tab).name
}

export function BrowserProfileLabel({ tab }: { tab: BrowserTab }) {
  return useBrowserProfileName(tab)
}
