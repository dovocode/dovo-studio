import { isPrivateBrowserProfile } from '@dovo/protocol'
import type { BrowserStatus } from '../../modules/dovo-webkit-browser'

const LOCAL_PROFILE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

export const localProfileCopy = {
  invalidProfileId: 'Profile ID must be 1–64 letters, digits, underscores or hyphens.',
  privateProfileImmutable: 'Private tabs keep their temporary profile until closed.',
  separateProfilesUnavailableIos: 'Separate local profiles require the native WebKit browser.',
  separateProfilesUnavailableAndroid:
    'Separate local profiles require Android WebView multi-profile support.',
  engineSummaryIos: 'Native WebKit · separate website data per profile',
  engineSummaryAndroid: 'Android WebView · separate persistent website data per profile',
  fallbackSummaryIos: 'This device · one shared device session (no separate local profiles)',
  fallbackSummaryAndroid:
    'This Android WebView does not support separate persistent profiles. Using one shared device session.',
  privateUnavailableAndroid: 'Private temporary tabs are not available on Android WebView.',
  blockedProfileIos:
    'This tab requires its native WebKit profile. It will not be opened in the shared device session.',
  blockedProfileAndroid: (profileId: string) =>
    `Profile ${profileId} requires Android WebView multi-profile support. It will not be opened in the shared device session.`,
  blockedNavigateIos: 'This tab requires its native WebKit profile.',
  blockedNavigateAndroid: 'This tab requires Android WebView multi-profile support.',
  removeLocalProfile: (profileId: string) => `Remove profile ${profileId}`,
  profileRemovedNotice: (profileId: string) =>
    `Removed local profile ${profileId} and its saved site data.`,
  unpinBeforeRemovingProfile: (profileId: string) =>
    `Unpin tabs in profile ${profileId} before removing it.`,
  cannotRemoveDefaultProfile: 'The device profile cannot be removed.',
} as const

export type LocalBrowserProfileCapability = {
  mode: 'native-multi-profile' | 'starting' | 'fallback-shared-session'
  engine: 'ios-webkit' | 'android-webview' | 'fallback-webview'
  supportsSeparateProfiles: boolean
  supportsPrivateProfiles: boolean
  engineSummary: string
  fallbackSummary: string
  privateUnavailableNote: string | null
  blockedProfileMessage: (profileId: string) => string
  blockedNavigateError: string
  separateProfilesUnavailableError: string
  describeLocalTab: (profileId: string) => string
}

export function isValidLocalProfileId(id: string): boolean {
  return LOCAL_PROFILE_ID_PATTERN.test(id)
}

export function canRemoveLocalProfile(profileId: string): boolean {
  return profileId !== 'device' && !isPrivateBrowserProfile(profileId)
}

export function resolveLocalBrowserProfileCapability({
  status,
  platform,
  hasNativeModule,
  hasNativeView,
}: {
  status: BrowserStatus | null
  platform: string
  hasNativeModule: boolean
  hasNativeView: boolean
}): LocalBrowserProfileCapability {
  const isAndroid = status?.engine === 'android-webview' || platform === 'android'
  const nativeAvailable = !!(status?.enabled && status.browsingAvailable && hasNativeView)

  if (nativeAvailable) {
    const supportsPrivateProfiles = status?.privateProfilesAvailable !== false
    return {
      mode: 'native-multi-profile',
      engine: isAndroid ? 'android-webview' : 'ios-webkit',
      supportsSeparateProfiles: true,
      supportsPrivateProfiles,
      engineSummary: isAndroid
        ? localProfileCopy.engineSummaryAndroid
        : localProfileCopy.engineSummaryIos,
      fallbackSummary: '',
      privateUnavailableNote: supportsPrivateProfiles
        ? null
        : localProfileCopy.privateUnavailableAndroid,
      blockedProfileMessage: (profileId) =>
        isAndroid
          ? localProfileCopy.blockedProfileAndroid(profileId)
          : localProfileCopy.blockedProfileIos,
      blockedNavigateError: isAndroid
        ? localProfileCopy.blockedNavigateAndroid
        : localProfileCopy.blockedNavigateIos,
      separateProfilesUnavailableError: isAndroid
        ? localProfileCopy.separateProfilesUnavailableAndroid
        : localProfileCopy.separateProfilesUnavailableIos,
      describeLocalTab: (profileId) => `This device · ${profileId} profile`,
    }
  }

  const fallbackSummary =
    status?.browsingUnavailableReason ||
    (isAndroid ? localProfileCopy.fallbackSummaryAndroid : localProfileCopy.fallbackSummaryIos)

  return {
    mode: hasNativeModule && !status ? 'starting' : 'fallback-shared-session',
    engine: 'fallback-webview',
    supportsSeparateProfiles: false,
    supportsPrivateProfiles: false,
    engineSummary: '',
    fallbackSummary,
    privateUnavailableNote: null,
    blockedProfileMessage: (profileId) =>
      isAndroid
        ? localProfileCopy.blockedProfileAndroid(profileId)
        : localProfileCopy.blockedProfileIos,
    blockedNavigateError: isAndroid
      ? localProfileCopy.blockedNavigateAndroid
      : localProfileCopy.blockedNavigateIos,
    separateProfilesUnavailableError: isAndroid
      ? localProfileCopy.separateProfilesUnavailableAndroid
      : localProfileCopy.separateProfilesUnavailableIos,
    describeLocalTab: (profileId) =>
      profileId === 'device'
        ? 'This device · shared device session'
        : `This device · ${profileId} profile (native required)`,
  }
}

export function mergeLocalProfileIds({
  localProfiles,
  savedProfileIds,
  activeProfileId,
  nativeProfileIds,
}: {
  localProfiles: readonly string[]
  savedProfileIds: readonly string[]
  activeProfileId: string
  nativeProfileIds: readonly string[]
}): Array<{ id: string; name: string }> {
  const unique = [
    ...new Set([
      'device',
      ...localProfiles,
      ...savedProfileIds,
      activeProfileId,
      ...nativeProfileIds,
    ]),
  ].filter((id) => isValidLocalProfileId(id) && !isPrivateBrowserProfile(id))
  return unique.map((id) => ({ id, name: id }))
}
