import { createHash } from 'node:crypto'
import { Schema } from 'effect'
import {
  acpHarnessName,
  canonicalHandoffJson,
  continueHarnessSchema,
  decode,
  resolveTaskAgent,
  portableThreadSchema,
  SCRATCH_PROJECT_ID,
  type Attachment,
  type PortableThread,
} from '@dovo/protocol'
import type { Services } from '../../services.js'
import { liveShellTitles } from '../../terminal/checkout-terminals.js'
import { HttpError } from '../../errors.js'
import { sideConversations } from './thread-move-review.js'
import { validateDefaultHarness } from '../../storage/runtime-defaults.js'

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

const activeHarnessHandoffs = new WeakMap<
  Services['db'],
  Map<string, { identity: string; stop: boolean; promise: Promise<{ ok: true }> }>
>()

function inFlightHarnessHandoffs(db: Services['db']) {
  let map = activeHarnessHandoffs.get(db)
  if (!map) {
    map = new Map()
    activeHarnessHandoffs.set(db, map)
  }
  return map
}

/** `run` lets a pending Bot change deliver its queue. `hold` keeps it as paused drafts. */
type QueuedInput = 'refuse' | 'run' | 'hold'

export function requireHandoffInputIdle(
  s: Services,
  id: string,
  queuedInput: QueuedInput = 'refuse',
) {
  const task = s.store.taskSummary(id)
  if (
    (queuedInput === 'refuse' && task.queue?.length) ||
    (queuedInput !== 'run' && task.subagentInbox?.length)
  )
    throw new HttpError(409, 'Finish or remove queued input before continuing elsewhere.')
  if (task.draftTurnSettings)
    throw new HttpError(
      409,
      'Clear next-message overrides before continuing elsewhere. Your draft is saved.',
    )
  s.jobs.requireTaskIdle(id)
}

/** A handoff captures a closed execution boundary, never a live provider session. */
export async function withThreadCheckpoint<T>(
  s: Services,
  id: string,
  requestId: string,
  stop: boolean,
  action: (checkpoint: string | undefined, cwd: string) => Promise<T>,
  queuedInput: QueuedInput = 'refuse',
) {
  const reservation = s.tasks.reserveDeletion([id])
  try {
    const task = s.store.taskSummary(id)
    if (queuedInput === 'run' && !task.bot)
      throw new HttpError(409, 'Only a pending Bot change can keep queued input.')
    if (task.machineHandoff && task.machineHandoff.id !== requestId)
      throw new HttpError(409, 'Finish or cancel this thread’s existing transfer first.')
    if (task.delegation || task.sideThread || task.importedCodexSession || task.importedPiSession)
      throw new HttpError(
        409,
        'Imported sessions and child threads must stay with their original execution. Use a new independent thread.',
      )
    // A Bot can have a fresh conversation but retain the previous provider lock.
    if (task.status === 'draft' && !task.bot)
      throw new HttpError(
        409,
        'Choose the harness or computer in the draft settings before starting this thread.',
      )
    requireHandoffInputIdle(s, id, queuedInput)
    await s.tasks.stopForHandoff(id, stop, reservation)
    s.jobs.requireTaskIdle(id)
    if (s.terminals.list().some((terminal) => terminal.taskId === id && !terminal.exited))
      throw new HttpError(409, 'Close this thread’s terminals before continuing elsewhere.')
    const cwd =
      task.bot && task.repositoryId === SCRATCH_PROJECT_ID
        ? await s.scratch.directory(id)
        : await s.checkouts.fileDirectory(id)
    return await s.tasks.withCheckoutMutation(cwd, async () => {
      if ((await liveShellTitles(s, cwd)).length)
        throw new HttpError(
          409,
          'Close the terminals using this checkout before continuing elsewhere.',
        )
      s.tasks.requireIdle(id, reservation)
      if (s.store.taskSummary(id).runPhase === 'finalizing')
        throw new HttpError(409, 'Finish saving changes for this turn before continuing elsewhere.')
      requireHandoffInputIdle(s, id, queuedInput)
      const checkpoint = (await s.git.isRepository(cwd))
        ? await s.git.snapshot(cwd, `refs/dovo/handoffs/${requestId}`)
        : undefined
      requireHandoffInputIdle(s, id, queuedInput)
      return action(checkpoint, cwd)
    })
  } finally {
    s.tasks.releaseDeletion([id], reservation)
  }
}

