import { botVoicePauseSchema } from '@dovo/protocol'
import { savedFilterViewsSchema } from '@dovo/protocol'
import { turnAnnouncementsSchema } from '@dovo/protocol'
import { interfaceLanguageSchema } from '@dovo/protocol'
import { botLayoutSchema, mcpRegistrySourceSchema } from '@dovo/protocol'
import {
  pullProjectVisibilitySchema,
  defaultTaskSnoozeMinutes,
  taskSnoozeMinutesSchema,
  defaultTaskSnoozeSchedule,
  taskSnoozeScheduleSchema,
} from '@dovo/protocol'
import {
  applyLegacyThreadSectionOrder,
  browserOverviewSectionsSchema,
  cloneBrowserOverviewSections,
  clonePullOverviewSections,
  cloneThreadOverviewSections,
  cloneUnifiedWorkspaceSections,
  defaultBrowserOverviewSections,
  defaultPullOverviewSections,
  defaultThreadOverviewSections,
  defaultThreadSectionOrder,
  defaultUnifiedWorkspaceSections,
  deriveLegacyThreadSectionOrder,
  pullOverviewSectionsSchema,
  threadOverviewSectionsSchema,
  threadSectionOrderSchema,
  unifiedWorkspaceSectionsSchema,
  type ThreadSection,
} from '@dovo/protocol'
import {
  workspaceRowLayoutsSchema,
  normalizeWorkspaceRowLayout,
  type WorkspaceRowKind,
} from '@dovo/protocol'
import { serviceUrlsSchema } from '@dovo/protocol'
import {
  emptySharedOrganizations,
  emptySharedPinnedTabs,
  emptySharedBrowserProfiles,
  emptySharedOverviewSections,
  mergeSharedOrganizations,
  mergeSharedPinnedTabs,
  mergeSharedBrowserProfiles,
  mergeSharedOverviewSections,
  mergeSharedSettings,
  sharedOrganizationsSchema,
  sharedPinnedTabsSchema,
  sharedBrowserProfilesSchema,
  sharedOverviewSectionsSchema,
  sharedSettingsSchema,
} from '@dovo/protocol'
import { nerdFontFamily, terminalFontSizeSchema } from '@dovo/studio-core/fonts'
import { studioThemeIds } from '@dovo/studio-core/themes'
import { defaultStudioSkinAudio, defaultStudioSkinAudioVolume } from '@dovo/studio-core/skin-audio'
import {
  customStudioSkinsSchema,
  defaultStudioSkin,
  defaultStudioSkinEffects,
  studioSkinEffects,
  studioSkinPreferenceSchema,
} from '@dovo/studio-core/skins'
import { codeThemeSchema, importedCodeThemesSchema } from '@dovo/studio-core/code-themes'
import { useMemo, useSyncExternalStore } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { Schema } from 'effect'
import {
  defaultDictationModelId,
  defaultTinyAsrLanguages,
  dictationModelIdSchema,
  tinyAsrLanguagesSchema,
  modelPreferencesSchema,
  agentPresetSchema,
  mobilePushModeSchema,
  mutableArray,
  decodeResult,
  mutableStruct,
  browserTabCleanupSettingsFields,
  browserProfilesSchema,
  customBrowserSearchBangsSchema,
} from '@dovo/protocol'

