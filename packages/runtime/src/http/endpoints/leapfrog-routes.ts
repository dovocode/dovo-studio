import type { IncomingMessage } from 'node:http'
import { Effect } from 'effect'
import { parseVoiceTriageCommand } from '@dovo/protocol'
import { RuntimeServices } from '../../runtime-services.js'
import { HttpError } from '../../errors.js'
import { body } from '../support/body.js'
import { routeProgram, serviceResult } from '../support/effect.js'

export function leapfrogRoute(request: IncomingMessage, path: string, agentAccess: boolean) {
  return routeProgram(
    Effect.gen(function* () {
      const s = yield* RuntimeServices
      const requireHuman = () => {
        if (agentAccess) {
          throw new HttpError(403, 'Use the studio_leapfrog MCP tool from an agent run.')
        }
      }
      const raw = (yield* serviceResult(body(request, 256 * 1024))) as Record<string, unknown>

      if (path === '/api/leapfrog/harness/switch') {
        requireHuman()
        return s.leapfrog.switchThreadHarness(s, raw)
      }
      if (path === '/api/leapfrog/harness/revert') {
        requireHuman()
        if (typeof raw.switchId !== 'string' || !raw.switchId.trim()) {
          throw new HttpError(400, 'Provide switchId.')
        }
        return s.leapfrog.revertThreadHarnessSwitch(s, raw.switchId)
      }
      if (path === '/api/leapfrog/harness/history') {
        if (typeof raw.taskId !== 'string' || !raw.taskId.trim()) {
          throw new HttpError(400, 'Provide taskId.')
        }
        return { switches: s.leapfrog.listHarnessSwitches(raw.taskId) }
      }
      if (path === '/api/leapfrog/visual-fix') {
        requireHuman()
        return yield* serviceResult(
          s.leapfrog.createVisualFix(s, raw, { stageIntoDraft: raw.stageIntoDraft !== false }),
        )
      }
      if (path === '/api/leapfrog/distill') {
        requireHuman()
        return yield* serviceResult(s.leapfrog.distillThread(s, raw))
      }
      if (path === '/api/leapfrog/evals/list') {
        return {
          evals: s.leapfrog.listLocalEvals(
            typeof raw.repositoryId === 'string' ? raw.repositoryId : undefined,
          ),
        }
      }
      if (path === '/api/leapfrog/evals/run') {
        requireHuman()
        if (typeof raw.taskId !== 'string' || typeof raw.evalId !== 'string') {
          throw new HttpError(400, 'Provide taskId and evalId.')
        }
        return yield* serviceResult(s.leapfrog.runLocalEval(s, raw.taskId, raw.evalId, false))
      }
      if (path === '/api/leapfrog/offload/list') {
        return { rules: s.leapfrog.listComputeOffloadRules() }
      }
      if (path === '/api/leapfrog/offload/upsert') {
        requireHuman()
        return { rule: s.leapfrog.upsertComputeOffloadRule(raw) }
      }
      if (path === '/api/leapfrog/offload/remove') {
        requireHuman()
        if (typeof raw.id !== 'string') throw new HttpError(400, 'Provide id.')
        return { ok: s.leapfrog.removeComputeOffloadRule(raw.id) }
      }
      if (path === '/api/leapfrog/offload/resolve') {
        return s.leapfrog.resolveComputeOffload(s, {
          repositoryId: typeof raw.repositoryId === 'string' ? raw.repositoryId : undefined,
          kind: (typeof raw.kind === 'string' ? raw.kind : 'verify-run') as
            | 'ios-device'
            | 'android-device'
            | 'verify-run'
            | 'docker-build'
            | 'custom',
          command: typeof raw.command === 'string' ? raw.command : undefined,
        })
      }
      if (path === '/api/leapfrog/triage/deck') {
        return { items: s.leapfrog.buildMobileTriageDeck(s) }
      }
      if (path === '/api/leapfrog/triage/voice') {
        if (typeof raw.transcript !== 'string' || !raw.transcript.trim()) {
          throw new HttpError(400, 'Provide transcript.')
        }
        return parseVoiceTriageCommand(raw.transcript)
      }
      if (path === '/api/leapfrog/traffic-control') {
        if (typeof raw.taskId !== 'string') throw new HttpError(400, 'Provide taskId.')
        return s.leapfrog.checkTrafficControl(s, raw.taskId)
      }
      if (path === '/api/leapfrog/merge-train/run') {
        requireHuman()
        if (typeof raw.parentTaskId !== 'string') throw new HttpError(400, 'Provide parentTaskId.')
        return yield* serviceResult(
          s.leapfrog.runMergeTrain(s, {
            parentTaskId: raw.parentTaskId,
            subthreadIds: Array.isArray(raw.subthreadIds)
              ? raw.subthreadIds.filter((v): v is string => typeof v === 'string')
              : undefined,
            verifyCommand: typeof raw.verifyCommand === 'string' ? raw.verifyCommand : undefined,
          }),
        )
      }
      if (path === '/api/leapfrog/merge-train/rollback') {
        requireHuman()
        if (typeof raw.trainId !== 'string') throw new HttpError(400, 'Provide trainId.')
        return yield* serviceResult(s.leapfrog.rollbackMergeTrain(s, raw.trainId))
      }
      throw new HttpError(404, 'Unknown leapfrog endpoint.')
    }),
  )
}
