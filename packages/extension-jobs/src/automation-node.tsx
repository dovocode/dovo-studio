import { githubEventChoices } from '@dovo/protocol'
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { Bot, CircleCheck, Workflow, Zap } from 'lucide-react'
import type { AutomationData, WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from './workspace-selector'
import { cn } from '@dovo/studio-ui'
import { pendingTaskInput, type RunStep } from './run-progress'
import { StepStatus } from './run-details'
export type FlowNode = Node<AutomationData & { runStep?: RunStep }, 'automation'>
export function AutomationNodeView({ data, selected }: NodeProps<FlowNode>) {
  const { bot, needsInput } = useSelectedWorkspace((store: WorkspaceContextValue) => ({
    bot:
      data.kind === 'task' && data.botId
        ? store.snapshot?.workspace.tasks.find((task) => task.id === data.botId && task.bot)
        : undefined,
    needsInput:
      data.runStep?.status === 'running' && !!pendingTaskInput(store.snapshot, data.runStep.taskId),
  }))
  const Icon =
    data.kind === 'trigger'
      ? Zap
      : data.kind === 'task'
        ? Bot
        : data.pipelineWait
          ? Workflow
          : CircleCheck
  return (
    <div
      className={cn(
        'automation-node w-56 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2 p-3',
        selected && 'border-ink-accent',
      )}
    >
      {data.kind !== 'trigger' && <Handle type="target" position={Position.Left} />}
      <div className="mb-1.5 flex items-center gap-1.5 text-micro text-muted-foreground">
        <Icon size={13} />
        {data.kind === 'task'
          ? data.botId
            ? 'Bot job'
            : 'thread'
          : data.pipelineWait
            ? 'CI'
            : data.kind}
      </div>
      <div className="break-all text-control font-medium">{data.label}</div>
      {data.kind === 'task' && data.botId && (
        <p className="mt-0.5 truncate text-xs text-muted-foreground">
          {bot?.title || 'Unavailable Bot'}
        </p>
      )}
      <p className="mt-1.5 truncate text-xs text-muted-foreground">
        {data.kind === 'trigger'
          ? data.trigger === 'once'
            ? `One time · ${data.runAt?.replace('T', ' ') ?? 'Choose a time'} · ${data.timezone}`
            : data.trigger === 'schedule'
              ? data.schedule
              : data.trigger === 'github'
                ? (githubEventChoices.find((item) => item.id === data.github?.event)?.name ??
                  'GitHub event')
                : data.trigger === 'mcp-event'
                  ? `MCP event · ${data.mcpEvent?.name || 'Choose an event'}`
                  : data.trigger
          : data.kind === 'task'
            ? data.objective || 'Configure thread instructions'
            : data.pipelineWait
              ? 'Continue after the selected attempt succeeds'
              : 'Pause for your review'}
      </p>
      {data.runStep && (
        <div className="mt-2.5 border-t border-border-hairline pt-2">
          <StepStatus step={data.runStep} needsInput={needsInput} />
        </div>
      )}
      <Handle type="source" position={Position.Right} />
    </div>
  )
}
