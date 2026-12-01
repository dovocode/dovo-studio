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
import type { WorkspaceRowStatusFormat } from '@dovo/protocol'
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
  format,
}: {
  state: string
  label: string
  age: string
  tone: 'neutral' | 'active' | 'attention' | 'success' | 'danger'
  format?: WorkspaceRowStatusFormat
}) {
  const Icon = state ? (statusIcons[state] ?? CircleDashed) : undefined
  if (!Icon && !age && !format) return null
  const showLabel = format === 'icon-label-time'
  const description = format ? [label, age].filter(Boolean).join(' · ') : label
  return (
    <span
      className={`studio-thread-status inline-flex items-center gap-1 text-[0.6875rem] font-normal ${format ? 'min-w-0 max-w-full' : 'shrink-0'}`}
      data-thread-copy=""
      data-tone={tone}
      data-thread-state={state}
      aria-label={description}
      title={description}
    >
      {!format && age && <span className="tabular-nums">{age}</span>}
      {Icon && <Icon className="studio-thread-status-icon size-3 shrink-0" aria-hidden="true" />}
      {showLabel && <span className="min-w-0 truncate tabular-nums">{label}</span>}
      {format && age && (
        <span className="shrink-0 whitespace-nowrap tabular-nums">
          {showLabel && label ? `· ${age}` : age}
        </span>
      )}
    </span>
  )
}
