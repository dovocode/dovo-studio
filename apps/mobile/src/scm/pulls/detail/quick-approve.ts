import { pullActionResultSchema, type PullDetail } from '@dovo/protocol'
import type { Runtime } from '../../../runtime/connection/context'

export function quickApprove(
  call: Runtime['callEffect'],
  repositoryId: string,
  detail: Pick<PullDetail, 'destination' | 'pull'>,
  account: string | undefined,
  headSha: string,
) {
  return call(
    '/api/scm/pulls/action',
    {
      repositoryId,
      number: detail.pull.number,
      connectionId: account ?? detail.pull.connectionId,
      expectedDestination: detail.destination ?? detail.pull.destination,
      action: 'review',
      event: 'approve',
      body: '',
      headSha,
    },
    pullActionResultSchema,
  )
}
