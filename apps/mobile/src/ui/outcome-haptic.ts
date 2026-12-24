import { Effect } from 'effect'
import { triggerNotificationHaptic } from './haptics'

/** Reports what the request did, not what was tapped. Interruption has no outcome to report. */
export const withOutcomeHaptic = <A, E, R>(request: Effect.Effect<A, E, R>) =>
  request.pipe(
    Effect.tap(() => Effect.sync(() => triggerNotificationHaptic('success'))),
    Effect.tapError(() => Effect.sync(() => triggerNotificationHaptic('error'))),
  )
