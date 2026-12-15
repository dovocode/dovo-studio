import { useEffect, useState } from 'react'
import {
  ArrowUpRight,
  Check,
  Eye,
  Pause,
  Play,
  ShieldAlert,
  Sparkles,
  Square,
  Users,
  X,
} from 'lucide-react'
import {
  createRuntimeClient,
  resolveRuntimeTarget,
  responses,
  type LauncherEntry,
  type RuntimeProfile,
  type TaskLauncherBridge,
} from '@dovo/protocol'

export type ThreadInlineOptionId =
  | 'approve'
  | 'deny'
  | 'resume-queue'
  | 'pause-queue'
  | 'stop'
  | 'inspect'
  | 'pop-out'
  | 'ask-ai'
  | 'delegate'

export type ThreadInlineOptionTone = 'neutral' | 'accent' | 'success' | 'danger'

export type ThreadInlineOption = {
  id: ThreadInlineOptionId
  label: string
  tone: ThreadInlineOptionTone
  confirm?: boolean
}

export function buildThreadInlineOptions(
  entry: LauncherEntry | undefined,
  capabilities: { hasProfile: boolean; canPopOut: boolean },
): ThreadInlineOption[] {
  if (!entry || entry.category !== 'Thread' || !entry.taskId) return []
  const options: ThreadInlineOption[] = []
  const online = !entry.offline && capabilities.hasProfile

  if (online && entry.approvalId) {
    if (entry.approvalCanApprove !== false) {
      options.push({ id: 'approve', label: 'Allow once', tone: 'success', confirm: true })
    }
    options.push({ id: 'deny', label: 'Deny', tone: 'danger', confirm: true })
  }

  if (online && entry.queuePaused) {
    options.push({ id: 'resume-queue', label: 'Resume queue', tone: 'accent' })
  } else if (online && (entry.queueCount ?? 0) > 0) {
    options.push({ id: 'pause-queue', label: 'Pause queue', tone: 'neutral' })
  }

  if (online && entry.canStop && entry.runId) {
    options.push({ id: 'stop', label: 'Stop turn', tone: 'danger', confirm: true })
  }

  if (capabilities.hasProfile) {
    options.push({ id: 'inspect', label: 'Inspect', tone: 'neutral' })
  }

  if (capabilities.canPopOut && entry.runtimeId) {
    options.push({ id: 'pop-out', label: 'Pop out', tone: 'neutral' })
  }

  if (capabilities.hasProfile) {
    options.push({ id: 'ask-ai', label: 'Ask AI', tone: 'neutral' })
    if (entry.tone === 'danger') {
      options.push({ id: 'delegate', label: 'Delegate', tone: 'neutral' })
    }
  }

  return options
}

export function threadEntryContext(entry: LauncherEntry, profileName?: string): string {
  return [
    'Thread: ' + entry.title,
    (entry.reason || entry.status) && 'Status: ' + (entry.reason || entry.status),
    profileName && 'Computer: ' + profileName,
    entry.projectName && 'Project: ' + entry.projectName,
    entry.branch && 'Branch: ' + entry.branch,
    entry.agentName && 'Agent: ' + entry.agentName,
    entry.changedFiles && entry.changedFiles > 0 ? `Changed files: ${entry.changedFiles}` : '',
  ]
    .filter(Boolean)
    .join('\n')
}

const OPTION_TONE_CLASSES: Record<ThreadInlineOptionTone, string> = {
  neutral:
    'border-border-hairline bg-surface-l2/85 text-ink-secondary hover:border-border-default hover:bg-control-hover hover:text-ink-primary',
  accent:
    'border-ink-accent/35 bg-ink-accent/12 text-ink-accent hover:border-ink-accent/55 hover:bg-ink-accent/20',
  success:
    'border-status-success-border bg-status-success-soft/80 text-status-success hover:bg-status-success-soft',
  danger:
    'border-status-danger-border bg-status-danger-soft/80 text-status-danger hover:bg-status-danger-soft',
}

function optionIcon(id: ThreadInlineOptionId) {
  switch (id) {
    case 'approve':
      return <Check size={11} aria-hidden="true" />
    case 'deny':
      return <X size={11} aria-hidden="true" />
    case 'resume-queue':
      return <Play size={10.5} aria-hidden="true" />
    case 'pause-queue':
      return <Pause size={10.5} aria-hidden="true" />
    case 'stop':
      return <Square size={10} aria-hidden="true" />
    case 'inspect':
      return <Eye size={11} aria-hidden="true" />
    case 'pop-out':
      return <ArrowUpRight size={11} aria-hidden="true" />
    case 'ask-ai':
      return <Sparkles size={11} aria-hidden="true" />
    case 'delegate':
      return <Users size={11} aria-hidden="true" />
  }
}

