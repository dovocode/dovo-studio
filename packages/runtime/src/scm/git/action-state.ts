import type { GitService } from './git.js'
import { HttpError } from '../../errors.js'
/** Read porcelain v2 headers without treating filenames as branch metadata. */
export function gitActionState(status: string, remotes: string, upstreamExists?: boolean) {
  const lines = status.split('\n')
  const branch = lines.find((line) => line.startsWith('# branch.head '))?.slice(14) ?? ''
  const upstream = lines.find((line) => line.startsWith('# branch.upstream '))?.slice(18)
  const tracking = !!upstream
  const counts = lines.find((line) => line.startsWith('# branch.ab '))?.match(/\+(\d+) -(\d+)/)
  const upstreamStatus =
    tracking && !counts
      ? upstreamExists === false
        ? ('gone' as const)
        : ('unknown' as const)
      : undefined
  const names = remotes.trim().split('\n').filter(Boolean)
  return {
    dirty: lines.some((line) => /^[12u?] /.test(line)),
    branch: branch === '(detached)' ? '' : branch,
    ahead: Number(counts?.[1] ?? 0),
    behind: Number(counts?.[2] ?? 0),
    tracking,
    ...(upstreamStatus ? { upstreamStatus, upstream } : {}),
    canPush:
      !upstreamStatus &&
      branch !== '(detached)' &&
      !!branch &&
      (names.some((name) => upstream?.startsWith(`${name}/`)) ||
        names.includes('origin') ||
        names.length === 1),
  }
}

export async function inspectActionState(git: Pick<GitService, 'command'>, cwd: string) {
  const [status, remotes] = await Promise.all([
    git.command(cwd, ['status', '--porcelain=v2', '--branch', '--ahead-behind']),
    git.command(cwd, ['remote']),
  ])
  const state = gitActionState(status, remotes)
  if (state.upstreamStatus !== 'unknown' || !state.branch) return state
  const track = await git
    .command(
      cwd,
      [
        'for-each-ref',
        '--format=%(refname:short)%00%(upstream:short)%00%(upstream:track,nobracket)',
        'refs/heads/' + state.branch,
      ],
      { LC_ALL: 'C' },
    )
    .catch(() => '')
  if (track.trim() !== [state.branch, state.upstream, 'gone'].join('\0')) return state
  const refs = await git
    .command(cwd, ['for-each-ref', '--format=%(refname)%00%(symref)', 'refs/remotes/'])
    .catch(() => '')
  const replacements = refs
    .split('\n')
    .filter((line) => line.startsWith('refs/remotes/') && line.endsWith('\0'))
    .map((line) => line.slice('refs/remotes/'.length, -1))
    .filter((ref) => remotes.split('\n').some((name) => name && ref.startsWith(name + '/')))
  return { ...gitActionState(status, remotes, false), replacements }
}

export async function setExistingUpstream(
  git: Pick<GitService, 'command'>,
  cwd: string,
  input: { branch: string; missing: string; replacement: string },
) {
  const state = await inspectActionState(git, cwd)
  if (
    state.branch !== input.branch ||
    state.upstream !== input.missing ||
    state.upstreamStatus !== 'gone' ||
    !('replacements' in state) ||
    !state.replacements.includes(input.replacement)
  )
    throw new HttpError(
      409,
      'Branch or tracking information changed. Refresh Git and choose an existing remote branch.',
    )
  await git.command(cwd, [
    'branch',
    '--set-upstream-to=refs/remotes/' + input.replacement,
    '--',
    input.branch,
  ])
  return { ok: true }
}
