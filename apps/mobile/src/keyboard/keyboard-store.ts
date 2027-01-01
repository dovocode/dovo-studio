import { projectWatchDecisionDeckCatalog } from './copilot-bridge'
import {
  SCRATCH_PROJECT_ID,
  acpInstallationHarness,
  acpInstallationLabel,
  computeProjectUsageMap,
  defaultTaskHarness,
  harnessIconProvider,
  harnessShortName,
  isNamedModelId,
  isPeerAddress,
  modelCatalogChoices,
  modelDisplayName,
  modelPreferenceKey,
  modelReasoningLevels,
  notificationQuestion,
  prefersLocalNetwork,
  projectMachineGroups,
  projectOrganization,
  providerSchema,
  resolveDefaultDictationTarget,
  runtimeComputerName,
  sortProjectGroupsByUsage,
  type Agent,
  type DecisionDeckItem,
  type DictationRuntimeCandidate,
  type ModelCatalog,
  type NotificationQuestion,
  type RuntimeConnection,
  type RuntimeOverview,
  type RuntimeProfile,
  type RuntimeSnapshot,
  type Task,
  type TaskHarness,
  type TurnSettings,
} from '@dovo/protocol'

export const KEYBOARD_CLIPBOARD_MAX_ITEMS = 50
export const KEYBOARD_CLIPBOARD_MAX_CHARS = 8000
export const KEYBOARD_SNIPPET_MAX_ITEMS = 60
export const KEYBOARD_AUTO_PROJECT_ID = '__dovo_auto__'

export type KeyboardLanguage = 'en' | 'nl'
export type KeyboardKeyHeight = 'compact' | 'normal' | 'tall'
export type KeyboardHapticStrength = 'off' | 'light' | 'medium'
export type KeyboardGifProvider = 'klipy' | 'giphy' | 'tenor'

export type KeyboardClipboardSource = 'local' | 'synced'

export type KeyboardClipboardEntry = {
  readonly id: string
  readonly text: string
  readonly source: KeyboardClipboardSource
  readonly sourceLabel?: string
  readonly pinned: boolean
  readonly createdAt: string
  readonly updatedAt: string
}

export type KeyboardSnippetCategory = 'prompt' | 'code' | 'review' | 'reply' | 'general'

export type KeyboardSnippet = {
  readonly id: string
  readonly title: string
  readonly text: string
  readonly shortcut?: string
  readonly category?: KeyboardSnippetCategory
  readonly createdAt: string
  readonly updatedAt: string
}

export type KeyboardConfig = {
  readonly language: KeyboardLanguage
  readonly secondaryLanguage: KeyboardLanguage
  readonly keyHeight: KeyboardKeyHeight
  readonly showNumberRow: boolean
  readonly keyPreviewPopup: boolean
  readonly autoCorrection: boolean
  readonly autoCapitalization: boolean
  readonly doubleSpacePeriod: boolean
  readonly textReplacements: boolean
  readonly quickPasteBar: boolean
  readonly spacebarTrackpad: boolean
  readonly showToolbar: boolean
  readonly showSuggestions: boolean
  readonly clipboardCaptureEnabled: boolean
  readonly hapticFeedback: boolean
  readonly hapticStrength: KeyboardHapticStrength
  readonly dictationEnabled: boolean
  readonly quickAiEnabled: boolean
  readonly quickThreadEnabled: boolean
  readonly gifProvider?: KeyboardGifProvider
  readonly gifApiKey?: string
  readonly defaultMachineId?: string
  readonly defaultProjectId?: string
  readonly defaultModelId?: string
}

export type KeyboardProjectItem = {
  readonly id: string
  readonly name: string
  readonly branch?: string
  readonly kind: 'scratch' | 'auto' | 'project'
  readonly pinned: boolean
}

export type KeyboardReasoningOption = {
  readonly id: string
  readonly name: string
}

export type KeyboardModelItem = {
  readonly id: string
  readonly label: string
  readonly harnessName?: string
  readonly iconProvider?: string
  readonly favorite?: boolean
  readonly reasoningOptions?: readonly KeyboardReasoningOption[]
  readonly agentId: string
  readonly provider: string
  readonly model: string
  readonly reasoning: string
  readonly acpInstallationId?: string
  readonly args?: readonly string[]
  readonly instructions: string
  readonly endpoint: string
  readonly permission: string
  readonly approvalPolicy?: string
  readonly sandboxMode?: string
}

export type KeyboardThemeModeColors = {
  readonly background: string
  readonly surface: string
  readonly elevated: string
  readonly border: string
  readonly text: string
  readonly muted: string
  readonly accent: string
  readonly selection: string
  readonly onAccent: string
}

export type KeyboardThemePalette = {
  readonly dark: KeyboardThemeModeColors
  readonly light: KeyboardThemeModeColors
}

export type KeyboardQuickAiModel = {
  readonly id: string
  readonly name: string
}

export type KeyboardMachineItem = {
  readonly id: string
  readonly name: string
  readonly address: string
  /** Lets the keyboard check who answers before it sends the token to another address. */
  readonly runtimeId?: string
  readonly alternateAddresses?: readonly string[]
  readonly token: string
  readonly online: boolean
  readonly quickAiSupported: boolean
  readonly threadStartSupported: boolean
  readonly autoProjectSupported: boolean
  readonly decisionDeckSupported?: boolean
  readonly panicRelockPauseAllAgentsSupported?: boolean
  readonly runtimeDictationSupported?: boolean
  readonly dictationModelSelectionSupported?: boolean
  readonly tinyAsrSupported?: boolean
  readonly scratchRepositoryId: string
  readonly projects: readonly KeyboardProjectItem[]
  readonly models: readonly KeyboardModelItem[]
  readonly quickAiModels: readonly KeyboardQuickAiModel[]
  readonly defaultModelId?: string
}

export type KeyboardRecentThreadItem = {
  readonly id: string
  readonly runtimeId: string
  readonly title: string
  readonly projectName: string
  readonly machineName: string
  readonly status: string
  readonly queueCount: number
}

export type KeyboardAttentionItem = {
  readonly id: string
  readonly kind: 'approval' | 'question' | 'secureInput'
  readonly taskId: string
  readonly runtimeId: string
  readonly machineName: string
  readonly threadTitle: string
  readonly title: string
  readonly detail: string
  readonly fieldId?: string
  /** Missing when the computer accepts the answer only from the full form in the app. */
  readonly question?: NotificationQuestion
}

