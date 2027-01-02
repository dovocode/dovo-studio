import type { DirectorCrewMember } from '@dovo/protocol'
import { formatComposerPillElapsed } from '../composer-activity-pill'
import type { DirectorCountsInput } from './status'

export const directorCrewBuckets = [
  'needs-you',
  'failed',
  'working',
  'waiting',
  'done',
  'stopped',
] as const
export type DirectorCrewBucket = (typeof directorCrewBuckets)[number]

export type DirectorCrewGroup = {
  readonly id: DirectorCrewBucket
  readonly members: readonly DirectorCrewMember[]
  readonly folded: boolean
}

export const DIRECTOR_CREW_SEARCH_AT = 8
export const DIRECTOR_CREW_PREVIEW = 8

const quiet: ReadonlySet<DirectorCrewBucket> = new Set(['done', 'stopped'])

export function directorCrewBucket(
  member: Pick<DirectorCrewMember, 'phase' | 'needsInputCount'>,
): DirectorCrewBucket {
  if (member.needsInputCount > 0) return 'needs-you'
  switch (member.phase) {
    case 'needs-input':
      return 'needs-you'
    case 'failed':
      return 'failed'
    case 'running':
      return 'working'
    case 'completed':
      return 'done'
    case 'stopped':
      return 'stopped'
    case 'waiting':
    case 'draft':
    case 'offline':
      return 'waiting'
  }
}

export function directorCrewRole(
  member: Pick<DirectorCrewMember, 'mode' | 'tier'>,
): 'crew' | 'managed' | 'watching' {
  if (member.mode === 'managed') return 'managed'
  return member.tier === 'crew' ? 'crew' : 'watching'
}

/** Stop all ends only work the Director started. Managed and watched threads keep running. */
export function stoppableCrew(members: readonly DirectorCrewMember[]) {
  return members.filter((member) => directorCrewRole(member) === 'crew' && member.canStop)
}

const matches = (member: DirectorCrewMember, query: string) =>
  [member.title, member.computerName, member.branch, member.model, member.activity].some((text) =>
    text?.toLowerCase().includes(query),
  )

/** Counts every thread in the list, so the header agrees with the groups below it. */
export function crewListCounts(members: readonly DirectorCrewMember[]): DirectorCountsInput {
  const count = (id: DirectorCrewBucket) =>
    members.filter((member) => directorCrewBucket(member) === id).length
  return {
    totalNeedsInput: count('needs-you'),
    crewFailed: count('failed'),
    crewRunning: count('working'),
    watchingRunning: 0,
    crewCompleted: count('done'),
  }
}

/** Opening a group by hand wins over the automatic fold, and so does a search that matches it. */
export function groupDirectorCrew(
  members: readonly DirectorCrewMember[],
  {
    query = '',
    toggled = {},
  }: {
    readonly query?: string
    readonly toggled?: Readonly<Partial<Record<DirectorCrewBucket, boolean>>>
  } = {},
): readonly DirectorCrewGroup[] {
  const needle = query.trim().toLowerCase()
  const live = members.some((member) =>
    ['needs-you', 'working'].includes(directorCrewBucket(member)),
  )
  return directorCrewBuckets.flatMap((id): DirectorCrewGroup[] => {
    const found = members.filter(
      (member) => directorCrewBucket(member) === id && (!needle || matches(member, needle)),
    )
    if (!found.length) return []
    return [{ id, members: found, folded: !needle && (toggled[id] ?? (live && quiet.has(id))) }]
  })
}

export function previewDirectorCrew(group: DirectorCrewGroup, all: boolean) {
  const visible = all ? group.members : group.members.slice(0, DIRECTOR_CREW_PREVIEW)
  return { visible, hidden: group.members.length - visible.length }
}

/** One model for everyone goes in the header, so each row does not repeat it. */
export function sharedCrewModel(
  members: readonly DirectorCrewMember[],
): { readonly provider?: string; readonly model: string } | undefined {
  const [first, ...rest] = members
  if (!first?.model || !rest.length) return undefined
  return rest.every(({ model, provider }) => model === first.model && provider === first.provider)
    ? { provider: first.provider, model: first.model }
    : undefined
}

/** A finished thread keeps its total. A missing finish time means the total is not known. */
export function crewElapsed(
  member: Pick<DirectorCrewMember, 'startedAt' | 'finishedAt' | 'phase' | 'needsInputCount'>,
  now: number,
): string | undefined {
  const start = Date.parse(member.startedAt ?? '')
  const live = ['needs-you', 'working'].includes(directorCrewBucket(member))
  const end = member.finishedAt ? Date.parse(member.finishedAt) : live ? now : NaN
  return Number.isFinite(start) && Number.isFinite(end) && end >= start
    ? formatComposerPillElapsed(end - start)
    : undefined
}
