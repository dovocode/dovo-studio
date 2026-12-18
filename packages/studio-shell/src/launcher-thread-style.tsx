import {
  Bot,
  CircleCheck,
  CircleDashed,
  CircleStop,
  CircleX,
  CloudOff,
  FileDiff,
  FilePenLine,
  FolderGit2,
  GitBranch,
  Hourglass,
  MessageCircleQuestion,
  Pause,
  Server,
  type LucideIcon,
} from 'lucide-react'
import type { LauncherEntry, LauncherEntryTone } from '@dovo/protocol'

/** Calm top-lit selection matching Dovo Studio's sidebar rows with the 2px left accent rail. */
export const LAUNCHER_SELECTED_ROW =
  'relative border-transparent bg-surface-selection text-ink-primary before:pointer-events-none before:absolute before:left-[2px] before:top-1/2 before:h-4 before:w-[2px] before:-translate-y-1/2 before:rounded-[var(--radius-pill)] before:bg-ink-accent'

export const LAUNCHER_IDLE_ROW =
  'relative border-transparent text-ink-secondary hover:bg-control-hover hover:text-ink-primary'

export const LAUNCHER_HEADER_BAR =
  'input-preview-drag flex items-center gap-2 border-b border-border-hairline bg-surface-l1/90 px-3.5 py-2.5'

export const LAUNCHER_FOOTER_BAR =
  'flex items-center justify-between gap-2 border-t border-border-hairline bg-surface-l1/90 px-3.5 py-2 text-[11px] text-ink-tertiary'

export const LAUNCHER_MODULE_CARD =
  'rounded-[var(--radius-card)] border border-border-hairline bg-[var(--surface-module-effective)] shadow-[var(--skin-shadow-elevation-1)]'

const STATUS_ICONS: Record<string, LucideIcon> = {
  Offline: CloudOff,
  Draft: FilePenLine,
  Paused: Pause,
  Working: CircleDashed,
  Running: CircleDashed,
  Done: CircleCheck,
  Failed: CircleX,
  Stopped: CircleStop,
  Waiting: Hourglass,
  Settled: CircleCheck,
  'Needs input': MessageCircleQuestion,
  'Waiting for you': MessageCircleQuestion,
}

export function threadStatusIcon(status?: string): LucideIcon {
  if (!status) return CircleDashed
  return STATUS_ICONS[status] ?? CircleDashed
}

export function inferEntryTone(entry: LauncherEntry): LauncherEntryTone {
  if (entry.tone) return entry.tone
  const reason = (entry.reason ?? '').toLowerCase()
  if (reason.includes('waiting') || reason.includes('paused')) return 'attention'
  if (reason.includes('failed') || reason.includes('exited')) return 'danger'
  if (reason.includes('running')) return 'active'
  if (reason.includes('feedback') || reason.includes('compare')) return 'success'
  return 'neutral'
}

export const THREAD_TONE_STYLES: Record<
  LauncherEntryTone,
  {
    iconBox: string
    iconBoxSelected: string
    statusText: string
    badgeVariant: 'info' | 'warning' | 'danger' | 'success' | 'secondary'
    dotTone: 'info' | 'warning' | 'danger' | 'success' | 'neutral'
    dotClass: string
  }
> = {
  active: {
    iconBox: 'border-ink-accent/30 bg-surface-selection text-ink-accent',
    iconBoxSelected: 'border-ink-accent/40 bg-surface-l3 text-ink-accent',
    statusText: 'text-ink-accent',
    badgeVariant: 'info',
    dotTone: 'info',
    dotClass: 'bg-ink-accent',
  },
  attention: {
    iconBox: 'border-status-warning-border bg-status-warning-soft text-status-warning',
    iconBoxSelected: 'border-status-warning-border bg-status-warning-soft text-status-warning',
    statusText: 'text-status-warning',
    badgeVariant: 'warning',
    dotTone: 'warning',
    dotClass: 'bg-status-warning',
  },
  danger: {
    iconBox: 'border-status-danger-border bg-status-danger-soft text-status-danger',
    iconBoxSelected: 'border-status-danger-border bg-status-danger-soft text-status-danger',
    statusText: 'text-status-danger',
    badgeVariant: 'danger',
    dotTone: 'danger',
    dotClass: 'bg-status-danger',
  },
  success: {
    iconBox: 'border-status-success-border bg-status-success-soft text-status-success',
    iconBoxSelected: 'border-status-success-border bg-status-success-soft text-status-success',
    statusText: 'text-status-success',
    badgeVariant: 'success',
    dotTone: 'success',
    dotClass: 'bg-status-success',
  },
  neutral: {
    iconBox: 'border-border-hairline bg-surface-l2 text-ink-secondary',
    iconBoxSelected: 'border-border-default bg-surface-l3 text-ink-primary',
    statusText: 'text-ink-secondary',
    badgeVariant: 'secondary',
    dotTone: 'neutral',
    dotClass: 'bg-ink-tertiary',
  },
}

