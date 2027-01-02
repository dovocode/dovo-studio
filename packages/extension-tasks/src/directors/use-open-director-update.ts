import { directorAttachedRefs } from '@dovo/protocol'
import { useStudioHost, type Task } from '@dovo/studio-core'
import type { DirectorUpdate } from '@dovo/studio-core/directors'
import { localCaptainIdentity, openCaptainThread } from '../captains/captain-actions'
import { useCommittedCallback } from '../detail/use-committed-callback'
import { taskSources } from '../list/task-collection'
import { useWorkspaceLiveRef } from '../workspace-selector'
import { ownerSource } from './use-director-crew'

/** Opens what an update is about. Without a subject it shows the Director's own activity. */
export function useOpenDirectorUpdate(
  task: Task,
  {
    onThread,
    onPullLink,
    onShowActivity,
  }: {
    /** Opens a thread of this computer beside the Director. */
    onThread?: (threadId: string) => void
    onPullLink?: (url: string) => boolean
    onShowActivity: () => void
  },
) {
  const host = useStudioHost()
  // Read on click. Every conversation uses this hook, and most must not follow the whole fleet.
  const workspace = useWorkspaceLiveRef()
  return useCommittedCallback(({ target, title }: DirectorUpdate) => {
    if (!target) return onShowActivity()
    if (target.kind !== 'thread') {
      if (onPullLink?.(target.url) || host.openPullLink?.(target.url)) return
      return host.openLink?.(target.url)
    }
    const store = workspace.current
    const sources = taskSources({ ...store, runtimes: store.runtimes ?? [] })
    const { localRuntimeId } = localCaptainIdentity(store.snapshot, store.activeRuntimeId, sources)
    const runtimeId =
      target.runtimeId ??
      directorAttachedRefs(task).find((ref) => ref.threadId === target.threadId)?.runtimeId ??
      localRuntimeId
    const local = runtimeId === localRuntimeId || runtimeId === 'local'
    if (local && onThread) return onThread(target.threadId)
    openCaptainThread(host, {
      runtimeId,
      profileId: ownerSource(sources, { runtimeId })?.runtimeId ?? undefined,
      threadId: target.threadId,
      title,
      local,
    })
  })
}
