import { Schema } from 'effect'
import { decode, decisionDeckResolutionSchema, strictStruct } from '@dovo/protocol'
import { HttpError } from '../../errors.js'
import type { Services } from '../../services.js'

const id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200))
const byId = strictStruct({ id })
export const mobileControlPosts = new Set([
  '/api/capability-leases/revoke',
  '/api/decision-deck/resolve',
  '/api/sovereign-apps/pin',
  '/api/sovereign-apps/rollback',
  '/api/missions/pause',
  '/api/missions/resume',
])

export async function mobileControlCommand(
  s: Services,
  path: string,
  input: unknown,
  deviceId: string,
) {
  const { sovereignApps: apps, capabilityLeases: leases, missions, decisionDeck: deck } = s
  switch (path) {
    case '/api/capability-leases/revoke':
      leases.revoke(decode(byId, input).id)
      break
    case '/api/decision-deck/resolve': {
      const { itemId, decision, note, requestId } = decode(decisionDeckResolutionSchema, input)
      await deck.resolve(s, { action: 'resolve', itemId, decision, note, requestId }, deviceId)
      break
    }
    case '/api/sovereign-apps/pin': {
      const { id: appId, pinnedMobile } = decode(
        strictStruct({ id, pinnedMobile: Schema.Boolean }),
        input,
      )
      apps.run(apps.repositoryFor(appId), { action: 'set_pin', appId, pinnedMobile })
      break
    }
    case '/api/sovereign-apps/rollback': {
      const { id: appId, targetVersion } = decode(
        strictStruct({ id, targetVersion: Schema.Int }),
        input,
      )
      const repository = apps.repositoryFor(appId)
      const current = apps.run(repository, { action: 'read', appId }).app!
      if (current.activeVersion === targetVersion) return { ok: true, app: current }
      if (current.previousVersion !== targetVersion)
        throw new HttpError(409, 'Review the current app version first')
      return { ok: true, ...apps.run(repository, { action: 'rollback', appId }) }
    }
    case '/api/missions/pause':
    case '/api/missions/resume':
      missions.run(s, {
        action: path.endsWith('/pause') ? 'pause' : 'resume',
        programId: decode(byId, input).id,
      })
      break
    default:
      throw new HttpError(404, 'Unknown device command')
  }
  return { ok: true }
}
