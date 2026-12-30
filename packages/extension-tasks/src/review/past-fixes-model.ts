import type { RuntimeSnapshot, VerificationCommand } from '@dovo/protocol'
import {
  listTacticCommons,
  searchKnowledgeByRepository,
  type FleetClient,
} from '@dovo/studio-core/fleet-client'
import {
  extractFailedCheckQuery,
  matchPastFixTactics,
  type formatPastFixPrompt,
} from '@dovo/studio-core/review-readiness'

export type PastFix = Parameters<typeof formatPastFixPrompt>[1]

const matchLimit = 3

/** Project notes need a project. The computer rejects a search for a thread without one. */
export function pastFixSources(snapshot: RuntimeSnapshot | null | undefined, repositoryId: string) {
  return {
    notes:
      snapshot?.knowledgeBrainSupported === true &&
      snapshot.workspace.repositories.some(
        ({ id, kind }) => id === repositoryId && kind !== 'scratch',
      ),
    sharedFixes: snapshot?.tacticCommonsSupported === true,
  }
}

/** One source that fails must not hide what the other source found. */
export async function findPastFixes(
  client: FleetClient,
  repositoryId: string,
  command: Pick<VerificationCommand, 'command' | 'output'>,
): Promise<{ fixes: PastFix[]; error: string }> {
  const query = extractFailedCheckQuery(command)
  const sources = pastFixSources(client.snapshot, repositoryId)
  const searchNotes = async (): Promise<PastFix[]> => {
    if (!sources.notes) return []
    const result = await searchKnowledgeByRepository(client, repositoryId, {
      query,
      limit: matchLimit,
    })
    return result.status === 'ready'
      ? result.data.hits.map((hit) => ({ kind: 'knowledge', hit }))
      : []
  }
  const searchSharedFixes = async (): Promise<PastFix[]> => {
    if (!sources.sharedFixes) return []
    const result = await listTacticCommons(client)
    return result.status === 'ready'
      ? matchPastFixTactics(result.data.capsules, query, matchLimit).map((capsule) => ({
          kind: 'tactic',
          capsule,
        }))
      : []
  }
  const answers = await Promise.allSettled([searchSharedFixes(), searchNotes()])
  const failed = answers.find((answer) => answer.status === 'rejected')
  return {
    fixes: answers.flatMap((answer) => (answer.status === 'fulfilled' ? answer.value : [])),
    error: failed
      ? failed.reason instanceof Error
        ? failed.reason.message
        : String(failed.reason)
      : '',
  }
}