export function LauncherThreadOptionsBar({
  entry,
  options,
  profile,
  bridge,
  onInspect,
  onAskAi,
  onDelegate,
  onRefresh,
}: {
  entry: LauncherEntry
  options: readonly ThreadInlineOption[]
  profile?: RuntimeProfile
  bridge: TaskLauncherBridge
  onInspect: (entry: LauncherEntry) => void
  onAskAi: (entry: LauncherEntry, profile: RuntimeProfile) => void
  onDelegate: (entry: LauncherEntry, profile: RuntimeProfile) => void
  onRefresh: () => void
}) {
  const [confirmId, setConfirmId] = useState<ThreadInlineOptionId | ''>('')
  const [busyId, setBusyId] = useState<ThreadInlineOptionId | ''>('')
  const [error, setError] = useState('')

  useEffect(() => {
    setConfirmId('')
    setBusyId('')
    setError('')
  }, [entry.id])

  if (!options.length) return null

  const runRuntimeAction = async (
    id: ThreadInlineOptionId,
    action: (client: ReturnType<typeof createRuntimeClient>) => Promise<unknown>,
  ) => {
    if (!profile || busyId) return
    setBusyId(id)
    setError('')
    try {
      const current = await bridge.current()
      if (!resolveRuntimeTarget(current.profiles, profile)) {
        throw new Error('Computer changed. Reopen the launcher.')
      }
      await action(createRuntimeClient(profile.connection))
      onRefresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyId('')
      setConfirmId('')
    }
  }

  const trigger = (option: ThreadInlineOption) => {
    if (busyId) return
    if (option.confirm && confirmId !== option.id) {
      setConfirmId(option.id)
      setError('')
      return
    }
    setConfirmId('')
    switch (option.id) {
      case 'approve':
        if (entry.approvalId) {
          void runRuntimeAction('approve', (client) =>
            client.request(
              '/api/approvals',
              { id: entry.approvalId, allow: true, decision: 'approve' },
              responses.ok,
            ),
          )
        }
        break
      case 'deny':
        if (entry.approvalId) {
          void runRuntimeAction('deny', (client) =>
            client.request(
              '/api/approvals',
              { id: entry.approvalId, allow: false, decision: 'deny' },
              responses.ok,
            ),
          )
        }
        break
      case 'resume-queue':
        if (entry.taskId) {
          void runRuntimeAction('resume-queue', (client) =>
            client.request(
              '/api/tasks/queue',
              { id: entry.taskId, action: 'resume' },
              responses.queueAction,
            ),
          )
        }
        break
      case 'pause-queue':
        if (entry.taskId) {
          void runRuntimeAction('pause-queue', (client) =>
            client.request(
              '/api/tasks/queue',
              { id: entry.taskId, action: 'pause' },
              responses.queueAction,
            ),
          )
        }
        break
      case 'stop':
        if (entry.taskId && entry.runId) {
          void runRuntimeAction('stop', (client) =>
            client.request(
              '/api/tasks/cancel',
              { id: entry.taskId, runId: entry.runId },
              responses.ok,
            ),
          )
        }
        break
      case 'inspect':
        onInspect(entry)
        break
      case 'pop-out':
        if (entry.runtimeId && entry.taskId && bridge.studio?.thread) {
          setBusyId('pop-out')
          setError('')
          void bridge.studio
            .thread({ runtimeId: entry.runtimeId, taskId: entry.taskId, title: entry.title })
            .then(() => bridge.dismiss())
            .catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)))
            .finally(() => setBusyId(''))
        }
        break
      case 'ask-ai':
        if (profile) onAskAi(entry, profile)
        break
      case 'delegate':
        if (profile) onDelegate(entry, profile)
        break
    }
  }

  return (
    <div
      data-launcher-row-options=""
      className="mx-2.5 space-y-1.5 border-t border-border-hairline/55 pb-2 pl-[38px] pt-1.5"
      onClick={(e) => e.stopPropagation()}
    >
      {entry.approvalTitle && entry.approvalId && !entry.offline && (
        <p className="flex items-center gap-1.5 truncate text-[11px] text-status-warning">
          <ShieldAlert size={11} className="shrink-0" aria-hidden="true" />
          <span className="truncate">{entry.approvalTitle}</span>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {options.map((option) => {
          const confirming = confirmId === option.id
          const working = busyId === option.id
          return (
            <button
              key={option.id}
              type="button"
              disabled={Boolean(busyId)}
              className={
                'inline-flex h-6 shrink-0 items-center gap-1 rounded-[var(--radius-inner)] border px-2 text-[11px] font-medium transition-colors duration-[var(--motion-instant)] disabled:opacity-50 ' +
                OPTION_TONE_CLASSES[option.tone]
              }
              onClick={(e) => {
                e.stopPropagation()
                trigger(option)
              }}
            >
              {optionIcon(option.id)}
              <span>
                {working
                  ? option.label + '…'
                  : confirming
                    ? 'Confirm ' + option.label
                    : option.label}
              </span>
            </button>
          )
        })}
      </div>
      {error && (
        <p role="alert" className="truncate text-[11px] text-status-danger">
          {error}
        </p>
      )}
    </div>
  )
}
