import { Effect } from 'effect'
import { runClientEffect } from '@dovo/client-runtime'
import { canChangeTaskCheckout, decode } from '@dovo/protocol'
import { branchesSchema, switchBranchSchema } from '@dovo/protocol'
import type { Services } from '../../services.js'
import { HttpError, RuntimeOperationError, runtimeOperation, runtimeProgram } from '../../errors.js'
import { ProcessError } from '../../process.js'
export function listBranchesEffect(s: Pick<Services, 'git'>, cwd: string) {
  return runtimeProgram(
    Effect.gen(function* () {
      const [{ branch: current }, refs, headResult] = yield* Effect.all(
        [
          runtimeOperation(() => s.git.inspect(cwd)),
          runtimeOperation(() =>
            s.git.command(cwd, [
              'for-each-ref',
              '--format=%(refname)%00%(worktreepath)%00%(symref)',
              'refs/heads/',
              'refs/remotes/',
            ]),
          ),
          runtimeOperation(() =>
            s.git.command(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD']),
          ).pipe(
            Effect.map((value) => ({ ok: true as const, value })),
            Effect.catch((error) => Effect.succeed({ ok: false as const, error })),
          ),
        ],
        { concurrency: 'unbounded' },
      )
      const originDefault = refs
        .split('\n')
        .map((line) => line.split('\0'))
        .find(([ref]) => ref === 'refs/remotes/origin/HEAD')?.[2]
      const branches = refs
        .split('\n')
        .filter(Boolean)
        .flatMap((line) => {
          const [ref, worktree, symbolic] = line.split('\0')
          return symbolic
            ? []
            : [
                {
                  ref,
                  name: ref.replace(/^refs\/(heads|remotes)\//, ''),
                  remote: ref.startsWith('refs/remotes/'),
                  checkedOut: !!worktree,
                },
              ]
        })
      let head: string
      if (headResult.ok) {
        head = headResult.value.trim()
      } else if (
        headResult.error instanceof RuntimeOperationError &&
        headResult.error.cause instanceof ProcessError &&
        headResult.error.cause.code === 1 &&
        current !== 'detached HEAD' &&
        !branches.some((branch) => branch.ref === `refs/heads/${current}`)
      ) {
        head = 'unborn'
      } else {
        return yield* Effect.fail(headResult.error)
      }
      return decode(branchesSchema, {
        current,
        revision: `${head}:${current}`,
        branches,
        ...(originDefault ? { originDefault } : {}),
      })
    }),
  )
}
export function listBranches(s: Pick<Services, 'git'>, cwd: string) {
  return runClientEffect(listBranchesEffect(s, cwd))
}
export function switchBranchEffect(
  s: Services,
  cwd: string,
  taskId: string | undefined,
  value: unknown,
) {
  return runtimeProgram(
    Effect.gen(function* () {
      const input = decode(switchBranchSchema, value)
      return yield* s.tasks.withCheckoutMutationEffect(
        cwd,
        runtimeProgram(
          Effect.gen(function* () {
            const before = yield* listBranchesEffect(s, cwd)
            if (before.revision !== input.revision)
              throw new HttpError(409, 'Checkout changed. Refresh branches before switching.')
            if (
              (taskId && s.store.taskSummary(taskId).existingWorktreePath) ||
              s.store
                .get()
                .tasks.some(
                  (task) =>
                    task.id !== taskId && !task.archivedAt && task.existingWorktreePath === cwd,
                )
            )
              throw new HttpError(
                409,
                'This worktree is shared with another task. Switch its branch outside the task.',
              )
            if (
              (yield* runtimeOperation(() =>
                s.git.command(cwd, ['status', '--porcelain=v1', '--untracked-files=all']),
              )).trim()
            )
              throw new HttpError(409, 'Commit or stash your changes before switching branches.')
            const ownWorktree = taskId && s.store.taskSummary(taskId).execution === 'worktree'
            const repos = yield* Effect.forEach(
              s.store.get().repositories,
              (repository) =>
                runtimeOperation(() => s.git.inspect(repository.path)).pipe(
                  Effect.map((checkout) => ({ id: repository.id, path: checkout.path })),
                  Effect.result,
                ),
              { concurrency: 3 },
            )
            const ids = repos.flatMap((result) =>
              result._tag === 'Success' && result.success.path === cwd ? [result.success.id] : [],
            )
            const affected = s.store
              .get()
              .tasks.filter((t) =>
                ownWorktree
                  ? t.id === taskId
                  : t.execution !== 'worktree' && ids.includes(t.repositoryId),
              )
            if (
              affected.some((t) =>
                t.files.some(
                  (file) => file.diskContents !== undefined && file.after !== file.diskContents,
                ),
              )
            )
              throw new HttpError(
                409,
                'Apply or discard saved diff drafts before switching branches.',
              )
            const branch = before.branches.find((b) => b.ref === input.name)
            if (input.action === 'create') {
              yield* runtimeOperation(() =>
                s.git.command(cwd, ['check-ref-format', '--branch', input.name]),
              )
              if (input.name.startsWith('-') || input.name.includes('@{'))
                throw new HttpError(400, 'Invalid branch name')
              yield* runtimeOperation(() =>
                s.git.sharedConfigCommand(cwd, ['switch', '-c', input.name]),
              )
            } else {
              if (!branch) throw new HttpError(409, 'Branch no longer exists. Refresh branches.')
              if (branch.remote)
                yield* runtimeOperation(() =>
                  s.git.sharedConfigCommand(cwd, ['switch', '--track', branch.ref]),
                )
              else
                yield* runtimeOperation(() =>
                  s.git.command(cwd, ['switch', '--no-guess', branch.name]),
                )
            }
            const after = yield* listBranchesEffect(s, cwd)
            s.store.update((w) => ({
              ...w,
              repositories: w.repositories.map((r) =>
                ids.includes(r.id)
                  ? {
                      ...r,
                      branch: after.current,
                    }
                  : r,
              ),
              tasks: w.tasks.map((t) =>
                (
                  ownWorktree
                    ? t.id === taskId
                    : t.execution !== 'worktree' && ids.includes(t.repositoryId)
                )
                  ? {
                      ...t,
                      files: [],
                      sessionId: undefined,
                      sessionAgentId: undefined,
                      consumedMessageIds: undefined,
                      checkoutBranch: canChangeTaskCheckout(t) ? undefined : after.current,
                      restartRecovery: undefined,
                      queuePaused: !!t.queue?.length,
                      activity: undefined,
                      error: undefined,
                      status: 'draft',
                    }
                  : t,
              ),
            }))
            s.activity.add('branch', taskId ?? cwd, `Switched to ${after.current}`, {
              cwd,
              before: before.current,
              after: after.current,
            })
            return after
          }),
        ).pipe(Effect.uninterruptible),
      )
    }),
  )
}
export function switchBranch(s: Services, cwd: string, taskId: string | undefined, value: unknown) {
  return runClientEffect(switchBranchEffect(s, cwd, taskId, value))
}
