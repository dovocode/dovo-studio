import {
  changeDirector,
  claimTargets,
  peerDirectorAction,
  releaseManagement,
  releaseTarget,
  requireDirector,
} from '../../agents/tasks/director-claims.js'
import { randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { Effect } from 'effect'
import {
  directorClaimRequestSchema,
  directorClaimResultSchema,
  directorReleaseRequestSchema,
  directorReleaseResultSchema,
  directorQuietRequestSchema,
  directorQuietResultSchema,
  directorNotesRequestSchema,
  directorNotesResultSchema,
  directorInitBriefRequestSchema,
  directorInitBriefResultSchema,
  CAPTAIN_MAX_ATTACHED,
  SCRATCH_PROJECT_ID,
  captainCrewRequestSchema,
  captainMigrateBotRequestSchema,
  captainPeerGrantRequestSchema,
  captainSetRequestSchema,
  captainWakeRequestSchema,
  decode,
  sameCaptainCrewRef,
  type CaptainConfig,
  type CaptainCrewRef,
  type CaptainPeerGrantResult,
} from '@dovo/protocol'
import { RuntimeServices } from '../../runtime-services.js'
import { HttpError, runtimeOperation } from '../../errors.js'
import { body } from '../support/body.js'
import { routeProgram, serviceResult } from '../support/effect.js'
import { studioComputer, studioPeers } from '../../studio/peers.js'

const CAPTAIN_PATHS = new Set([
  '/api/tasks/director/claim',
  '/api/tasks/director/release',
  '/api/tasks/director/peer',
  '/api/tasks/director/quiet',
  '/api/tasks/director/notes',
  '/api/tasks/director/init-brief',
  '/api/tasks/captain',
  '/api/tasks/captain/crew',
  '/api/tasks/captain/wake',
  '/api/tasks/captain/migrate-bot',
  '/api/tasks/captain/peer-grant',
  '/api/tasks/captain/peers',
])

export function isCaptainsRoute(path: string): boolean {
  return CAPTAIN_PATHS.has(path)
}

function normalizeOptionalText(
  value: string | null | undefined,
  current: string | undefined,
): string | undefined {
  if (value === undefined) return current
  if (value === null) return undefined
  const trimmed = value.trim()
  return trimmed.length ? trimmed : undefined
}

function ensureObservationWatches(
  s: typeof RuntimeServices.Service,
  taskId: string,
  attached: readonly CaptainCrewRef[],
) {
  for (const ref of attached) {
    const isLocal = ref.runtimeId === 'local' || ref.runtimeId === s.runtimeId
    if (isLocal) continue
    try {
      const computer = studioComputer(s, ref.runtimeId, taskId)
      const computerName = computer?.peer?.name ?? ref.runtimeId
      s.threadWatch.watch(
        taskId,
        ref.runtimeId,
        ref.threadId,
        computerName,
        undefined,
        'linked',
        false,
        false,
        undefined,
        true,
      )
    } catch {
      // Keep the attached ref; watch diagnostics will report why the peer is offline or unavailable.
    }
  }
}

function stopObservationWatches(
  s: typeof RuntimeServices.Service,
  taskId: string,
  refs?: readonly { runtimeId: string; threadId: string }[],
) {
  for (const watch of s.threadWatch.list(taskId)) {
    if (!watch.observationOnly || watch.delegated) continue
    if (
      refs &&
      !refs.some((ref) => ref.runtimeId === watch.runtimeId && ref.threadId === watch.threadId)
    ) {
      continue
    }
    try {
      s.threadWatch.stop(taskId, watch.runtimeId, watch.threadId)
    } catch {
      // Best-effort cleanup of observation watch.
    }
  }
}

function listCaptainPeers(s: typeof RuntimeServices.Service) {
  const byId = new Map<string, CaptainPeerGrantResult['peers'][number]>()
  for (const {
    runtimeId,
    name,
    address,
    updatedAt,
  } of s.retrievalPeers.listCaptainDurablePeers()) {
    byId.set(runtimeId, { runtimeId, name, address, updatedAt, durable: true })
  }
  const now = new Date().toISOString()
  for (const peer of [...s.retrievalPeers.list(false), ...studioPeers(s).list()]) {
    const runtimeId = peer.connection.runtimeId ?? peer.id
    if (!runtimeId || runtimeId === s.runtimeId) continue
    const existing = byId.get(runtimeId)
    byId.set(runtimeId, {
      runtimeId,
      name: peer.name,
      address: peer.connection.address,
      durable: existing?.durable ?? false,
      updatedAt: existing?.updatedAt ?? now,
    })
  }
  return [...byId.values()]
}

export function captainsRoute(request: IncomingMessage, path: string, agentDeviceAccess: boolean) {
  return routeProgram(
    Effect.gen(function* () {
      const s = yield* RuntimeServices
      if (agentDeviceAccess) {
        throw new HttpError(403, 'Manage Directors from a paired human client.')
      }

      const method = request.method ?? 'GET'

      if ((method === 'GET' || method === 'POST') && path === '/api/tasks/captain/peers') {
        return { ok: true as const, peers: listCaptainPeers(s) }
      }

      if (method !== 'POST') {
        throw new HttpError(405, 'Method not allowed')
      }

      if (path.startsWith('/api/tasks/director/')) {
        const raw = yield* serviceResult(body(request, 512 * 1024))
        if (path === '/api/tasks/director/peer')
          return yield* serviceResult(peerDirectorAction(s, raw))
        if (path === '/api/tasks/director/release')
          return decode(
            directorReleaseResultSchema,
            yield* serviceResult(releaseTarget(s, decode(directorReleaseRequestSchema, raw))),
          )
        if (path === '/api/tasks/director/claim') {
          const input = decode(directorClaimRequestSchema, raw)
          const results = yield* serviceResult(claimTargets(s, input))
          const { captain } = requireDirector(s, input.taskId)
          ensureObservationWatches(
            s,
            input.taskId,
            captain.attached?.filter((ref) =>
              results.some((r) => r.ok && r.claimId === ref.claimId),
            ) ?? [],
          )
          return decode(directorClaimResultSchema, {
            ok: true,
            taskId: input.taskId,
            revision: captain.revision,
            captain,
            results,
          })
        }
        if (path === '/api/tasks/director/notes') {
          const input = decode(directorNotesRequestSchema, raw)
          const task = requireDirector(s, input.taskId)
          return decode(directorNotesResultSchema, s.directors.notes(input, task.captain.briefId))
        }
        if (path === '/api/tasks/director/quiet') {
          const { taskId, action } = decode(directorQuietRequestSchema, raw)
          const task = requireDirector(s, taskId)
          const attention = task.captain.attention ?? { newsSequence: 0 }
          const captain = {
            ...task.captain,
            attention: {
              ...attention,
              ...(action === 'acknowledge'
                ? { lastViewedSequence: attention.newsSequence }
                : {
                    quietThroughSequence: action === 'quiet' ? attention.newsSequence : undefined,
                  }),
            },
          }
          s.store.updateTask(taskId, (t) => ({ ...t, captain }))
          return decode(directorQuietResultSchema, {
            ok: true,
            taskId,
            revision: captain.revision,
            captain,
          })
        }
        const { taskId, title } = decode(directorInitBriefRequestSchema, raw)
        const task = requireDirector(s, taskId)
        const briefId = task.captain.briefId ?? task.briefId
        s.store.transaction(() => {
          const id =
            briefId ??
            s.briefs.saveBrief({
              title: title?.trim() || 'Playbook',
              repositoryId: task.repositoryId,
            }).id
          if (!briefId) {
            for (const page of ['Plan', 'Notes'])
              s.briefs.store.savePage({ briefId: id, title: page, body: '# ' + page + '\n' })
          }
          if (task.captain.briefId !== id) changeDirector(s, taskId, { briefId: id })
          if (task.briefId !== id) s.store.updateTask(taskId, (t) => ({ ...t, briefId: id }))
        })
        const { captain } = requireDirector(s, taskId)
        return decode(directorInitBriefResultSchema, {
          ok: true,
          taskId,
          briefId: captain.briefId,
          revision: captain.revision,
          captain,
        })
      }

      // 1. Toggle, configure, upgrade, or demote a Director thread (works mid-run, never removes `captain`).
      if (path === '/api/tasks/captain') {
        const input = decode(
          captainSetRequestSchema,
          yield* serviceResult(body(request, 64 * 1024)),
        )
        const task = s.store.taskSummary(input.taskId)
        if (input.enabled && task.directorClaim)
          throw new HttpError(409, 'Release management before enabling Director mode.')
        if (task.bot) {
          throw new HttpError(
            409,
            'A Bot thread cannot be converted into a Director. Start a Director from the Bot instead.',
          )
        }
        if (task.replica) {
          throw new HttpError(
            409,
            'Open this thread on its owning computer to change Director mode.',
          )
        }
        if (task.archivedAt) {
          throw new HttpError(409, 'Restore this thread before changing Director mode.')
        }
        if (
          input.expectedRevision !== undefined &&
          task.captain?.revision &&
          task.captain.revision !== input.expectedRevision
        ) {
          throw new HttpError(
            409,
            'Director settings changed on another device. Refresh and retry.',
          )
        }

        const now = new Date().toISOString()
        const existing = task.captain
        const nextRules = normalizeOptionalText(input.rules, existing?.rules)
        const nextBriefId = normalizeOptionalText(input.briefId, existing?.briefId)
        const nextMissionProgramId = normalizeOptionalText(
          input.missionProgramId,
          existing?.missionProgramId,
        )
        const demoting = !input.enabled && existing?.enabled
        const nextCaptain: CaptainConfig = {
          ...existing,
          ...(demoting
            ? { attached: existing.attached?.filter((ref) => ref.mode !== 'managed') }
            : {}),
          enabled: input.enabled,
          revision: randomUUID(),
          rules: nextRules,
          wake: input.wake ?? existing?.wake ?? 'manual',
          briefId: nextBriefId,
          missionProgramId: nextMissionProgramId,
          instructions: normalizeOptionalText(input.instructions, existing?.instructions),
          description: normalizeOptionalText(input.description, existing?.description),
          preset: input.preset === undefined ? existing?.preset : (input.preset ?? undefined),
          executionMode:
            input.executionMode === undefined
              ? existing?.executionMode
              : (input.executionMode ?? undefined),
          crewDefaults:
            input.crewDefaults === undefined
              ? existing?.crewDefaults
              : (input.crewDefaults ?? undefined),
          goal:
            input.goal === undefined
              ? existing?.goal
              : input.goal
                ? { ...input.goal, updatedAt: now }
                : undefined,
          updatedAt: now,
        }

        if (nextCaptain.briefId && input.briefId !== undefined) {
          // Verify Brief exists before binding (throws 404 when missing).
          s.briefs.getDetail(nextCaptain.briefId)
        }
        if (nextCaptain.missionProgramId && input.missionProgramId !== undefined) {
          // Verify signed Mission Program exists before binding.
          s.missions.read(nextCaptain.missionProgramId)
        }

        s.store.transaction(() => {
          if (demoting) releaseManagement(s, task)
          s.store.updateTask(task.id, (current) => ({
            ...current,
            captain: nextCaptain,
            ...(input.briefId !== undefined ? { briefId: nextBriefId } : {}),
            updatedAt: now,
          }))
        })
        if (nextCaptain.enabled) {
          ensureObservationWatches(s, task.id, nextCaptain.attached ?? [])
        } else {
          stopObservationWatches(s, task.id)
        }

        s.activity.add(
          'task',
          task.id,
          nextCaptain.enabled ? 'Enabled Director mode' : 'Disabled Director mode',
          {
            revision: nextCaptain.revision,
            wake: nextCaptain.wake,
          },
        )

        return {
          ok: true as const,
          taskId: task.id,
          revision: nextCaptain.revision,
          captain: nextCaptain,
        }
      }

      // 2. Attach or remove a watched thread in `captain.attached` (never touches `groupedParent` or permissions).
      if (path === '/api/tasks/captain/crew') {
        const input = decode(
          captainCrewRequestSchema,
          yield* serviceResult(body(request, 32 * 1024)),
        )
        const task = s.store.taskSummary(input.taskId)
        if (task.bot || task.replica || task.archivedAt) {
          throw new HttpError(409, 'This thread cannot manage watched threads.')
        }
        if (!task.captain?.enabled) {
          throw new HttpError(409, 'Enable Director mode on this thread first.')
        }
        if (
          input.expectedRevision !== undefined &&
          task.captain.revision !== input.expectedRevision
        ) {
          throw new HttpError(
            409,
            'Director settings changed on another device. Refresh and retry.',
          )
        }

        const isLocalRef = input.ref.runtimeId === 'local' || input.ref.runtimeId === s.runtimeId
        const normalizedRuntimeId = isLocalRef ? s.runtimeId : input.ref.runtimeId
        const normalizedRef = { runtimeId: normalizedRuntimeId, threadId: input.ref.threadId }
        const now = new Date().toISOString()
        const currentAttached = [...(task.captain.attached ?? [])]

        if (input.action === 'attach') {
          if (isLocalRef && input.ref.threadId === task.id) {
            throw new HttpError(409, 'A Director thread cannot watch itself.')
          }
          if (isLocalRef) {
            const target = s.store
              .get()
              .tasks.find((candidate) => candidate.id === input.ref.threadId)
            if (!target) throw new HttpError(404, 'Target thread was not found.')
            if (target.bot || target.replica || target.archivedAt) {
              throw new HttpError(409, 'Cannot attach a Bot, replica, or archived thread.')
            }
          }
          const alreadyAttached = currentAttached.some((item) =>
            sameCaptainCrewRef(
              {
                runtimeId: item.runtimeId === 'local' ? s.runtimeId : item.runtimeId,
                threadId: item.threadId,
              },
              normalizedRef,
            ),
          )
          if (!alreadyAttached) {
            if (currentAttached.length >= CAPTAIN_MAX_ATTACHED) {
              throw new HttpError(
                429,
                `A Director can watch at most ${CAPTAIN_MAX_ATTACHED} threads.`,
              )
            }
            currentAttached.push({
              runtimeId: normalizedRef.runtimeId,
              threadId: normalizedRef.threadId,
              addedAt: now,
            })
          }
          const nextCaptain: CaptainConfig = {
            ...task.captain,
            revision: randomUUID(),
            attached: currentAttached,
            updatedAt: now,
          }
          s.store.updateTask(task.id, (current) => ({
            ...current,
            captain: nextCaptain,
            updatedAt: now,
          }))
          if (!isLocalRef) {
            ensureObservationWatches(s, task.id, [
              {
                runtimeId: normalizedRef.runtimeId,
                threadId: normalizedRef.threadId,
                addedAt: now,
              },
            ])
          }
          return {
            ok: true as const,
            taskId: task.id,
            revision: nextCaptain.revision,
            captain: nextCaptain,
          }
        }

        const managed = currentAttached.find(
          (ref) => sameCaptainCrewRef(ref, normalizedRef) && ref.mode === 'managed',
        )
        if (managed) {
          yield* serviceResult(
            releaseTarget(s, { taskId: task.id, target: normalizedRef, claimId: managed.claimId }),
          )
          const { captain } = requireDirector(s, task.id)
          return { ok: true as const, taskId: task.id, captain, revision: captain.revision }
        }
        // action === 'remove'
        const remaining = currentAttached.filter(
          (item) =>
            !sameCaptainCrewRef(
              {
                runtimeId: item.runtimeId === 'local' ? s.runtimeId : item.runtimeId,
                threadId: item.threadId,
              },
              normalizedRef,
            ),
        )
        const nextCaptain: CaptainConfig = {
          ...task.captain,
          revision: randomUUID(),
          ...(remaining.length ? { attached: remaining } : { attached: undefined }),
          updatedAt: now,
        }
        s.store.updateTask(task.id, (current) => ({
          ...current,
          captain: nextCaptain,
          updatedAt: now,
        }))
        if (!isLocalRef) {
          stopObservationWatches(s, task.id, [
            { runtimeId: input.ref.runtimeId, threadId: input.ref.threadId },
            normalizedRef,
          ])
        }
        return {
          ok: true as const,
          taskId: task.id,
          revision: nextCaptain.revision,
          captain: nextCaptain,
        }
      }

      // 3. Explicit human-triggered "Ask Director to review" for a watched thread or the full crew.
      if (path === '/api/tasks/captain/wake') {
        const input = decode(
          captainWakeRequestSchema,
          yield* serviceResult(body(request, 32 * 1024)),
        )
        const task = s.store.taskSummary(input.taskId)
        if (!task.captain?.enabled) {
          throw new HttpError(409, 'Enable Director mode on this thread first.')
        }
        if (task.archived || task.archivedAt) {
          throw new HttpError(409, 'Restore this Director thread before asking it to review.')
        }

        let summaryContext = ''
        if (input.ref) {
          const isLocal = input.ref.runtimeId === 'local' || input.ref.runtimeId === s.runtimeId
          if (isLocal) {
            const target = s.store
              .get()
              .tasks.find((candidate) => candidate.id === input.ref!.threadId)
            if (!target) throw new HttpError(404, 'Watched thread was not found.')
            const latestReply = s.store.latestAssistantText(target.id)
            summaryContext = [
              `Review watched local thread "${target.title}" (${target.id}).`,
              `Status: ${target.status}${target.checkoutBranch ? `, branch: ${target.checkoutBranch}` : ''}.`,
              latestReply ? `Latest update:\n${latestReply.slice(0, 1500)}` : '',
            ]
              .filter(Boolean)
              .join('\n')
          } else {
            const watch = s.threadWatch
              .list(task.id)
              .find(
                (item) =>
                  item.runtimeId === input.ref!.runtimeId && item.threadId === input.ref!.threadId,
              )
            const snap = watch?.snapshot
            summaryContext = [
              `Review watched remote thread "${snap?.title ?? input.ref.threadId}" (${input.ref.threadId}) on ${watch?.computerName ?? input.ref.runtimeId}.`,
              snap
                ? `Phase: ${snap.phase}${snap.status ? ` (${snap.status})` : ''}.`
                : 'No recent snapshot available yet.',
              snap?.error ? `Error: ${snap.error.slice(0, 1000)}` : '',
              snap?.result ? `Latest result:\n${snap.result.slice(0, 1500)}` : '',
            ]
              .filter(Boolean)
              .join('\n')
          }
        } else {
          summaryContext =
            'Review the current status of your Crew and Watched threads, summarize progress and blockers, and propose the next concrete step.'
        }

        const promptText = input.prompt?.trim()
          ? `${input.prompt.trim()}\n\n${summaryContext}`
          : summaryContext
        const messageId = `captain-wake:${randomUUID()}`
        yield* s.tasks.sendEffect(task.id, messageId, promptText, [], false, true)
        return { ok: true as const, taskId: task.id, queued: true }
      }

      // 4. 1-click safe migration from a legacy Bot Orchestrator to a new Director thread.
      // Never auto-clears `bot.followedThreadIds`; Bot cleanup remains a separate user choice.
      if (path === '/api/tasks/captain/migrate-bot') {
        const input = decode(
          captainMigrateBotRequestSchema,
          yield* serviceResult(body(request, 64 * 1024)),
        )
        const botTask = s.store.taskSummary(input.botTaskId)
        if (!botTask.bot) {
          throw new HttpError(409, 'Source thread is not a Bot.')
        }

        const now = new Date().toISOString()
        const requestedRefs =
          input.attachedRefs ??
          (botTask.bot.followedThreadIds ?? []).map((threadId) => ({
            runtimeId: s.runtimeId,
            threadId,
          }))
        const validatedRefs: CaptainCrewRef[] = []
        const skippedRefs: Array<{ runtimeId: string; threadId: string; reason: string }> = []
        const seen = new Set<string>()

        for (const ref of requestedRefs) {
          const isLocal = ref.runtimeId === 'local' || ref.runtimeId === s.runtimeId
          const rid = isLocal ? s.runtimeId : ref.runtimeId
          const key = `${rid}:${ref.threadId}`
          if (seen.has(key)) continue
          seen.add(key)
          if (validatedRefs.length >= CAPTAIN_MAX_ATTACHED) {
            skippedRefs.push({ runtimeId: rid, threadId: ref.threadId, reason: 'limit-reached' })
            continue
          }
          if (isLocal) {
            const candidate = s.store.get().tasks.find((item) => item.id === ref.threadId)
            if (!candidate) {
              skippedRefs.push({ runtimeId: rid, threadId: ref.threadId, reason: 'not-found' })
              continue
            }
            if (candidate.bot || candidate.replica || candidate.archivedAt) {
              skippedRefs.push({ runtimeId: rid, threadId: ref.threadId, reason: 'ineligible' })
              continue
            }
          }
          validatedRefs.push({ runtimeId: rid, threadId: ref.threadId, addedAt: now })
        }

        const repositoryId =
          input.repositoryId &&
          s.store.get().repositories.some((repo) => repo.id === input.repositoryId)
            ? input.repositoryId
            : SCRATCH_PROJECT_ID
        const trimmedRules =
          input.rules?.trim() || botTask.bot.responsibilities?.trim() || undefined

        const created = s.tasks.create({
          title: input.title?.trim() || `${botTask.title} Director`,
          repositoryId,
          agentId: botTask.agentId,
          harness: botTask.harness,
          modelSelection: botTask.modelSelection,
          agentOverrides: botTask.agentOverrides,
          objective: '',
          origin: `captain-migrated:${botTask.id}`,
        })

        const captain: CaptainConfig = {
          enabled: true,
          revision: randomUUID(),
          ...(trimmedRules ? { rules: trimmedRules } : {}),
          ...(validatedRefs.length ? { attached: validatedRefs } : {}),
          wake: input.wake ?? 'manual',
          updatedAt: now,
        }

        s.store.updateTask(created.id, (current) => ({
          ...current,
          captain,
          updatedAt: now,
        }))
        ensureObservationWatches(s, created.id, validatedRefs)

        return {
          ok: true as const,
          taskId: created.id,
          revision: captain.revision,
          captain,
          attachedCount: validatedRefs.length,
          skippedRefs,
        }
      }

      // 5. Revocable durable per-peer control grant for headless LAN/VPN HTTP continuity.
      if (path === '/api/tasks/captain/peer-grant') {
        const input = decode(
          captainPeerGrantRequestSchema,
          yield* serviceResult(body(request, 32 * 1024)),
        )
        if (input.runtimeId === 'local' || input.runtimeId === s.runtimeId) {
          throw new HttpError(400, 'Cannot grant durable peer access to this local runtime.')
        }
        if (input.grant === 'revoke') {
          yield* runtimeOperation(() =>
            Promise.resolve(s.retrievalPeers.revokeCaptainDurablePeer(input.runtimeId)),
          )
        } else {
          const existingPeer = input.peer
            ? {
                id: input.peer.runtimeId,
                name: input.peer.name,
                connection: {
                  address: input.peer.address,
                  token: input.peer.token,
                  runtimeId: input.peer.runtimeId,
                  ...(input.peer.alternateAddresses?.length
                    ? { alternateAddresses: input.peer.alternateAddresses }
                    : {}),
                },
              }
            : [...s.retrievalPeers.list(false), ...studioPeers(s).list()].find(
                (peer) =>
                  peer.id === input.runtimeId || peer.connection.runtimeId === input.runtimeId,
              )
          if (!existingPeer) {
            throw new HttpError(
              404,
              'Pair or connect to this computer before enabling headless Director continuity.',
            )
          }
          yield* runtimeOperation(() =>
            Promise.resolve(s.retrievalPeers.setCaptainDurablePeer(input.runtimeId, existingPeer)),
          )
        }
        const peers = listCaptainPeers(s)
        return {
          ok: true as const,
          runtimeId: input.runtimeId,
          durable: peers.some((peer) => peer.runtimeId === input.runtimeId && peer.durable),
          peers,
        }
      }

      throw new HttpError(404, 'Endpoint not found')
    }),
  )
}
