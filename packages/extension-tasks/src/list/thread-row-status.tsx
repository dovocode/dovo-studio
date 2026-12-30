import {
  Archive,
  AlarmClock,
  CloudOff,
  CircleX,
  CircleStop,
  FilePenLine,
  Hourglass,
  ShieldAlert,
  MessageCircleQuestion,
  Save,
  type LucideIcon,
  CircleCheck,
  CircleDashed,
  Pause,
} from 'lucide-react'
import {
  threadInputSummary,
  type NestedThread,
  type WorkspaceRowStatusFormat,
} from '@dovo/protocol'

export type RowRequest = 'approval' | 'question' | 'input'
export const requestLabels: Record<RowRequest, string> = {
  approval: 'Approval',
  question: 'Question',
  input: 'Needs input',
}
/** An approval blocks a running command, so it outranks a question on the same row. */
export function threadRequest(
  thread: NestedThread | undefined,
  needsInput: boolean,
): RowRequest | undefined {
  const summary = thread && threadInputSummary(thread)
  if (summary?.approvals) return 'approval'
  if (summary?.questions) return 'question'
  return needsInput || summary?.otherInputs || summary?.uncounted ? 'input' : undefined
}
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
  request,
}: {
  state: string
  label: string
  age: string
  tone: 'neutral' | 'active' | 'attention' | 'success' | 'danger'
  format?: WorkspaceRowStatusFormat
  request?: RowRequest
}) {
  const Icon = request === 'approval' ? ShieldAlert : state ? statusIcons[state] : undefined
  if (!Icon && !age && !format) return null
  const showLabel = format === 'icon-label-time'
  const description = format ? [label, age].filter(Boolean).join(' · ') : label
  return (
    <span
      className={`studio-thread-status inline-flex items-center gap-1 text-micro font-normal ${format ? 'min-w-0 max-w-full' : 'shrink-0'}`}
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
