import { execFileSync, spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

export function releaseHasWindowsAssets(assets) {
  if (!Array.isArray(assets)) return false
  return assets.some((entry) => {
    const name = typeof entry === 'string' ? entry : entry?.name
    return (
      typeof name === 'string' &&
      (/^Dovo-Studio(?:-Nightly)?-.*-windows-x64\.exe$/.test(name) ||
        /^(?:nightly|latest)\.yml$/.test(name))
    )
  })
}

export function queryReleaseHasWindows(tagName) {
  const assets = JSON.parse(
    execFileSync(
      'gh',
      ['release', 'view', tagName, '--json', 'assets', '--jq', '[.assets[].name]'],
      {
        encoding: 'utf8',
      },
    ),
  )
  return releaseHasWindowsAssets(assets)
}

export function nightlyChanges({ target, releases, cwd, requireWindows = false, hasWindows }) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  const commit = git('rev-parse', '--verify', `${target}^{commit}`)
  for (const release of releases) {
    if (release.isDraft || !/^v\d+\.\d+\.\d+(?:-nightly\.\d+)?$/.test(release.tagName)) continue
    const ancestor = spawnSync('git', ['merge-base', '--is-ancestor', release.tagName, commit], {
      cwd,
    })
    if (ancestor.error) throw ancestor.error
    if (ancestor.status === 1) continue
    if (ancestor.status !== 0) throw new Error(`Cannot resolve release ${release.tagName}`)
    if (requireWindows) {
      const includesWindows =
        typeof release.hasWindows === 'boolean'
          ? release.hasWindows
          : Array.isArray(release.assets)
            ? releaseHasWindowsAssets(release.assets)
            : hasWindows
              ? Boolean(hasWindows(release.tagName))
              : true
      if (!includesWindows) continue
    }
    // Distribution commits are produced by publication and must not produce another nightly.
    const changes = git(
      'log',
      '--format=%H',
      `${release.tagName}..${commit}`,
      '--',
      '.',
      ':(exclude)Casks',
      ':(exclude)Formula',
    )
    return { build: changes.length > 0, previous: release.tagName }
  }
  return { build: true }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rawArgs = process.argv.slice(2)
  const requireWindows =
    rawArgs.includes('--require-windows') || process.env.DOVO_REQUIRE_WINDOWS === 'true'
  const [target] = rawArgs.filter((arg) => arg !== '--require-windows')
  if (!target) throw new Error('Usage: nightly-changes.mjs <commit> [--require-windows]')
  const releases = JSON.parse(
    execFileSync(
      'gh',
      [
        'release',
        'list',
        '--exclude-drafts',
        '--limit',
        '100',
        '--json',
        'tagName,isDraft,publishedAt',
      ],
      { encoding: 'utf8' },
    ),
  )
  releases.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
  // Publication can create a tag after checkout. Refresh after reading releases so
  // every published candidate can be resolved, or fail instead of skipping a build.
  execFileSync('git', ['fetch', 'origin', '--tags'], { stdio: 'inherit' })
  const result = nightlyChanges({
    target,
    releases,
    requireWindows,
    hasWindows: requireWindows ? queryReleaseHasWindows : undefined,
  })
  console.error(
    result.previous
      ? `Changes since ${result.previous}${requireWindows ? ' (last Windows release)' : ''}: ${result.build}`
      : `No published ${requireWindows ? 'Windows ' : ''}ancestor; building nightly.`,
  )
  process.stdout.write(String(result.build))
}
