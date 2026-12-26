import type { PullAction } from '../forges/forges.js'
import type { PullDetail } from './pulls.js'
import type { PullSignal } from './pull-presentation.js'

type Action = PullAction['action']

/** The one action a client emphasises for this state. Every other action stays in the PR menu. */
export function pullMainAction(
  pull: Pick<PullDetail['pull'], 'state' | 'draft'>,
  {
    headline,
    failing = false,
    available,
  }: { headline: PullSignal; failing?: boolean; available: readonly Action[] },
): Action | undefined {
  if (pull.state === 'merged') return undefined
  const next: Action =
    pull.state === 'closed'
      ? 'reopen'
      : pull.draft
        ? 'draft'
        : headline.label === 'Branch update required'
          ? 'update-branch'
          : headline.tone === 'positive' && !failing
            ? 'merge'
            : 'review'
  return ([next, 'review'] as const).find((action) => available.includes(action))
}