export async function continueHarness(
  s: Services,
  input: typeof continueHarnessSchema.Type,
  guard?: () => void,
  runQueuedInput = false,
) {
  const normalized = decode(continueHarnessSchema, input)
  const queuedInput = runQueuedInput ? 'run' : normalized.keepQueue ? 'hold' : 'refuse'
  validateDefaultHarness(normalized.harness)
  // Keep the stored receipt hash identical to older runtimes for rollback compatibility,
  // while matching retries whose key order or stop flag changed after a lost reply.
  const storedFingerprint = sha256(JSON.stringify(normalized))
  const identity = sha256(
    canonicalHandoffJson({
      id: normalized.id,
      requestId: normalized.requestId,
      harness: normalized.harness,
    }),
  )
  const acceptedFingerprints = new Set([
    identity,
    ...[normalized, input].flatMap((payload) =>
      [true, false].flatMap((stop) =>
        [payload.keepQueue, undefined].flatMap((keepQueue) => {
          const retried = { ...payload, stop, keepQueue }
          return [sha256(JSON.stringify(retried)), sha256(canonicalHandoffJson(retried))]
        }),
      ),
    ),
  ])
  const key = `harness-handoff:${normalized.requestId}`
  const receipt = () => {
    const row = s.db.prepare('SELECT value FROM documents WHERE id=?').get(key)
    if (!row) return false
    const saved = decode(portableReceiptSchema, row)
    if (!acceptedFingerprints.has(saved.value))
      throw new HttpError(409, 'This handoff ID belongs to another request.')
    return true
  }
  if (receipt()) return { ok: true as const }
  const inFlight = inFlightHarnessHandoffs(s.db)
  const existing = inFlight.get(normalized.requestId)
  if (existing) {
    if (existing.identity !== identity)
      throw new HttpError(409, 'This handoff ID belongs to another request.')
    if (existing.stop || !normalized.stop) return existing.promise
    await existing.promise.catch(() => undefined)
    if (receipt()) return { ok: true as const }
    const nextExisting = inFlight.get(normalized.requestId)
    if (nextExisting) {
      if (nextExisting.identity !== identity)
        throw new HttpError(409, 'This handoff ID belongs to another request.')
      return nextExisting.promise
    }
  }
  if (s.store.taskSummary(normalized.id).machineHandoff)
    throw new HttpError(
      409,
      'Finish or cancel this thread’s computer transfer before changing its harness.',
    )
  const run = (async () => {
    await withThreadCheckpoint(
      s,
      normalized.id,
      normalized.requestId,
      normalized.stop,
      async (checkpoint) => {
        if (receipt()) return
        guard?.()
        await s.tasks.releaseProviderForHandoff(normalized.id)
        requireHandoffInputIdle(s, normalized.id, queuedInput)
        guard?.()
        const harnessLabel = acpHarnessName(normalized.harness, s.acpInstallations.list())
        s.store.transaction(() => {
          s.store.updateTask(normalized.id, (task) => ({
            ...task,
            agentId: '',
            agentName: undefined,
            agentIcon: undefined,
            harness: normalized.harness,
            harnessCustomized: true,
            agentOverrides: undefined,
            modelSelection: undefined,
            modelSelectionDifficulty: undefined,
            providerLock: normalized.harness.provider,
            harnessHandoff: {
              id: normalized.requestId,
              provider: normalized.harness.provider,
              ...(harnessLabel ? { harnessLabel } : {}),
              createdAt: new Date().toISOString(),
              checkpoint,
            },
            sessionId: undefined,
            sessionAgentId: undefined,
            contextUsage: undefined,
            subagents: undefined,
            nativeGoal: undefined,
            nativeGoalSupported: undefined,
            consumedMessageIds: undefined,
            runAttempt: undefined,
            activeRunId: undefined,
            runPhase: undefined,
            restartRecovery: undefined,
            quotaContinuation: undefined,
            error: undefined,
            status: 'review',
            ...(queuedInput === 'hold'
              ? {
                  queue: task.queue?.map((message) => ({
                    ...message,
                    paused: true,
                    steering: undefined,
                  })),
                }
              : {}),
          }))
          s.db.prepare('INSERT INTO documents (id,value) VALUES (?,?)').run(key, storedFingerprint)
        })
        s.activity.add(
          'task',
          normalized.id,
          `Continue with ${harnessLabel ?? normalized.harness.provider} in a fresh session. Saved history and checklist retained.`,
        )
      },
      queuedInput,
    )
    return { ok: true as const }
  })()
  inFlight.set(normalized.requestId, { identity, stop: normalized.stop, promise: run })
  try {
    return await run
  } finally {
    if (inFlight.get(normalized.requestId)?.promise === run) inFlight.delete(normalized.requestId)
  }
}

