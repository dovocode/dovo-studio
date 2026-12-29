import { useSyncExternalStore } from 'react'
import type { StudioHostApi } from '@dovo/studio-core'
import { requestBotComputer } from '../bots/computer-request'
import { taskCollectionKey } from '../list/task-collection'
import type { Frame } from './preview-frame'
import { createSurfaceState } from './single-host'

export type MiniPlayerSource = {
  kind: 'browser' | 'desktop'
  runtimeId: string | null
  taskId: string
  title: string
  /** Set when the person asks to go back, so the source thread docks the preview again. */
  returning?: boolean
}

const player = createSurfaceState<MiniPlayerSource>()
/** The thread's own floating preview and the mini-player share one position. */
export const miniPlayerFrame: { current?: Frame } = {}

export const openMiniPlayer = player.open
export const closeMiniPlayer = player.close
export const useMiniPlayer = () => useSyncExternalStore(player.subscribe, player.current)
export const miniPlayerKey = ({ runtimeId, taskId }: MiniPlayerSource) =>
  taskCollectionKey(runtimeId, taskId)

/** Go to the source. A thread docks its preview, and a Bot opens its computer again. */
export function returnToMiniPlayerSource(
  host: Pick<StudioHostApi, 'navigate' | 'openThread'>,
  source: MiniPlayerSource,
) {
  if (source.kind === 'desktop') {
    player.close()
    requestBotComputer(source.taskId)
  } else player.open({ ...source, returning: true })
  if (source.runtimeId && host.openThread)
    void host.openThread({
      runtimeId: source.runtimeId,
      threadId: source.taskId,
      title: source.title,
    })
  else
    host.navigate({
      viewId: source.kind === 'desktop' ? 'bots' : 'tasks',
      entityId: source.taskId,
    })
}
