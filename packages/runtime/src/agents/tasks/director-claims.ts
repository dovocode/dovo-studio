import { randomUUID } from 'node:crypto'
import { Schema } from 'effect'
import { runClientEffect } from '@dovo/client-runtime'
import {
  agentSchema,
  CAPTAIN_MAX_ATTACHED,
  createRuntimeClient,
  decode,
  directorClaimSchema,
  directorReleaseResultSchema,
  detectSecretLeak,
  isDirector,
  permissionPolicyWithinCeiling,
  type CaptainConfig,
  type CaptainCrewRef,
  type DirectorClaim,
  type DirectorClaimRequest,
  type DirectorClaimItemResult,
  type DirectorReleaseRequest,
  type PermissionPolicy,
  type TaskSummary,
} from '@dovo/protocol'
import { HttpError, errorMessage } from '../../errors.js'
import type { Services } from '../../services.js'
import { studioComputer } from '../../studio/peers.js'

export function requireDirector(s: Services, id: string, expectedRevision?: string) {
  const task = s.store.taskSummary(id)
  if (!task.captain || !isDirector(task) || task.replica || task.archived || task.archivedAt)
    throw new HttpError(409, 'Enable Director mode on an active local thread first.')
  if (expectedRevision !== undefined && task.captain.revision !== expectedRevision)
    throw new HttpError(409, 'Director settings changed. Refresh and retry.')
  return { ...task, captain: task.captain }
}

export function changeDirector(s: Services, id: string, patch: Partial<CaptainConfig>) {
  const now = new Date().toISOString()
  const revision = randomUUID()
  s.store.updateTask(id, (t) => {
    if (!t.captain) throw new HttpError(409, 'Director settings are missing.')
    return {
      ...t,
      captain: { ...t.captain, ...patch, updatedAt: now, revision },
      updatedAt: now,
    }
  })
  return revision
}

function local(s: Services, runtimeId: string) {
  return runtimeId === 'local' || runtimeId === s.runtimeId
}

const peerSchema = Schema.Struct({
  action: Schema.Literals(['claim', 'detach', 'steer', 'notice']),
  runtimeId: Schema.String,
  threadId: Schema.String,
  directorRuntimeId: Schema.String,
  directorTaskId: Schema.String,
  directorTitle: Schema.optional(Schema.String),
  claimId: Schema.optional(Schema.String),
  forceTransfer: Schema.optional(Schema.Boolean),
  message: Schema.optional(Schema.String),
  messageId: Schema.optional(Schema.String),
  permissions: Schema.optional(
    Schema.Struct({
      provider: agentSchema.fields.provider,
      permission: agentSchema.fields.permission,
      approvalPolicy: agentSchema.fields.approvalPolicy,
      sandboxMode: agentSchema.fields.sandboxMode,
    }),
  ),
})
type PeerCommand = typeof peerSchema.Type

function pairedClient(s: Services, runtimeId: string) {
  const peer = studioComputer(s, runtimeId)?.peer
  if (!peer || peer.connection.runtimeId !== runtimeId)
    throw new HttpError(409, 'Pair this computer before managing its threads.')
  return createRuntimeClient(peer.connection)
}

async function peerRequest(
  s: Services,
  runtimeId: string,
  command: PeerCommand | DirectorReleaseRequest,
) {
  const client = pairedClient(s, runtimeId)
  const path = 'target' in command ? '/api/tasks/director/release' : '/api/tasks/director/peer'
  return runClientEffect(
    client.requestEffect(path, command, Schema.Unknown, { method: 'POST', timeoutMs: 10000 }),
  )
}

const releasedClaimMessage = 'The worker released or transferred this claim.'

// A worker can detach before the Director receives the claim ID. Keep releases only
// for the lifetime of the requests that could still return that ID.
const pendingClaims = new Set<{
  services: Services
  directorId: string
  threadId: string
  revision: string
  replacingClaimId?: string
  released: Set<string>
}>()