/** Local preferences for this phone. Never synced to computers. */
export const mobilePreferencesSchema = mutableStruct({
  savedFilterViews: savedFilterViewsSchema,
  turnAnnouncements: turnAnnouncementsSchema,
  interfaceLanguage: interfaceLanguageSchema,
  ...serviceUrlsSchema.fields,
  motion: Schema.Literals(['system', 'reduce']),
  theme: Schema.Literals(['system', 'light', 'dark']),
  uiFontFamily: Schema.Literals(['', 'rounded', 'serif', 'mono']),
  uiTextSize: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isBetween({ minimum: 13, maximum: 20 })),
  ),
  terminalFontFamily: Schema.Literals(['', nerdFontFamily]),
  terminalFontSize: terminalFontSizeSchema,
  terminalCustomFontSize: Schema.Boolean,
  themePalette: Schema.Literals([...studioThemeIds]),
  skin: studioSkinPreferenceSchema,
  skinEffects: Schema.Literals([...studioSkinEffects]),
  skinAudio: Schema.Boolean,
  skinAudioVolume: Schema.Number.pipe(
    Schema.check(Schema.isFinite()),
    Schema.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  ),
  customSkins: customStudioSkinsSchema,
  colorVision: Schema.Literals(['default', 'blue-orange']),
  highContrast: Schema.Boolean,
  codeTheme: codeThemeSchema,
  importedCodeThemes: importedCodeThemesSchema,
  sharedScopedSettings: sharedSettingsSchema,
  sharedOrganizations: sharedOrganizationsSchema,
  sharedPinnedTabs: sharedPinnedTabsSchema,
  autoSyncPinnedTabs: Schema.Boolean,
  sharedBrowserProfiles: sharedBrowserProfilesSchema,
  autoSyncBrowserProfiles: Schema.Boolean,
  sharedOverviewSections: sharedOverviewSectionsSchema,
  globalModelPreferencesUpdatedAt: Schema.Number,
  globalModelPreferences: Schema.NullOr(modelPreferencesSchema),
  globalAgentPresets: mutableArray(agentPresetSchema),
  retiredGlobalAgentPresets: mutableArray(Schema.String),
  threadDensity: Schema.Literals(['minimal', 'compact', 'comfortable']),
  taskSort: Schema.Literals(['priority', 'activity', 'newest', 'oldest', 'title', 'project']),
  botLayout: botLayoutSchema,
  botsInThreads: Schema.Boolean,
  mcpRegistrySource: mcpRegistrySourceSchema,
  botsOverviewEnabled: Schema.Boolean,
  taskGrouping: Schema.Literals(['none', 'status', 'project']),
  hideFinishedSubagents: Schema.Boolean,
  workingSection: Schema.Boolean,
  collapsedThreadSections: mutableArray(Schema.String),
  collapsedThreadGroups: mutableArray(Schema.String),
  threadSectionOrder: threadSectionOrderSchema,
  threadOverviewSections: threadOverviewSectionsSchema,
  browserOverviewSections: browserOverviewSectionsSchema,
  pullOverviewSections: pullOverviewSectionsSchema,
  pinnedPullUrls: mutableArray(Schema.String),
  collapsedPullSections: mutableArray(Schema.String),
  unifiedWorkspaceSections: unifiedWorkspaceSectionsSchema,
  pushNotifyMode: mobilePushModeSchema,
  dictationModelId: dictationModelIdSchema,
  openThreadsAtLastMessage: Schema.Boolean,
  disableImageAttachmentResizing: Schema.Boolean,
  rawAudioAttachments: Schema.Boolean,
  workspaceRowLayouts: workspaceRowLayoutsSchema,
  taskSnoozeMinutes: taskSnoozeMinutesSchema,
  taskSnoozeSchedule: taskSnoozeScheduleSchema,
  threadInfoOrder: mutableArray(Schema.String),
  threadInfoSections: Schema.Record(Schema.String, Schema.Boolean),
  confirmArchive: Schema.Boolean,
  confirmStop: Schema.Boolean,
  launchTab: Schema.Literals(['tasks', 'inbox', 'issues', 'pulls', 'jobs']),
  syncAppearanceAcrossDevices: Schema.Boolean,
  biometricAppLock: Schema.Boolean,
  biometricLockGraceSeconds: Schema.Literals([0, 30, 60, 300]),
  notificationQuietHours: mutableStruct({
    enabled: Schema.Boolean,
    startHour: Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 0, maximum: 23 })),
    ),
    endHour: Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 0, maximum: 23 })),
    ),
  }),
  mutedProjectIds: mutableArray(Schema.String),
  hapticsEnabled: Schema.Boolean,
  timeFormat: Schema.Literals(['auto', '12h', '24h']),
  collapseChangedFiles: Schema.Boolean,
  showToolDetails: Schema.Boolean,
  showContextUsage: Schema.Boolean,
  minimalComposer: Schema.Boolean,
  showPlanButton: Schema.Boolean,
  toolActivity: Schema.Literals(['collapsed', 'expanded']),
  mergeMethod: Schema.Literals(['auto', 'merge', 'squash', 'rebase']),
  pullDraft: Schema.Boolean,
  pullProjectVisibility: pullProjectVisibilitySchema,
  keepScreenOn: Schema.Boolean,
  inAppNotifications: Schema.Boolean,
  browserWorkspaceEnabled: Schema.Boolean,
  terminalWorkspaceEnabled: Schema.Boolean,
  unifiedWorkspaceEnabled: Schema.Boolean,
  browserTabGroupsEnabled: Schema.Boolean,
  browserNestedTabsEnabled: Schema.Boolean,
  collapsedBrowserTabGroupNames: mutableArray(Schema.String),
  collapsedBrowserTabIds: mutableArray(Schema.String),
  browserProfiles: browserProfilesSchema,
  browserSearchBangs: customBrowserSearchBangsSchema,
  ...browserTabCleanupSettingsFields,
  computerRefresh: Schema.Literals(['normal', 'reduced', 'manual']),
  widgetUpdates: Schema.Boolean,
  carMode: Schema.Boolean,
  handsFreeBackgroundCall: Schema.Boolean,
  readRepliesAloud: Schema.Boolean,
  runtimeDictationIds: Schema.Array(Schema.String),
  defaultDictationRuntimeId: Schema.NullOr(Schema.String),
  dictationLanguage: Schema.String,
  tinyAsrLanguages: tinyAsrLanguagesSchema,
  phoneSpeechEngine: Schema.Literals(['tinyasr', 'system']),
  retainInterruptedDictation: Schema.Boolean,
  composerEnterToSend: Schema.Boolean,
  botVoicePause: botVoicePauseSchema,
  speechLanguage: Schema.String,
  speechVoice: Schema.String,
  speechRate: Schema.Literals([1, 1.25, 1.5, 1.75, 2]),
  hiddenNavSections: mutableArray(Schema.String),
  navSectionOrder: mutableArray(Schema.String),
  inboxReadKeys: mutableArray(Schema.String),
  inboxDismissedKeys: mutableArray(Schema.String),
  recentThreadSearches: mutableArray(Schema.String),
  modelMentionStickyReasoning: Schema.Record(Schema.String, Schema.String),
  prCommentSortOrder: Schema.Literals(['oldest', 'newest']),
  accentColors: Schema.Record(Schema.String, Schema.String),
  threadSwipePrimary: Schema.Literals(['settle', 'snooze', 'pin', 'read', 'archive', 'none']),
  threadSwipeSecondary: Schema.Literals(['settle', 'snooze', 'pin', 'read', 'archive', 'none']),
})
export type ThreadSwipeAction = MobilePreferences['threadSwipePrimary']
export type MobilePreferences = Schema.Schema.Type<typeof mobilePreferencesSchema>
export const defaultMobilePreferences: MobilePreferences = {
  savedFilterViews: [],
  hiddenNavSections: [],
  navSectionOrder: [],
  inboxReadKeys: [],
  inboxDismissedKeys: [],
  recentThreadSearches: [],
  modelMentionStickyReasoning: {},
  prCommentSortOrder: 'oldest',
  accentColors: {},
  threadSwipePrimary: 'settle',
  threadSwipeSecondary: 'snooze',
  connectOrigin: '',
  artifactsOrigin: '',
  motion: 'system',
  theme: 'dark',
  turnAnnouncements: 'off',
  interfaceLanguage: 'en-US',
  themePalette: 'dovo',
  skin: defaultStudioSkin,
  skinEffects: defaultStudioSkinEffects,
  skinAudio: defaultStudioSkinAudio,
  skinAudioVolume: defaultStudioSkinAudioVolume,
  customSkins: [],
  colorVision: 'default',
  highContrast: false,
  codeTheme: 'app',
  importedCodeThemes: [],
  terminalFontFamily: '',
  terminalFontSize: 12,
  terminalCustomFontSize: false,
  uiFontFamily: '',
  uiTextSize: 16,
  sharedScopedSettings: [],
  sharedOrganizations: emptySharedOrganizations(),
  sharedPinnedTabs: emptySharedPinnedTabs(),
  autoSyncPinnedTabs: true,
  sharedBrowserProfiles: emptySharedBrowserProfiles(),
  autoSyncBrowserProfiles: true,
  sharedOverviewSections: emptySharedOverviewSections(),
  globalModelPreferencesUpdatedAt: 0,
  globalModelPreferences: null,
  globalAgentPresets: [],
  retiredGlobalAgentPresets: [],
  threadDensity: 'compact',
  botLayout: 'horizontal',
  botsInThreads: true,
  mcpRegistrySource: 'official',
  botsOverviewEnabled: false,
  taskSort: 'priority',
  taskGrouping: 'none',
  hideFinishedSubagents: true,
  workingSection: true,
  collapsedThreadSections: ['snoozed', 'settled'],
  threadSectionOrder: [...defaultThreadSectionOrder],
  threadOverviewSections: cloneThreadOverviewSections(defaultThreadOverviewSections),
  browserOverviewSections: cloneBrowserOverviewSections(defaultBrowserOverviewSections),
  pullOverviewSections: clonePullOverviewSections(defaultPullOverviewSections),
  pinnedPullUrls: [],
  collapsedPullSections: [],
  unifiedWorkspaceSections: cloneUnifiedWorkspaceSections(defaultUnifiedWorkspaceSections),
  workspaceRowLayouts: {},
  taskSnoozeMinutes: [...defaultTaskSnoozeMinutes],
  taskSnoozeSchedule: {
    ...defaultTaskSnoozeSchedule,
    presets: [...defaultTaskSnoozeSchedule.presets],
  },
  threadInfoOrder: [],
  threadInfoSections: {},
  confirmArchive: false,
  confirmStop: false,
  launchTab: 'tasks',
  syncAppearanceAcrossDevices: false,
  biometricAppLock: false,
  biometricLockGraceSeconds: 0,
  notificationQuietHours: { enabled: false, startHour: 22, endHour: 8 },
  mutedProjectIds: [],
  hapticsEnabled: true,
  timeFormat: 'auto',
  collapseChangedFiles: true,
  showToolDetails: false,
  showContextUsage: true,
  minimalComposer: true,
  showPlanButton: false,
  toolActivity: 'collapsed',
  mergeMethod: 'auto',
  pullDraft: false,
  pullProjectVisibility: {},
  keepScreenOn: false,
  inAppNotifications: true,
  browserWorkspaceEnabled: true,
  terminalWorkspaceEnabled: true,
  unifiedWorkspaceEnabled: false,
  browserTabGroupsEnabled: true,
  browserNestedTabsEnabled: true,
  collapsedBrowserTabGroupNames: [],
  collapsedBrowserTabIds: [],
  browserProfiles: [
    { id: 'default', name: 'Default' },
    { id: 'device', name: 'Device' },
  ],
  browserSearchBangs: [],
  browserAutoSettleMinutes: 0,
  browserCloseSettledMinutes: 0,
  computerRefresh: 'reduced',
  widgetUpdates: true,
  carMode: false,
  handsFreeBackgroundCall: false,
  readRepliesAloud: true,
  runtimeDictationIds: [],
  defaultDictationRuntimeId: null,
  dictationModelId: defaultDictationModelId,
  dictationLanguage: '',
  tinyAsrLanguages: [...defaultTinyAsrLanguages],
  phoneSpeechEngine: 'tinyasr',
  retainInterruptedDictation: false,
  composerEnterToSend: false,
  botVoicePause: 1100,
  speechLanguage: '',
  speechVoice: '',
  speechRate: 1.25,
  collapsedThreadGroups: [],
  pushNotifyMode: 'all',
  openThreadsAtLastMessage: false,
  disableImageAttachmentResizing: false,
  rawAudioAttachments: false,
}
const key = 'dovo.mobile-preferences.v1'
let current = defaultMobilePreferences
// Retain fields written by a newer app without exposing unvalidated values to callers.
let unknownPreferences: Record<string, unknown> = {}
let loaded = false
let loading: Promise<void> | undefined
// Edits that arrive before the saved record is read. Applied on top of it so a
// fast toggle cannot be overwritten, or itself overwrite the rest of the record.
let edits: Partial<MobilePreferences> | undefined
// A section toggle before hydration changes only that section, not the unread saved list.
const sectionEdits = new Map<string, boolean>()
// Overlapping setItem calls are not ordered. A slow older save must not finish last.
let persistQueue = Promise.resolve()
let revision = 0
let storageStatus = { pending: false, error: null as string | null }
export const readMobilePreferenceStorage = () => storageStatus
const setStorageStatus = (pending: boolean, error: string | null) => {
  storageStatus = { pending, error }
  publish()
}
const listeners = new Set<() => void>()
const publish = () => listeners.forEach((listener) => listener())
const enqueuePersist = () => {
  if (!edits) return persistQueue
  setStorageStatus(true, storageStatus.error)
  persistQueue = persistQueue.then(async () => {
    if (!edits) return
    const savingRevision = revision
    try {
      await AsyncStorage.setItem(key, JSON.stringify({ ...unknownPreferences, ...current }))
      if (savingRevision === revision) {
        edits = undefined
        setStorageStatus(false, null)
      }
    } catch {
      setStorageStatus(
        true,
        'Could not save preferences on this phone. Changes are only available until the app closes.',
      )
    }
  })
  return persistQueue
}
export async function retryMobilePreferences(): Promise<void> {
  await loadMobilePreferences()
  if (!loaded) throw new Error(storageStatus.error ?? 'Could not load saved preferences')
  await enqueuePersist()
  if (storageStatus.error) throw new Error(storageStatus.error)
}
function restoredPreferences(raw: string | null): MobilePreferences {
  const saved: unknown = raw ? JSON.parse(raw) : {}
  const record = saved && typeof saved === 'object' ? (saved as Record<string, unknown>) : {}
  unknownPreferences = Object.fromEntries(
    Object.entries(record).filter(([field]) => !Object.hasOwn(defaultMobilePreferences, field)),
  )
  // Field by field: one outdated value never resets the rest.
  const merged: Record<string, unknown> = { ...defaultMobilePreferences }
  for (const field of Object.keys(defaultMobilePreferences))
    if (
      field in record &&
      decodeResult(mobilePreferencesSchema, {
        ...defaultMobilePreferences,
        [field]: record[field],
      }).success
    )
      merged[field] = record[field]
  const hasSavedThreadOverviewSections =
    'threadOverviewSections' in record &&
    decodeResult(mobilePreferencesSchema, {
      ...defaultMobilePreferences,
      threadOverviewSections: record.threadOverviewSections,
    }).success
  if (!hasSavedThreadOverviewSections && 'threadSectionOrder' in record) {
    merged.threadOverviewSections = applyLegacyThreadSectionOrder(
      defaultThreadOverviewSections,
      merged.threadSectionOrder as ThreadSection[],
    )
  }
  const result = decodeResult(mobilePreferencesSchema, merged)
  return result.success ? result.data : defaultMobilePreferences
}

