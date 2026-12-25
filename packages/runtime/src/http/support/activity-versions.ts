import { randomBytes } from 'node:crypto'
import { retainActivityEvents, type activitySchema } from '@dovo/protocol'
import type { Schema } from 'effect'

type ActivityEvent = Schema.Schema.Type<typeof activitySchema>['events'][number]
export type ActivityVersion = { cursor: string; events: ActivityEvent[] }

const maximumVersions = 32
const maximumCharacters = 1024 * 1024
// A cursor from another runtime process must never match a list of this one.
const processId = randomBytes(9).toString('base64url')
let issued = 0

function retainedCharacters(versions: readonly ActivityVersion[]) {
  const events = new Set(versions.flatMap((version) => version.events))
  return [...events].reduce((sum, event) => sum + event.payload.length, 0)
}

/** Remembers the activity lists sent for one scope, so a returning client receives only changes. */
export function createActivityVersions() {
  let versions: ActivityVersion[] = []
  return {
    find: (cursors: readonly string[]): ActivityVersion | undefined =>
      versions.find((version) => cursors.includes(version.cursor)),
    record(events: ActivityEvent[]): ActivityVersion {
      const latest = versions.at(-1)
      if (latest && retainActivityEvents(latest.events, events) === latest.events) return latest
      // Each SQLite read returns new objects. Share the unchanged ones between versions.
      const known = new Map(latest?.events.map((event) => [event.id, event]))
      const shared = events.map((event) => {
        const old = known.get(event.id)
        return old && retainActivityEvents([old], [event])[0] === old ? old : event
      })
      const next = { cursor: `${processId}.${++issued}`, events: shared }
      versions = [...versions, next].slice(-maximumVersions)
      // A list above the limit is not kept at all. Its next visit receives it in full.
      while (retainedCharacters(versions) > maximumCharacters) versions = versions.slice(1)
      return next
    },
  }
}
