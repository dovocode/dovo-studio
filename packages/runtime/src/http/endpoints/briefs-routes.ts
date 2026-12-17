import type { IncomingMessage } from 'node:http'
import { Effect } from 'effect'
import {
  briefArchiveRequestSchema,
  briefCommentResolveRequestSchema,
  briefCommentSaveRequestSchema,
  briefDecisionCommitRequestSchema,
  briefDecisionNotifyRequestSchema,
  briefDecisionSaveRequestSchema,
  briefDecisionSupersedeRequestSchema,
  briefGetRequestSchema,
  briefGrantCreateRequestSchema,
  briefGrantRevokeRequestSchema,
  briefListRequestSchema,
  briefPageCommitRequestSchema,
  briefPageSaveRequestSchema,
  briefPrototypeGetFilesRequestSchema,
  briefPrototypeSaveFromArtifactRequestSchema,
  briefPrototypeSaveRawRequestSchema,
  briefPrototypeStatusRequestSchema,
  briefSaveRequestSchema,
  briefSyncRequestSchema,
  briefWorkLinkForgeRequestSchema,
  briefWorkRunAgentRequestSchema,
  briefWorkSaveRequestSchema,
  briefWorkTransitionRequestSchema,
  decode,
} from '@dovo/protocol'
import { RuntimeServices } from '../../runtime-services.js'
import { HttpError, runtimeOperation } from '../../errors.js'
import { body } from '../support/body.js'
import { routeProgram, serviceResult } from '../support/effect.js'

const LARGE_BODY_LIMIT = 10 * 1024 * 1024

