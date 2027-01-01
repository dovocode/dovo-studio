import { Effect } from 'effect'
import {
  inspectCleanup,
  finishCleanup,
  decodeCleanup,
  type CleanupManifest,
} from './locked-worktree.js'
import { worktreeChanged } from './worktree-changes.js'
import { lstat, readdir, rmdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { Services } from '../../services.js'
import { HttpError, runtimeOperation, runtimeProgram } from '../../errors.js'
import { isTaskWorktree, taskWorktreeKeys } from '../tasks/task-checkout.js'
import { isStandbyWorktreePath } from '../tasks/standby-worktrees.js'
import { withinWorktrees } from '../tasks/task-worktree-keys.js'
import { liveShellTitles, type LiveShells } from '../../terminal/checkout-terminals.js'
import { worktreeListSchema, type TaskSummary } from '@dovo/protocol'

type Worktree = (typeof worktreeListSchema.Type.worktrees)[number]
type WorktreeServices = Pick<Services, 'git' | 'store' | 'preferences'> & LiveShells
const shellLabel = (titles: string[]) =>
  titles.length > 1 ? `${titles[0]} and ${titles.length - 1} more` : titles[0]
const shellInUse = (titles: string[]) =>
  new HttpError(
    409,
    `This worktree is open in ${shellLabel(titles)}. Close the terminal first; settling or snoozing keeps it running.`,
  )

function ownsWorktree(
  task: TaskSummary,
  repositoryId: string,
  common: string,
  root: string,
  path: string,
  branch: string,
) {
  const keys = [
    ...(task.repositoryId === repositoryId ? [taskWorktreeKeys(common, task.id, root)] : []),
    ...[...(task.linkedCheckouts ?? []), ...(task.pendingLinkedCheckouts ?? [])]
      .filter(
        (link) =>
          link.repositoryId === repositoryId &&
          link.execution === 'worktree' &&
          !link.existingWorktreePath,
      )
      .map((link) => taskWorktreeKeys(common, `${task.id}:linked:${link.id}`, root)),
    ...(task.history.linkedCheckpoints ?? [])
      .filter((link) => link.repositoryId === repositoryId)
      .map((link) => taskWorktreeKeys(common, `${task.id}:linked:${link.checkoutId}`, root)),
  ]
  return keys.some(
    (key) =>
      isTaskWorktree(path, key, branch) &&
      (path === key.legacy ||
        basename(path).endsWith(`-${key.suffix}`) ||
        (basename(dirname(path)) === key.repositoryKey && basename(path) === key.key)),
  )
}
function referencesWorktree(
  task: TaskSummary,
  repositoryId: string,
  common: string,
  root: string,
  path: string,
  branch: string,
) {
  return (
    ownsWorktree(task, repositoryId, common, root, path, branch) ||
    task.existingWorktreePath === path ||
    !!task.linkedCheckouts?.some((link) => link.existingWorktreePath === path) ||
    !!task.pendingLinkedCheckouts?.some((link) => link.existingWorktreePath === path) ||
    !!task.history.linkedCheckpoints?.some(
      (link) => link.repositoryId === repositoryId && link.directory === path,
    )
  )
}

/** All registered worktrees for one project, including worktrees made outside Dovo. */
export function worktreeChoicesEffect(s: Pick<Services, 'git' | 'store'>, repositoryId: string) {
  return runtimeProgram(
    runtimeOperation(async () => {
      const repository = s.store.get().repositories.find((item) => item.id === repositoryId)
      if (!repository) throw new HttpError(404, 'Project not found')
      if (repository.kind) throw new HttpError(400, 'This project does not use Git worktrees')
      const { path: root } = await s.git.inspect(repository.path)
      const records = (await s.git.command(root, ['worktree', 'list', '--porcelain', '-z']))
        .split('\0\0')
        .map((block) => block.split('\0'))
      const worktrees = await Promise.all(
        records.flatMap((record) => {
          const path = record.find((line) => line.startsWith('worktree '))?.slice(9)
          if (!path || path === root || record.includes('prunable') || isStandbyWorktreePath(path))
            return []
          const branch = (
            record.find((line) => line.startsWith('branch '))?.slice(7) ?? ''
          ).replace(/^refs\/heads\//, '')
          return [
            worktreeChanged(s.git, path)
              .then((dirty) => ({ path, branch, dirty }))
              .catch(() => undefined),
          ]
        }),
      )
      return { worktrees: worktrees.filter((item) => item !== undefined) }
    }),
  )
}

const MAX_SIZE_WALK_ENTRIES = 6000
const MAX_DIRTY_FILE_SAMPLES = 25

/** Bounded directory size walk skipping heavy dependency caches so worktree listing stays fast. */
async function measureWorktreeSizeBytes(rootPath: string): Promise<number | undefined> {
  try {
    let total = 0
    let visited = 0
    const stack: string[] = [rootPath]
    while (stack.length > 0 && visited < MAX_SIZE_WALK_ENTRIES) {
      const current = stack.pop()!
      let entries
      try {
        entries = await readdir(current, { withFileTypes: true })
      } catch {
        continue
      }
      for (const entry of entries) {
        if (visited >= MAX_SIZE_WALK_ENTRIES) break
        visited++
        if (entry.name === '.git') continue
        const full = join(current, entry.name)
        if (entry.isDirectory()) {
          stack.push(full)
        } else if (entry.isFile()) {
          try {
            const info = await lstat(full)
            total += info.size
          } catch {
            // Skip transient files.
          }
        }
      }
    }
    return total
  } catch {
    return undefined
  }
}

async function inspectDirtyFiles(
  git: WorktreeServices['git'],
  path: string,
): Promise<{ files: string[]; count: number } | undefined> {
  try {
    const raw = await git.command(path, ['status', '--porcelain', '-z', '-uall'])
    if (!raw) return { files: [], count: 0 }
    const tokens = raw.split('\0').filter(Boolean)
    const files: string[] = []
    let count = 0
    for (let i = 0; i < tokens.length; i++) {
      const entry = tokens[i]!
      if (entry.length < 4) continue
      const code = entry.slice(0, 2)
      const filePath = entry.slice(3)
      if (code.includes('R') || code.includes('C')) i++
      count++
      if (files.length < MAX_DIRTY_FILE_SAMPLES) files.push(filePath)
    }
    return { files, count }
  } catch {
    return undefined
  }
}

/** Dovo-created task worktrees across registered projects (Settings → Coding → Worktrees). */
export function listWorktreesEffect(s: WorktreeServices) {
  return runtimeProgram(
    Effect.gen(function* () {
      const root = s.preferences.worktreesRoot()
      const workspace = s.store.get()
      const worktrees: Worktree[] = []
      const seen = new Set<string>()
      const gitRepos = workspace.repositories.filter((repository) => !repository.kind)
      const listedRepos = yield* runtimeOperation(() =>
        Promise.all(
          gitRepos.map(async (repository) => {
            try {
              const { path: top } = await s.git.inspect(repository.path)
              const [commonRaw, worktreeListRaw] = await Promise.all([
                s.git.command(top, ['rev-parse', '--path-format=absolute', '--git-common-dir']),
                s.git.command(top, ['worktree', 'list', '--porcelain', '-z']),
              ])
              const common = commonRaw.trim()
              const records = worktreeListRaw.split('\0\0').map((block) => block.split('\0'))
              return { repository, common, records, top }
            } catch {
              // A missing or broken project checkout shouldn't hide the others' worktrees.
              return null
            }
          }),
        ),
      )
      const candidates: Array<{
        repository: (typeof gitRepos)[number]
        path: string
        branch: string
        owners: ReturnType<typeof s.store.get>['tasks']
        prunable: boolean
        cleanup?: CleanupManifest
      }> = []
      const currentTasks = s.store.get().tasks
      for (const entry of listedRepos) {
        if (!entry) continue
        const { repository, common, records, top } = entry
        for (const record of records) {
          const path = record.find((line) => line.startsWith('worktree '))?.slice(9)
          if (!path || seen.has(path) || isStandbyWorktreePath(path, root)) continue
          const branch = record.find((line) => line.startsWith('branch '))?.slice(7) ?? ''
          const keyedOwners = currentTasks.filter((task) =>
            ownsWorktree(task, repository.id, common, root, path, branch),
          )
          const known = s.store.managedWorktrees(common).includes(path)
          // Only recorded creation or a verified task identity establishes Dovo ownership.
          if (path === top || (!known && !keyedOwners.length)) continue
          s.store.rememberWorktree(common, path)
          const owners = currentTasks.filter((task) =>
            referencesWorktree(task, repository.id, common, root, path, branch),
          )
          seen.add(path)
          candidates.push({
            repository,
            path,
            branch,
            owners,
            prunable: record.some((line) => line.startsWith('prunable')),
          })
        }
        for (const path of s.store.managedWorktrees(common)) {
          if (seen.has(path) || path === top) continue
          const record = s.store.pendingCleanup(common, path)
          if (!record) continue
          const cleanup = decodeCleanup(record)
          const branch = cleanup.branch
          seen.add(path)
          candidates.push({
            repository,
            path,
            branch,
            owners: currentTasks.filter((task) =>
              referencesWorktree(task, repository.id, common, root, path, branch),
            ),
            prunable: false,
            cleanup,
          })
        }
      }
      const inspected = yield* runtimeOperation(() =>
        Promise.all(
          candidates.map(async ({ repository, path, branch, owners, prunable, cleanup }) => {
            const owner = owners.find((task) => !task.archivedAt) ?? owners[0]
            // A live standalone shell holds the checkout without becoming a task owner.
            const [shells, dirty, sizeBytes] = await Promise.all([
              liveShellTitles(s, path),
              // Prunable registrations may still have files on disk. Inspect those too.
              // Unreadable status counts as changed: never offer to delete what we can't inspect.
              cleanup
                ? inspectCleanup(path, branch, cleanup).then(
                    () => false,
                    () => true,
                  )
                : worktreeChanged(s.git, path).catch(() => true),
              prunable ? Promise.resolve(undefined) : measureWorktreeSizeBytes(path),
            ])
            const dirtySummary =
              dirty && !prunable && !cleanup ? await inspectDirtyFiles(s.git, path) : undefined
            const state: Worktree['state'] =
              shells.length || (owner && !owner.archivedAt)
                ? 'active'
                : owner
                  ? 'archived'
                  : 'missing'
            return {
              path,
              branch: branch.replace(/^refs\/heads\//, ''),
              repositoryId: repository.id,
              repositoryName: repository.name,
              taskId: owner?.id,
              taskTitle: owner?.title ?? (shells.length ? shellLabel(shells) : undefined),
              threadIds: owners.map((task) => task.id),
              state,
              dirty,
              ...(sizeBytes !== undefined ? { sizeBytes } : {}),
              ...(dirtySummary && dirtySummary.count > 0
                ? { dirtyFiles: dirtySummary.files, dirtyCount: dirtySummary.count }
                : {}),
              prunable,
              retainedLocation: !withinWorktrees(path, root),
            } satisfies Worktree
          }),
        ),
      )
      worktrees.push(...inspected)
      return { root, rootSource: s.preferences.worktreesLocation().source, worktrees }
    }),
  )
}

async function hasUnbranchedCommits(git: WorktreeServices['git'], path: string) {
  const unbranched = await git.command(path, [
    'rev-list',
    '--max-count=1',
    'HEAD',
    '--not',
    '--branches',
    '--remotes',
  ])
  return !!unbranched.trim()
}

/** Removes a worktree whose task is archived or deleted. Uncommitted changes, detached commits
 * without a branch, active tasks and live terminal shells are refused, so no commits are lost. */
export function removeWorktreeEffect(
  s: WorktreeServices & Pick<Services, 'tasks'>,
  path: string,
  orphanOnly = false,
  force = false,
) {
  const remove = runtimeProgram(
    Effect.gen(function* () {
      const { worktrees, root } = yield* listWorktreesEffect(s)
      const entry = worktrees.find((item) => item.path === path)
      if (!entry)
        throw new HttpError(404, 'That worktree is no longer listed. Refresh and try again.')
      if (orphanOnly && entry.threadIds.length)
        throw new HttpError(409, 'This worktree is still linked to another thread')
      const shells = yield* runtimeOperation(() => liveShellTitles(s, path))
      if (shells.length) throw shellInUse(shells)
      if (entry.state === 'active')
        throw new HttpError(409, 'This worktree belongs to an active task. Archive the task first.')
      if (!force && entry.dirty)
        throw new HttpError(
          409,
          'This worktree has uncommitted changes. Commit or discard them before removing it.',
        )
      const repository = s.store.get().repositories.find((item) => item.id === entry.repositoryId)
      if (!repository) throw new HttpError(404, 'Repository not found')
      // Keep the checkout lock until Git exits, even if the request is interrupted.
      yield* runtimeOperation(async () => {
        const { path: top } = await s.git.inspect(repository.path)
        const common = (
          await s.git.command(top, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
        ).trim()
        const pending = s.store.pendingCleanup(common, path)
        const cleanup = pending ? decodeCleanup(pending) : undefined
        if (cleanup) await inspectCleanup(path, cleanup.branch, cleanup)
        const registered =
          !cleanup ||
          (await s.git.command(top, ['worktree', 'list', '--porcelain', '-z']))
            .split('\0')
            .includes('worktree ' + path)
        if (registered && !force && (await worktreeChanged(s.git, path)))
          throw new HttpError(
            409,
            'This worktree has uncommitted changes. Commit or discard them before removing it.',
          )
        if (registered && !force && !entry.branch && (await hasUnbranchedCommits(s.git, path)))
          throw new HttpError(
            409,
            'This worktree is on a detached HEAD with commits that no branch contains. Create a branch for them before removing it.',
          )
        const branch = `refs/heads/${entry.branch}`
        const initial =
          process.platform === 'win32' && !force && !entry.prunable && !cleanup
            ? await inspectCleanup(path, branch).catch(() => undefined)
            : undefined
        // Shell and Git inspection both yield. Check owners after the final await.
        const opened = await liveShellTitles(s, path)
        if (opened.length) throw shellInUse(opened)
        const owners = s.store
          .get()
          .tasks.filter((task) =>
            referencesWorktree(task, repository.id, common, root, path, branch),
          )
        if (orphanOnly && owners.length)
          throw new HttpError(409, 'This worktree is still linked to another thread')
        if (owners.some((task) => !task.archivedAt))
          throw new HttpError(
            409,
            'This worktree belongs to an active task. Archive the task first.',
          )
        const ids = owners.map((task) => task.id)
        const reservation = s.tasks.reserveDeletion(ids)
        try {
          if (registered && !entry.prunable && owners.length) {
            const sha = (await s.git.command(path, ['rev-parse', 'HEAD'])).trim()
            for (const task of owners)
              if (
                task.repositoryId === repository.id &&
                task.execution === 'worktree' &&
                !task.existingWorktreePath
              )
                s.store.saveWorktreeHead(task.id, common, entry.branch || undefined, sha)
          }
          // Force is used only for explicit user-approved race loser cleanup; default keeps dirty checkouts safe.
          if (!registered && cleanup) await finishCleanup(path, cleanup)
          else
            try {
              await s.git.command(
                top,
                force ? ['worktree', 'remove', '--force', path] : ['worktree', 'remove', path],
              )
            } catch (error) {
              if (initial) {
                s.store.saveCleanup(common, path, JSON.stringify(initial))
                throw new HttpError(
                  409,
                  'Worktree cleanup was interrupted. Close any programs using its files and retry removal. ' +
                    (error instanceof Error ? error.message : ''),
                )
              }
              throw error
            }
          s.store.forgetWorktree(common, path)
        } finally {
          s.tasks.releaseDeletion(ids, reservation)
        }
        // Tidy the now-empty <owner> folder, but never the worktrees root itself.
        const parent = dirname(path)
        if (withinWorktrees(parent, root)) {
          const contents = await readdir(parent).catch((error: unknown) => {
            if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
              return undefined
            throw error
          })
          if (contents && !contents.length)
            await rmdir(parent).catch((error: unknown) => {
              // Another checkout may reuse the parent while Git removal is finishing.
              if (
                error instanceof Error &&
                'code' in error &&
                ['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(String(error.code))
              )
                return
              throw error
            })
        }
      }).pipe(Effect.uninterruptible)
      return { ok: true }
    }),
  )
  return s.tasks.withCheckoutMutationEffect(path, remove)
}
