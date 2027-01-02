import { captainCrewDecisions, isCaptain } from '@dovo/protocol'
import type { Task } from '@dovo/studio-core'
import { DirectorSettings } from '../directors/director-settings'
import { DirectorThreadsPanel } from '../directors/director-threads-panel'
import { useDirectorCrew } from '../directors/use-director-crew'
import { CaptainDecisionList } from './captain-decision-list'

/** The whole Director panel in one piece, for callers that do not mount the conversation. */
export function CaptainCrewPanel({ task }: { task: Task }) {
  const crew = useDirectorCrew(task)
  if (!isCaptain(task)) return null
  return (
    <>
      <CaptainDecisionList decisions={captainCrewDecisions(crew.input)} sources={crew.sources} />
      <DirectorThreadsPanel task={task} />
      <DirectorSettings task={task} />
    </>
  )
}