/** Failed reads preserve pending edits and can be retried without overwriting unread settings. */
export function loadMobilePreferences(): Promise<void> {
  if (loaded) return Promise.resolve()
  if (loading) return loading
  loading = AsyncStorage.getItem(key)
    .then((raw) => {
      const restored = restoredPreferences(raw)
      const changed = !!edits || sectionEdits.size > 0
      current = edits
        ? {
            ...restored,
            ...edits,
            sharedScopedSettings: mergeSharedSettings(
              restored.sharedScopedSettings,
              edits.sharedScopedSettings ?? [],
            ),
            sharedOrganizations: mergeSharedOrganizations(
              restored.sharedOrganizations,
              edits.sharedOrganizations ?? emptySharedOrganizations(),
            ),
            sharedPinnedTabs: mergeSharedPinnedTabs(
              restored.sharedPinnedTabs,
              edits.sharedPinnedTabs ?? emptySharedPinnedTabs(),
            ),
            sharedBrowserProfiles: mergeSharedBrowserProfiles(
              restored.sharedBrowserProfiles,
              edits.sharedBrowserProfiles ?? emptySharedBrowserProfiles(),
            ),
            sharedOverviewSections: mergeSharedOverviewSections(
              restored.sharedOverviewSections,
              edits.sharedOverviewSections ?? emptySharedOverviewSections(),
            ),
          }
        : restored
      if (sectionEdits.size) {
        const collapsed = new Set(current.collapsedThreadSections)
        for (const [section, value] of sectionEdits) {
          if (value) collapsed.add(section)
          else collapsed.delete(section)
        }
        current = { ...current, collapsedThreadSections: [...collapsed] }
        sectionEdits.clear()
      }
      loaded = true
      if (changed) edits = { ...edits, collapsedThreadSections: current.collapsedThreadSections }
      setStorageStatus(!!edits, null)
      if (edits) void enqueuePersist()
    })
    .catch(() => {
      setStorageStatus(
        !!edits,
        'Could not load preferences on this phone. Saved settings have been preserved; retry to load them and save any changes.',
      )
    })
    .finally(() => {
      loading = undefined
      publish()
    })
  return loading
}