export type KeyboardDecisionDeckItem = {
  readonly id: string
  readonly kind: DecisionDeckItem['kind']
  readonly actionChoices: DecisionDeckItem['actionChoices']
  readonly runtimeId: string
  readonly machineName: string
  readonly taskId?: string
  readonly title: string
  readonly summary: string
  readonly urgency: DecisionDeckItem['urgency']
  readonly createdAt: string
}

export type KeyboardRuntimeCatalog = {
  readonly updatedAt: string
  readonly selectedMachineId?: string
  readonly dictationMode?: 'runtime' | 'phone'
  readonly dictationMachineId?: string
  readonly dictationModelId?: string
  readonly dictationLanguage?: string
  readonly theme?: KeyboardThemePalette
  readonly machines: readonly KeyboardMachineItem[]
  readonly recentThreads?: readonly KeyboardRecentThreadItem[]
  readonly pendingCount?: number
  readonly attentionItems?: readonly KeyboardAttentionItem[]
  readonly decisionDeckItems?: readonly KeyboardDecisionDeckItem[]
  readonly panicKillSwitchSupported?: boolean
}

export type KeyboardPendingDictation = {
  readonly id: string
  readonly text: string
  readonly createdAt: string
}

export const DEFAULT_KEYBOARD_CONFIG: KeyboardConfig = {
  language: 'en',
  secondaryLanguage: 'nl',
  keyHeight: 'normal',
  showNumberRow: false,
  keyPreviewPopup: true,
  autoCorrection: true,
  autoCapitalization: true,
  doubleSpacePeriod: true,
  textReplacements: true,
  quickPasteBar: true,
  spacebarTrackpad: true,
  showToolbar: true,
  showSuggestions: true,
  clipboardCaptureEnabled: true,
  hapticFeedback: true,
  hapticStrength: 'light',
  dictationEnabled: true,
  quickAiEnabled: true,
  quickThreadEnabled: true,
}

export const STARTER_SNIPPETS: readonly Omit<KeyboardSnippet, 'id' | 'createdAt' | 'updatedAt'>[] =
  [
    {
      title: 'Quick review prompt',
      text: 'Review the latest changes for regressions, edge cases, and missing tests.',
      shortcut: '/review',
    },
    {
      title: 'Summarize changes',
      text: 'Summarize what changed, what was verified, and any remaining risks.',
      shortcut: '/summary',
    },
    {
      title: 'Fix failing CI',
      text: 'Inspect the failing CI check, fix the root cause, and verify locally.',
      shortcut: '/ci',
    },
  ]

function normalizeText(value: string, maxChars: number): string {
  const trimmed = value.trim()
  if (!trimmed) return ''
  return trimmed.length > maxChars ? trimmed.slice(0, maxChars) : trimmed
}

export function parseKeyboardConfig(raw: string | null | undefined): KeyboardConfig {
  if (!raw) return DEFAULT_KEYBOARD_CONFIG
  try {
    const parsed = JSON.parse(raw) as Partial<KeyboardConfig> | null
    if (!parsed || typeof parsed !== 'object') return DEFAULT_KEYBOARD_CONFIG
    const language: KeyboardLanguage = parsed.language === 'nl' ? 'nl' : 'en'
    const secondaryLanguage: KeyboardLanguage =
      parsed.secondaryLanguage === 'en' || parsed.secondaryLanguage === 'nl'
        ? parsed.secondaryLanguage
        : language === 'en'
          ? 'nl'
          : 'en'
    const keyHeight: KeyboardKeyHeight =
      parsed.keyHeight === 'compact' || parsed.keyHeight === 'tall' ? parsed.keyHeight : 'normal'
    const hapticFeedback = parsed.hapticFeedback !== false
    const hapticStrength: KeyboardHapticStrength =
      parsed.hapticStrength === 'off' ||
      parsed.hapticStrength === 'light' ||
      parsed.hapticStrength === 'medium'
        ? parsed.hapticStrength
        : hapticFeedback
          ? 'light'
          : 'off'
    const gifProvider: KeyboardGifProvider =
      parsed.gifProvider === 'giphy' || parsed.gifProvider === 'tenor'
        ? parsed.gifProvider
        : 'klipy'
    const gifApiKey =
      typeof parsed.gifApiKey === 'string' && parsed.gifApiKey.trim()
        ? parsed.gifApiKey.trim().slice(0, 256)
        : undefined
    return {
      language,
      secondaryLanguage,
      keyHeight,
      showNumberRow: parsed.showNumberRow === true,
      keyPreviewPopup: parsed.keyPreviewPopup !== false,
      autoCorrection: parsed.autoCorrection !== false,
      autoCapitalization: parsed.autoCapitalization !== false,
      doubleSpacePeriod: parsed.doubleSpacePeriod !== false,
      textReplacements: parsed.textReplacements !== false,
      quickPasteBar: parsed.quickPasteBar !== false,
      spacebarTrackpad: parsed.spacebarTrackpad !== false,
      showToolbar: parsed.showToolbar !== false,
      showSuggestions: parsed.showSuggestions !== false,
      clipboardCaptureEnabled: parsed.clipboardCaptureEnabled !== false,
      hapticFeedback: hapticStrength !== 'off',
      hapticStrength,
      dictationEnabled: parsed.dictationEnabled !== false,
      quickAiEnabled: parsed.quickAiEnabled !== false,
      quickThreadEnabled: parsed.quickThreadEnabled !== false,
      gifProvider,
      ...(gifApiKey ? { gifApiKey } : {}),
      ...(typeof parsed.defaultMachineId === 'string' && parsed.defaultMachineId
        ? { defaultMachineId: parsed.defaultMachineId }
        : {}),
      ...(typeof parsed.defaultProjectId === 'string' && parsed.defaultProjectId
        ? { defaultProjectId: parsed.defaultProjectId }
        : {}),
      ...(typeof parsed.defaultModelId === 'string' && parsed.defaultModelId
        ? { defaultModelId: parsed.defaultModelId }
        : {}),
    }
  } catch {
    return DEFAULT_KEYBOARD_CONFIG
  }
}

export function parseClipboardHistory(
  raw: string | null | undefined,
): readonly KeyboardClipboardEntry[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    const items: KeyboardClipboardEntry[] = []
    for (const candidate of parsed) {
      if (!candidate || typeof candidate !== 'object') continue
      const row = candidate as Record<string, unknown>
      const id = typeof row.id === 'string' ? row.id.trim() : ''
      const text =
        typeof row.text === 'string' ? normalizeText(row.text, KEYBOARD_CLIPBOARD_MAX_CHARS) : ''
      if (!id || !text) continue
      items.push({
        id,
        text,
        source: row.source === 'synced' ? 'synced' : 'local',
        ...(typeof row.sourceLabel === 'string' && row.sourceLabel.trim()
          ? { sourceLabel: row.sourceLabel.trim() }
          : {}),
        pinned: Boolean(row.pinned),
        createdAt: typeof row.createdAt === 'string' ? row.createdAt : new Date(0).toISOString(),
        updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : new Date(0).toISOString(),
      })
    }
    return sortClipboardEntries(items).slice(0, KEYBOARD_CLIPBOARD_MAX_ITEMS)
  } catch {
    return []
  }
}

