import { turnAnnouncementsSchema } from '@dovo/protocol'
import { savedFilterViewsSchema } from '@dovo/protocol'
import { shortcutOverridesSchema } from './shortcuts'
import { interfaceLanguageSchema } from '@dovo/protocol'
import { botLayoutSchema, mcpRegistrySourceSchema } from '@dovo/protocol'
import {
  pullProjectVisibilitySchema,
  defaultTaskSnoozeMinutes,
  taskSnoozeMinutesSchema,
  defaultTaskSnoozeSchedule,
  taskSnoozeScheduleSchema,
} from '@dovo/protocol'
import { accessibleThemeColors, statusColors } from './accessibility'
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
  botVoicePauseSchema,
  defaultDictationModelId,
  defaultTinyAsrLanguages,
  dictationLanguageSchema,
  dictationModelIdSchema,
  dictationProviderSchema,
  tinyAsrLanguagesSchema,
  sharedSettingsSchema,
  sharedOrganizationsSchema,
  emptySharedOrganizations,
  sharedPinnedTabsSchema,
  emptySharedPinnedTabs,
  sharedBrowserProfilesSchema,
  emptySharedBrowserProfiles,
  sharedOverviewSectionsSchema,
  emptySharedOverviewSections,
} from '@dovo/protocol'
import { useMemo, useSyncExternalStore } from 'react'
import { Schema } from 'effect'
import { compiledThemes, densityIds, materialSkinIds } from '@dovo/design'
import { fontFamilySchema, terminalFontSizeSchema } from './fonts'
import { studioThemeIds, studioThemes } from './themes'
import { defaultStudioSkinAudio, defaultStudioSkinAudioVolume } from './skin-audio-defaults'
import {
  customStudioSkinsSchema,
  defaultStudioSkin,
  defaultStudioSkinEffects,
  studioSkinEffects,
  studioSkinPreferenceSchema,
} from './skins'
import { codeThemeSchema, importedCodeThemesSchema, resolveCodeTheme } from './code-themes'
import {
  repositoryOpenTargetSchema,
  modelPreferencesSchema,
  agentPresetSchema,
  decodeResult,
  mutableStruct,
  mutableArray,
  browserProfilesSchema,
  customBrowserSearchBangsSchema,
  defaultBrowserProfiles,
  browserTabCleanupSettingsFields,
} from '@dovo/protocol'

/** Preferences for this app window only (like Codex and T3 Code "General" and "Appearance").
 * They never sync to computers; each device keeps its own. */
