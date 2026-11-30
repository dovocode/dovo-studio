import {
  Archive,
  AlarmClock,
  CloudOff,
  CircleX,
  CircleStop,
  FilePenLine,
  Hourglass,
  MessageCircleQuestion,
  Save,
  type LucideIcon,
  CircleCheck,
  CircleDashed,
  Pause,
} from 'lucide-react'
const statusIcons: Record<string, LucideIcon> = {
  Offline: CloudOff,
  Draft: FilePenLine,
  Paused: Pause,
  Working: CircleDashed,
  Done: CircleCheck,
  Failed: CircleX,
  Stopped: CircleStop,
  Snoozed: AlarmClock,
  Waiting: Hourglass,
  Settled: CircleCheck,
  Archived: Archive,
  'Needs input': MessageCircleQuestion,
  'Saving changes': Save,
}
export function ThreadRowStatus({
  state,
  label,
  age,
  tone,
  showLabel = false,
}: {
  state: string
  label: string
  age: string
  tone: 'neutral' | 'active' | 'attention' | 'success' | 'danger'
  showLabel?: boolean
}) {
  const Icon = state ? (statusIcons[state] ?? CircleDashed) : undefined
  if (!Icon && !age && !(showLabel && label)) return null
  return (
    <span
      className="studio-thread-status inline-flex shrink-0 items-center gap-1 text-[0.6875rem] font-normal"
      data-thread-copy=""
      data-tone={tone}
      data-thread-state={state}
      aria-label={label}
      title={label}
    >
      {!showLabel && age && <span className="tabular-nums">{age}</span>}
      {Icon && <Icon className="studio-thread-status-icon size-3 shrink-0" aria-hidden="true" />}
      {showLabel && <span className="min-w-0 truncate tabular-nums">{label}</span>}
    </span>
  )
}
