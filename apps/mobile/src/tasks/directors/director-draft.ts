import { useSyncExternalStore } from 'react'
import {
  DIRECTOR_MAX_DESCRIPTION_CHARS,
  DIRECTOR_MAX_INSTRUCTIONS_CHARS,
  DIRECTOR_MAX_RULES_CHARS,
  type DirectorCrewDefaults,
  type DirectorExecutionMode,
  type DirectorGoalInput,
  type DirectorPreset,
  type DirectorStartIntent,
  type DirectorWakeMode,
} from '@dovo/protocol'
import { detailDraftStorage } from '../../runtime/state/detail-draft-storage'

export type MobileDirectorDraft = {
  readonly enabled: boolean
  readonly preset?: DirectorPreset
  readonly description: string
  readonly instructions: string
  readonly rules: string
  readonly executionMode: DirectorExecutionMode
  readonly wake: DirectorWakeMode
  readonly crewDefaults?: DirectorCrewDefaults
  readonly goal?: DirectorGoalInput
}

export type DirectorPresetTemplate = {
  readonly id: DirectorPreset
  readonly label: string
  readonly summary: string
  readonly description: string
  readonly instructions: string
  readonly rules: string
  readonly executionMode: DirectorExecutionMode
  readonly wake: DirectorWakeMode
}

export const DIRECTOR_PRESETS: readonly DirectorPresetTemplate[] = [
  {
    id: 'feature',
    label: 'Feature',
    summary: 'Break down a feature into focused crew tasks and verify before reporting.',
    description: 'Coordinates feature design, implementation slices, and verification.',
    instructions:
      'Break the goal into small verifiable slices. Delegate implementation to crew threads, review diffs and tests, and report clear progress.',
    rules:
      'Keep diffs focused on the assigned slice. Run relevant typechecks and tests before reporting back.',
    executionMode: 'coordinator',
    wake: 'on-finish',
  },
  {
    id: 'triage',
    label: 'Triage',
    summary: 'Investigate issues, isolate causes, and coordinate fixes across threads.',
    description: 'Investigates incoming bugs, reproduces causes, and assigns targeted fixes.',
    instructions:
      'Reproduce issues first, separate root causes, and delegate isolated fixes with regression tests. Escalate product trade-offs to the user.',
    rules:
      'Confirm the failure with a focused reproduction before editing. Add a regression test for every fix.',
    executionMode: 'coordinator',
    wake: 'on-finish',
  },
  {
    id: 'janitor',
    label: 'Janitor',
    summary: 'Clean up flaky tests, lint debt, and stale branches in small safe batches.',
    description: 'Runs small cleanup and maintenance batches without blocking active work.',
    instructions:
      'Work through maintenance tasks in small, safe batches. Verify checks pass on every batch and stop if an unexpected failure appears.',
    rules:
      'Make minimal, behavior-preserving edits. Never alter unrelated files and confirm checks pass before finishing.',
    executionMode: 'hybrid',
    wake: 'manual',
  },
] as const

const DEFAULT_DRAFT: MobileDirectorDraft = {
  enabled: false,
  preset: undefined,
  description: '',
  instructions: '',
  rules: '',
  executionMode: 'coordinator',
  wake: 'manual',
  crewDefaults: undefined,
  goal: undefined,
}

const STORAGE_KEY = 'dovo.mobile.director-drafts.v1'
const MAX_DRAFTS = 100

const drafts = new Map<string, MobileDirectorDraft>()
const touched = new Set<string>()
const listeners = new Set<() => void>()
let hydrationStarted = false
let writeQueue: Promise<void> = Promise.resolve()

function notify() {
  for (const listener of listeners) listener()
}

function isEmptyDraft(draft: MobileDirectorDraft): boolean {
  return (
    !draft.enabled &&
    !draft.preset &&
    !draft.description.trim() &&
    !draft.instructions.trim() &&
    !draft.rules.trim() &&
    draft.executionMode === 'coordinator' &&
    draft.wake === 'manual' &&
    !draft.crewDefaults &&
    !draft.goal
  )
}

function normalizeDraft(raw: Partial<MobileDirectorDraft> | undefined): MobileDirectorDraft {
  return {
    enabled: raw?.enabled === true,
    preset:
      raw?.preset === 'feature' || raw?.preset === 'triage' || raw?.preset === 'janitor'
        ? raw.preset
        : undefined,
    description:
      typeof raw?.description === 'string'
        ? raw.description.slice(0, DIRECTOR_MAX_DESCRIPTION_CHARS)
        : '',
    instructions:
      typeof raw?.instructions === 'string'
        ? raw.instructions.slice(0, DIRECTOR_MAX_INSTRUCTIONS_CHARS)
        : '',
    rules: typeof raw?.rules === 'string' ? raw.rules.slice(0, DIRECTOR_MAX_RULES_CHARS) : '',
    executionMode: raw?.executionMode === 'hybrid' ? 'hybrid' : 'coordinator',
    wake: raw?.wake === 'on-finish' ? 'on-finish' : 'manual',
    crewDefaults: raw?.crewDefaults,
    goal: raw?.goal,
  }
}