function detach(s: Services, directorId: string, claimId: string) {
  const task = s.store.get().tasks.find((t) => t.id === directorId)
  const refs = task?.captain?.attached
  if (!task?.captain || !refs?.some((r) => r.claimId === claimId)) return
  const attached = refs.filter((r) => r.claimId !== claimId)
  const revision = changeDirector(s, directorId, { attached })
  for (const ref of refs)
    if (ref.claimId === claimId && !local(s, ref.runtimeId)) {
      const watch = s.threadWatch
        .list(directorId)
        .find((w) => w.runtimeId === ref.runtimeId && w.threadId === ref.threadId)
      if (watch?.observationOnly) s.threadWatch.stop(directorId, ref.runtimeId, ref.threadId)
    }
  return { previous: task.captain.revision, revision }
}

function detachPrevious(s: Services, workerId: string, claim: DirectorClaim) {
  if (local(s, claim.directorRuntimeId)) return detach(s, claim.directorTaskId, claim.claimId)
  queueMicrotask(() => {
    if (
      s.store.get().tasks.find((t) => t.id === workerId)?.directorClaim?.claimId === claim.claimId
    )
      return
    void peerRequest(s, claim.directorRuntimeId, {
      action: 'detach',
      runtimeId: claim.directorRuntimeId,
      threadId: workerId,
      directorRuntimeId: claim.directorRuntimeId,
      directorTaskId: claim.directorTaskId,
      claimId: claim.claimId,
    }).catch(() => {})
  })
}

function eligibleWorker(s: Services, id: string) {
  const t = s.store.taskSummary(id)
  if (
    t.captain?.enabled ||
    t.bot ||
    t.botJob ||
    t.replica ||
    t.archived ||
    t.archivedAt ||
    t.delegation ||
    t.spawnParent ||
    t.example
  )
    throw new HttpError(409, 'Only independent, active worker threads can be managed.')
  return t
}

function claimWorker(s: Services, input: PeerCommand): DirectorClaim {
  const { threadId, directorRuntimeId, directorTaskId } = input
  if (local(s, directorRuntimeId) && threadId === directorTaskId)
    throw new HttpError(409, 'A Director cannot manage itself.')
  const worker = eligibleWorker(s, threadId)
  const prior = worker.directorClaim
  if (prior) {
    if (prior.directorRuntimeId === directorRuntimeId && prior.directorTaskId === directorTaskId) {
      if (!prior.pausedByUser) return prior
    } else if (!input.forceTransfer)
      throw new HttpError(409, 'This thread is already managed by another Director.')
    detachPrevious(s, threadId, prior)
  }
  const claimId = randomUUID()
  const claim = decode(directorClaimSchema, {
    directorRuntimeId,
    directorTaskId,
    directorTitle: input.directorTitle?.slice(0, 200),
    claimId,
    generation: s.directors.nextGeneration(threadId, claimId, prior?.generation),
    claimedAt: new Date().toISOString(),
    pausedByUser: false,
  })
  s.store.updateTask(threadId, (t) => ({ ...t, directorClaim: claim }))
  return claim
}

function releaseWorker(s: Services, worker: TaskSummary) {
  const claim = worker.directorClaim
  if (!claim) return
  s.store.updateTask(worker.id, (t) => ({ ...t, directorClaim: undefined }))
  s.directors.release(worker.id, claim.claimId)
  detachPrevious(s, worker.id, claim)
}

export function releaseManagement(s: Services, task: TaskSummary) {
  s.captainWake.cancelClaim(task.id)
  s.captainWake.clear(task.id)
  const inbox = task.subagentInbox?.filter(
    (entry) => !/^director-(claim|reminder|watch):/.test(entry.id),
  )
  if (inbox?.length !== task.subagentInbox?.length)
    s.store.updateTask(task.id, (t) => ({ ...t, subagentInbox: inbox }))
  for (const worker of s.store.get().tasks) {
    const claim = worker.directorClaim
    if (claim && local(s, claim.directorRuntimeId) && claim.directorTaskId === task.id)
      releaseWorker(s, worker)
  }
  for (const ref of task.captain?.attached ?? []) {
    if (ref.mode !== 'managed' || !ref.claimId) continue
    detach(s, task.id, ref.claimId)
    if (!local(s, ref.runtimeId))
      queueMicrotask(() => {
        const owner = s.store.get().tasks.find((t) => t.id === task.id)
        if (owner?.captain?.attached?.some((link) => link.claimId === ref.claimId)) return
        void peerRequest(s, ref.runtimeId, {
          target: { runtimeId: ref.runtimeId, threadId: ref.threadId },
          claimId: ref.claimId,
        }).catch(() => {})
      })
  }
}

