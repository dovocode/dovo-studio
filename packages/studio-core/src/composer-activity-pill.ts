import { isDirector, taskInputVisible, type Task } from '@dovo/protocol'

export type ComposerPillKind =
  | 'question'
  | 'secure-input'
  | 'approval'
  | 'plan'
  | 'crew'
  | 'status'
  | 'checklist'
  | 'queue'
  | 'goal'

export type ComposerPillTone = 'warning' | 'accent' | 'neutral'

export interface ComposerPillEntry {
  readonly kind: ComposerPillKind
  readonly id: string
  readonly label: string
  readonly badge?: string
  readonly detail?: string
  readonly tone: ComposerPillTone
  readonly expandable: boolean
  readonly autoExpand: boolean
  readonly closesOnOutsidePress: boolean
}

/**
 * A Director answers its crew in the request deck above the composer, so the pill keeps only the
 * Director's own requests. Every other thread also shows the requests of its child threads.
 */
export function composerPillInputs<
  T extends { readonly taskId: string; readonly routing?: 'parent' | 'human' },
>(
  task: Pick<Task, 'id' | 'captain' | 'bot'>,
  tasks: readonly Pick<Task, 'id' | 'delegation'>[],
  inputs: readonly T[] | undefined,
): readonly T[] {
  if (!inputs?.length) return []
  return isDirector(task)
    ? inputs.filter((input) => input.taskId === task.id)
    : inputs.filter((input) => taskInputVisible(tasks, task.id, input))
}

export interface ComposerPillInput {
  /** The request deck shows what the crew needs, so the crew entry stays a quiet roster. */
  readonly director?: boolean
  readonly question?: {
    readonly id: string
    readonly count: number
    readonly label?: string
    readonly targeted?: boolean
  } | null
  readonly secureInput?: {
    readonly id: string
    readonly count: number
    readonly label?: string
  } | null
  readonly approval?: {
    readonly id: string
    readonly count: number
    readonly label?: string
    readonly targeted?: boolean
  } | null
  readonly plan?: {
    readonly id: string
    readonly stepCount: number
    readonly label?: string
  } | null
  readonly crew?: {
    readonly id: string
    readonly running: number
    readonly needsInput: number
    readonly total: number
    readonly label?: string
    readonly detail?: string
  } | null
  readonly status?: {
    readonly id: string
    readonly label: string
    readonly startedAtMs?: number | null
    readonly detail?: string
  } | null
  readonly checklist?: {
    readonly id: string
    readonly completed: number
    readonly total: number
    readonly unfinished?: boolean
    readonly label?: string
  } | null
  readonly queue?: {
    readonly id: string
    readonly count: number
    readonly pausedCount?: number
    readonly label?: string
  } | null
  readonly goal?: {
    readonly id: string
    readonly status: string
    readonly rounds: number
    readonly label?: string
  } | null
}

export interface ComposerPillToggle {
  readonly key: string
  readonly open: boolean
}

export interface ComposerPillModel {
  readonly entries: readonly ComposerPillEntry[]
  readonly face: ComposerPillEntry | null
  readonly secondary: readonly ComposerPillEntry[]
  readonly suffix: ComposerPillEntry | null
  readonly expandable: boolean
  readonly wide: boolean
}

const WIDE_KINDS = new Set<ComposerPillKind>([
  'question',
  'secure-input',
  'approval',
  'plan',
  'crew',
])

/**
 * Pure priority reducer for the floating composer activity pill.
 *
 * One face holds the pill at a time in priority order:
 * 1. Explicit targeted request (deep-linked question or approval)
 * 2. Pending question
 * 3. Pending secure input
 * 4. Pending approval
 * 5. Plan ready for approval
 * 6. Live running/starting status
 * 7. Active checklist (native todos)
 * 8. Queued follow-up messages
 * 9. Active/paused native goal
 *
 * Everything else remains one tap away inside the expanded pill panel, and the
 * next passive item (such as checklist progress or queued count) rides quietly
 * beside the active face.
 */