export function parseSnippets(raw: string | null | undefined): readonly KeyboardSnippet[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    const items: KeyboardSnippet[] = []
    for (const candidate of parsed) {
      if (!candidate || typeof candidate !== 'object') continue
      const row = candidate as Record<string, unknown>
      const id = typeof row.id === 'string' ? row.id.trim() : ''
      const title = typeof row.title === 'string' ? row.title.trim().slice(0, 80) : ''
      const text =
        typeof row.text === 'string' ? normalizeText(row.text, KEYBOARD_CLIPBOARD_MAX_CHARS) : ''
      if (!id || !title || !text) continue
      const category =
        row.category === 'prompt' ||
        row.category === 'code' ||
        row.category === 'review' ||
        row.category === 'reply' ||
        row.category === 'general'
          ? row.category
          : undefined
      items.push({
        id,
        title,
        text,
        ...(typeof row.shortcut === 'string' && row.shortcut.trim()
          ? { shortcut: row.shortcut.trim().slice(0, 32) }
          : {}),
        ...(category ? { category } : {}),
        createdAt: typeof row.createdAt === 'string' ? row.createdAt : new Date(0).toISOString(),
        updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : new Date(0).toISOString(),
      })
    }
    return items.slice(0, KEYBOARD_SNIPPET_MAX_ITEMS)
  } catch {
    return []
  }
}

function sortClipboardEntries(
  entries: readonly KeyboardClipboardEntry[],
): KeyboardClipboardEntry[] {
  return [...entries].sort((a, b) => {
    if (a.pinned !== b.pinned) return Number(b.pinned) - Number(a.pinned)
    return b.updatedAt.localeCompare(a.updatedAt)
  })
}

function trimClipboardEntries(
  entries: readonly KeyboardClipboardEntry[],
): KeyboardClipboardEntry[] {
  const sorted = sortClipboardEntries(entries)
  if (sorted.length <= KEYBOARD_CLIPBOARD_MAX_ITEMS) return sorted
  const pinned = sorted.filter((entry) => entry.pinned)
  const unpinned = sorted.filter((entry) => !entry.pinned)
  const remainingSlots = Math.max(0, KEYBOARD_CLIPBOARD_MAX_ITEMS - pinned.length)
  return [...pinned.slice(0, KEYBOARD_CLIPBOARD_MAX_ITEMS), ...unpinned.slice(0, remainingSlots)]
}

export function recordClipboardEntry(
  entries: readonly KeyboardClipboardEntry[],
  input: {
    readonly id: string
    readonly text: string
    readonly source: KeyboardClipboardSource
    readonly sourceLabel?: string
    readonly now?: string
  },
): KeyboardClipboardEntry[] {
  const text = normalizeText(input.text, KEYBOARD_CLIPBOARD_MAX_CHARS)
  if (!text) return [...entries]
  const now = input.now ?? new Date().toISOString()
  const existingIndex = entries.findIndex((entry) => entry.text === text)
  if (existingIndex >= 0) {
    const existing = entries[existingIndex]
    const updated: KeyboardClipboardEntry = {
      ...existing,
      source: input.source,
      ...(input.sourceLabel ? { sourceLabel: input.sourceLabel } : {}),
      updatedAt: now,
    }
    const next = [...entries.slice(0, existingIndex), updated, ...entries.slice(existingIndex + 1)]
    return trimClipboardEntries(next)
  }
  const created: KeyboardClipboardEntry = {
    id: input.id,
    text,
    source: input.source,
    ...(input.sourceLabel ? { sourceLabel: input.sourceLabel } : {}),
    pinned: false,
    createdAt: now,
    updatedAt: now,
  }
  return trimClipboardEntries([created, ...entries])
}

export function toggleClipboardPin(
  entries: readonly KeyboardClipboardEntry[],
  id: string,
  now = new Date().toISOString(),
): KeyboardClipboardEntry[] {
  return sortClipboardEntries(
    entries.map((entry) =>
      entry.id === id ? { ...entry, pinned: !entry.pinned, updatedAt: now } : entry,
    ),
  )
}

export function removeClipboardEntry(
  entries: readonly KeyboardClipboardEntry[],
  id: string,
): KeyboardClipboardEntry[] {
  return entries.filter((entry) => entry.id !== id)
}

export function clearUnpinnedClipboard(
  entries: readonly KeyboardClipboardEntry[],
): KeyboardClipboardEntry[] {
  return entries.filter((entry) => entry.pinned)
}

export function upsertSnippet(
  snippets: readonly KeyboardSnippet[],
  input: {
    readonly id: string
    readonly title: string
    readonly text: string
    readonly shortcut?: string
    readonly category?: KeyboardSnippetCategory
    readonly now?: string
  },
): KeyboardSnippet[] {
  const title = input.title.trim().slice(0, 80)
  const text = normalizeText(input.text, KEYBOARD_CLIPBOARD_MAX_CHARS)
  if (!title || !text) return [...snippets]
  const now = input.now ?? new Date().toISOString()
  const shortcut = input.shortcut?.trim().slice(0, 32) || undefined
  const category = input.category
  const existingIndex = snippets.findIndex((item) => item.id === input.id)
  if (existingIndex >= 0) {
    const current = snippets[existingIndex]
    const updated: KeyboardSnippet = {
      ...current,
      title,
      text,
      ...(shortcut ? { shortcut } : {}),
      ...(category ? { category } : {}),
      updatedAt: now,
    }
    return [...snippets.slice(0, existingIndex), updated, ...snippets.slice(existingIndex + 1)]
  }
  const created: KeyboardSnippet = {
    id: input.id,
    title,
    text,
    ...(shortcut ? { shortcut } : {}),
    ...(category ? { category } : {}),
    createdAt: now,
    updatedAt: now,
  }
  return [created, ...snippets].slice(0, KEYBOARD_SNIPPET_MAX_ITEMS)
}

export function removeSnippet(snippets: readonly KeyboardSnippet[], id: string): KeyboardSnippet[] {
  return snippets.filter((item) => item.id !== id)
}

const SAVED_PROMPT_SNIPPET_PREFIX = 'saved-prompt:'