const schema = mutableStruct({
  savedFilterViews: savedFilterViewsSchema,
  shortcutOverrides: shortcutOverridesSchema,
  turnAnnouncements: turnAnnouncementsSchema,
  interfaceLanguage: interfaceLanguageSchema,
  preferredRepositoryOpenTarget: Schema.optional(repositoryOpenTargetSchema),
  ...serviceUrlsSchema.fields,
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
  projectGrouping: Schema.Boolean,
  projectPanelOpen: Schema.Boolean,
  workingSection: Schema.Boolean,
  threadDensity: Schema.Literals(['minimal', 'compact', 'comfortable']),
  collapsedThreadSections: mutableArray(Schema.String),
  threadSectionOrder: threadSectionOrderSchema,
  threadOverviewSections: threadOverviewSectionsSchema,
  browserOverviewSections: browserOverviewSectionsSchema,
  pullOverviewSections: pullOverviewSectionsSchema,
  pinnedPullUrls: mutableArray(Schema.String),
  collapsedPullSections: mutableArray(Schema.String),
  unifiedWorkspaceSections: unifiedWorkspaceSectionsSchema,
  workspaceRowLayouts: workspaceRowLayoutsSchema,
  taskSnoozeMinutes: taskSnoozeMinutesSchema,
  taskSnoozeSchedule: taskSnoozeScheduleSchema,
  threadInfoOrder: mutableArray(Schema.String),
  threadInfoSections: Schema.Record(Schema.String, Schema.Boolean),
  projectOrder: Schema.Literals(['name', 'activity', 'user-message']),
  inAppNotifications: Schema.Boolean,
  responseStreaming: Schema.Literals(['live', 'paragraphs']),
  showSkillsInSlashMenu: Schema.Boolean,
  markdownComposerPreview: Schema.Boolean,
  richTextComposer: Schema.Boolean,
  showMarkdownSourceToggle: Schema.Boolean,
  showContextUsage: Schema.Boolean,
  minimalComposer: Schema.Boolean,
  showPlanButton: Schema.Boolean,
  showSendOptions: Schema.Boolean,
  collapseComposerOnScroll: Schema.Boolean,
  hideWhitespaceChanges: Schema.Boolean,
  proactivePanels: Schema.Boolean,
  confirmUnpin: Schema.Boolean,
  confirmDelete: Schema.Boolean,
  addProjectStartsIn: Schema.String,
  providerUpdateChecks: Schema.Boolean,
  backgroundActivity: Schema.Literals(['balanced', 'reduced']),
  runtimeDictationIds: Schema.Array(Schema.String),
  defaultDictationRuntimeId: Schema.NullOr(Schema.String),
  dictationEnabled: Schema.Boolean,
  dictationProvider: dictationProviderSchema,
  dictationModelId: dictationModelIdSchema,
  dictationLanguage: dictationLanguageSchema,
  tinyAsrLanguages: tinyAsrLanguagesSchema,
  botVoicePause: botVoicePauseSchema,
  quitShortcut: Schema.Literals(['immediate', 'hold', 'disabled']),
  theme: Schema.Literals(['dark', 'light', 'system']),
  themePalette: Schema.Literals([...studioThemeIds]),
  materialSkin: Schema.Literals([...materialSkinIds]),
  density: Schema.Literals([...densityIds]),
  skin: studioSkinPreferenceSchema,
  skinEffects: Schema.Literals([...studioSkinEffects]),
  skinAudio: Schema.Boolean,
  skinAudioVolume: Schema.Number.pipe(
    Schema.check(Schema.isFinite()),
    Schema.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  ),
  customSkins: customStudioSkinsSchema,
  themeGlow: Schema.Number.pipe(
    Schema.check(Schema.isFinite()),
    Schema.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  ),
  themeGradients: Schema.Boolean,
  colorVision: Schema.Literals(['default', 'blue-orange']),
  highContrast: Schema.Boolean,
  syncAppearanceAcrossDevices: Schema.Boolean,
  codeTheme: codeThemeSchema,
  importedCodeThemes: importedCodeThemesSchema,
  applyCodeThemeToApp: Schema.Boolean,
  modelMentionStickyReasoning: Schema.Record(Schema.String, Schema.String),
  foldSupersededBackgroundUpdates: Schema.Boolean,
  prCommentSortOrder: Schema.Literals(['oldest', 'newest']),
  closeToTray: Schema.Boolean,
  notifySkipFinishedTurns: Schema.Boolean,
  readAloudVoice: Schema.String,
  appFontFamily: fontFamilySchema,
  codeFontFamily: fontFamilySchema,
  terminalFontFamily: fontFamilySchema,
  terminalFontSize: terminalFontSizeSchema,
  textSize: Schema.Literals(['small', 'default', 'large']),
  sendWith: Schema.Literals(['enter', 'mod-enter']),
  followUp: Schema.Literals(['queue', 'steer']),
  confirmArchive: Schema.Boolean,
  confirmStop: Schema.Boolean,
  notifyInput: Schema.Boolean,
  inputPreview: Schema.Boolean,
  taskLauncherShortcut: Schema.Literals([
    'CommandOrControl+Shift+Space',
    'CommandOrControl+Alt+N',
    '',
  ]),
  notifyDone: Schema.Boolean,
  notifyAutomations: Schema.Boolean,
  lastThreadId: Schema.NullOr(Schema.String),
  showIssues: Schema.Boolean,
  showJira: Schema.Boolean,
  browserWorkspaceEnabled: Schema.Boolean,
  unifiedWorkspaceEnabled: Schema.Boolean,
  /** Legacy mirror persisted alongside `unifiedWorkspaceEnabled` so older builds hide duplicate rail modes on rollback. */
  unifiedWorkspaceHideNormalModes: Schema.Boolean,
  ...browserTabCleanupSettingsFields,
  diffLayout: Schema.Literals(['unified', 'split']),
  diffOverflow: Schema.Literals(['wrap', 'scroll']),
  diffHighlight: Schema.Literals(['word', 'char', 'none']),
  diffLineNumbers: Schema.Boolean,
  collapseChangedFiles: Schema.Boolean,
  lastDiffScope: Schema.Literals(['working', 'branch', 'commits']),
  openThreadsAtLastMessage: Schema.Boolean,
  rawAudioAttachments: Schema.Boolean,
  disableImageAttachmentResizing: Schema.Boolean,
  timeFormat: Schema.Literals(['auto', '12h', '24h']),
  notifySound: Schema.Boolean,
  motion: Schema.Literals(['system', 'reduce']),
  taskSort: Schema.Literals(['priority', 'activity', 'newest', 'oldest', 'title', 'project']),
  botLayout: botLayoutSchema,
  botsInThreads: Schema.Boolean,
  mcpRegistrySource: mcpRegistrySourceSchema,
  botsOverviewEnabled: Schema.Boolean,
  taskGrouping: Schema.Literals(['none', 'status', 'project']),
  hideFinishedSubagents: Schema.Boolean,
  showToolDetails: Schema.Boolean,
  toolActivity: Schema.Literals(['collapsed', 'expanded', 'hidden']),
  browserSidebarWidth: Schema.Number.pipe(
    Schema.check(Schema.isFinite()),
    Schema.check(Schema.isBetween({ minimum: 180, maximum: 480 })),
  ),
  threadListWidth: Schema.Number.pipe(
    Schema.check(Schema.isFinite()),
    Schema.check(Schema.isBetween({ minimum: 180, maximum: 640 })),
  ),
  toolsSidebarWidth: Schema.Number.pipe(
    Schema.check(Schema.isFinite()),
    Schema.check(Schema.isBetween({ minimum: 180, maximum: 960 })),
  ),
  viewerSidebarWidth: Schema.Number.pipe(
    Schema.check(Schema.isFinite()),
    Schema.check(Schema.isBetween({ minimum: 180, maximum: 960 })),
  ),
  diffFilesSidebarWidth: Schema.Number.pipe(
    Schema.check(Schema.isFinite()),
    Schema.check(Schema.isBetween({ minimum: 180, maximum: 640 })),
  ),
  projectFilesSidebarWidth: Schema.Number.pipe(
    Schema.check(Schema.isFinite()),
    Schema.check(Schema.isBetween({ minimum: 180, maximum: 640 })),
  ),
  chatWidth: Schema.Literals(['standard', 'wide', 'full']),
  mergeMethod: Schema.Literals(['auto', 'merge', 'squash', 'rebase']),
  pullDraft: Schema.Boolean,
  pullProjectVisibility: pullProjectVisibilitySchema,
  browserProfiles: browserProfilesSchema,
  browserSearchBangs: customBrowserSearchBangsSchema,
  // Legacy initial-tab default; new profile selections belong to individual tabs.
  browserProfileByThread: Schema.Record(Schema.String, Schema.String),
  browserAgentAccess: Schema.Record(Schema.String, Schema.Boolean),
  browserLinkOpening: Schema.Literals(['preview', 'tab']),
  browserSortByActivity: Schema.Boolean,
  browserTabGroupsEnabled: Schema.Boolean,
  browserNestedTabsEnabled: Schema.Boolean,
  collapsedBrowserTabGroupNames: mutableArray(Schema.String),
  collapsedBrowserTabIds: mutableArray(Schema.String),
  browserViewport: Schema.Literals(['fill', 'phone', 'tablet', 'desktop']),
  hiddenNavSections: mutableArray(Schema.String),
  navSectionOrder: mutableArray(Schema.String),
  navigationLabels: Schema.Boolean,
  recentThreadSearches: mutableArray(Schema.String),
  notificationQuietHours: mutableStruct({
    enabled: Schema.Boolean,
    startHour: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 23 })),
    endHour: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 23 })),
  }),
  mutedProjectIds: mutableArray(Schema.String),
  terminalCopyOnSelect: Schema.Boolean,
  terminalNotifyLongCommandSeconds: Schema.Int.check(
    Schema.isBetween({ minimum: 0, maximum: 3600 }),
  ),
  prePushVerifyEnabled: Schema.Boolean,
  prePushVerifyCommands: Schema.Record(Schema.String, Schema.String),
  codeBlockWrapDefault: Schema.Boolean,
  codeBlockLineNumbersDefault: Schema.Boolean,
  codeBlockAutoCollapseLines: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 500 })),
  inboxGroupBy: Schema.Literals(['priority', 'computer', 'project']),
  commandPalettePinnedIds: mutableArray(Schema.String),
  browserMutedOrigins: mutableArray(Schema.String),
})
export type AppPreferences = Schema.Schema.Type<typeof schema>
export type NotificationQuietHours = AppPreferences['notificationQuietHours']
export const defaultAppPreferences: AppPreferences = {
  savedFilterViews: [],
  hiddenNavSections: [],
  navSectionOrder: [],
  navigationLabels: false,
  recentThreadSearches: [],
  shortcutOverrides: {},
  connectOrigin: '',
  artifactsOrigin: '',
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
  projectGrouping: true,
  projectPanelOpen: false,
  workingSection: true,
  threadDensity: 'compact',
  collapsedThreadSections: ['waiting', 'snoozed', 'settled'],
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
  projectOrder: 'name',
  inAppNotifications: true,
  responseStreaming: 'live',
  showSkillsInSlashMenu: true,
  markdownComposerPreview: false,
  richTextComposer: true,
  showMarkdownSourceToggle: false,
  showContextUsage: true,
  minimalComposer: true,
  showPlanButton: false,
  showSendOptions: false,
  collapseComposerOnScroll: false,
  hideWhitespaceChanges: false,
  proactivePanels: false,
  confirmUnpin: false,
  confirmDelete: true,
  addProjectStartsIn: '',
  providerUpdateChecks: true,
  backgroundActivity: 'balanced',
  runtimeDictationIds: [],
  defaultDictationRuntimeId: null,
  dictationEnabled: false,
  dictationProvider: 'nemotron',
  dictationModelId: defaultDictationModelId,
  dictationLanguage: 'auto',
  tinyAsrLanguages: [...defaultTinyAsrLanguages],
  botVoicePause: 1100,
  quitShortcut: 'immediate',
  theme: 'dark',
  turnAnnouncements: 'off',
  interfaceLanguage: 'en-US',
  themePalette: 'dovo',
  materialSkin: 'solid',
  density: 'comfortable',
  skin: defaultStudioSkin,
  skinEffects: defaultStudioSkinEffects,
  skinAudio: defaultStudioSkinAudio,
  skinAudioVolume: defaultStudioSkinAudioVolume,
  customSkins: [],
  themeGlow: 0,
  themeGradients: false,
  colorVision: 'default',
  highContrast: false,
  syncAppearanceAcrossDevices: false,
  codeTheme: 'app',
  importedCodeThemes: [],
  applyCodeThemeToApp: false,
  modelMentionStickyReasoning: {},
  foldSupersededBackgroundUpdates: true,
  prCommentSortOrder: 'oldest',
  closeToTray: false,
  notifySkipFinishedTurns: false,
  readAloudVoice: 'default',
  appFontFamily: '',
  codeFontFamily: '',
  terminalFontFamily: '',
  terminalFontSize: 12,
  textSize: 'default',
  sendWith: 'enter',
  followUp: 'queue',
  confirmArchive: false,
  confirmStop: false,
  notifyInput: false,
  inputPreview: false,
  taskLauncherShortcut: 'CommandOrControl+Shift+Space',
  notifyDone: false,
  notifyAutomations: false,
  lastThreadId: null,
  showIssues: true,
  showJira: true,
  browserWorkspaceEnabled: true,
  unifiedWorkspaceEnabled: false,
  unifiedWorkspaceHideNormalModes: false,
  browserAutoSettleMinutes: 0,
  browserCloseSettledMinutes: 0,
  diffLayout: 'unified',
  diffOverflow: 'wrap',
  diffHighlight: 'word',
  diffLineNumbers: true,
  collapseChangedFiles: true,
  lastDiffScope: 'working',
  openThreadsAtLastMessage: false,
  rawAudioAttachments: false,
  disableImageAttachmentResizing: false,
  timeFormat: 'auto',
  notifySound: true,
  motion: 'system',
  botLayout: 'horizontal',
  botsInThreads: true,
  mcpRegistrySource: 'official',
  botsOverviewEnabled: false,
  taskSort: 'priority',
  taskGrouping: 'status',
  hideFinishedSubagents: true,
  showToolDetails: false,
  toolActivity: 'collapsed',
  browserSidebarWidth: 288,
  threadListWidth: 288,
  toolsSidebarWidth: 510,
  viewerSidebarWidth: 560,
  diffFilesSidebarWidth: 256,
  projectFilesSidebarWidth: 256,
  chatWidth: 'standard',
  mergeMethod: 'auto',
  pullDraft: false,
  pullProjectVisibility: {},
  browserProfiles: defaultBrowserProfiles(),
  browserSearchBangs: [],
  browserProfileByThread: {},
  browserAgentAccess: {},
  browserLinkOpening: 'preview',
  browserSortByActivity: true,
  browserTabGroupsEnabled: true,
  browserNestedTabsEnabled: true,
  collapsedBrowserTabGroupNames: [],
  collapsedBrowserTabIds: [],
  browserViewport: 'fill',
  notificationQuietHours: { enabled: false, startHour: 22, endHour: 8 },
  mutedProjectIds: [],
  terminalCopyOnSelect: false,
  terminalNotifyLongCommandSeconds: 0,
  prePushVerifyEnabled: false,
  prePushVerifyCommands: {},
  codeBlockWrapDefault: false,
  codeBlockLineNumbersDefault: false,
  codeBlockAutoCollapseLines: 40,
  inboxGroupBy: 'priority',
  commandPalettePinnedIds: [],
  browserMutedOrigins: [],
}
const key = 'dovo.app-preferences.v1'
const desktopSettingsBridge = mutableStruct({
  dovo: mutableStruct({
    readAppSettings: Schema.Unknown.pipe(
      Schema.refine((value): value is () => unknown => typeof value === 'function'),
    ),
    subscribeAppSettings: Schema.optional(
      Schema.Unknown.pipe(
        Schema.refine(
          (value): value is (listener: () => void) => () => void => typeof value === 'function',
        ),
      ),
    ),
    writeAppSettings: Schema.Unknown.pipe(
      Schema.refine((value): value is (value: string) => void => typeof value === 'function'),
    ),
  }),
})
const listeners = new Set<() => void>()
let cached: AppPreferences | undefined
let lastRead: AppPreferences | undefined
// Preserve fields written by newer clients without exposing unvalidated values to callers.
let unknownPreferences: Record<string, unknown> = {}
let pending: Partial<AppPreferences> | undefined
let saveError: string | null = null
let readError: string | null = null
let stopExternalSubscription: (() => void) | undefined