export function removeDirectorLinks(s: Services, ids: ReadonlySet<string>) {
  for (const id of ids) {
    const t = s.store.taskSummary(id)
    if (t.captain) releaseManagement(s, t)
    if (t.directorClaim) releaseWorker(s, t)
    s.directors.forget(id)
  }
  for (const task of s.store.get().tasks) {
    const refs = task.captain?.attached
    if (!refs || task.replica || ids.has(task.id)) continue
    const attached = refs.filter((ref) => !local(s, ref.runtimeId) || !ids.has(ref.threadId))
    if (attached.length !== refs.length) changeDirector(s, task.id, { attached })
  }
}

function attachManaged(
  s: Services,
  id: string,
  ref: CaptainCrewRef,
  claim: DirectorClaim,
  expectedRevision?: string,
) {
  const task = requireDirector(s, id, expectedRevision)
  const attached = (task.captain.attached ?? []).filter(
    (r) =>
      r.threadId !== ref.threadId ||
      (local(s, r.runtimeId) ? s.runtimeId : r.runtimeId) !== ref.runtimeId,
  )
  if (attached.length >= CAPTAIN_MAX_ATTACHED)
    throw new HttpError(409, 'Director attachment limit reached.')
  return changeDirector(s, id, {
    attached: [...attached, { ...ref, mode: 'managed', claimId: claim.claimId }],
  })
}

const workerSnapshotSchema = Schema.Struct({
  directorTakeoverSupported: Schema.optional(Schema.Boolean),
  workspace: Schema.Struct({
    tasks: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        directorClaim: Schema.optional(directorClaimSchema),
      }),
    ),
  }),
})

async function readWorkerClaim(s: Services, { runtimeId, threadId }: CaptainCrewRef) {
  const client = pairedClient(s, runtimeId)
  const snapshot = await runClientEffect(
    client.requestEffect('/api/snapshot?scope=threads', undefined, workerSnapshotSchema, {
      method: 'GET',
      timeoutMs: 10000,
    }),
  )
  if (!snapshot.directorTakeoverSupported)
    throw new HttpError(409, 'Update the worker runtime to support Director management.')
  return snapshot.workspace.tasks.find((task) => task.id === threadId)?.directorClaim
}

async function claimRemote(
  s: Services,
  command: PeerCommand,
  ref: CaptainCrewRef,
  revision: string,
) {
  const { runtimeId, threadId, directorTaskId: directorId } = command
  const prior = await readWorkerClaim(s, ref)
  requireDirector(s, directorId, revision)

  const pending = {
    services: s,
    directorId,
    threadId,
    revision,
    replacingClaimId: prior?.pausedByUser ? prior.claimId : undefined,
    released: new Set<string>(),
  }
  pendingClaims.add(pending)
  let claimId: string | undefined
  try {
    const claim = decode(directorClaimSchema, await peerRequest(s, runtimeId, command))
    claimId = claim.claimId
    requireDirector(s, directorId, pending.revision)
    // The worker can release locally even if it has no pairing back to this Director.
    const current = pending.released.has(claimId) ? undefined : await readWorkerClaim(s, ref)
    if (
      pending.released.has(claimId) ||
      current?.claimId !== claimId ||
      current.generation !== claim.generation ||
      current.directorRuntimeId !== s.runtimeId ||
      current.directorTaskId !== directorId
    )
      throw new HttpError(409, releasedClaimMessage)
    return { claim, revision: attachManaged(s, directorId, ref, claim, pending.revision) }
  } catch (error) {
    // An idempotent retry may have returned a claim already attached by another request.
    const owner = s.store.get().tasks.find((task) => task.id === directorId)
    if (
      claimId &&
      !pending.released.has(claimId) &&
      !owner?.captain?.attached?.some((link) => link.claimId === claimId)
    ) {
      try {
        await peerRequest(s, runtimeId, { target: { runtimeId, threadId }, claimId })
      } catch (releaseError) {
        throw new HttpError(
          409,
          `${errorMessage(error)} Could not confirm release on the worker. ${errorMessage(releaseError)}`,
        )
      }
    }
    throw error
  } finally {
    pendingClaims.delete(pending)
  }
}

