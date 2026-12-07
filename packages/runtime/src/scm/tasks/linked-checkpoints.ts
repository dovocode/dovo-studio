import type { LinkedCheckpoint } from '@dovo/protocol'
import { errorMessage } from '../../errors.js'
import type { GitService } from '../git/git.js'
import type {
  LinkedCheckouts,
  LinkedCheckpointTarget,
  ResolvedCheckout,
} from './linked-checkouts.js'

export async function linkedBefore(
  git: GitService,
  turnId: string,
  links: ResolvedCheckout[],
  nested: LinkedCheckpointTarget[],
) {
  const targets: LinkedCheckpointTarget[] = links
    .filter((link) => link.access === 'edit' && link.git)
    .map((link) => ({
      checkoutId: link.id,
      repositoryId: link.repositoryId,
      repositoryName: link.name,
      directory: link.directory,
      branch: link.branch,
    }))
  return Promise.all(
    [...targets, ...nested].map(async (target): Promise<LinkedCheckpoint> => ({
      ...target,
      before: await git.snapshot(
        target.directory,
        `refs/dovo/checkpoints/${turnId}/linked/${target.checkoutId}/before`,
      ),
      files: [],
      omitted: [],
    })),
  )
}

/** Saved directory identity is retained even if the link is subsequently removed. */
export async function linkedAfter(
  git: GitService,
  turnId: string,
  checkpoints: readonly LinkedCheckpoint[],
  checkouts?: LinkedCheckouts,
) {
  return Promise.all(
    checkpoints.map(async (checkpoint): Promise<LinkedCheckpoint> => {
      if (checkpoint.nestedWorktree && !checkpoint.after && checkouts) {
        try {
          await checkouts.checkpointDirectory(checkpoint, true)
        } catch (error) {
          return { ...checkpoint, error: errorMessage(error) }
        }
      }
      const after =
        checkpoint.after ??
        (await git.turnAfterSnapshot(checkpoint.directory, turnId, checkpoint.checkoutId))
      return {
        ...checkpoint,
        after,
        error: undefined,
        ...(await git.checkpointChanges(checkpoint.directory, checkpoint.before, after)),
      }
    }),
  )
}