const isFormerCollapsedDefault = (sections: unknown) =>
  Array.isArray(sections) && sections.join() === 'working,waiting,snoozed,settled'

export function readAppPreferences(): AppPreferences {
  if (cached) return cached
  let stored: unknown
  let migrateLegacy = false
  const bridge = decodeResult(desktopSettingsBridge, globalThis)
  try {
    stored = bridge.success
      ? bridge.data.dovo.readAppSettings()
      : JSON.parse(globalThis.localStorage?.getItem(key) ?? 'null')
    if (bridge.success && stored == null) {
      const legacy = globalThis.localStorage?.getItem(key)
      if (legacy) {
        stored = JSON.parse(legacy)
        migrateLegacy = true
      }
    }
    if (stored != null && (typeof stored !== 'object' || Array.isArray(stored)))
      throw new Error('Saved settings must contain an object.')
  } catch (cause) {
    readError = `Could not read saved settings: ${cause instanceof Error ? cause.message : String(cause)}`
    cached = { ...(lastRead ?? defaultAppPreferences), ...pending }
    return cached
  }
  readError = null
  // Validate field by field: one bad or renamed value falls back alone instead of resetting
  // every preference, and fields added in later versions start at their defaults.
  let saved = stored && typeof stored === 'object' ? (stored as Record<string, unknown>) : {}
  unknownPreferences = Object.fromEntries(
    Object.entries(saved).filter(([field]) => !Object.hasOwn(schema.fields, field)),
  )
  const merged: Record<string, unknown> = { ...defaultAppPreferences }
  if (saved.themeEffects === false) {
    merged.themeGlow = 0
    merged.themeGradients = false
  }
  // Every save stores every field, so an old default in settings from before threadListWidth was
  // never a choice. Later settings keep the same values.
  if (!('threadListWidth' in saved)) {
    const { threadSidebarWidth, collapsedThreadSections, ...rest } = saved
    saved = {
      ...rest,
      ...(threadSidebarWidth !== 188 && { threadListWidth: threadSidebarWidth }),
      ...(!isFormerCollapsedDefault(collapsedThreadSections) && { collapsedThreadSections }),
    }
  }
  for (const field of Object.keys(schema.fields)) {
    if (!(field in saved)) continue
    const candidate = { ...defaultAppPreferences, [field]: saved[field] }
    if (decodeResult(schema, candidate).success) merged[field] = saved[field]
  }
  const hasSavedThreadOverviewSections =
    'threadOverviewSections' in saved &&
    decodeResult(schema, {
      ...defaultAppPreferences,
      threadOverviewSections: saved.threadOverviewSections,
    }).success
  if (!hasSavedThreadOverviewSections && 'threadSectionOrder' in saved) {
    merged.threadOverviewSections = applyLegacyThreadSectionOrder(
      defaultThreadOverviewSections,
      merged.threadSectionOrder as ThreadSection[],
    )
  }
  const result = decodeResult(schema, merged)
  lastRead = result.success ? result.data : defaultAppPreferences
  cached = { ...lastRead, ...pending }
  if (migrateLegacy && bridge.success) {
    try {
      bridge.data.dovo.writeAppSettings(JSON.stringify({ ...unknownPreferences, ...cached }))
      globalThis.localStorage?.removeItem(key)
    } catch {
      // Keep the old value available for the next launch.
    }
  }
  return cached
}
export function updateAppPreferences(
  update: Partial<AppPreferences> | ((current: AppPreferences) => Partial<AppPreferences>),
) {
  const bridge = decodeResult(desktopSettingsBridge, globalThis)
  // Read the latest stored document before replacing it, including writes from other windows.
  cached = undefined
  const current = readAppPreferences()
  const rawChanges = typeof update === 'function' ? update(current) : update
  const changes: Partial<AppPreferences> = { ...rawChanges }
  if (changes.threadOverviewSections && !changes.threadSectionOrder) {
    changes.threadSectionOrder = deriveLegacyThreadSectionOrder(changes.threadOverviewSections)
  } else if (changes.threadSectionOrder && !changes.threadOverviewSections) {
    changes.threadOverviewSections = applyLegacyThreadSectionOrder(
      current.threadOverviewSections,
      changes.threadSectionOrder,
    )
  }
  if (
    !pending &&
    readError === null &&
    saveError === null &&
    Object.entries(changes).every(([field, value]) =>
      Object.is(current[field as keyof AppPreferences], value),
    )
  )
    return true
  pending = { ...pending, ...changes }
  cached = { ...current, ...changes }
  if (readError !== null) {
    for (const listener of listeners) listener()
    return false
  }
  try {
    const serialized = JSON.stringify({ ...unknownPreferences, ...cached })
    if (bridge.success) bridge.data.dovo.writeAppSettings(serialized)
    else {
      if (!globalThis.localStorage) throw new Error('Local storage is unavailable')
      globalThis.localStorage.setItem(key, serialized)
    }
    pending = undefined
    lastRead = cached
    saveError = null
  } catch (cause) {
    saveError = cause instanceof Error ? cause.message : String(cause)
  }
  for (const listener of listeners) listener()
  return saveError === null
}
export const retryAppPreferences = () => updateAppPreferences({})
export function useAppPreferenceSaveError() {
  return useSyncExternalStore(
    subscribe,
    () => {
      readAppPreferences()
      return readError ?? saveError
    },
    () => null,
  )
}
function subscribe(listener: () => void) {
  listeners.add(listener)
  // One external subscription per renderer: invalidating once lets every consumer share
  // the same snapshot instead of repeating synchronous IPC and decoding for each hook.
  if (listeners.size === 1) {
    const changed = () => {
      cached = undefined
      for (const notify of listeners) notify()
    }
    const storage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) changed()
    }
    globalThis.addEventListener?.('storage', storage)
    const bridge = decodeResult(desktopSettingsBridge, globalThis)
    const stopNative = bridge.success ? bridge.data.dovo.subscribeAppSettings?.(changed) : undefined
    stopExternalSubscription = () => {
      stopNative?.()
      globalThis.removeEventListener?.('storage', storage)
    }
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      stopExternalSubscription?.()
      stopExternalSubscription = undefined
    }
  }
}
const themeKeys = ['theme'] as const
const studioThemeKeys = ['themePalette', 'highContrast'] as const
const diffOptionKeys = [
  'diffOverflow',
  'diffHighlight',
  'diffLineNumbers',
  'diffLayout',
  'themePalette',
  'codeTheme',
  'importedCodeThemes',
  'colorVision',
  'highContrast',
] as const

