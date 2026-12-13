import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { TeamRun } from '@dovo/protocol'
import type { Services } from '../services.js'
import { HttpError } from '../errors.js'
import {
  challengeFile,
  isEligibleSourceFile,
  isGitTreeId,
  sameNodeTests,
  testGitTree,
} from './isolate-regression.js'

export function currentTeamEvidence(s: Services, run: TeamRun) {
  const current = (taskId: string, revision: string | undefined, turnId: string | undefined) => {
    const task = s.store.get().tasks.find((t) => t.id === taskId)
    if (
      !task ||
      task.archived ||
      task.archivedAt ||
      task.activeRunId ||
      task.history.latestTurn?.id !== turnId ||
      s.mcpActionReceipts.unresolvedCount(taskId)
    )
      return false
    const turn = s.store.task(taskId).turns?.at(-1)
    const check = turn?.checkpoint
    return (
      !!revision &&
      turn?.status === 'completed' &&
      check?.after === revision &&
      !check.error &&
      !check.undone &&
      !check.restorePending
    )
  }
  return (
    !!run.verified &&
    current(run.builder, run.attempts.at(-1)?.revision, run.builderTurn) &&
    current(run.challenger, run.challengeRevision, run.challengerTurn)
  )
}

// Build the combined trees in a throwaway Git index. Neither agent gets to edit
// the other's inputs and neither worktree is used to execute the tests.
export async function testChallenge(
  cwd: string,
  base: string,
  challenge: string,
  candidate: string,
  signal: AbortSignal,
) {
  if (![base, challenge, candidate].every(isGitTreeId))
    throw new HttpError(409, 'Missing saved tree.')
  const dir = await mkdtemp(join(tmpdir(), 'dovo-challenge-'))
  const env = {
    ...process.env,
    GIT_INDEX_FILE: join(dir, 'index'),
    GIT_NO_LAZY_FETCH: '1',
    GIT_NO_REPLACE_OBJECTS: '1',
  }
  const git = async (...args: string[]) =>
    (
      await promisify(execFile)('git', args, {
        cwd,
        signal,
        env,
        timeout: 10000,
        maxBuffer: 512 * 1024,
      })
    ).stdout
  const diff = async (tree: string) =>
    (await git('diff', '--no-ext-diff', '--name-only', '--no-renames', '-z', base, tree))
      .split('\0')
      .filter(Boolean)
  async function combine(tree: string) {
    await git('read-tree', tree)
    await git('restore', '--staged', '--source=' + challenge, '--', challengeFile)
    return (await git('write-tree')).trim()
  }
  async function checked(tree: string, selection: 'all' | 'challenge' = 'all') {
    const result = await testGitTree(cwd, tree, signal, selection)
    if (result.incomplete)
      throw new HttpError(422, 'Skipped, cancelled or pending tests. Review the threads.')
    return result
  }
  try {
    const changes = await diff(challenge)
    if (
      changes.length !== 1 ||
      changes[0] !== challengeFile ||
      (await git('ls-tree', base, '--', challengeFile)) ||
      !/^100644 blob /.test(await git('ls-tree', challenge, '--', challengeFile))
    )
      throw new HttpError(422, 'The challenger must add only ' + challengeFile + '.')
    if ((await diff(candidate)).some((p) => !isEligibleSourceFile(p)))
      throw new HttpError(
        422,
        'The builder changed files outside JavaScript or TypeScript source. Review the diff.',
      )
    const combinedBase = await combine(base)
    const failing = await checked(combinedBase, 'challenge')
    const baseline = await checked(combinedBase)
    if (!failing.failed || !baseline.failed)
      throw new HttpError(
        422,
        'The added test did not reproduce a new failure on the starting checkpoint.',
      )
    const combined = await combine(candidate)
    const attempt = await checked(combined)
    if (!sameNodeTests(baseline, attempt))
      throw new HttpError(422, 'The candidate ran a different suite.')
    if (!attempt.failed) {
      const isolated = await checked(combined, 'challenge')
      if (isolated.failed || !sameNodeTests(failing, isolated))
        throw new HttpError(422, 'The independent test did not pass on its own.')
      const repeat = await checked(combined)
      if (repeat.failed || !sameNodeTests(attempt, repeat))
        throw new HttpError(422, 'The passing result did not repeat.')
    }
    return {
      baseline: { revision: base, passed: baseline.passed, failed: baseline.failed },
      attempt: { revision: candidate, passed: attempt.passed, failed: attempt.failed },
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
