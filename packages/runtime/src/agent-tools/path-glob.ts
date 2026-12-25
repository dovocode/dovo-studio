import { posix } from 'node:path'

const globSyntax = /[*?[\]{}]/

/** Case-insensitive filter for repository paths. Text without glob syntax matches any part of a path.
 * A pattern without a slash matches file names in every directory. A leading `!` excludes. */
export function pathGlob(glob: string): (path: string) => boolean {
  if (glob.startsWith('!')) {
    const excluded = pathGlob(glob.slice(1))
    return (path) => !excluded(path)
  }
  const pattern = glob.replace(/^\.?\//, '').toLowerCase()
  if (!globSyntax.test(pattern)) return (path) => path.toLowerCase().includes(pattern)
  const byName = !pattern.includes('/')
  // Node's wildcards skip dotfiles, so `**/*.yml` would miss `.github`. Hide the dots from it.
  const withoutDots = (value: string) => value.replaceAll('.', '\u0001')
  return (path) => {
    const target = path.toLowerCase()
    return posix.matchesGlob(
      withoutDots(byName ? posix.basename(target) : target),
      withoutDots(pattern),
    )
  }
}