export async function claimTargets(s: Services, input: DirectorClaimRequest) {
  const director = requireDirector(s, input.taskId, input.expectedRevision)
  let revision = director.captain.revision
  const results: DirectorClaimItemResult[] = []
  for (const target of input.targets) {
    const { threadId } = target
    const runtimeId = local(s, target.runtimeId) ? s.runtimeId : target.runtimeId
    const ref = { runtimeId, threadId, addedAt: new Date().toISOString() }
    const command: PeerCommand = {
      action: 'claim',
      runtimeId,
      threadId,
      directorRuntimeId: s.runtimeId,
      directorTaskId: director.id,
      directorTitle: director.title,
      forceTransfer: input.forceTransfer,
    }
    try {
      requireDirector(s, director.id, revision)
      const result = local(s, runtimeId)
        ? s.store.transaction(() => {
            const claim = claimWorker(s, command)
            return { claim, revision: attachManaged(s, director.id, ref, claim) }
          })
        : await claimRemote(s, command, ref, revision)
      revision = result.revision
      const { claim } = result
      results.push({
        runtimeId,
        threadId,
        ok: true,
        claimId: claim.claimId,
        generation: claim.generation,
      })
    } catch (error) {
      results.push({ runtimeId, threadId, ok: false, reason: errorMessage(error) })
    }
  }
  // An earlier worker may have released while another target was still responding.
  const attached = s.store.get().tasks.find((task) => task.id === director.id)?.captain?.attached
  const current = results.map((item): DirectorClaimItemResult => {
    if (!item.ok || attached?.some((ref) => ref.claimId === item.claimId)) return item
    return {
      runtimeId: item.runtimeId,
      threadId: item.threadId,
      ok: false,
      reason: releasedClaimMessage,
    }
  })
  if (current.some((item) => item.ok)) s.captainWake.scheduleClaim(director.id)
  return current
}

export async function releaseTarget(s: Services, input: DirectorReleaseRequest) {
  const { taskId, target, claimId } = input
  let released = false
  if (local(s, target.runtimeId)) {
    const worker = s.store.taskSummary(target.threadId)
    const claim = worker.directorClaim
    if (
      claim &&
      (!taskId || (claim.directorTaskId === taskId && local(s, claim.directorRuntimeId))) &&
      (!claimId || claim.claimId === claimId)
    ) {
      s.store.transaction(() => releaseWorker(s, worker))
      released = true
    }
  } else {
    if (!taskId) throw new HttpError(400, 'Release this worker on its own computer.')
    const director = requireDirector(s, taskId)
    const ref = director.captain.attached?.find(
      (r) =>
        r.runtimeId === target.runtimeId && r.threadId === target.threadId && r.mode === 'managed',
    )
    if (ref?.claimId && (!claimId || claimId === ref.claimId)) {
      released = decode(
        directorReleaseResultSchema,
        await peerRequest(s, target.runtimeId, { target, claimId: ref.claimId }),
      ).released
      detach(s, taskId, ref.claimId)
    }
  }
  const captain = taskId ? s.store.get().tasks.find((t) => t.id === taskId)?.captain : undefined
  return { ok: true as const, released, taskId, captain, revision: captain?.revision }
}

function saveNotice(s: Services, command: PeerCommand) {
  const { directorTaskId, claimId, message, messageId } = command
  if (!messageId || !message || !claimId) return
  const director = requireDirector(s, directorTaskId)
  if (
    !director.captain.attached?.some(
      (r) => r.claimId === claimId && r.threadId === command.threadId,
    )
  )
    return
  const id = 'directorSaid:' + messageId
  if (s.store.taskMessage(director.id, id)) return
  s.store.updateTaskHistory(director.id, (t) => ({
    ...t,
    messages: [
      ...t.messages,
      {
        id,
        role: 'user',
        audience: 'agent',
        createdAt: new Date().toISOString(),
        text: s.secretScrubber.scrub(message, true).slice(0, 500),
      },
    ],
  }))
}