/** Saved prompts are edited in Dovo settings. Their snippets follow them and have no own copy. */
export function isSavedPromptSnippet(snippet: Pick<KeyboardSnippet, 'id'>): boolean {
  return snippet.id.startsWith(SAVED_PROMPT_SNIPPET_PREFIX)
}

/**
 * Lists the saved prompts of every paired computer after the snippets a person added by hand.
 * A computer without a snapshot keeps its last known prompts.
 */
export function bridgeSavedPromptsToSnippets(
  existing: readonly KeyboardSnippet[],
  overviews: readonly RuntimeOverview[],
  now = new Date().toISOString(),
): KeyboardSnippet[] {
  const manual = existing.filter((snippet) => !isSavedPromptSnippet(snippet))
  const known = new Map(existing.map((snippet) => [snippet.id, snippet]))
  const bridged = overviews.flatMap((overview): readonly KeyboardSnippet[] => {
    const computer = `${SAVED_PROMPT_SNIPPET_PREFIX}${overview.profile.id}:`
    const snapshot = overview.snapshot
    if (!snapshot) return existing.filter((snippet) => snippet.id.startsWith(computer))
    const prompts = [
      ...(snapshot.defaults?.scopedSettings?.environment?.prompts ?? []).map((prompt) => ({
        id: `${computer}default:${prompt.id}`,
        title: `#${prompt.name}`,
        prompt,
      })),
      ...snapshot.workspace.repositories.flatMap((repo) =>
        (repo.prompts ?? []).map((prompt) => ({
          id: `${computer}${repo.id}:${prompt.id}`,
          title: `${repo.name}: #${prompt.name}`,
          prompt,
        })),
      ),
    ]
    return prompts.flatMap(({ id, title, prompt }) => {
      const current = known.get(id)
      const [next] = upsertSnippet(current ? [current] : [], {
        id,
        title,
        text: prompt.text,
        shortcut: `#${prompt.name}`,
        now,
      })
      if (!next) return []
      const unchanged =
        current?.title === next.title &&
        current.text === next.text &&
        current.shortcut === next.shortcut
      return [unchanged ? current : next]
    })
  })
  return [...manual, ...bridged].slice(0, KEYBOARD_SNIPPET_MAX_ITEMS)
}

export function keyboardHarnessKey(
  harness: Pick<TaskHarness, 'provider' | 'acpInstallationId' | 'endpoint'>,
): string {
  return `${harness.provider}:${harness.acpInstallationId ?? ''}:${harness.endpoint ?? ''}`
}

const VALID_PROVIDERS = new Set<string>(providerSchema.literals)

export function keyboardDiscoveryHarnesses(snapshot: RuntimeSnapshot | null | undefined): Agent[] {
  const byKey = new Map<string, Agent>()
  const addBase = (agent: Agent) => {
    const key = keyboardHarnessKey(agent)
    if (!byKey.has(key)) byKey.set(key, agent)
  }

  const installations = snapshot?.acpInstallations ?? []
  const defaultsHarness = snapshot?.defaults?.harness
  if (defaultsHarness) {
    addBase({
      ...defaultsHarness,
      id: '',
      name: harnessShortName(defaultsHarness, installations),
    })
  }

  for (const agent of snapshot?.workspace.agents ?? []) {
    addBase(agent)
  }

  const acpPermission = defaultsHarness?.permission

  for (const installation of installations) {
    const h = acpInstallationHarness(installation, acpPermission)
    addBase({
      ...h,
      id: '',
      name: acpInstallationLabel(installation),
    })
  }

  // Include providers that appear in recent tasks or favorites.
  const recentTasks = [...(snapshot?.workspace.tasks ?? [])].sort((a, b) =>
    (b.createdAt ?? '').localeCompare(a.createdAt ?? ''),
  )
  for (const task of recentTasks.slice(0, 30)) {
    if (!task.harness) continue
    addBase({
      ...task.harness,
      id: task.agentId ?? '',
      name: harnessShortName(task.harness, installations),
    })
  }

  const prefs = snapshot?.defaults?.modelPreferences ?? {}
  for (const [prefKey, pref] of Object.entries(prefs)) {
    if (!pref?.favorite || pref.disabled) continue
    const parts = prefKey.split(':')
    const provider = parts[0]
    if (!provider || !VALID_PROVIDERS.has(provider)) continue
    if (provider === 'acp' && parts.length >= 3) {
      const installId = parts[1]
      const inst = installations.find((item) => item.id === installId)
      if (inst) {
        const h = acpInstallationHarness(inst, acpPermission)
        addBase({ ...h, id: '', name: acpInstallationLabel(inst) })
      }
      continue
    }
    const base = defaultTaskHarness(provider as TaskHarness['provider'])
    addBase({ ...base, id: '', name: harnessShortName(base, installations) })
  }

  // Always include Codex and Claude as baseline discovery candidates if none were present.
  if (byKey.size === 0) {
    for (const provider of ['codex', 'claude'] as const) {
      const base = defaultTaskHarness(provider)
      addBase({ ...base, id: '', name: harnessShortName(base, installations) })
    }
  }

  return [...byKey.values()]
}

