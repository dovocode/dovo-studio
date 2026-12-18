import {
  SCRATCH_PROJECT_ID,
  computeProjectUsageMap,
  defaultTaskHarness,
  projectMachineGroups,
  projectOrganization,
  resolveDefaultDictationTarget,
  runtimeComputerName,
  sortProjectGroupsByUsage,
  type Agent,
  type DictationRuntimeCandidate,
  type RuntimeOverview,
  type RuntimeProfile,
  type Task,
  type TaskHarness,
  type TurnSettings,
} from '@dovo/protocol'

export const KEYBOARD_CLIPBOARD_MAX_ITEMS = 50
export const KEYBOARD_CLIPBOARD_MAX_CHARS = 8000
export const KEYBOARD_SNIPPET_MAX_ITEMS = 60
export const KEYBOARD_AUTO_PROJECT_ID = '__dovo_auto__'

export type KeyboardLanguage = 'en' | 'nl'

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

export type KeyboardSnippet = {
  readonly id: string
  readonly title: string
  readonly text: string
  readonly shortcut?: string
  readonly createdAt: string
  readonly updatedAt: string
}

export type KeyboardConfig = {
  readonly language: KeyboardLanguage
  readonly secondaryLanguage: KeyboardLanguage
  readonly showToolbar: boolean
  readonly showSuggestions: boolean
  readonly clipboardCaptureEnabled: boolean
  readonly hapticFeedback: boolean
  readonly quickAiEnabled: boolean
  readonly quickThreadEnabled: boolean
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

export type KeyboardModelItem = {
  readonly id: string
  readonly label: string
  readonly agentId: string
  readonly provider: string
  readonly model: string
  readonly reasoning: string
  readonly acpInstallationId?: string
  readonly instructions: string
  readonly endpoint: string
  readonly permission: string
  readonly approvalPolicy?: string
  readonly sandboxMode?: string
}

export type KeyboardQuickAiModel = {
  readonly id: string
  readonly name: string
}

export type KeyboardMachineItem = {
  readonly id: string
  readonly name: string
  readonly address: string
  readonly token: string
  readonly online: boolean
  readonly quickAiSupported: boolean
  readonly threadStartSupported: boolean
  readonly autoProjectSupported: boolean
  readonly runtimeDictationSupported?: boolean
  readonly dictationModelSelectionSupported?: boolean
  readonly scratchRepositoryId: string
  readonly projects: readonly KeyboardProjectItem[]
  readonly models: readonly KeyboardModelItem[]
  readonly quickAiModels: readonly KeyboardQuickAiModel[]
  readonly defaultModelId?: string
}

export type KeyboardRuntimeCatalog = {
  readonly updatedAt: string
  readonly selectedMachineId?: string
  readonly dictationMode?: 'runtime' | 'phone'
  readonly dictationMachineId?: string
  readonly dictationModelId?: string
  readonly dictationLanguage?: string
  readonly machines: readonly KeyboardMachineItem[]
}

export type KeyboardPendingDictation = {
  readonly id: string
  readonly text: string
  readonly createdAt: string
}

export const DEFAULT_KEYBOARD_CONFIG: KeyboardConfig = {
  language: 'en',
  secondaryLanguage: 'nl',
  showToolbar: true,
  showSuggestions: true,
  clipboardCaptureEnabled: true,
  hapticFeedback: true,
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
    return {
      language,
      secondaryLanguage,
      showToolbar: parsed.showToolbar !== false,
      showSuggestions: parsed.showSuggestions !== false,
      clipboardCaptureEnabled: parsed.clipboardCaptureEnabled !== false,
      hapticFeedback: parsed.hapticFeedback !== false,
      quickAiEnabled: parsed.quickAiEnabled !== false,
      quickThreadEnabled: parsed.quickThreadEnabled !== false,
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
      items.push({
        id,
        title,
        text,
        ...(typeof row.shortcut === 'string' && row.shortcut.trim()
          ? { shortcut: row.shortcut.trim().slice(0, 32) }
          : {}),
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
    readonly now?: string
  },
): KeyboardSnippet[] {
  const title = input.title.trim().slice(0, 80)
  const text = normalizeText(input.text, KEYBOARD_CLIPBOARD_MAX_CHARS)
  if (!title || !text) return [...snippets]
  const now = input.now ?? new Date().toISOString()
  const shortcut = input.shortcut?.trim().slice(0, 32) || undefined
  const existingIndex = snippets.findIndex((item) => item.id === input.id)
  if (existingIndex >= 0) {
    const current = snippets[existingIndex]
    const updated: KeyboardSnippet = {
      ...current,
      title,
      text,
      ...(shortcut ? { shortcut } : {}),
      updatedAt: now,
    }
    return [...snippets.slice(0, existingIndex), updated, ...snippets.slice(existingIndex + 1)]
  }
  const created: KeyboardSnippet = {
    id: input.id,
    title,
    text,
    ...(shortcut ? { shortcut } : {}),
    createdAt: now,
    updatedAt: now,
  }
  return [created, ...snippets].slice(0, KEYBOARD_SNIPPET_MAX_ITEMS)
}

export function removeSnippet(snippets: readonly KeyboardSnippet[], id: string): KeyboardSnippet[] {
  return snippets.filter((item) => item.id !== id)
}

function modelLabelFromAgent(agent: Agent): string {
  if (agent.name?.trim()) return agent.name.trim()
  const base = agent.model?.trim() || agent.provider
  return agent.reasoning?.trim() ? `${base} (${agent.reasoning.trim()})` : base
}

function buildMachineModels(agents: readonly Agent[]): KeyboardModelItem[] {
  const items: KeyboardModelItem[] = agents.map((agent) => ({
    id: agent.id,
    label: modelLabelFromAgent(agent),
    agentId: agent.id,
    provider: agent.provider,
    model: agent.model || '',
    reasoning: agent.reasoning || '',
    ...(agent.acpInstallationId ? { acpInstallationId: agent.acpInstallationId } : {}),
    instructions: agent.instructions || '',
    endpoint: agent.endpoint || '',
    permission: agent.permission,
    ...(agent.approvalPolicy ? { approvalPolicy: agent.approvalPolicy } : {}),
    ...(agent.sandboxMode ? { sandboxMode: agent.sandboxMode } : {}),
  }))
  if (items.length > 0) return items
  const fallback = defaultTaskHarness('codex')
  return [
    {
      id: 'default:codex',
      label: 'Codex',
      agentId: '',
      provider: fallback.provider,
      model: fallback.model,
      reasoning: fallback.reasoning ?? '',
      instructions: fallback.instructions,
      endpoint: fallback.endpoint,
      permission: fallback.permission,
    },
  ]
}

export type KeyboardDictationPreferencesInput = {
  readonly defaultDictationRuntimeId?: string | null
  readonly runtimeDictationIds?: readonly string[]
  readonly dictationModelId?: string | null
  readonly dictationLanguage?: string | null
}

export function buildKeyboardRuntimeCatalog(input: {
  readonly profiles: readonly RuntimeProfile[]
  readonly overviews: readonly RuntimeOverview[]
  readonly selectedRuntimeId?: string | null
  readonly quickAiModelsByRuntime?: ReadonlyMap<string, readonly KeyboardQuickAiModel[]>
  readonly dictationPreferences?: KeyboardDictationPreferencesInput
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

    const models = buildMachineModels(snapshot?.workspace.agents ?? [])
    const defaultHarness = snapshot?.defaults?.harness
    const defaultModel =
      (defaultHarness
        ? models.find(
            (item) =>
              item.provider === defaultHarness.provider &&
              (!defaultHarness.model || item.model === defaultHarness.model),
          )
        : undefined) ?? models[0]
    const quickAiModels = input.quickAiModelsByRuntime?.get(profile.id) ?? []

    return {
      id: profile.id,
      name: profile.name || profile.connection.address,
      address: profile.connection.address,
      token: profile.connection.token,
      online: Boolean(overview?.connected),
      quickAiSupported: snapshot?.quickAiSupported === true,
      threadStartSupported: snapshot?.threadStartSupported === true,
      autoProjectSupported,
      runtimeDictationSupported: snapshot?.runtimeDictationSupported === true,
      dictationModelSelectionSupported: snapshot?.dictationModelSelectionSupported === true,
      scratchRepositoryId: SCRATCH_PROJECT_ID,
      projects,
      models,
      quickAiModels,
      ...(defaultModel ? { defaultModelId: defaultModel.id } : {}),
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

  return {
    updatedAt: new Date(nowMs).toISOString(),
    ...(selectedMachineId ? { selectedMachineId } : {}),
    ...(dictationMode ? { dictationMode } : {}),
    ...(dictationMachineId ? { dictationMachineId } : {}),
    ...(dictationModelId ? { dictationModelId } : {}),
    ...(dictationLanguage ? { dictationLanguage } : {}),
    machines,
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
