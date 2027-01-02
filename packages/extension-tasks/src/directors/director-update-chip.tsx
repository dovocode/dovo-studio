import { useState } from 'react'
import { directorUpdateLabel, type DirectorUpdate } from '@dovo/studio-core/directors'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'
import {
  Eye,
  EyeOff,
  GitPullRequest,
  Hand,
  MessageCircleQuestion,
  MessageSquare,
  Sparkles,
  Users,
  Workflow,
  type LucideIcon,
} from 'lucide-react'

const icons: Record<DirectorUpdate['kind'], LucideIcon> = {
  'child-result': MessageSquare,
  question: MessageCircleQuestion,
  'pull-request': GitPullRequest,
  pipeline: Workflow,
  thread: MessageSquare,
  wave: Users,
  'review-request': Sparkles,
  takeover: Hand,
}

const tones: Record<DirectorUpdate['tone'], string> = {
  neutral: 'text-muted-foreground',
  success: 'text-status-success',
  warning: 'text-status-warning',
  danger: 'text-status-error',
}

const PREVIEW = 4

/** Runtime notices between the user's own messages. Each chip opens what it is about. */
export function DirectorUpdates({
  updates,
  onOpen,
}: {
  updates: readonly DirectorUpdate[]
  onOpen: (update: DirectorUpdate) => void
}) {
  const uiText = useInterfaceText()
  const [all, setAll] = useState(false)
  const shown = all ? updates : updates.slice(-PREVIEW)
  const earlier = updates.length - shown.length
  return (
    <div data-director-updates={updates.length} className="flex flex-wrap items-center gap-1.5">
      {earlier > 0 && (
        <button
          type="button"
          className="rounded-full px-2 py-1 text-xs text-muted-foreground hover:bg-accent/50 hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
          onClick={() => setAll(true)}
        >
          {uiText('{value0} earlier updates', { value0: earlier })}
        </button>
      )}
      {shown.map((update) => (
        <DirectorUpdateChip key={update.id} update={update} onOpen={onOpen} />
      ))}
    </div>
  )
}

export function DirectorUpdateChip({
  update,
  onOpen,
}: {
  update: DirectorUpdate
  onOpen: (update: DirectorUpdate) => void
}) {
  const uiText = useInterfaceText()
  const Icon = icons[update.kind]
  const label = directorUpdateLabel(update, uiText)
  return (
    <button
      type="button"
      data-director-update={update.kind}
      className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border border-border-hairline bg-card/70 px-2.5 py-1 text-xs text-foreground hover:bg-control-hover focus-visible:outline-2 focus-visible:outline-primary"
      onClick={() => onOpen(update)}
    >
      <Icon className={`size-3 shrink-0 ${tones[update.tone]}`} aria-hidden="true" />
      <span className="truncate">{label}</span>
    </button>
  )
}

/** Switches between the calm conversation and everything the Director did. */
export function DirectorActivityToggle({
  shown,
  onChange,
}: {
  shown: boolean
  onChange: (shown: boolean) => void
}) {
  const uiText = useInterfaceText()
  const Icon = shown ? EyeOff : Eye
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="h-7 gap-1.5 px-2 text-micro text-muted-foreground hover:text-foreground"
      aria-pressed={shown}
      onClick={() => onChange(!shown)}
    >
      <Icon className="size-3.5" aria-hidden="true" />
      {shown ? uiText('Hide Director activity') : uiText('Show Director activity')}
    </Button>
  )
}
