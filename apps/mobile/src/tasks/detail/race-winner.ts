import { summarizeModelRace, type Task } from '@dovo/protocol'

/** Competitors that still run or wait for a decision. A picked race keeps only its winner. */
export function raceCompetitors(tasks: readonly Task[], raceId: string) {
  return summarizeModelRace(
    tasks.filter((task) => task.raceId === raceId && !task.archived && !task.archivedAt),
  )
}

/** Older computers have no worktree cleanup, so they get no cleanup field. */
export function racePick(
  competitors: readonly { id: string }[],
  winnerId: string,
  cleanup: { supported: boolean; removeWorktrees: boolean },
) {
  return {
    winnerId,
    loserIds: competitors.filter(({ id }) => id !== winnerId).map(({ id }) => id),
    ...(cleanup.supported ? { removeWorktrees: cleanup.removeWorktrees } : {}),
  }
}

/** The same instructions as Studio on desktop. */
export const winnerPrompts = {
  pull: 'Open a pull request for the winning changes in this branch and summarize the verification results.',
  merge:
    'Merge the winning changes from this branch cleanly into the base branch, run tests, and report the final commit.',
} as const

/** Races picked on this phone. Opening the winner replaces the screen, so the thread that shows
 * the next steps is not the one that picked it. */
export function createPickedRaces() {
  const picked = new Map<string, string>()
  const listeners = new Set<() => void>()
  const notify = () => listeners.forEach((listener) => listener())
  return {
    pick: (raceId: string, winnerId: string) => {
      picked.set(raceId, winnerId)
      notify()
    },
    dismiss: (raceId: string) => {
      picked.delete(raceId)
      notify()
    },
    winner: (raceId: string) => picked.get(raceId),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

export const pickedRaces = createPickedRaces()
