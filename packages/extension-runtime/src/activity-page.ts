import { activitySchema, type WorkspaceContextValue } from '@dovo/studio-core'
import { Cause, Effect, type Schema } from 'effect'
import { errorText } from './error-text'

/** Entries together with the search and position they were read for. */
export type ActivityPage = Schema.Schema.Type<typeof activitySchema> & {
  query: string
  offset: number
}

/** Reads one page. An unexpected defect fails like any other error, so the view can offer Retry. */
export const readActivityPage = (
  request: WorkspaceContextValue['requestEffect'],
  input: { query: string; offset: number; includeDetails: boolean },
) =>
  request('/api/activity', input, activitySchema).pipe(
    Effect.map((page): ActivityPage => ({ ...page, query: input.query, offset: input.offset })),
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.failCause(cause)
        : Effect.fail(new Error(errorText(Cause.squash(cause), 'Could not load activity.'))),
    ),
  )