function hydrateOnce() {
  if (hydrationStarted) return
  hydrationStarted = true
  void detailDraftStorage
    .getItem(STORAGE_KEY)
    .then((raw) => {
      if (!raw) return
      const parsed = JSON.parse(raw) as Record<string, Partial<MobileDirectorDraft>>
      if (!parsed || typeof parsed !== 'object') return
      let changed = false
      for (const [taskId, value] of Object.entries(parsed)) {
        if (!taskId || touched.has(taskId) || !value || typeof value !== 'object') continue
        const normalized = normalizeDraft(value)
        if (!isEmptyDraft(normalized)) {
          drafts.set(taskId, normalized)
          changed = true
        }
      }
      if (changed) notify()
    })
    .catch(() => {
      // Ignore corrupt or unavailable storage.
    })
}

function persist() {
  const snapshot = drafts.size > 0 ? JSON.stringify(Object.fromEntries(drafts.entries())) : null
  writeQueue = writeQueue
    .then(() =>
      snapshot === null
        ? detailDraftStorage.removeItem(STORAGE_KEY)
        : detailDraftStorage.setItem(STORAGE_KEY, snapshot),
    )
    .catch(() => {
      // Ignore storage write errors on restricted environments.
    })
}

function subscribe(listener: () => void) {
  hydrateOnce()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getMobileDirectorDraft(taskId: string): MobileDirectorDraft {
  hydrateOnce()
  return drafts.get(taskId) ?? DEFAULT_DRAFT
}

export function setMobileDirectorDraft(
  taskId: string,
  next: Partial<MobileDirectorDraft>,
): MobileDirectorDraft {
  hydrateOnce()
  touched.add(taskId)
  const current = drafts.get(taskId) ?? DEFAULT_DRAFT
  const updated = normalizeDraft({
    enabled: next.enabled ?? current.enabled,
    preset: 'preset' in next ? next.preset : current.preset,
    description: next.description ?? current.description,
    instructions: next.instructions ?? current.instructions,
    rules: next.rules ?? current.rules,
    executionMode: next.executionMode ?? current.executionMode,
    wake: next.wake ?? current.wake,
    crewDefaults: 'crewDefaults' in next ? next.crewDefaults : current.crewDefaults,
    goal: 'goal' in next ? next.goal : current.goal,
  })
  if (isEmptyDraft(updated)) {
    drafts.delete(taskId)
  } else {
    drafts.set(taskId, updated)
    if (drafts.size > MAX_DRAFTS) {
      const oldest = drafts.keys().next().value
      if (oldest) drafts.delete(oldest)
    }
  }
  persist()
  notify()
  return updated
}

export function applyDirectorPresetToDraft(
  taskId: string,
  presetId: DirectorPreset,
): MobileDirectorDraft {
  const template = DIRECTOR_PRESETS.find((item) => item.id === presetId)
  if (!template) return getMobileDirectorDraft(taskId)
  return setMobileDirectorDraft(taskId, {
    enabled: true,
    preset: template.id,
    description: template.description,
    instructions: template.instructions,
    rules: template.rules,
    executionMode: template.executionMode,
    wake: template.wake,
  })
}

export function clearMobileDirectorDraft(taskId: string) {
  hydrateOnce()
  touched.add(taskId)
  if (!drafts.has(taskId)) return
  drafts.delete(taskId)
  persist()
  notify()
}

export function useMobileDirectorDraft(taskId: string): MobileDirectorDraft {
  return useSyncExternalStore(
    subscribe,
    () => getMobileDirectorDraft(taskId),
    () => DEFAULT_DRAFT,
  )
}

export function buildDirectorStartIntent(
  draft: MobileDirectorDraft,
  v2Supported: boolean,
): DirectorStartIntent | undefined {
  if (!draft.enabled) return undefined
  const rules = draft.rules.trim()
  const base: DirectorStartIntent = {
    enabled: true,
    ...(rules ? { rules: rules.slice(0, DIRECTOR_MAX_RULES_CHARS) } : {}),
    ...(draft.wake !== 'manual' ? { wake: draft.wake } : {}),
  }
  if (!v2Supported) return base
  const description = draft.description.trim()
  const instructions = draft.instructions.trim()
  return {
    ...base,
    ...(draft.preset ? { preset: draft.preset } : {}),
    ...(description ? { description: description.slice(0, DIRECTOR_MAX_DESCRIPTION_CHARS) } : {}),
    ...(instructions
      ? { instructions: instructions.slice(0, DIRECTOR_MAX_INSTRUCTIONS_CHARS) }
      : {}),
    ...(draft.executionMode ? { executionMode: draft.executionMode } : {}),
    ...(draft.crewDefaults ? { crewDefaults: draft.crewDefaults } : {}),
    ...(draft.goal ? { goal: draft.goal } : {}),
  }
}

/**
 * Temporary drafts are projected into `snapshot.workspace.tasks` by `TemporaryTaskRuntime`,
 * so first-send logic must check temporary status instead of `snapshot.workspace.tasks`.
 */
export function isTemporaryDirectorDraft(
  runtime: {
    readonly isTemporaryTask?: (taskId: string) => boolean
    readonly localAttachmentDraft?: (taskId: string) => unknown
  },
  taskId: string,
): boolean {
  return (
    runtime.isTemporaryTask?.(taskId) === true || runtime.localAttachmentDraft?.(taskId) != null
  )
}