export function humanPreemption(s: Services, id: string, messageId: string, text: string) {
  const claim = s.store.taskSummary(id).directorClaim
  if (!claim) return
  s.store.updateTask(id, (t) => ({ ...t, directorClaim: { ...claim, pausedByUser: true } }))
  const clean = s.secretScrubber.scrub(text, true)
  const message = (
    'Human took over ' +
    id +
    '. Steering paused. ' +
    (detectSecretLeak(clean) ? '[private message]' : clean)
  ).slice(0, 500)
  const command: PeerCommand = {
    ...claim,
    action: 'notice',
    runtimeId: claim.directorRuntimeId,
    threadId: id,
    message,
    messageId,
  }
  if (local(s, claim.directorRuntimeId)) {
    const owner = s.store.get().tasks.find((t) => t.id === claim.directorTaskId)
    if (owner?.captain?.enabled && !owner.archivedAt && !owner.archived) saveNotice(s, command)
  } else
    queueMicrotask(() => {
      const current = s.store.get().tasks.find((t) => t.id === id)?.directorClaim
      if (current?.claimId === claim.claimId && current.pausedByUser)
        void peerRequest(s, claim.directorRuntimeId, command).catch(() => {})
    })
}

function authorizeSteering(s: Services, input: PeerCommand) {
  const worker = eligibleWorker(s, input.threadId)
  const claim = worker.directorClaim
  if (
    !claim ||
    claim.claimId !== input.claimId ||
    claim.directorRuntimeId !== input.directorRuntimeId ||
    claim.directorTaskId !== input.directorTaskId ||
    claim.pausedByUser ||
    worker.queuePaused
  )
    throw new HttpError(409, 'An active, unpaused claim by this Director is required.')
  const agent = s.store.taskAgent(worker)
  if (!input.permissions || !agent || !permissionPolicyWithinCeiling(input.permissions, agent))
    throw new HttpError(403, 'Worker permissions exceed the Director’s access.')
  return claim
}

async function steerWorker(s: Services, input: PeerCommand) {
  const claim = authorizeSteering(s, input)
  if (!input.message?.trim() || !input.messageId) throw new HttpError(400, 'Provide a message.')
  return runClientEffect(
    s.tasks.sendFromAgentEffect(
      input.threadId,
      input.messageId,
      input.message,
      {
        kind: 'thread',
        runtimeId: claim.directorRuntimeId,
        threadId: claim.directorTaskId,
        title: claim.directorTitle ?? 'Director',
      },
      () => authorizeSteering(s, input),
    ),
  )
}

export async function steerManaged(
  s: Services,
  id: string,
  permissions: PermissionPolicy,
  threadId: string,
  message: string,
  runtimeId = s.runtimeId,
) {
  const task = requireDirector(s, id)
  const ref = task.captain.attached?.find(
    (r) =>
      r.runtimeId === (local(s, runtimeId) ? s.runtimeId : runtimeId) &&
      r.threadId === threadId &&
      r.mode === 'managed',
  )
  if (!ref?.claimId) throw new HttpError(403, 'This Director does not manage that thread.')
  const command: PeerCommand = {
    action: 'steer',
    directorTaskId: id,
    directorRuntimeId: s.runtimeId,
    runtimeId: ref.runtimeId,
    threadId,
    claimId: ref.claimId,
    message,
    messageId: randomUUID(),
    permissions,
  }
  return local(s, runtimeId) ? steerWorker(s, command) : peerRequest(s, runtimeId, command)
}

export async function peerDirectorAction(s: Services, raw: unknown) {
  const input = decode(peerSchema, raw)
  if (input.runtimeId !== s.runtimeId) throw new HttpError(409, 'Wrong worker computer.')
  switch (input.action) {
    case 'claim':
      if (local(s, input.directorRuntimeId)) throw new HttpError(400, 'Use the local claim route.')
      return s.store.transaction(() => claimWorker(s, input))
    case 'steer':
      return steerWorker(s, input)
    case 'detach':
      if (input.claimId) {
        const change = detach(s, input.directorTaskId, input.claimId)
        for (const pending of pendingClaims) {
          if (
            pending.services !== s ||
            pending.directorId !== input.directorTaskId ||
            pending.threadId !== input.threadId
          )
            continue
          pending.released.add(input.claimId)
          // Resuming a paused worker retires its previous claim before returning the new one.
          if (change?.previous === pending.revision && input.claimId === pending.replacingClaimId)
            pending.revision = change.revision
        }
      }
      return { ok: true }
    case 'notice':
      saveNotice(s, input)
      return { ok: true }
  }
}
