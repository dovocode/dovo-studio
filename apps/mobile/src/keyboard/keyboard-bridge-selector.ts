import type { RuntimeOverview, Task } from '@dovo/protocol'
import type { Runtime } from '../runtime/connection/context'
import type { KeyboardRuntimeCatalog } from './keyboard-store'

const keyboardTaskKeys = new WeakMap<Task, string>()
const structuralKeys = new WeakMap<object, string>()

function structuralKey(value: object): string {
  let key = structuralKeys.get(value)
  if (key === undefined) {
    key = JSON.stringify(value)
    structuralKeys.set(value, key)
  }
  return key
}

function sameStructural(a: object | undefined, b: object | undefined): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return structuralKey(a) === structuralKey(b)
}

/**
 * Only task metadata that affects the keyboard / Watch catalog (project usage, recent thread list,
 * and harness discovery). Ignores streamed messages, token counts, and updatedAt churn.
 */
function keyboardTaskKey(task: Task): string {
  let key = keyboardTaskKeys.get(task)
  if (key === undefined) {
    key = JSON.stringify([
      task.id,
      task.title,
      task.status,
      task.archived,
      task.archivedAt,
      task.example,
      task.sideThread,
      task.repositoryId,
      task.bot,
      task.queue?.length ?? 0,
      task.agentId,
      task.harness?.provider,
      task.harness?.model,
      task.harness?.acpInstallationId,
      task.harness?.endpoint,
    ])
    keyboardTaskKeys.set(task, key)
  }
  return key
}

function sameApprovals(
  a: readonly { id: string; taskId: string; title?: string; detail?: string }[] | undefined,
  b: readonly { id: string; taskId: string; title?: string; detail?: string }[] | undefined,
): boolean {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (
      a[i]?.id !== b[i]?.id ||
      a[i]?.taskId !== b[i]?.taskId ||
      a[i]?.title !== b[i]?.title ||
      a[i]?.detail !== b[i]?.detail
    )
      return false
  }
  return true
}

function sameQuestions(
  a:
    | readonly {
        id: string
        taskId: string
        routing?: string
        prompt: { title?: string; questions: readonly { header?: string; question?: string }[] }
      }[]
    | undefined,
  b:
    | readonly {
        id: string
        taskId: string
        routing?: string
        prompt: { title?: string; questions: readonly { header?: string; question?: string }[] }
      }[]
    | undefined,
): boolean {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const qa = a[i]
    const qb = b[i]
    if (
      qa?.id !== qb?.id ||
      qa?.taskId !== qb?.taskId ||
      qa?.routing !== qb?.routing ||
      qa?.prompt.title !== qb?.prompt.title ||
      qa?.prompt.questions[0]?.header !== qb?.prompt.questions[0]?.header ||
      qa?.prompt.questions[0]?.question !== qb?.prompt.questions[0]?.question
    )
      return false
  }
  return true
}

function sameKeyboardOverview(a: RuntimeOverview, b: RuntimeOverview): boolean {
  if (a === b) return true
  if (a.profile !== b.profile || a.connected !== b.connected) return false
  const before = a.snapshot
  const after = b.snapshot
  if (before === after) return true
  if (!before || !after) return false
  if (
    before.runtimeId !== after.runtimeId ||
    before.runtimeHost !== after.runtimeHost ||
    before.quickAiSupported !== after.quickAiSupported ||
    before.threadStartSupported !== after.threadStartSupported ||
    before.runtimeDictationSupported !== after.runtimeDictationSupported ||
    before.dictationModelSelectionSupported !== after.dictationModelSelectionSupported ||
    before.tinyAsrSupported !== after.tinyAsrSupported ||
    before.crossRuntimeDictationSupported !== after.crossRuntimeDictationSupported ||
    before.encryptedClipboardSupported !== after.encryptedClipboardSupported ||
    !sameStructural(before.defaults, after.defaults) ||
    !sameStructural(before.acpInstallations, after.acpInstallations) ||
    !sameStructural(before.workspace.repositories, after.workspace.repositories) ||
    !sameStructural(before.workspace.agents, after.workspace.agents) ||
    !sameApprovals(before.approvals, after.approvals) ||
    !sameQuestions(before.questions, after.questions)
  )
    return false
  const tasksA = before.workspace.tasks
  const tasksB = after.workspace.tasks
  return (
    tasksA === tasksB ||
    (tasksA.length === tasksB.length &&
      tasksA.every((task, index) => {
        const other = tasksB[index]
        return (
          other !== undefined &&
          (task === other || keyboardTaskKey(task) === keyboardTaskKey(other))
        )
      }))
  )
}

export const selectKeyboardBridgeRuntime = (runtime: Runtime) => ({
  profiles: runtime.profiles,
  overviews: runtime.overviews,
  selectedId: runtime.profile?.id ?? null,
  readRuntime: runtime.readRuntime,
})

export function sameKeyboardBridgeRuntime(
  a: ReturnType<typeof selectKeyboardBridgeRuntime>,
  b: ReturnType<typeof selectKeyboardBridgeRuntime>,
): boolean {
  return (
    a.selectedId === b.selectedId &&
    a.readRuntime === b.readRuntime &&
    a.profiles === b.profiles &&
    (a.overviews === b.overviews ||
      (a.overviews.length === b.overviews.length &&
        a.overviews.every(
          (entry, index) =>
            b.overviews[index] !== undefined && sameKeyboardOverview(entry, b.overviews[index]!),
        )))
  )
}

/** Stable JSON content key ignoring `updatedAt` so identical catalogs never rewrite App Group files. */
export function keyboardCatalogContentKey(catalog: KeyboardRuntimeCatalog): string {
  return JSON.stringify({ ...catalog, updatedAt: '' })
}