const keySnapshots = new WeakMap<readonly (keyof AppPreferences)[], () => AppPreferences>()

function snapshotForKeys(keys: readonly (keyof AppPreferences)[]): () => AppPreferences {
  let get = keySnapshots.get(keys)
  if (!get) {
    let prev: AppPreferences | null = null
    get = () => {
      const next = readAppPreferences()
      if (prev && keys.every((key) => Object.is(prev![key], next[key]))) return prev
      prev = next
      return next
    }
    keySnapshots.set(keys, get)
  }
  return get
}

export function useAppPreferences(keys?: readonly (keyof AppPreferences)[]): AppPreferences {
  const getSnapshot = keys ? snapshotForKeys(keys) : readAppPreferences
  return useSyncExternalStore(subscribe, getSnapshot, () => defaultAppPreferences)
}
export function useWorkspaceRowLayout(kind: WorkspaceRowKind) {
  const saved = useSyncExternalStore(
    subscribe,
    () => readAppPreferences().workspaceRowLayouts[kind],
    () => undefined,
  )
  return useMemo(() => saved && normalizeWorkspaceRowLayout(kind, saved), [kind, saved])
}

/** The theme actually shown: "system" resolved against the OS, updating live. */
export function useResolvedTheme(): 'dark' | 'light' {
  const { theme } = useAppPreferences(themeKeys)
  const system = useSyncExternalStore(
    (listener) => {
      const media = globalThis.matchMedia?.('(prefers-color-scheme: light)')
      media?.addEventListener('change', listener)
      return () => media?.removeEventListener('change', listener)
    },
    () => (globalThis.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark'),
    () => 'dark' as const,
  )
  return theme === 'system' ? system : theme
}

export function useStudioTheme() {
  const { themePalette, highContrast } = useAppPreferences(studioThemeKeys)
  const mode = useResolvedTheme()
  return useMemo(
    () => accessibleThemeColors(studioThemes[themePalette][mode], mode, highContrast),
    [themePalette, mode, highContrast],
  )
}

/** Settings → Diffs, as options for the Pierre diff renderer. */
export function useDiffOptions() {
  const {
    diffOverflow,
    diffHighlight,
    diffLineNumbers,
    diffLayout,
    themePalette,
    codeTheme,
    importedCodeThemes,
    colorVision,
    highContrast,
  } = useAppPreferences(diffOptionKeys)
  const theme = useResolvedTheme()
  const code = resolveCodeTheme(codeTheme, importedCodeThemes, themePalette, theme)
  // Stable identity: diff views memoize on these options and re-render when they change.
  return useMemo(
    () =>
      ({
        defaultSplit: diffLayout === 'split',
        options: {
          preferredHighlighter: 'highlights',
          theme: code.name,
          themeType: code.type,
          overflow: diffOverflow,
          lineDiffType: diffHighlight,
          tokenizeMaxLineLength: 2000,
          maxLineDiffLength: 1000,
          disableLineNumbers: !diffLineNumbers,
          diffIndicators: 'classic',
          // Code themes can have a different light/dark mode from the app.
          unsafeCSS: [
            `:host { --diffs-addition-color-override: ${statusColors(code.type, colorVision, highContrast).success}; --diffs-deletion-color-override: ${statusColors(code.type, colorVision, highContrast).error}; }`,
            highContrast
              ? `:host { --diffs-fg-number-override: ${
                  (code.type === 'dark'
                    ? compiledThemes.dovo.highContrastDark
                    : compiledThemes.dovo.highContrastLight
                  ).hex['muted-foreground']
                }; }`
              : '',
          ].join('\n'),
        },
      }) as const,
    [diffOverflow, diffHighlight, diffLineNumbers, diffLayout, code, colorVision, highContrast],
  )
}

/** Dates and times in the user's chosen clock (Settings → General → Time format). */
export function formatDateTime(
  value: string | number | Date,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' },
) {
  const { timeFormat } = readAppPreferences()
  const date = value instanceof Date ? value : new Date(value)
  return date.toLocaleString(undefined, {
    ...options,
    ...(timeFormat === 'auto' ? {} : { hour12: timeFormat === '12h' }),
  })
}

/** Read at the time of a scroll action so live preference changes take effect immediately. */
export function reducedMotion() {
  return (
    readAppPreferences().motion === 'reduce' ||
    (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
  )
}

/** Checks whether notifications should be suppressed by quiet hours or per-project mute rules. */
export function isNotificationMuted(
  prefs: Pick<AppPreferences, 'notificationQuietHours' | 'mutedProjectIds'>,
  options?: { projectId?: string | null; now?: Date },
): boolean {
  if (options?.projectId && prefs.mutedProjectIds.includes(options.projectId)) return true
  const quiet = prefs.notificationQuietHours
  if (!quiet?.enabled) return false
  const hour = (options?.now ?? new Date()).getHours()
  if (quiet.startHour === quiet.endHour) return true
  if (quiet.startHour < quiet.endHour) {
    return hour >= quiet.startHour && hour < quiet.endHour
  }
  // Overnight wrap-around window (for example 22:00 to 08:00).
  return hour >= quiet.startHour || hour < quiet.endHour
}

/** Lists preference keys whose current values differ from `defaultAppPreferences`. */
export function modifiedPreferenceKeys(
  prefs: AppPreferences = readAppPreferences(),
): Array<keyof AppPreferences> {
  const modified: Array<keyof AppPreferences> = []
  for (const field of Object.keys(schema.fields) as Array<keyof AppPreferences>) {
    if (JSON.stringify(prefs[field]) !== JSON.stringify(defaultAppPreferences[field])) {
      modified.push(field)
    }
  }
  return modified
}

/** Resets a selected group of preference keys back to defaults and returns the previous snapshot for undo. */
export function resetPreferenceSection(
  keys: readonly (keyof AppPreferences)[],
): Partial<AppPreferences> {
  const current = readAppPreferences()
  const previous: Partial<AppPreferences> = {}
  const next: Partial<AppPreferences> = {}
  for (const field of keys) {
    previous[field] = current[field] as never
    next[field] = structuredClone(defaultAppPreferences[field]) as never
  }
  updateAppPreferences(next)
  return previous
}

/** Exports validated local app preferences as formatted JSON (device settings only, never tokens). */
export function exportAppPreferencesJson(prefs: AppPreferences = readAppPreferences()): string {
  return JSON.stringify(
    {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      preferences: prefs,
    },
    null,
    2,
  )
}

/** Validates and imports a JSON preferences export field-by-field without clobbering unknown keys. */
export function importAppPreferencesJson(raw: string): {
  ok: boolean
  appliedKeys: string[]
  ignoredKeys: string[]
  error?: string
} {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (cause) {
    return {
      ok: false,
      appliedKeys: [],
      ignoredKeys: [],
      error: cause instanceof Error ? cause.message : 'Invalid JSON file.',
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      appliedKeys: [],
      ignoredKeys: [],
      error: 'Settings JSON must be an object.',
    }
  }
  const envelope = parsed as Record<string, unknown>
  const source =
    envelope.preferences &&
    typeof envelope.preferences === 'object' &&
    !Array.isArray(envelope.preferences)
      ? (envelope.preferences as Record<string, unknown>)
      : envelope
  const appliedKeys: string[] = []
  const ignoredKeys: string[] = []
  const patch: Record<string, unknown> = {}
  for (const [field, value] of Object.entries(source)) {
    if (!Object.hasOwn(schema.fields, field)) {
      ignoredKeys.push(field)
      continue
    }
    const candidate = { ...defaultAppPreferences, [field]: value }
    if (decodeResult(schema, candidate).success) {
      patch[field] = value
      appliedKeys.push(field)
    } else {
      ignoredKeys.push(field)
    }
  }
  if (appliedKeys.length > 0) {
    updateAppPreferences(patch as Partial<AppPreferences>)
  }
  return { ok: true, appliedKeys, ignoredKeys }
}