function buildMachineModels(
  snapshot: RuntimeSnapshot | null | undefined,
  catalogs?: ReadonlyMap<string, ModelCatalog>,
): { models: KeyboardModelItem[]; defaultModelId?: string } {
  const installations = snapshot?.acpInstallations ?? []
  const preferences = snapshot?.defaults?.modelPreferences ?? {}
  const defaultHarness = snapshot?.defaults?.harness
  const baseHarnesses = keyboardDiscoveryHarnesses(snapshot)
  const itemsByDedupKey = new Map<string, KeyboardModelItem>()

  const isDisabled = (provider: string, model: string, acpInstallationId?: string) =>
    Boolean(preferences[modelPreferenceKey(provider, model, acpInstallationId)]?.disabled)

  const isFavorite = (provider: string, model: string, acpInstallationId?: string) =>
    Boolean(preferences[modelPreferenceKey(provider, model, acpInstallationId)]?.favorite)

  const upsertModel = (item: KeyboardModelItem) => {
    const dedupKey = `${item.provider}:${item.acpInstallationId ?? ''}:${item.endpoint}:${item.model}`
    const existing = itemsByDedupKey.get(dedupKey)
    if (!existing) {
      itemsByDedupKey.set(dedupKey, item)
      return
    }
    itemsByDedupKey.set(dedupKey, {
      ...existing,
      label: existing.label || item.label,
      harnessName: existing.harnessName || item.harnessName,
      iconProvider: existing.iconProvider || item.iconProvider,
      favorite: Boolean(existing.favorite || item.favorite),
      reasoning: existing.reasoning || item.reasoning,
      reasoningOptions:
        (existing.reasoningOptions?.length ?? 0) >= (item.reasoningOptions?.length ?? 0)
          ? existing.reasoningOptions
          : item.reasoningOptions,
      args: (existing.args?.length ?? 0) > 0 ? existing.args : item.args,
      agentId: existing.agentId || item.agentId,
    })
  }

  const makeItem = (
    base: Agent,
    modelId: string,
    opts?: {
      displayName?: string
      reasoning?: string
      reasoningOptions?: readonly KeyboardReasoningOption[]
      favorite?: boolean
      agentId?: string
    },
  ): KeyboardModelItem => {
    const harnessName = harnessShortName(base, installations)
    const iconProvider = harnessIconProvider(base)
    const cleanLabel =
      opts?.displayName?.trim() || (modelId ? modelDisplayName(modelId) : harnessName)
    const fav =
      opts?.favorite ??
      (modelId ? isFavorite(base.provider, modelId, base.acpInstallationId) : false)
    const itemId = `${keyboardHarnessKey(base)}::${modelId || '__default__'}`
    return {
      id: itemId,
      label: cleanLabel,
      harnessName,
      iconProvider,
      ...(fav ? { favorite: true } : {}),
      ...(opts?.reasoningOptions && opts.reasoningOptions.length > 0
        ? { reasoningOptions: opts.reasoningOptions }
        : {}),
      agentId: opts?.agentId ?? base.id ?? '',
      provider: base.provider,
      model: modelId,
      reasoning: opts?.reasoning ?? base.reasoning ?? '',
      ...(base.acpInstallationId ? { acpInstallationId: base.acpInstallationId } : {}),
      ...(base.args && base.args.length > 0 ? { args: base.args } : {}),
      instructions: base.instructions || '',
      endpoint: base.endpoint || '',
      permission: base.permission,
      ...(base.approvalPolicy ? { approvalPolicy: base.approvalPolicy } : {}),
      ...(base.sandboxMode ? { sandboxMode: base.sandboxMode } : {}),
    }
  }

  // 1. Add models from discovered/cached runtime model catalogs.
  for (const base of baseHarnesses) {
    const hKey = keyboardHarnessKey(base)
    const catalog = catalogs?.get(hKey)
    if (catalog && catalog.models.length > 0) {
      const choices = modelCatalogChoices(catalog.models)
      for (const choice of choices) {
        if (!isNamedModelId(choice.id, base.provider)) continue
        const fav = isFavorite(base.provider, choice.id, base.acpInstallationId)
        const isCurrentDefault =
          defaultHarness?.provider === base.provider &&
          (defaultHarness.acpInstallationId ?? '') === (base.acpInstallationId ?? '') &&
          defaultHarness.model === choice.id
        if (isDisabled(base.provider, choice.id, base.acpInstallationId) && !isCurrentDefault) {
          continue
        }
        if (choice.hidden && !fav && !isCurrentDefault) continue
        const reasoningOptions = modelReasoningLevels(catalog, choice.id).map((effort) => ({
          id: effort.id,
          name: effort.name,
        }))
        upsertModel(
          makeItem(base, choice.id, {
            displayName: modelDisplayName(choice.id, choice.name),
            reasoning: isCurrentDefault
              ? (defaultHarness?.reasoning ?? '')
              : (base.reasoning ?? ''),
            reasoningOptions,
            favorite: fav,
          }),
        )
      }
    }
  }

  // 2. Always include favorited models from defaults.modelPreferences (even before catalog fetch).
  for (const [prefKey, pref] of Object.entries(preferences)) {
    if (!pref?.favorite || pref.disabled) continue
    const parts = prefKey.split(':')
    const provider = parts[0]
    if (!provider || !VALID_PROVIDERS.has(provider)) continue
    let acpInstallationId: string | undefined
    let modelId = ''
    if (provider === 'acp' && parts.length >= 3) {
      acpInstallationId = parts[1]
      modelId = parts.slice(2).join(':')
    } else {
      modelId = parts.slice(1).join(':')
    }
    if (!modelId || !isNamedModelId(modelId, provider as TaskHarness['provider'])) continue
    const matchingBase =
      baseHarnesses.find(
        (b) => b.provider === provider && (b.acpInstallationId ?? '') === (acpInstallationId ?? ''),
      ) ??
      ({
        ...defaultTaskHarness(provider as TaskHarness['provider']),
        ...(acpInstallationId ? { acpInstallationId } : {}),
        id: '',
        name: provider,
      } as Agent)
    const catalog = catalogs?.get(keyboardHarnessKey(matchingBase))
    const catalogModel = catalog?.models.find((m) => m.id === modelId)
    const reasoningOptions = modelReasoningLevels(catalog, modelId).map((effort) => ({
      id: effort.id,
      name: effort.name,
    }))
    upsertModel(
      makeItem(matchingBase, modelId, {
        displayName: modelDisplayName(modelId, catalogModel?.name),
        reasoningOptions,
        favorite: true,
      }),
    )
  }

  // 3. Include the computer's default harness & model.
  if (defaultHarness) {
    const matchingBase =
      baseHarnesses.find(
        (b) =>
          b.provider === defaultHarness.provider &&
          (b.acpInstallationId ?? '') === (defaultHarness.acpInstallationId ?? '') &&
          (b.endpoint ?? '') === (defaultHarness.endpoint ?? ''),
      ) ??
      ({
        ...defaultHarness,
        id: '',
        name: harnessShortName(defaultHarness, installations),
      } as Agent)
    const catalog = catalogs?.get(keyboardHarnessKey(matchingBase))
    const catalogModel = catalog?.models.find((m) => m.id === defaultHarness.model)
    const reasoningOptions = defaultHarness.model
      ? modelReasoningLevels(catalog, defaultHarness.model).map((effort) => ({
          id: effort.id,
          name: effort.name,
        }))
      : []
    upsertModel(
      makeItem(matchingBase, defaultHarness.model || '', {
        displayName: defaultHarness.model
          ? modelDisplayName(defaultHarness.model, catalogModel?.name)
          : harnessShortName(matchingBase, installations),
        reasoning: defaultHarness.reasoning ?? '',
        reasoningOptions,
      }),
    )
  }

  // 4. Include recently used models from workspace tasks.
  const recentTasks = [...(snapshot?.workspace.tasks ?? [])].sort((a, b) =>
    (b.createdAt ?? '').localeCompare(a.createdAt ?? ''),
  )
  for (const task of recentTasks.slice(0, 25)) {
    const h = task.harness
    if (!h?.model || !isNamedModelId(h.model, h.provider)) continue
    if (isDisabled(h.provider, h.model, h.acpInstallationId)) continue
    const matchingBase =
      baseHarnesses.find(
        (b) =>
          b.provider === h.provider &&
          (b.acpInstallationId ?? '') === (h.acpInstallationId ?? '') &&
          (b.endpoint ?? '') === (h.endpoint ?? ''),
      ) ??
      ({
        ...h,
        id: task.agentId ?? '',
        name: harnessShortName(h, installations),
      } as Agent)
    const catalog = catalogs?.get(keyboardHarnessKey(matchingBase))
    const catalogModel = catalog?.models.find((m) => m.id === h.model)
    const reasoningOptions = modelReasoningLevels(catalog, h.model).map((effort) => ({
      id: effort.id,
      name: effort.name,
    }))
    upsertModel(
      makeItem(matchingBase, h.model, {
        displayName: modelDisplayName(h.model, catalogModel?.name),
        reasoning: h.reasoning ?? '',
        reasoningOptions,
      }),
    )
  }

  // 5. Ensure every configured workspace agent / harness has at least one selectable entry.
  for (const agent of snapshot?.workspace.agents ?? []) {
    const hasEntryForHarness = [...itemsByDedupKey.values()].some(
      (item) =>
        item.provider === agent.provider &&
        (item.acpInstallationId ?? '') === (agent.acpInstallationId ?? '') &&
        item.endpoint === (agent.endpoint || ''),
    )
    if (!hasEntryForHarness || (agent.model && isNamedModelId(agent.model, agent.provider))) {
      const catalog = catalogs?.get(keyboardHarnessKey(agent))
      const catalogModel = agent.model
        ? catalog?.models.find((m) => m.id === agent.model)
        : undefined
      const reasoningOptions = agent.model
        ? modelReasoningLevels(catalog, agent.model).map((effort) => ({
            id: effort.id,
            name: effort.name,
          }))
        : []
      upsertModel(
        makeItem(agent, agent.model || '', {
          displayName: agent.model
            ? modelDisplayName(agent.model, catalogModel?.name)
            : agent.name?.trim() || harnessShortName(agent, installations),
          reasoning: agent.reasoning ?? '',
          reasoningOptions,
          agentId: agent.id,
        }),
      )
    }
  }

  const items = [...itemsByDedupKey.values()]
  if (items.length === 0) {
    const fallback = defaultTaskHarness('codex')
    items.push({
      id: 'default:codex',
      label: 'Codex',
      harnessName: 'Codex',
      iconProvider: 'codex',
      agentId: '',
      provider: fallback.provider,
      model: fallback.model,
      reasoning: fallback.reasoning ?? '',
      instructions: fallback.instructions,
      endpoint: fallback.endpoint,
      permission: fallback.permission,
    })
  }

  // Sort: favorites first, then default harness first, preserving catalog ordering within each harness.
  const defaultHarnessKey = defaultHarness ? keyboardHarnessKey(defaultHarness) : ''
  items.sort((a, b) => {
    const aFav = a.favorite ? 1 : 0
    const bFav = b.favorite ? 1 : 0
    if (aFav !== bFav) return bFav - aFav
    const aIsDefaultHarness =
      `${a.provider}:${a.acpInstallationId ?? ''}:${a.endpoint}` === defaultHarnessKey ? 1 : 0
    const bIsDefaultHarness =
      `${b.provider}:${b.acpInstallationId ?? ''}:${b.endpoint}` === defaultHarnessKey ? 1 : 0
    if (aIsDefaultHarness !== bIsDefaultHarness) return bIsDefaultHarness - aIsDefaultHarness
    return 0
  })

  const defaultModel =
    (defaultHarness
      ? (items.find(
          (item) =>
            item.provider === defaultHarness.provider &&
            (item.acpInstallationId ?? '') === (defaultHarness.acpInstallationId ?? '') &&
            (!defaultHarness.model || item.model === defaultHarness.model),
        ) ?? items.find((item) => item.provider === defaultHarness.provider))
      : undefined) ?? items[0]

  return {
    models: items.slice(0, 80),
    ...(defaultModel ? { defaultModelId: defaultModel.id } : {}),
  }
}

