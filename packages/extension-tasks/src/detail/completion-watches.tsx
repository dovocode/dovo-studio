import { X } from 'lucide-react'
import type { ThreadCompletionWatch } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { cn } from '@dovo/studio-ui'
import { useSelectedWorkspace } from '../workspace-selector'

/** Threads that hear when this one finishes. */
export function CompletionWatches({
  watches,
  onCancel,
  className,
}: {
  watches: readonly ThreadCompletionWatch[]
  onCancel?: (watchId: string) => void
  className?: string
}) {
  const uiText = useInterfaceText()
  const titles: Record<string, string | undefined> = useSelectedWorkspace((store) =>
    Object.fromEntries(
      watches.map(({ callerTaskId }) => [
        callerTaskId,
        store.workspace.tasks.find((task) => task.id === callerTaskId)?.title,
      ]),
    ),
  )
  if (!watches.length) return null
  return (
    <section aria-label={uiText('Completion watches')} className={cn('min-w-0', className)}>
      <h3 className="text-micro font-medium text-muted-foreground">
        {uiText('Completion watches')}
      </h3>
      <ul>
        {watches.map(({ id, callerTaskId }) => {
          const thread = titles[callerTaskId] || callerTaskId.slice(0, 8)
          return (
            <li key={id} className="flex min-w-0 items-center justify-between gap-2 text-micro">
              <span className="min-w-0 truncate" title={thread}>
                {uiText('Will notify {value0}', { value0: thread })}
              </span>
              {onCancel && (
                <button
                  type="button"
                  aria-label={uiText('Cancel notification for {value0}', { value0: thread })}
                  className="shrink-0 rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
                  onClick={() => onCancel(id)}
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
