import type { ReactNode } from 'react'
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
  if (source.kind === 'thread')
    return (
      <button
        type="button"
        className={
          customClassName ?? `${className} text-left hover:underline disabled:no-underline`
        }
        title={label}
        aria-label={`Open source thread: ${label}`}
        disabled={!host.openThread}
        onClick={() =>
          host.openThread?.({
            runtimeId: source.runtimeId === 'local' ? activeRuntimeId : source.runtimeId,
            ...(source.runtimeIdentity ? { runtimeIdentity: source.runtimeIdentity } : {}),
            threadId: source.threadId,
            title: source.title,
          })
        }
      >
        {children ?? label}
      </button>
    )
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