export type KeyboardDictationPreferencesInput = {
  readonly defaultDictationRuntimeId?: string | null
  readonly runtimeDictationIds?: readonly string[]
  readonly dictationModelId?: string | null
  readonly dictationLanguage?: string | null
}

/** A Dovo Connect computer offers its local addresses only while its owner allows them. */
function keyboardRoutes(
  connection: RuntimeConnection,
  snapshotRuntimeId?: string,
): Pick<KeyboardMachineItem, 'runtimeId' | 'alternateAddresses'> {
  const runtimeId = connection.runtimeId ?? snapshotRuntimeId
  const localAccess = !isPeerAddress(connection.address) || prefersLocalNetwork(connection)
  const alternateAddresses = localAccess ? (connection.alternateAddresses ?? []) : []
  return { ...(runtimeId ? { runtimeId } : {}), alternateAddresses }
}

export function buildKeyboardRuntimeCatalog(input: {
  readonly profiles: readonly RuntimeProfile[]
  readonly overviews: readonly RuntimeOverview[]
  readonly selectedRuntimeId?: string | null
  readonly quickAiModelsByRuntime?: ReadonlyMap<string, readonly KeyboardQuickAiModel[]>
  readonly modelCatalogsByRuntime?: ReadonlyMap<string, ReadonlyMap<string, ModelCatalog>>
  readonly dictationPreferences?: KeyboardDictationPreferencesInput
  readonly theme?: KeyboardThemePalette
  readonly nowMs?: number
}): KeyboardRuntimeCatalog {
  const nowMs = input.nowMs ?? Date.now()
  const overviewById = new Map(input.overviews.map((overview) => [overview.profile.id, overview]))
  const usageMap = computeProjectUsageMap(
    input.overviews.map((overview) => ({
      runtimeId: overview.profile.id,
      tasks: overview.snapshot?.workspace.tasks,
    })),
    nowMs,
  )

  const machines: KeyboardMachineItem[] = input.profiles.map((profile) => {
    const overview = overviewById.get(profile.id)
    const snapshot = overview?.snapshot
    const repositories = snapshot?.workspace.repositories ?? []
    const realRepositories = repositories.filter((repo) => repo.kind !== 'scratch')
    const groups = projectMachineGroups(
      realRepositories.map((repository) => ({
        repository,
        runtimeId: profile.id,
        defaults: snapshot?.defaults,
      })),
      false,
    )
    const visibleGroups = groups
      .map((group) => ({
        ...group,
        pinned: projectOrganization(group.entries).pinned,
        archived: projectOrganization(group.entries).archived,
      }))
      .filter((group) => !group.archived)

    const sortedGroups = sortProjectGroupsByUsage(
      visibleGroups,
      usageMap,
      () => Boolean(overview?.connected),
      nowMs,
    )

    const projects: KeyboardProjectItem[] = [
      {
        id: SCRATCH_PROJECT_ID,
        name: 'No Project',
        kind: 'scratch',
        pinned: true,
      },
    ]

    const autoProjectSupported = realRepositories.length > 0
    if (autoProjectSupported) {
      projects.push({
        id: KEYBOARD_AUTO_PROJECT_ID,
        name: 'Auto Scope',
        kind: 'auto',
        pinned: true,
      })
    }

    for (const group of sortedGroups) {
      const repo = group.entries[0]?.repository
      if (!repo) continue
      projects.push({
        id: repo.id,
        name: group.name,
        ...(repo.branch ? { branch: repo.branch } : {}),
        kind: 'project',
        pinned: group.pinned,
      })
    }

    const { models, defaultModelId } = buildMachineModels(
      snapshot,
      input.modelCatalogsByRuntime?.get(profile.id),
    )
    const quickAiModels = input.quickAiModelsByRuntime?.get(profile.id) ?? []

    return {
      id: profile.id,
      name: profile.name || profile.connection.address,
      address: profile.connection.address,
      ...keyboardRoutes(profile.connection, snapshot?.runtimeId),
      token: profile.connection.token,
      online: Boolean(overview?.connected),
      quickAiSupported: snapshot?.quickAiSupported === true,
      threadStartSupported: snapshot?.threadStartSupported === true,
      autoProjectSupported,
      decisionDeckSupported: snapshot?.decisionDeckSupported === true,
      panicRelockPauseAllAgentsSupported: snapshot?.panicRelockPauseAllAgentsSupported === true,
      runtimeDictationSupported: snapshot?.runtimeDictationSupported === true,
      dictationModelSelectionSupported: snapshot?.dictationModelSelectionSupported === true,
      tinyAsrSupported: snapshot?.tinyAsrSupported === true,
      scratchRepositoryId: SCRATCH_PROJECT_ID,
      projects,
      models,
      quickAiModels,
      ...(defaultModelId ? { defaultModelId } : {}),
    }
  })

  // Sort online machines first while preserving selected machine preference.
  machines.sort((a, b) => {
    if (a.online !== b.online) return Number(b.online) - Number(a.online)
    if (a.id === input.selectedRuntimeId) return -1
    if (b.id === input.selectedRuntimeId) return 1
    return a.name.localeCompare(b.name)
  })

  const selectedMachineId =
    machines.find((item) => item.id === input.selectedRuntimeId && item.online)?.id ??
    machines.find((item) => item.online)?.id ??
    machines[0]?.id

  const dictationCandidates: DictationRuntimeCandidate[] = input.overviews.map((entry) => ({
    runtimeId: entry.snapshot?.runtimeId ?? entry.profile.connection.runtimeId ?? entry.profile.id,
    profileId: entry.profile.id,
    name: runtimeComputerName(entry),
    connected: entry.connected,
    runtimeDictationSupported: entry.snapshot?.runtimeDictationSupported === true,
    dictationModelSelectionSupported: entry.snapshot?.dictationModelSelectionSupported === true,
    crossRuntimeDictationSupported: entry.snapshot?.crossRuntimeDictationSupported === true,
    tinyAsrSupported: entry.snapshot?.tinyAsrSupported === true,
  }))
  const selectedOverview = input.selectedRuntimeId
    ? overviewById.get(input.selectedRuntimeId)
    : undefined
  const threadRuntimeId =
    selectedOverview?.snapshot?.runtimeId ??
    selectedOverview?.profile.connection.runtimeId ??
    input.selectedRuntimeId ??
    undefined
  const dictationResolution = input.dictationPreferences
    ? resolveDefaultDictationTarget({
        defaultDictationRuntimeId: input.dictationPreferences.defaultDictationRuntimeId ?? null,
        runtimeDictationIds: input.dictationPreferences.runtimeDictationIds ?? [],
        threadRuntimeId,
        candidates: dictationCandidates,
      })
    : undefined
  const dictationMode: 'runtime' | 'phone' | undefined = dictationResolution
    ? dictationResolution.mode === 'runtime'
      ? 'runtime'
      : 'phone'
    : undefined
  const dictationMachineId =
    dictationResolution?.mode === 'runtime' ? dictationResolution.target?.profileId : undefined
  const dictationModelId = input.dictationPreferences?.dictationModelId?.trim() || undefined
  const dictationLanguage = input.dictationPreferences?.dictationLanguage?.trim() || undefined

  // Collect compact recent threads (for Siri/Shortcuts entities & Watch) and pending approvals/questions
  // (for Watch "Needs You" & Decision Deck): strictly metadata only, never exposing device tokens.
  const recentThreadsWithTime: Array<{ item: KeyboardRecentThreadItem; sortTime: number }> = []
  const attentionItems: KeyboardAttentionItem[] = []
  const rawDeckItems: DecisionDeckItem[] = []
  const fallbackCreatedAt = new Date(nowMs).toISOString()
  for (const overview of input.overviews) {
    const snapshot = overview.snapshot
    if (!snapshot) continue
    const machineName = runtimeComputerName(overview)
    const repoNames = new Map(
      snapshot.workspace.repositories.map((repo) => [
        repo.id,
        repo.kind === 'scratch' ? 'No Project' : repo.name || repo.id,
      ]),
    )
    const taskTitleById = new Map<string, string>()
    for (const task of snapshot.workspace.tasks) {
      if (task.archived || task.archivedAt || task.example || task.sideThread) continue
      const title = (task.title || 'Untitled thread').slice(0, 80)
      taskTitleById.set(task.id, title)
      const projectName = task.bot
        ? 'Bot'
        : task.repositoryId
          ? (repoNames.get(task.repositoryId) ?? 'No Project')
          : 'No Project'
      const rawTime = task.updatedAt || task.messages.at(-1)?.createdAt || task.createdAt
      const parsedTime = Date.parse(rawTime)
      recentThreadsWithTime.push({
        sortTime: Number.isFinite(parsedTime) ? parsedTime : 0,
        item: {
          id: task.id,
          runtimeId: overview.profile.id,
          title,
          projectName,
          machineName,
          status: task.status,
          queueCount: task.queue?.length ?? 0,
        },
      })
    }
    for (const input of snapshot.secureInputs ?? []) {
      attentionItems.push({
        id: input.id,
        kind: 'secureInput',
        taskId: input.taskId,
        runtimeId: overview.profile.id,
        machineName,
        threadTitle: taskTitleById.get(input.taskId) ?? 'Thread',
        title: 'Secure input needed',
        detail: '',
      })
    }
    for (const approval of snapshot.approvals ?? []) {
      const title = (approval.title || 'Approval needed').slice(0, 80)
      const detail = (approval.detail || '').slice(0, 140)
      attentionItems.push({
        id: approval.id,
        kind: 'approval',
        taskId: approval.taskId,
        runtimeId: overview.profile.id,
        machineName,
        threadTitle: taskTitleById.get(approval.taskId) ?? 'Thread',
        title,
        detail,
      })
      if (snapshot.decisionDeckSupported !== true) continue
      rawDeckItems.push({
        id: approval.id,
        kind: 'approval',
        runtimeId: overview.profile.id,
        runtimeName: machineName,
        taskId: approval.taskId,
        title,
        summary: detail || taskTitleById.get(approval.taskId) || 'Approval needed',
        urgency: 'high',
        createdAt: fallbackCreatedAt,
        actionChoices: [
          { id: 'approve', label: 'Approve', style: 'primary' },
          { id: 'snooze', label: 'Snooze', style: 'secondary' },
          { id: 'deny', label: 'Deny', style: 'destructive' },
        ],
      })
    }
    for (const question of snapshot.questions ?? []) {
      if (question.routing === 'parent') continue
      const firstPrompt = question.prompt.questions[0]
      const quickReply = notificationQuestion(question.prompt)
      const title = (question.prompt.title || firstPrompt?.header || 'Question').slice(0, 80)
      const detail = (firstPrompt?.question || '').slice(0, 140)
      attentionItems.push({
        id: question.id,
        kind: 'question',
        taskId: question.taskId,
        runtimeId: overview.profile.id,
        machineName,
        threadTitle: taskTitleById.get(question.taskId) ?? 'Thread',
        title,
        detail,
        ...(firstPrompt?.id ? { fieldId: firstPrompt.id } : {}),
        ...(quickReply ? { question: quickReply } : {}),
      })
      if (snapshot.decisionDeckSupported !== true) continue
      rawDeckItems.push({
        id: question.id,
        kind: 'question',
        runtimeId: overview.profile.id,
        runtimeName: machineName,
        taskId: question.taskId,
        title,
        summary: detail || taskTitleById.get(question.taskId) || 'Question waiting',
        urgency: 'normal',
        createdAt: fallbackCreatedAt,
        actionChoices: [
          { id: 'answer', label: 'Answer', style: 'primary' },
          { id: 'snooze', label: 'Snooze', style: 'secondary' },
        ],
      })
    }
  }
  recentThreadsWithTime.sort((a, b) => {
    const aRunning = a.item.status === 'running' ? 1 : 0
    const bRunning = b.item.status === 'running' ? 1 : 0
    if (aRunning !== bRunning) return bRunning - aRunning
    return b.sortTime - a.sortTime
  })
  const recentThreads = recentThreadsWithTime.slice(0, 15).map((entry) => entry.item)
  const decisionDeckItems = projectWatchDecisionDeckCatalog(rawDeckItems)

  return {
    updatedAt: new Date(nowMs).toISOString(),
    ...(selectedMachineId ? { selectedMachineId } : {}),
    ...(dictationMode ? { dictationMode } : {}),
    ...(dictationMachineId ? { dictationMachineId } : {}),
    ...(dictationModelId ? { dictationModelId } : {}),
    ...(dictationLanguage ? { dictationLanguage } : {}),
    ...(input.theme ? { theme: input.theme } : {}),
    machines,
    ...(recentThreads.length > 0 ? { recentThreads } : {}),
    pendingCount: attentionItems.length,
    ...(attentionItems.length > 0 ? { attentionItems: attentionItems.slice(0, 12) } : {}),
    ...(decisionDeckItems.length > 0 ? { decisionDeckItems } : {}),
    panicKillSwitchSupported: machines.length > 0,
  }
}

