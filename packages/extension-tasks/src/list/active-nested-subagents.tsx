import { memo, useMemo } from 'react'
import { useStudioHost } from '@dovo/studio-core'
import { threadInputLabel, useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  OVERVIEW_ACTIVE_SUBAGENTS_MAX_VISIBLE,
  activeNestedSubagents,
  threadInputSummary,
  threadNeedsInput,
  threadPhaseLabel,
  type ActiveNestedSubagentRow,
  type NestedThread,
} from '@dovo/protocol'
import { cn } from '@dovo/studio-ui'
import { childEscalations } from './child-run'
import { useThreadAge } from './task-clock'
import { ThreadRowStatus, threadRequest } from './thread-row-status'

const ACTIVE_SUBAGENT_ROW_HEIGHT_PX = 28
const ACTIVE_SUBAGENT_ROW_GAP_PX = 2
const ACTIVE_SUBAGENT_MAX_HEIGHT_PX =
  OVERVIEW_ACTIVE_SUBAGENTS_MAX_VISIBLE * ACTIVE_SUBAGENT_ROW_HEIGHT_PX +
  (OVERVIEW_ACTIVE_SUBAGENTS_MAX_VISIBLE - 1) * ACTIVE_SUBAGENT_ROW_GAP_PX

function ActiveSubagentStatus({ child }: { child: NestedThread }) {
  const uiText = useInterfaceText()
  const age = useThreadAge(child.statusAt)
  const needsInput = child.online && !child.paused && threadNeedsInput(child)
  const state = !child.online
    ? 'Offline'
    : child.paused
      ? 'Paused'
      : needsInput
        ? 'Needs input'
        : child.phase === 'running'
          ? 'Working'
          : threadPhaseLabel(child)
  const label =
    threadInputLabel(threadInputSummary(child, false), uiText) || threadPhaseLabel(child) || state
  const request = needsInput ? threadRequest(child, true) : undefined
  const tone = needsInput ? 'attention' : state === 'Working' ? 'active' : 'neutral'
  return (
    <ThreadRowStatus
      state={state}
      label={[label, age].filter(Boolean).join(' · ')}
      age={age}
      request={request}
      tone={tone}
    />
  )
}

function ActiveNestedSubagentsView({
  thread,
  selectedKey,
  disabled = false,
  className,
}: {
  thread?: NestedThread
  selectedKey?: string
  disabled?: boolean
  className?: string
}) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const items = useMemo(() => activeNestedSubagents(thread), [thread])
  if (!thread || !items.length) return null
  const scrollable = items.length > OVERVIEW_ACTIVE_SUBAGENTS_MAX_VISIBLE

  const openChild = (item: ActiveNestedSubagentRow) => {
    const { thread: child, parent } = item
    void host.openThread?.({
      runtimeId: child.runtimeId,
      ...(child.runtimeIdentity ? { runtimeIdentity: child.runtimeIdentity } : {}),
      threadId: child.threadId,
      title: child.title,
      ...(child.nativeAgentKey ? { nativeAgentKey: child.nativeAgentKey } : {}),
      ...(child.nativeAgentKey
        ? {}
        : {
            parent: {
              runtimeId: parent.runtimeId,
              ...(parent.runtimeIdentity ? { runtimeIdentity: parent.runtimeIdentity } : {}),
              threadId: parent.threadId,
              title: parent.title,
            },
          }),
    })
  }

  return (
    <div
      data-active-subagents=""
      aria-label={uiText('Active subagents for {value0}', { value0: thread.title })}
      className={cn(
        'studio-active-subagents ml-4 mt-0.5 mb-1 min-w-0 border-l border-border/60 pl-1.5',
        className,
      )}
    >
      <ul
        role="list"
        data-active-subagents-list=""
        data-active-subagent-count={items.length}
        data-scrollable={scrollable ? 'true' : undefined}
        className="studio-active-subagents-list flex min-w-0 flex-col gap-0.5"
        style={
          scrollable
            ? {
                maxHeight: `${ACTIVE_SUBAGENT_MAX_HEIGHT_PX}px`,
                overflowY: 'auto',
                overscrollBehavior: 'contain',
              }
            : undefined
        }
      >
        {items.map((item) => {
          const { thread: child, depth } = item
          const needsInput = child.online && !child.paused && threadNeedsInput(child)
          const escalations = childEscalations(child)
          const statusSummary = [
            !child.online ? uiText('Offline') : child.paused ? uiText('Paused') : '',
            threadInputLabel(threadInputSummary(child, false), uiText) || threadPhaseLabel(child),
            child.computerName !== thread.computerName ? child.computerName : '',
            child.activity,
          ]
            .filter(Boolean)
            .join(' · ')
          const isCurrent = child.key === selectedKey
          const indentPx = 8 + Math.min(depth, 3) * 12
          return (
            <li key={child.key} className="min-w-0 shrink-0">
              <button
                type="button"
                aria-label={uiText('Open child thread {value0}', { value0: child.title })}
                aria-description={statusSummary || undefined}
                aria-current={isCurrent ? 'true' : undefined}
                disabled={disabled || !host.openThread || isCurrent}
                data-active-subagent-row={child.threadId}
                data-nested-depth={depth}
                style={{
                  minHeight: `${ACTIVE_SUBAGENT_ROW_HEIGHT_PX}px`,
                  height: `${ACTIVE_SUBAGENT_ROW_HEIGHT_PX}px`,
                  paddingInlineStart: `${indentPx}px`,
                }}
                className={cn(
                  'studio-active-subagent-row studio-thread-child flex w-full min-w-0 items-center gap-1.5 rounded-lg pr-2 text-left text-xs transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/60 disabled:opacity-70',
                  isCurrent && 'bg-accent/70 text-foreground',
                )}
                onClick={(event) => {
                  event.stopPropagation()
                  openChild(item)
                }}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-1.5 shrink-0 rounded-full',
                    needsInput
                      ? 'bg-status-warning'
                      : child.phase === 'running'
                        ? 'bg-primary'
                        : 'bg-muted-foreground/60',
                  )}
                />
                <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                  {child.title}
                </span>
                {escalations > 0 && (
                  <span
                    data-child-escalations={escalations}
                    className="shrink-0 rounded-full bg-status-warning/15 px-1.5 text-micro font-medium text-status-warning tabular-nums"
                    aria-label={uiText('{value0} requests wait for you', { value0: escalations })}
                  >
                    {escalations}
                  </span>
                )}
                <ActiveSubagentStatus child={child} />
              </button>
            </li>
          )
        })}
      </ul>
      {scrollable && (
        <div
          data-active-subagents-overflow=""
          className="mt-0.5 flex items-center px-2 text-micro text-muted-foreground/80 tabular-nums"
        >
          <span>{uiText('{value0} active', { value0: items.length })}</span>
        </div>
      )}
    </div>
  )
}

export const ActiveNestedSubagents = memo(ActiveNestedSubagentsView)
