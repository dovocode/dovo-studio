import { realpath, stat, lstat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve, relative, dirname, isAbsolute, sep } from 'node:path'
import { HttpError } from '../../errors.js'
export async function repositoryPath(path: string) {
  const full = await realpath(
    path === '~'
      ? homedir()
      : path.startsWith('~/')
        ? resolve(homedir(), path.slice(2))
        : resolve(path),
  )
  if (!(await stat(full)).isDirectory())
    throw new HttpError(400, 'Repository path is not a directory')
  return full
}
export async function safeFile(
  root: string,
  path: string,
  options: { followFinalSymlink?: boolean; dataDir?: string } = {},
) {
  if (!path || isAbsolute(path) || path.includes('\0') || path.split(/[\\/]/).includes('.git'))
    throw new HttpError(400, 'Invalid file path')
  const full = resolve(root, path),
    rel = relative(root, full)
  if (rel.startsWith('..') || isAbsolute(rel))
    throw new HttpError(400, 'File is outside the repository')
  // Unlink validates the parent: the final entry itself may be an external or dangling symlink.
  let ancestor = options.followFinalSymlink === false ? dirname(full) : full
  while (true) {
    try {
      await lstat(ancestor)
      break
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
      ancestor = dirname(ancestor)
    }
  }
  // Resolve the nearest existing ancestor, including symlinks. A dangling symlink fails closed.
  const actual = resolve(await realpath(ancestor), relative(ancestor, full))
  if (options.dataDir) {
    const directory = await realpath(options.dataDir).catch(() => {
      throw new HttpError(403, 'Cannot verify the runtime data directory.')
    })
    const contains = (parent: string, target: string) => {
      const child = relative(parent, target)
      return child !== '..' && !child.startsWith('..' + sep) && !isAbsolute(child)
    }
    const resolved =
      options.followFinalSymlink === false ? await realpath(full).catch(() => actual) : actual
    if (contains(directory, actual) || contains(directory, resolved) || contains(actual, directory))
      throw new HttpError(403, 'Workspace operations cannot change runtime data.')
  }
  const actualRelative = relative(root, actual)
  if (actualRelative.startsWith('..') || isAbsolute(actualRelative))
    throw new HttpError(400, 'Symlink points outside the repository')
  if (actualRelative.split(/[\\/]/).includes('.git')) throw new HttpError(400, 'Invalid file path')
  return full
}