export type QuickThreadRequestPlan = {
  readonly taskId: string
  readonly messageId: string
  readonly task: Task
  readonly turnSettings: TurnSettings
  readonly useAtomicThreadStart: boolean
}

export function buildQuickThreadRequestPlan(input: {
  readonly taskId: string
  readonly messageId: string
  readonly text: string
  readonly machine: KeyboardMachineItem
  readonly project: KeyboardProjectItem
  readonly model: KeyboardModelItem
  readonly hasAttachment: boolean
  readonly now?: string
}): QuickThreadRequestPlan {
  const now = input.now ?? new Date().toISOString()
  const trimmed = input.text.trim()
  const title = (trimmed || 'New thread').slice(0, 80)
  const isAuto = input.project.kind === 'auto'
  const repositoryId =
    input.project.kind === 'project' ? input.project.id : input.machine.scratchRepositoryId

  const harness: TaskHarness = {
    provider: input.model.provider as TaskHarness['provider'],
    ...(input.model.acpInstallationId ? { acpInstallationId: input.model.acpInstallationId } : {}),
    ...(input.model.args && input.model.args.length > 0 ? { args: [...input.model.args] } : {}),
    model: input.model.model,
    reasoning: input.model.reasoning,
    instructions: input.model.instructions,
    endpoint: input.model.endpoint,
    permission: input.model.permission as TaskHarness['permission'],
    ...(input.model.approvalPolicy
      ? {
          approvalPolicy: input.model.approvalPolicy as NonNullable<TaskHarness['approvalPolicy']>,
        }
      : {}),
    ...(input.model.sandboxMode
      ? {
          sandboxMode: input.model.sandboxMode as NonNullable<TaskHarness['sandboxMode']>,
        }
      : {}),
  }

  const task: Task = {
    id: input.taskId,
    repositoryId,
    ...(isAuto ? { autoProject: true } : {}),
    title,
    agentId: input.model.agentId,
    harness,
    execution: 'main',
    status: 'draft',
    createdAt: now,
    messages: [],
    files: [],
    draft: '',
    example: false,
  }

  const turnSettings: TurnSettings = {
    provider: harness.provider,
    ...(harness.acpInstallationId ? { acpInstallationId: harness.acpInstallationId } : {}),
    model: harness.model,
    reasoning: harness.reasoning ?? '',
  }

  return {
    taskId: input.taskId,
    messageId: input.messageId,
    task,
    turnSettings,
    useAtomicThreadStart: input.machine.threadStartSupported && !input.hasAttachment,
  }
}