/** Resolves after the initial read attempt; defaults remain usable if storage is unavailable. */
export const preferencesReady = loadMobilePreferences()

export const readMobilePreferences = () => current
export function updateMobilePreferences(changes: Partial<MobilePreferences>) {
  if (changes.collapsedThreadSections !== undefined) sectionEdits.clear()
  const synced: Partial<MobilePreferences> = { ...changes }
  if (synced.threadOverviewSections && !synced.threadSectionOrder) {
    synced.threadSectionOrder = deriveLegacyThreadSectionOrder(synced.threadOverviewSections)
  } else if (synced.threadSectionOrder && !synced.threadOverviewSections) {
    synced.threadOverviewSections = applyLegacyThreadSectionOrder(
      current.threadOverviewSections,
      synced.threadSectionOrder,
    )
  }
  updatePreferences(synced)
}
function updatePreferences(changes: Partial<MobilePreferences>) {
  revision++
  edits = { ...edits, ...changes }
  current = { ...current, ...changes }
  publish()
  if (loaded) void enqueuePersist()
  else void loadMobilePreferences()
}

/** Apply an explicit section choice to the latest state, including delayed cold-start reads. */
export function setMobileThreadSectionCollapsed(section: string, value: boolean) {
  const collapsed = new Set(current.collapsedThreadSections)
  if (value) collapsed.add(section)
  else collapsed.delete(section)
  if (!loaded) {
    sectionEdits.set(section, value)
    // Keep full-list replacements separate from per-section edits during hydration.
    current = { ...current, collapsedThreadSections: [...collapsed] }
    publish()
    void loadMobilePreferences()
  } else updatePreferences({ collapsedThreadSections: [...collapsed] })
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export function useMobilePreferenceStorage() {
  return useSyncExternalStore(subscribe, readMobilePreferenceStorage)
}
/** Settings → General → Car mode: larger text and a calmer, glanceable app. */
export const carZoom = 1.3
export function useCarMode() {
  return useSyncExternalStore(subscribe, () => current.carMode)
}
export function useThreadSwipePrimary(): ThreadSwipeAction {
  return useSyncExternalStore(subscribe, () => current.threadSwipePrimary)
}
export function useThreadSwipeSecondary(): ThreadSwipeAction {
  return useSyncExternalStore(subscribe, () => current.threadSwipeSecondary)
}
export function useMobilePreferences() {
  const preferences = useSyncExternalStore(subscribe, () => current)
  const ready = useSyncExternalStore(subscribe, () => loaded)
  return { ...preferences, ready }
}
export function useWorkspaceRowLayout(kind: WorkspaceRowKind) {
  const saved = useSyncExternalStore(subscribe, () => current.workspaceRowLayouts[kind])
  return useMemo(() => saved && normalizeWorkspaceRowLayout(kind, saved), [kind, saved])
}

/** Times in the chosen clock (Settings → General → Time format). */
export function formatTime(date: Date, options: Intl.DateTimeFormatOptions = {}) {
  const { timeFormat } = current
  return date.toLocaleTimeString([], {
    ...options,
    ...(timeFormat === 'auto' ? {} : { hour12: timeFormat === '12h' }),
  })
}

/** Check whether notifications are muted by Quiet Hours or a per-project mute rule (#73). */
export function isMobileNotificationMuted(
  prefs: Pick<MobilePreferences, 'notificationQuietHours' | 'mutedProjectIds'>,
  options?: { projectId?: string; now?: Date },
): boolean {
  if (options?.projectId && prefs.mutedProjectIds.includes(options.projectId)) return true
  const quiet = prefs.notificationQuietHours
  if (!quiet.enabled) return false
  const hour = (options?.now ?? new Date()).getHours()
  if (quiet.startHour === quiet.endHour) return true
  if (quiet.startHour < quiet.endHour) return hour >= quiet.startHour && hour < quiet.endHour
  return hour >= quiet.startHour || hour < quiet.endHour
}
