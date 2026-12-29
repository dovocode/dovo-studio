import { FileWarning, Lock } from 'lucide-react'
import type { FileCollisionAlert } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Badge } from '../components/ui/badge'

const resolutionText = {
  worktree_isolate: 'Move one thread to its own worktree.',
  handoff: 'Hand the file to one thread.',
  serialize: 'Let the first thread finish first.',
} as const satisfies Record<FileCollisionAlert['suggestedResolution'], string>

export function FileCollisionPill({
  collision,
  otherThread,
  onOpenThread,
}: {
  collision: FileCollisionAlert
  /** The title of the other thread that works on this file. */
  otherThread: string
  onOpenThread?: () => void
}) {
  const uiText = useInterfaceText()
  const blocked = collision.severity === 'blocked'
  const Icon = blocked ? Lock : FileWarning
  const content = (
    <Badge variant={blocked ? 'danger' : 'warning'} data-collision={collision.severity}>
      <Icon aria-hidden="true" className="size-3 shrink-0" />
      <span className="max-w-64 truncate">
        {blocked
          ? uiText('Locked by {value0}', { value0: otherThread })
          : uiText('Also edited by {value0}', { value0: otherThread })}
      </span>
    </Badge>
  )
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5 text-micro">
      {onOpenThread ? (
        <button
          type="button"
          onClick={onOpenThread}
          aria-label={uiText('Open {value0}', { value0: otherThread })}
          className="rounded-full focus-visible:outline-2 focus-visible:outline-ring"
        >
          {content}
        </button>
      ) : (
        content
      )}
      <span className="text-muted-foreground">
        {uiText(resolutionText[collision.suggestedResolution])}
      </span>
    </span>
  )
}
