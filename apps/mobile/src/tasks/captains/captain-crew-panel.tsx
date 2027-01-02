import type { Task } from '@dovo/protocol'
import { mobileDirectorCrewSources } from '../directors/director-api'
import { DirectorThreadsPanel } from '../directors/director-threads-panel'

export { DirectorSettingsSheet } from '../directors/director-settings-sheet'
export { DirectorThreadsPanel } from '../directors/director-threads-panel'

export const mobileCrewSourcesFromRuntime = mobileDirectorCrewSources

/** Compatibility wrapper around DirectorThreadsPanel for existing callers. */
export function CaptainCrewPanel({
  task,
  onSelectDecision,
}: {
  task: Task
  onSelectDecision?: (decisionKeyOrThreadId: string) => void
}) {
  return <DirectorThreadsPanel task={task} onSelectDecision={onSelectDecision} />
}