export function buildComposerPillModel(input: ComposerPillInput): ComposerPillModel {
  const entries: ComposerPillEntry[] = []

  if (input.question) {
    entries.push({
      kind: 'question',
      id: `question:${input.question.id}`,
      label: input.question.label ?? 'Question',
      badge: input.question.count > 1 ? String(input.question.count) : undefined,
      tone: 'warning',
      expandable: true,
      autoExpand: true,
      closesOnOutsidePress: false,
    })
  }

  if (input.secureInput) {
    entries.push({
      kind: 'secure-input',
      id: `secure-input:${input.secureInput.id}`,
      label: input.secureInput.label ?? 'Needs input',
      badge: input.secureInput.count > 1 ? String(input.secureInput.count) : undefined,
      tone: 'warning',
      expandable: true,
      autoExpand: true,
      closesOnOutsidePress: false,
    })
  }

  if (input.approval) {
    entries.push({
      kind: 'approval',
      id: `approval:${input.approval.id}`,
      label: input.approval.label ?? 'Permission request',
      badge: input.approval.count > 1 ? String(input.approval.count) : undefined,
      tone: 'warning',
      expandable: true,
      autoExpand: true,
      closesOnOutsidePress: false,
    })
  }

  if (input.plan) {
    entries.push({
      kind: 'plan',
      id: `plan:${input.plan.id}`,
      label: input.plan.label ?? 'Plan',
      badge: input.plan.stepCount > 0 ? String(input.plan.stepCount) : undefined,
      tone: 'accent',
      expandable: true,
      autoExpand: true,
      closesOnOutsidePress: false,
    })
  }

  const crewNeedsInput = input.director ? 0 : (input.crew?.needsInput ?? 0)
  if (input.crew && (crewNeedsInput > 0 || input.crew.running > 0 || input.crew.total > 0)) {
    const badge =
      crewNeedsInput > 0
        ? String(crewNeedsInput)
        : input.crew.running > 0
          ? `${input.crew.running}/${input.crew.total}`
          : String(input.crew.total)
    entries.push({
      kind: 'crew',
      id: `crew:${input.crew.id}`,
      label:
        input.crew.label ??
        (crewNeedsInput > 0
          ? 'Crew needs input'
          : input.crew.running > 0
            ? 'Crew working'
            : 'Crew'),
      badge,
      detail: input.crew.detail,
      tone: crewNeedsInput > 0 ? 'warning' : 'accent',
      expandable: true,
      autoExpand: crewNeedsInput > 0,
      closesOnOutsidePress: crewNeedsInput === 0,
    })
  }

  if (input.status) {
    entries.push({
      kind: 'status',
      id: `status:${input.status.id}`,
      label: input.status.label,
      detail: input.status.detail,
      tone: 'neutral',
      expandable: Boolean(input.status.detail),
      autoExpand: false,
      closesOnOutsidePress: true,
    })
  }

  if (input.checklist && input.checklist.total > 0) {
    entries.push({
      kind: 'checklist',
      id: `checklist:${input.checklist.id}`,
      label: input.checklist.label ?? 'Checklist',
      badge: `${input.checklist.completed}/${input.checklist.total}`,
      tone: input.checklist.unfinished ? 'warning' : 'neutral',
      expandable: true,
      autoExpand: false,
      closesOnOutsidePress: true,
    })
  }

  if (input.queue && input.queue.count > 0) {
    entries.push({
      kind: 'queue',
      id: `queue:${input.queue.id}`,
      label: input.queue.label ?? 'Queue',
      badge: String(input.queue.count),
      tone: (input.queue.pausedCount ?? 0) > 0 ? 'warning' : 'neutral',
      expandable: true,
      autoExpand: false,
      closesOnOutsidePress: true,
    })
  }

  if (input.goal) {
    entries.push({
      kind: 'goal',
      id: `goal:${input.goal.id}`,
      label: input.goal.label ?? 'Goal',
      badge: input.goal.rounds > 0 ? String(input.goal.rounds) : undefined,
      tone: input.goal.status === 'paused' ? 'warning' : 'neutral',
      expandable: true,
      autoExpand: false,
      closesOnOutsidePress: true,
    })
  }

  if (entries.length === 0) {
    return {
      entries: [],
      face: null,
      secondary: [],
      suffix: null,
      expandable: false,
      wide: false,
    }
  }

  // Promote an explicitly deep-linked approval ahead of an unrelated question when targeted.
  if (input.approval?.targeted && !input.question?.targeted) {
    const approvalIndex = entries.findIndex((entry) => entry.kind === 'approval')
    if (approvalIndex > 0) {
      const [approvalEntry] = entries.splice(approvalIndex, 1)
      if (approvalEntry) entries.unshift(approvalEntry)
    }
  }

  const face = entries[0] ?? null
  const secondary = entries.slice(1)
  const expandable = Boolean(
    face && (face.expandable || secondary.some((entry) => entry.expandable)),
  )
  const suffix =
    secondary.find((entry) => entry.kind === 'checklist' || entry.kind === 'queue') ??
    secondary[0] ??
    null

  return {
    entries,
    face,
    secondary,
    suffix,
    expandable,
    wide: Boolean(face && WIDE_KINDS.has(face.kind)),
  }
}

/**
 * Resolves whether the pill panel should be expanded for the active face.
 * Explicit user toggles stay bound to `face.id`; when a new blocking request
 * takes the pill, its own `autoExpand` default takes over automatically.
 */
export function resolveComposerPillOpen(
  model: ComposerPillModel,
  toggle: ComposerPillToggle | null,
): boolean {
  if (!model.face || !model.expandable) return false
  if (toggle && toggle.key === model.face.id) return toggle.open
  return model.face.autoExpand
}

/** Formats an elapsed run duration cleanly with tabular digits (e.g. `12s`, `2m 5s`). */
export function formatComposerPillElapsed(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000))
  if (totalSeconds < 60) return `${totalSeconds}s`
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) return `${hours}h ${minutes}m`
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`
}
