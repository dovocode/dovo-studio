import type { ReactNode } from 'react'
import { ArrowUpRight, MessageSquare, MonitorUp } from 'lucide-react'
import { messageSourceLabel, type MessageSource as Source } from '@dovo/protocol'
import { useStudioHost, useWorkspaceSelector } from '@dovo/studio-core'
import { selectActiveRuntimeId } from './workspace-selection'

export function MessageSource({
  source,
  children,
  className: customClassName,
}: {
  source: Source
  children?: ReactNode
  className?: string
}) {
  const host = useStudioHost()
  const activeRuntimeId = useWorkspaceSelector(selectActiveRuntimeId)
  const label = messageSourceLabel(source)
  const className = 'min-w-0 truncate text-xs text-muted-foreground'
  if (source.kind === 'pipeline' || source.kind === 'pull-request')
    return (
      <a
        className={customClassName ?? `${className} hover:underline`}
        href={source.url}
        target="_blank"
        rel="noreferrer"
        aria-label={`Open source: ${label}`}
      >
        {children ?? label}
      </a>
    )
  if (source.kind === 'thread') {
    const remote = source.runtimeId !== 'local' && source.runtimeId !== activeRuntimeId
    const Icon = remote ? MonitorUp : MessageSquare
    return (
      <button
        type="button"
        className={
          customClassName ??
          'inline-flex h-6 w-fit max-w-full min-w-0 items-center group-[.is-user]:self-end gap-1.5 rounded-full border border-border-hairline bg-control-bg px-2 text-xs text-muted-foreground transition-colors hover:bg-control-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary disabled:hover:bg-control-bg'
        }
        title={label}
        aria-label={`Open source thread: ${label}`}
        disabled={!host.openThread}
        onClick={() =>
          host.openThread?.({
            runtimeId: source.runtimeId === 'local' ? activeRuntimeId : source.runtimeId,
            ...(source.runtimeIdentity ? { runtimeIdentity: source.runtimeIdentity } : {}),
            threadId: source.threadId,
            ...(source.messageId ? { messageId: source.messageId } : {}),
            title: source.title,
          })
        }
      >
        {children ?? (
          <>
            <Icon aria-hidden="true" className="size-3 shrink-0" />
            <span className="truncate">{label}</span>
            <ArrowUpRight aria-hidden="true" className="size-3 shrink-0" />
          </>
        )}
      </button>
    )
  }
  if (source.kind === 'automation')
    return (
      <button
        type="button"
        className={customClassName ?? `${className} text-left hover:underline`}
        title={label}
        aria-label={`Open source: ${label}`}
        onClick={() => host.navigate({ viewId: 'jobs', entityId: source.runId })}
      >
        {children ?? label}
      </button>
    )
  return <span className={customClassName ?? className}>{children ?? label}</span>
}
