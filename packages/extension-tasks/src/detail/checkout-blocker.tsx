import { RuntimeRequestError } from '@dovo/protocol'
import { useStudioHost } from '@dovo/studio-core'
import { useApplicationState } from '@dovo/studio-core/state'
import { useSelectedWorkspace } from '../workspace-selector'
import { Button } from '@dovo/studio-ui'

export function useCheckoutBlocker() {
  const [blocker, setBlocker] = useApplicationState<
    { runtimeId: string | null; taskId: string } | undefined
  >(undefined)
  const { runtimeId, title } = useSelectedWorkspace((store) => ({
    runtimeId: store.activeRuntimeId,
    title:
      blocker && blocker.runtimeId === store.activeRuntimeId
        ? store.workspace.tasks.find((t) => t.id === blocker.taskId)?.title
        : undefined,
  }))
  return {
    recordBlocker: (cause?: unknown) =>
      setBlocker(
        cause instanceof RuntimeRequestError && cause.blockingTaskId
          ? { runtimeId, taskId: cause.blockingTaskId }
          : undefined,
      ),
    link: blocker && title ? <CheckoutBlocker taskId={blocker.taskId} title={title} /> : null,
  }
}

function CheckoutBlocker({ taskId, title }: { taskId: string; title: string }) {
  const host = useStudioHost()
  return (
    <Button
      size="sm"
      variant="outline"
      type="button"
      onClick={() => host.navigate({ viewId: 'tasks', entityId: taskId })}
    >
      Open {title}
    </Button>
  )
}
