import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, lstat, mkdir, readlink, realpath, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { ChangedFile, Task } from '@dovo/protocol'
import { resolveContainedPath, resolveToolCheckoutDir } from '../../agent-tools/code-intel-tools.js'
import { HttpError } from '../../errors.js'
import type { Services } from '../../services.js'
import type { GitService } from '../git/git.js'
import { safeFile } from '../repositories/paths.js'

const missing = (error: unknown) =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT'

const statOrMissing = (path: string) =>
  lstat(path).catch((error: unknown) => {
    if (missing(error)) return undefined
    throw error
  })

async function contentDigest(path: string) {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash)
  return hash.digest('hex')
}

async function sameFileContent(left: string, right: string) {
  const [leftInfo, rightInfo] = await Promise.all([statOrMissing(left), statOrMissing(right)])
  if (!leftInfo || !rightInfo) return leftInfo === rightInfo
  if (leftInfo.isSymbolicLink() && rightInfo.isSymbolicLink())
    return (await readlink(left)) === (await readlink(right))
  if (!leftInfo.isFile() || !rightInfo.isFile() || leftInfo.size !== rightInfo.size) return false
  return (await contentDigest(left)) === (await contentDigest(right))
}

/** Large, binary and deferred files carry no inline text, so an empty patch says nothing about
 * their content. Reads both checkouts for those paths only. */
async function comparePathsWithoutText(s: Services, left: Task, right: Task) {
  const rightFiles = new Map(right.files.map((file) => [file.path, file]))
  const pairs = left.files.flatMap((file) => {
    const other = rightFiles.get(file.path)
    return other && (file.preview || other.preview) ? [{ file, other }] : []
  })
  const sameByPath = new Map<string, boolean>()
  if (!pairs.length) return sameByPath
  // A checkout or file that cannot be read cannot be shown as identical.
  const roots = await Promise.all([
    resolveToolCheckoutDir(s, left.id),
    resolveToolCheckoutDir(s, right.id),
  ]).catch(() => undefined)
  for (const { file, other } of pairs) {
    const commits = [submoduleCommit(file), submoduleCommit(other)]
    const same = commits.some(Boolean)
      ? commits[0] === commits[1]
      : !!roots &&
        (await sameFileContent(
          resolveContainedPath(roots[0], file.path),
          resolveContainedPath(roots[1], file.path),
        ).catch(() => false))
    sameByPath.set(file.path, same)
  }
  return sameByPath
}

const submoduleCommit = (file: ChangedFile) =>
  file.preview?.after?.mode === '160000' ? file.preview.after.hash : undefined

export async function compareTaskWorktrees(s: Services, left: Task, right: Task) {
  const compareFile = (file: ChangedFile) => ({
    path: file.path,
    patch: file.after,
    summary: file.before ? 'modified' : 'added',
  })
  return s.dailyErgonomics.buildWorktreeCompareFiles(
    left.files.map(compareFile),
    right.files.map(compareFile),
    await comparePathsWithoutText(s, left, right),
  )
}

/** Gives the target checkout the source checkout's version of one file, including its deletion.
 * A path the source never tracked is an error, so a wrong path cannot delete a target file. */
export async function takeWorktreeFile(
  git: Pick<GitService, 'command'>,
  sourceRoot: string,
  targetRoot: string,
  path: string,
) {
  const source = resolveContainedPath(sourceRoot, path)
  const target = resolveContainedPath(targetRoot, path)
  if (await statOrMissing(source)) {
    await mkdir(dirname(target), { recursive: true })
    await copyFile(source, target)
    return
  }
  const tracked = await git.command(sourceRoot, ['ls-tree', '--name-only', 'HEAD', '--', path])
  if (!tracked.trim()) throw new HttpError(404, `"${path}" does not exist in the source worktree.`)
  // The parent must stay inside the checkout, and a target directory at this path is a conflict.
  const contained = await safeFile(await realpath(targetRoot), path, { followFinalSymlink: false })
  await rm(contained, { force: true })
}
