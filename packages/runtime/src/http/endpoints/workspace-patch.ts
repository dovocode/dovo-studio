import {
  canChangeTaskCheckout,
  decode,
  patchSchema,
  workspaceSchema,
  taskMetadataSchema,
  taskFamilyIds,
  SCRATCH_PROJECT_ID,
  type WorkspacePatch,
  type WorkspacePatchResult,
} from '@dovo/protocol'
import type { Services } from '../../services.js'
import { HttpError } from '../../errors.js'
import {
  automationResultSchemaIssues,
  automationWorkspace,
  validateAutomation,
} from '../../jobs/validation.js'
import {
  recordRoutineChange,
  routineChangeSource,
  type RoutineActor,
} from '../../jobs/routine-provenance.js'

/** Filesystem preparation is idempotent and stays outside SQLite transactions. `actor` records
 * who changed a routine; the record commits with the change. */
export async function patchWorkspace(
  s: Services,
  input: unknown,
  deviceId: string,
  id?: string,
  actor?: RoutineActor,
): Promise<WorkspacePatchResult> {
  const requested = decode(patchSchema, input)
  // Validate an agent's claimed source before anything is written.
  const source =
    actor && requested.collection === 'automations'
      ? routineChangeSource(s.store, actor)
      : undefined
  let preparationError: unknown
  try {
    const patch = s.store.previewPatch(requested)
    if (patch.collection === 'repositories' && patch.id === SCRATCH_PROJECT_ID) {
      if (!requested.create || Object.keys(requested.changes).length)
        throw new HttpError(400, 'The scratch workspace is managed by Dovo')
      await s.scratch.ensure()
    } else if (patch.collection === 'tasks') {
      const candidate =
        patch.create && typeof patch.create === 'object' && 'repositoryId' in patch.create
          ? patch.create.repositoryId
          : patch.changes.repositoryId?.after
      if (candidate === SCRATCH_PROJECT_ID) await s.scratch.ensure()
    }
  } catch (error) {
    preparationError = error
  }
  const run = () =>
    s.store.transaction(() => {
      if (preparationError) throw preparationError
      const find = () => s.store.get().automations.find((item) => item.id === requested.id)
      const before = source && find()
      const result = apply(s, requested)
      const after = source && find()
      if (source && after) recordRoutineChange(s.db, before, after, source)
      return result
    })
  const settle = (
    reason: 'acknowledged' | 'interrupted' | 'rejected',
    error?: string,
  ): WorkspacePatchResult => {
    const host =
      s.store.get()[requested.collection].find((item) => item.id === requested.id) ?? null
    const message =
      reason === 'interrupted'
        ? 'The runtime retained its current state after an interrupted older edit.'
        : error
    const recoveryId =
      reason === 'acknowledged' ? undefined : s.store.preserveEdit(requested, host, message)
    return {
      revision: s.store.version(),
      runtimeInstanceId: s.instanceId,
      reconciled: true,
      outcome: reason === 'interrupted' ? 'reconciled' : reason,
      reason: message,
      recoveryId,
    }
  }
  const result = s.store.transaction(() =>
    id
      ? s.mutations.executeWorkspace(
          deviceId,
          id,
          { method: 'PATCH', path: '/api/workspace', input },
          run,
          settle,
        )
      : run(),
  )
  // A replay acknowledges the current runtime's cursor, even if the original
  // receipt was written before a restart. The operation's resolution stays intact.
  const value = { ...result, revision: s.store.version(), runtimeInstanceId: s.instanceId }
  if (requested.collection === 'repositories' && value.outcome !== 'rejected')
    s.approvals.applyWebRules()
  if (
    requested.collection === 'tasks' &&
    value.outcome !== 'rejected' &&
    (requested.create !== undefined ||
      'repositoryId' in requested.changes ||
      'execution' in requested.changes ||
      'worktreeFromOrigin' in requested.changes ||
      'worktreeBaseBranch' in requested.changes)
  ) {
    const task = s.store.get().tasks.find((item) => item.id === requested.id)
    if (
      task &&
      canChangeTaskCheckout(task) &&
      task.execution === 'worktree' &&
      !task.existingWorktreePath &&
      !task.pullRequest &&
      !task.worktreeIncludeChanges
    ) {
      s.checkouts.maybeWarmStandby(task.repositoryId, {
        fromOrigin: !task.worktreeBaseBranch && !!task.worktreeFromOrigin,
      })
    }
  }
  return value
}
function apply(s: Services, requested: WorkspacePatch): WorkspacePatchResult {
  const patch = s.store.previewPatch(requested)
  if (!(patch.collection === 'repositories' && patch.id === SCRATCH_PROJECT_ID)) {
    if (patch.collection === 'automations') {
      const current = s.store.get().automations.find((item) => item.id === patch.id)
      const source = patch.create ?? current
      if (source && typeof source === 'object') {
        const definition = decode(workspaceSchema.fields.automations.schema.value, {
          ...source,
          ...Object.fromEntries(
            Object.entries(patch.changes).map(([key, change]) => [key, change.after ?? undefined]),
          ),
        })
        const schemaIssue = automationResultSchemaIssues(definition)[0]
        if (schemaIssue) throw new HttpError(400, schemaIssue)
        if (
          current?.nodes.some(
            (node) =>
              node.data.pipelineWait &&
              definition.nodes.some((next) => next.id === node.id && !next.data.pipelineWait),
          )
        )
          throw new HttpError(409, 'Update this client before editing the CI gate.')
        if (current && (definition.enabled || current.enabled))
          validateAutomation(definition, automationWorkspace(s.store))
      }
    }
    if (
      patch.collection === 'tasks' &&
      (patch.create !== undefined || s.store.get().tasks.some((task) => task.id === patch.id))
    ) {
      const tasks = s.store.get().tasks
      const current = tasks.find((task) => task.id === patch.id)
      if (current && patch.changes.archived?.after === false) {
        const family = taskFamilyIds(tasks, patch.id)
        for (const task of tasks)
          if (task.archivedAt && family.has(task.id)) s.tasks.requireNoDeletionReservation(task.id)
      }
      s.tasks.requireCheckoutReferencesAvailable(
        decode(taskMetadataSchema, {
          ...(patch.create ?? current),
          ...Object.fromEntries(
            Object.entries(patch.changes).map(([key, change]) => [key, change.after ?? undefined]),
          ),
        }),
      )
    }
    const { reconciled } = s.store.patch(requested)
    return {
      revision: s.store.version(),
      runtimeInstanceId: s.instanceId,
      reconciled,
      outcome: reconciled ? 'reconciled' : 'applied',
    }
  }
  return { revision: s.store.version(), runtimeInstanceId: s.instanceId, outcome: 'applied' }
}
