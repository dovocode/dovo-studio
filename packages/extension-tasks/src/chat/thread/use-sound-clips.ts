import {
  activitySchema,
  clientScopeKey,
  sameWorkspaceFields,
  useWorkspaceSelector,
} from '@dovo/studio-core'
import { useEffect, useState } from 'react'
import { selectConversationConnection } from './workspace-selection'
import { soundClipQuery, soundClipsByTool, type SoundClipsByTool } from './sound-clips'

const none: SoundClipsByTool = new Map()

/** Loads the clips of a thread once, and again when a turn ends or the computer reconnects. */
export function useSoundClips(taskId: string, running: boolean, enabled: boolean) {
  const { request, connected, connection, activeRuntimeId } = useWorkspaceSelector(
    selectConversationConnection,
    sameWorkspaceFields,
  )
  const identity = JSON.stringify([activeRuntimeId, clientScopeKey(connection), taskId])
  const [loaded, setLoaded] = useState({ identity, clips: none })
  useEffect(() => {
    if (!enabled || !connected) return
    let active = true
    request(
      '/api/activity',
      { scope: taskId, kind: 'tool', query: soundClipQuery, includeDetails: true },
      activitySchema,
    ).then(
      ({ events }) => {
        const clips = soundClipsByTool(events)
        if (active && clips.size) setLoaded({ identity, clips })
      },
      // The next turn or reconnect loads them again. Messages never depend on a clip.
      () => undefined,
    )
    return () => {
      active = false
    }
  }, [request, connected, identity, taskId, running, enabled])
  return loaded.identity === identity ? loaded.clips : none
}
