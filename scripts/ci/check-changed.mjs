import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { runCheck } from './run-check.mjs'

const paths = (cwd, args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter(Boolean)

/** Files that differ from the point where this branch left `base`, committed or not. */
export function changedFiles(cwd, base) {
  const start = execFileSync('git', ['merge-base', 'HEAD', base], { cwd, encoding: 'utf8' }).trim()
  return [
    ...new Set([
      ...paths(cwd, ['diff', '--name-only', '--no-renames', '--diff-filter=d', '-z', start]),
      ...paths(cwd, ['ls-files', '--others', '--exclude-standard', '-z']),
    ]),
  ].sort((a, b) => a.localeCompare(b))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = changedFiles(process.cwd(), process.argv[2] ?? 'origin/main')
  if (!files.length) console.log('No changed files to check.')
  else {
    console.log(`Checking ${files.length} changed ${files.length === 1 ? 'file' : 'files'}.`)
    process.exitCode = await runCheck('pnpm', [
      'exec',
      'vp',
      'check',
      '--no-error-on-unmatched-pattern',
      ...files,
    ])
  }
}
