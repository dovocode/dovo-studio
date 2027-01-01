import type { ActiveSessionGrant } from '@dovo/protocol'
import { errorText } from '../error-text'

/** Why a grant is still active, by grant id. */
export type RevokeFailures = Readonly<Record<string, string>>

/** Tries every grant and returns the ones that stay active. */
export async function revokeSessionGrants(
  grants: readonly Pick<ActiveSessionGrant, 'id'>[],
  revoke: (grantId: string) => Promise<unknown>,
): Promise<RevokeFailures> {
  const results = await Promise.all(
    grants.map(({ id }) =>
      revoke(id).then(
        () => [],
        (cause: unknown) => [[id, errorText(cause)] as const],
      ),
    ),
  )
  return Object.fromEntries(results.flat())
}
