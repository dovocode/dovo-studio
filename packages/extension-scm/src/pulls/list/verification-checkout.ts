import type { Workspace } from '@dovo/protocol'

type Task = Pick<
  Workspace['tasks'][number],
  | 'id'
  | 'title'
  | 'repositoryId'
  | 'execution'
  | 'checkoutBranch'
  | 'existingWorktreePath'
  | 'archived'
  | 'archivedAt'
  | 'example'
>
export type VerificationCheckout = { taskId: string; label: string }

/**
 * The checkouts that have the PR's head branch, and the one to verify in. A verification that ran
 * on another branch says nothing about this PR, so an unmatched or ambiguous branch has no
 * `checkout` and never falls back to another thread.
 */
export function verificationTarget(
  tasks: readonly Task[],
  repository: { id: string; branch?: string } | undefined,
  head: string,
  chosenTaskId: string,
): { checkout: VerificationCheckout | undefined; options: readonly VerificationCheckout[] } {
  const branch = head.trim()
  if (!repository || !branch) return { checkout: undefined, options: [] }
  const checkouts = new Map<string, VerificationCheckout>()
  for (const task of tasks) {
    if (task.repositoryId !== repository.id || task.example || task.archived || task.archivedAt)
      continue
    const worktree = task.execution === 'worktree'
    if ((task.checkoutBranch ?? (worktree ? undefined : repository.branch)) !== branch) continue
    // Threads can share one checkout. Any of them can run the command there.
    const key = worktree ? `worktree:${task.existingWorktreePath ?? branch}` : 'primary'
    if (!checkouts.has(key) || task.id === chosenTaskId)
      checkouts.set(key, {
        taskId: task.id,
        label: `${task.title} · ${branch}${worktree ? '' : ' (primary checkout)'}`,
      })
  }
  const options = [...checkouts.values()]
  return {
    options,
    checkout:
      options.find((option) => option.taskId === chosenTaskId) ??
      (options.length === 1 ? options[0] : undefined),
  }
}
