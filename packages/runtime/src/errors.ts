import { inspect } from 'node:util'
import { Data, Effect } from 'effect'
import { ValidationError } from '@dovo/protocol'

export class HttpError extends Data.TaggedError('HttpError')<{
  readonly status: number
  readonly message: string
  readonly blockingTaskId?: string
  readonly mutationRejected?: true
  readonly mutationRetired?: true
  readonly issues?: readonly { path: string; code: string; message: string }[]
}> {
  constructor(
    status: number,
    message: string,
    details: {
      blockingTaskId?: string
      mutationRejected?: true
      mutationRetired?: true
      issues?: readonly { path: string; code: string; message: string }[]
    } = {},
  ) {
    super({ status, message, ...details })
  }
}
export class RuntimeOperationError extends Data.TaggedError('RuntimeOperationError')<{
  readonly cause: unknown
}> {
  get message() {
    return errorMessage(this.cause)
  }
}
export type RuntimeFailure = HttpError | ValidationError | RuntimeOperationError
export function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : typeof error === 'object' && error !== null
      ? inspect(error, { depth: 2 })
      : String(error)
}
export const runtimeFailure = (cause: unknown): RuntimeFailure =>
  cause instanceof HttpError ||
  cause instanceof ValidationError ||
  cause instanceof RuntimeOperationError
    ? cause
    : new RuntimeOperationError({ cause })

/** Explicit boundary around filesystem, native APIs and third-party SDK operations.
 * Rejects Effect values so callers yield Effects directly instead of wrapping them. */
export function runtimeOperation<A>(
  run: () => A,
): [Awaited<A>] extends [Effect.Effect<unknown, unknown, unknown>]
  ? never
  : Effect.Effect<Awaited<A>, RuntimeFailure>
export function runtimeOperation<A>(run: () => A): Effect.Effect<Awaited<A>, RuntimeFailure> {
  return Effect.try({ try: run, catch: runtimeFailure }).pipe(
    Effect.flatMap((value) =>
      Effect.isEffect(value)
        ? Effect.die(
            new TypeError('Yield Effects directly instead of wrapping them in runtimeOperation.'),
          )
        : Effect.tryPromise({ try: () => Promise.resolve(value), catch: runtimeFailure }),
    ),
  )
}

/** Keep known synchronous domain failures typed while preserving unexpected defects. */
export const runtimeProgram = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  program.pipe(
    Effect.catchDefect((cause) =>
      cause instanceof HttpError || cause instanceof ValidationError
        ? Effect.fail(cause)
        : Effect.die(cause),
    ),
  )
