import type { IncomingMessage } from 'node:http'
import { Effect, Schema } from 'effect'
import {
  decode,
  PROJECT_TRANSFER_MANIFEST_BYTES,
  mutableStruct,
  projectTransferStartSchema,
  projectTransferSourceSchema,
  projectTransferManifestSchema,
  projectTransferChunkSchema,
  projectTransferBatchSchema,
  projectTransferPlanInputSchema,
  projectTransferProjectSchema,
  movedWatchResultSchema,
} from '@dovo/protocol'
import { threadMoveReview } from '../../agents/tasks/thread-move-review.js'
import { receiveMovedWatchResult } from '../../studio/moved-watch-result.js'
import { HttpError } from '../../errors.js'
import { RuntimeServices } from '../../runtime-services.js'
import { body } from '../support/body.js'
import { routeProgram, serviceResult } from '../support/effect.js'

const idSchema = mutableStruct({ id: Schema.String })
export function projectTransferRoute(
  request: IncomingMessage,
  path: string,
  device: string,
  token: string,
) {
  return routeProgram(
    Effect.gen(function* () {
      const s = yield* RuntimeServices
      const transfers = s.projectTransfers
      if (request.method !== 'POST') throw new HttpError(405, 'Use POST for project copies')
      const input = yield* serviceResult(
        body(request, path.endsWith('/begin') ? PROJECT_TRANSFER_MANIFEST_BYTES : undefined),
      )
      switch (path.slice('/api/scm/project-transfer/'.length)) {
        case 'targets':
          return transfers.targets(device)
        case 'inspect': {
          const source = decode(projectTransferSourceSchema, input)
          return yield* serviceResult(transfers.inspect(source.repositoryId, source.worktreePath))
        }
        case 'start':
          return yield* serviceResult(
            transfers.start(decode(projectTransferStartSchema, input), device, () => {
              s.devices.authenticate(token)
            }),
          )
        case 'review':
          return threadMoveReview(s, decode(idSchema, input).id)
        case 'schedule':
          return s.scheduledMoves.schedule(decode(projectTransferStartSchema, input), device)
        case 'unschedule':
          return s.scheduledMoves.cancel(decode(idSchema, input).id)
        case 'watch-result':
          return receiveMovedWatchResult(s, decode(movedWatchResultSchema, input))
        case 'plan':
          return yield* serviceResult(
            transfers.plan(
              decode(projectTransferPlanInputSchema, input),
              () => {
                s.devices.authenticate(token)
              },
              device,
            ),
          )
        case 'destination':
          return yield* serviceResult(
            transfers.destination(decode(projectTransferProjectSchema, input)),
          )
        case 'cancel':
          return yield* serviceResult(
            transfers.cancel(decode(idSchema, input).id, () => {
              s.devices.authenticate(token)
            }),
          )
        case 'retry':
          return yield* serviceResult(
            transfers.retry(decode(idSchema, input).id, () => {
              s.devices.authenticate(token)
            }),
          )
        case 'activate':
          s.devices.authenticate(token)
          return transfers.activate(decode(idSchema, input).id, device)
        case 'begin':
          return yield* serviceResult(
            transfers.begin(decode(projectTransferManifestSchema, input), device),
          )
        case 'chunk':
          return yield* serviceResult(
            transfers.chunk(decode(projectTransferChunkSchema, input), device),
          )
        case 'batch':
          return yield* serviceResult(
            transfers.batch(decode(projectTransferBatchSchema, input), device, () => {
              s.devices.authenticate(token)
            }),
          )
        case 'commit':
          return yield* serviceResult(
            transfers.commit(decode(idSchema, input).id, device, () => {
              s.devices.authenticate(token)
            }),
          )
        case 'status':
          return transfers.status(decode(idSchema, input).id, device)
        case 'discard':
          return yield* serviceResult(transfers.discard(decode(idSchema, input).id, device))
        default:
          throw new HttpError(404, 'Unknown project copy operation')
      }
    }),
  )
}
