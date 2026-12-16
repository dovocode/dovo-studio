import type { IncomingMessage } from 'node:http'
import { Effect } from 'effect'
import {
  decode,
  subagentAnswerSchema,
  subagentListSchema,
  subagentReadSchema,
  subagentSendSchema,
  subagentSpawnSchema,
  subagentWaitSchema,
} from '@dovo/protocol'
import { RuntimeServices } from '../../runtime-services.js'
import { HttpError } from '../../errors.js'
import { body } from '../support/body.js'
import { routeProgram, serviceResult } from '../support/effect.js'
import type { RunCredentials } from '../../auth/run-credentials.js'
type RunGrant = ReturnType<RunCredentials['authenticate']>
import {
  answerChild,
  cancelChild,
  detachChild,
  listChildren,
  readChild,
  sendChild,
  spawnChild,
  waitChild,
} from '../../studio/subagents.js'

export function subagentsRoute(
  request: IncomingMessage,
  path: string,
  device: { owner: boolean },
  run: RunGrant | undefined,
) {
  return routeProgram(
    Effect.gen(function* () {
      const s = yield* RuntimeServices
      if (!device.owner && !run)
        throw new HttpError(403, 'Child agents are controlled by the parent agent')
      const raw = yield* serviceResult(body(request))
      if (path === '/api/subagents/spawn')
        return yield* serviceResult(spawnChild(s, decode(subagentSpawnSchema, raw), run))
      if (path === '/api/subagents/list')
        return yield* serviceResult(listChildren(s, decode(subagentListSchema, raw), run))
      if (path === '/api/subagents/answer')
        return yield* serviceResult(answerChild(s, decode(subagentAnswerSchema, raw), run))
      if (path === '/api/subagents/send')
        return yield* serviceResult(sendChild(s, decode(subagentSendSchema, raw), run))
      if (path === '/api/subagents/wait')
        return yield* serviceResult(waitChild(s, decode(subagentWaitSchema, raw), run))
      const input = decode(subagentReadSchema, raw)
      if (path === '/api/subagents/read') return yield* serviceResult(readChild(s, input, run))
      if (path === '/api/subagents/cancel') return yield* serviceResult(cancelChild(s, input, run))
      if (path === '/api/subagents/detach') return yield* serviceResult(detachChild(s, input, run))
      throw new HttpError(404, 'Unknown child agent action')
    }),
  )
}