export function formatThreadAge(iso?: string): string {
  if (!iso) return ''
  const timestamp = Date.parse(iso)
  if (!Number.isFinite(timestamp)) return ''
  const diffSeconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000))
  if (diffSeconds < 60) return 'now'
  if (diffSeconds < 3600) return `${Math.floor(diffSeconds / 60)}m`
  if (diffSeconds < 86400) return `${Math.floor(diffSeconds / 3600)}h`
  if (diffSeconds < 86400 * 30) return `${Math.floor(diffSeconds / 86400)}d`
  return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function LauncherThreadMeta({
  entry,
  fallback,
}: {
  entry: LauncherEntry
  fallback: string
}) {
  const hasStructured =
    entry.projectName || entry.branch || entry.computerName || entry.agentName || entry.changedFiles
  if (!hasStructured) {
    return <span className="block truncate text-[11px] text-ink-secondary">{fallback}</span>
  }
  return (
    <span className="mt-0.5 flex min-w-0 items-center gap-2 text-[11px] leading-[15px] text-ink-secondary">
      {entry.projectName && (
        <span className="inline-flex min-w-0 max-w-36 items-center gap-1 truncate">
          <FolderGit2 size={11} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
          <span className="truncate">{entry.projectName}</span>
        </span>
      )}
      {entry.branch && (
        <span className="inline-flex min-w-0 max-w-36 items-center gap-1 truncate font-mono text-[10.5px] text-ink-tertiary">
          <GitBranch size={10} className="shrink-0" aria-hidden="true" />
          <span className="truncate">{entry.branch}</span>
        </span>
      )}
      {entry.changedFiles && entry.changedFiles > 0 ? (
        <span className="inline-flex shrink-0 items-center gap-0.5 tabular-nums text-ink-tertiary">
          <FileDiff size={10} className="shrink-0" aria-hidden="true" />
          <span>{entry.changedFiles}</span>
        </span>
      ) : null}
      {entry.agentName && (
        <span className="hidden min-w-0 max-w-28 items-center gap-1 truncate text-ink-tertiary sm:inline-flex">
          <Bot size={10} className="shrink-0" aria-hidden="true" />
          <span className="truncate">{entry.agentName}</span>
        </span>
      )}
      {entry.computerName && (
        <span className="inline-flex min-w-0 max-w-28 items-center gap-1 truncate text-ink-tertiary">
          <Server size={10} className="shrink-0" aria-hidden="true" />
          <span className="truncate">{entry.computerName}</span>
          {entry.offline && <span className="text-status-warning">· offline</span>}
        </span>
      )}
    </span>
  )
}

export function LauncherThreadStatus({ entry }: { entry: LauncherEntry }) {
  const tone = inferEntryTone(entry)
  const statusLabel = entry.reason ?? entry.status
  const statusKey = entry.status ?? entry.reason
  const Icon = statusKey ? STATUS_ICONS[statusKey] : undefined
  const age = formatThreadAge(entry.updatedAt)
  if (!statusLabel && !age) return null
  return (
    <span
      className="studio-thread-status inline-flex shrink-0 items-center gap-1 text-[11px] font-medium tabular-nums"
      data-tone={tone}
      title={[statusLabel, age].filter(Boolean).join(' · ')}
    >
      {Icon && (
        <Icon
          size={12}
          className={
            tone === 'active'
              ? 'shrink-0 motion-safe:animate-spin [animation-duration:4s]'
              : 'shrink-0'
          }
          aria-hidden="true"
        />
      )}
      {statusLabel && <span className="max-w-32 truncate">{statusLabel}</span>}
      {age && <span className="font-normal text-ink-tertiary">{age}</span>}
    </span>
  )
}
