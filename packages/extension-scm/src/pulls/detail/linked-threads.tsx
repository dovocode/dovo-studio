import { useEffect, useEffectEvent, useState } from 'react'
import { AddPullsToThread } from '../list/add-to-thread'
import type { PullSummary } from '@dovo/protocol'
import {
  orderLinkedThreads,
  pullLinkedTasks,
  runtimeComputerName,
  watchRuntimeSettled,
} from '@dovo/protocol'
import { useStudioHost, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../../workspace-selector'
import { Button } from '@dovo/studio-ui'
import { MessageSquare } from 'lucide-react'

export function PullLinkedThreads({ pull }: { pull: PullSummary }) {
  const [linking, setLinking] = useState(false)
  const { runtimes, workspace, activeRuntimeId } = useSelectedWorkspace(
    (store: WorkspaceContextValue) => ({
      runtimes: store.runtimes,
      workspace: store.workspace,
      activeRuntimeId: store.activeRuntimeId,
    }),
  )
  const host = useStudioHost()
  const connections = JSON.stringify(runtimes.map((runtime) => runtime.profile.connection))
  const subscribe = useEffectEvent(() =>
    runtimes.map((runtime) => watchRuntimeSettled(runtime.profile.connection)),
  )
  useEffect(() => {
    const stops = subscribe()
    return () => stops.forEach((stop) => stop())
  }, [connections])
  const threads = orderLinkedThreads(
    runtimes.flatMap((runtime) =>
      pullLinkedTasks(
        (runtime.profile.id === activeRuntimeId ? workspace : runtime.snapshot?.workspace)?.tasks ??
          [],
        pull.url,
      ).map((task) => ({ task, runtime })),
    ),
  )
  return (
    <section aria-label="Linked Studio threads" className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-medium text-ink-tertiary">
          {threads.length ? `Linked threads · ${threads.length}` : 'No linked threads'}
        </h2>
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-2 text-xs text-ink-secondary hover:text-ink-primary"
          onClick={() => setLinking(true)}
        >
          Link thread
        </Button>
      </div>
      {linking && <AddPullsToThread pulls={[pull]} onClose={() => setLinking(false)} />}
      {!!threads.length && (
        <div className="space-y-1">
          {threads.map(({ task, runtime }) => (
            <Button
              key={JSON.stringify([runtime.profile.id, task.id])}
              variant="ghost"
              size="sm"
              className="h-auto w-full justify-start gap-2 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l3/80 px-2.5 py-2 text-left hover:bg-control-hover"
              disabled={!host.openThread}
              onClick={() =>
                host.openThread?.({
                  runtimeId: runtime.profile.id,
                  threadId: task.id,
                  title: task.title,
                })
              }
            >
              <MessageSquare className="size-3.5 shrink-0 text-ink-tertiary" />
              <span className="min-w-0">
                <span className="block truncate font-medium text-ink-primary">{task.title}</span>
                <span className="block text-micro text-ink-tertiary">
                  {task.archivedAt ? 'Archived · ' : task.archived ? 'Settled · ' : ''}
                  {runtimeComputerName(runtime)}
                  {runtime.connected ? '' : ' · Offline'}
                </span>
              </span>
            </Button>
          ))}
        </div>
      )}
    </section>
  )
}