const portableReceiptSchema = Schema.Struct({ value: Schema.String })

export function portableThread(s: Services, id: string): PortableThread {
  const task = s.store.task(id)
  const agent = resolveTaskAgent(task, s.store.get().agents)
  if (!agent) throw new HttpError(409, 'Choose a harness before moving this thread.')
  const resolvedAttachments = new Map<string, Attachment | null>()
  const resolveAttachment = (file: Attachment, required: boolean): Attachment | undefined => {
    let cached = resolvedAttachments.get(file.id)
    if (cached === undefined) {
      try {
        const saved = s.attachments.read(id, file.id)
        cached = {
          ...saved.attachment,
          size: Buffer.from(saved.data, 'base64').length,
        }
      } catch (error) {
        if (error instanceof HttpError && (error.status === 404 || error.status === 400)) {
          cached = null
        } else {
          throw error
        }
      }
      resolvedAttachments.set(file.id, cached)
    }
    if (!cached) {
      if (required)
        throw new HttpError(
          409,
          `Unsent draft attachment "${file.name}" is missing on this computer. Remove or reattach it before moving this thread.`,
        )
      return undefined
    }
    return cached
  }
  const resolveAttachmentList = (files: Attachment[] | undefined, required: boolean) => {
    if (!files) return undefined
    const seen = new Set<string>()
    const result: Attachment[] = []
    for (const file of files) {
      if (seen.has(file.id)) continue
      seen.add(file.id)
      const resolved = resolveAttachment(file, required)
      if (resolved) result.push(resolved)
    }
    return result
  }
  return decode(portableThreadSchema, {
    sourceRuntimeId: s.runtimeId,
    sourceTaskId: id,
    title: task.title,
    createdAt: task.createdAt,
    messages: task.messages.map((message) => ({
      ...message,
      turnSettings: undefined,
      attachments: resolveAttachmentList(message.attachments, false),
    })),
    // Checkpoint refs and provider retry/account identities belong to the source computer.
    turns: task.turns?.map(
      ({
        checkpoint: _checkpoint,
        providerRetry: _retry,
        usageAccount: _account,
        runId: _run,
        agentId: _agent,
        ...turn
      }) => ({ ...turn, agentId: '' }),
    ),
    nativeTodos: task.nativeTodos,
    draft: task.draft,
    draftAttachments: resolveAttachmentList(task.draftAttachments, true),
    draftPlan: task.draftPlan,
    sideConversationsElsewhere: sideConversations(s, s.store.taskSummary(id)),
    provider: agent.provider,
    permission: agent.permission,
    approvalPolicy: agent.approvalPolicy,
    sandboxMode: agent.sandboxMode,
  })
}