/** Paired human clients only. Agents use `/api/agent/briefs` and external bridges use `/api/briefs/external/command`. */
export function briefsRoute(
  request: IncomingMessage,
  path: string,
  token: string,
  agentAccess: boolean,
) {
  return routeProgram(
    Effect.gen(function* () {
      const s = yield* RuntimeServices
      if (request.method !== 'POST') throw new HttpError(404, 'Endpoint not found')
      if (agentAccess) throw new HttpError(403, 'Briefs require a paired human client.')
      const device = s.devices.authenticate(token)
      const deviceName = s.devices.list().find((entry) => entry.id === device.id)?.name ?? 'User'

      if (path === '/api/briefs/list') {
        const input = decode(briefListRequestSchema, yield* serviceResult(body(request)))
        return { briefs: s.briefs.listSummaries(input) }
      }

      if (path === '/api/briefs/get') {
        const input = decode(briefGetRequestSchema, yield* serviceResult(body(request)))
        if (input.syncGit) {
          const synced = yield* runtimeOperation(() =>
            s.briefs.syncFromGit(input.id, { fetchRemote: false }),
          )
          return synced.detail
        }
        return s.briefs.getDetail(input.id)
      }

      if (path === '/api/briefs/save') {
        const input = decode(briefSaveRequestSchema, yield* serviceResult(body(request)))
        return { brief: s.briefs.saveBrief(input) }
      }

      if (path === '/api/briefs/archive') {
        const input = decode(briefArchiveRequestSchema, yield* serviceResult(body(request)))
        return {
          brief: s.briefs.store.archiveBrief(input.id, input.archived, input.expectedRevision),
        }
      }

      if (path === '/api/briefs/sync') {
        const input = decode(briefSyncRequestSchema, yield* serviceResult(body(request)))
        const synced = yield* runtimeOperation(() =>
          s.briefs.syncFromGit(input.id, { fetchRemote: input.fetchRemote }),
        )
        return synced
      }

      if (path === '/api/briefs/decision/save') {
        const input = decode(
          briefDecisionSaveRequestSchema,
          yield* serviceResult(body(request, 512 * 1024)),
        )
        return {
          decision: s.briefs.saveDecision({
            ...input,
            owner: input.owner ?? deviceName,
          }),
        }
      }

      if (path === '/api/briefs/decision/supersede') {
        const input = decode(
          briefDecisionSupersedeRequestSchema,
          yield* serviceResult(body(request, 512 * 1024)),
        )
        return yield* runtimeOperation(() =>
          s.briefs.supersedeDecision({
            ...input,
            owner: input.owner ?? deviceName,
          }),
        )
      }

      if (path === '/api/briefs/decision/commit') {
        const input = decode(briefDecisionCommitRequestSchema, yield* serviceResult(body(request)))
        return yield* runtimeOperation(() => s.briefs.commitDecisionToRepo(input))
      }

      if (path === '/api/briefs/decision/notify') {
        const input = decode(briefDecisionNotifyRequestSchema, yield* serviceResult(body(request)))
        const brief = s.briefs.store.requireBrief(input.briefId)
        const decision = s.briefs
          .mergedDecisions(brief)
          .decisions.find((entry) => entry.decisionKey === input.decisionKey)
        if (!decision) throw new HttpError(404, `Decision "${input.decisionKey}" not found.`)
        return yield* runtimeOperation(() =>
          s.briefs.notifyAffectedThreads(brief, decision, {
            taskIds: input.taskIds,
            wakeIdle: input.wakeIdle ?? false,
          }),
        )
      }

      if (path === '/api/briefs/page/save') {
        const input = decode(
          briefPageSaveRequestSchema,
          yield* serviceResult(body(request, 512 * 1024)),
        )
        return { page: s.briefs.store.savePage(input) }
      }

      if (path === '/api/briefs/page/commit') {
        const input = decode(briefPageCommitRequestSchema, yield* serviceResult(body(request)))
        return yield* runtimeOperation(() => s.briefs.commitPageToRepo(input))
      }

      if (path === '/api/briefs/comment/save') {
        const input = decode(briefCommentSaveRequestSchema, yield* serviceResult(body(request)))
        return {
          comment: s.briefs.store.addComment({
            ...input,
            author: input.author ?? deviceName,
          }),
        }
      }

      if (path === '/api/briefs/comment/resolve') {
        const input = decode(briefCommentResolveRequestSchema, yield* serviceResult(body(request)))
        return {
          comment: s.briefs.store.resolveComment(input.briefId, input.commentId, input.resolved),
        }
      }

      if (path === '/api/briefs/work/save') {
        const input = decode(briefWorkSaveRequestSchema, yield* serviceResult(body(request)))
        return { workItem: s.briefs.store.saveWorkItem(input) }
      }

      if (path === '/api/briefs/work/transition') {
        const input = decode(briefWorkTransitionRequestSchema, yield* serviceResult(body(request)))
        return { workItem: s.briefs.store.transitionWorkItem(input) }
      }

      if (path === '/api/briefs/work/run-agent') {
        const input = decode(briefWorkRunAgentRequestSchema, yield* serviceResult(body(request)))
        return yield* runtimeOperation(() => s.briefs.runWorkItemWithAgent(input))
      }

      if (path === '/api/briefs/work/link-forge') {
        const input = decode(briefWorkLinkForgeRequestSchema, yield* serviceResult(body(request)))
        return { workItem: yield* runtimeOperation(() => s.briefs.linkOrCreateForgeIssue(input)) }
      }

      if (path === '/api/briefs/prototype/save-from-artifact') {
        const input = decode(
          briefPrototypeSaveFromArtifactRequestSchema,
          yield* serviceResult(body(request)),
        )
        return { prototype: s.briefs.savePrototypeFromArtifact(input) }
      }

      if (path === '/api/briefs/prototype/save') {
        const input = decode(
          briefPrototypeSaveRawRequestSchema,
          yield* serviceResult(body(request, LARGE_BODY_LIMIT)),
        )
        return { prototype: s.briefs.store.savePrototypeVersion(input) }
      }

      if (path === '/api/briefs/prototype/status') {
        const input = decode(briefPrototypeStatusRequestSchema, yield* serviceResult(body(request)))
        return {
          prototype: s.briefs.store.setPrototypeStatus(
            input.briefId,
            input.prototypeId,
            input.status,
            input.expectedRevision,
          ),
        }
      }

      if (path === '/api/briefs/prototype/files') {
        const input = decode(
          briefPrototypeGetFilesRequestSchema,
          yield* serviceResult(body(request)),
        )
        const prototype = s.briefs.store.getPrototype(input.prototypeId)
        if (!prototype || prototype.briefId !== input.briefId) {
          throw new HttpError(404, 'Prototype version not found.')
        }
        return {
          prototype,
          files: s.briefs.store.getPrototypeFiles(prototype.id),
        }
      }

      if (path === '/api/briefs/grant/create') {
        const input = decode(briefGrantCreateRequestSchema, yield* serviceResult(body(request)))
        return s.briefs.store.createGrant(input.briefId, input.label)
      }

      if (path === '/api/briefs/grant/revoke') {
        const input = decode(briefGrantRevokeRequestSchema, yield* serviceResult(body(request)))
        return { grant: s.briefs.store.revokeGrant(input.briefId, input.grantId) }
      }

      if (path === '/api/briefs/publish-snapshot') {
        const input = decode(briefGetRequestSchema, yield* serviceResult(body(request)))
        return { snapshot: s.briefs.buildPublishedSnapshot(input.id) }
      }

      throw new HttpError(404, 'Brief endpoint not found.')
    }),
  )
}
