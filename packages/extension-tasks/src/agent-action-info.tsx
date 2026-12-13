import { resolveTaskAgent, formatSpendUsd, type RuntimeOverview } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'

export function AgentActionInfo({
  overview,
  taskId,
}: {
  overview?: RuntimeOverview
  taskId?: string
}) {
  const uiText = useInterfaceText()
  const snapshot = overview?.snapshot
  const task = snapshot?.workspace.tasks.find((t) => t.id === taskId)
  const agent =
    task && snapshot
      ? (resolveTaskAgent(task, snapshot.workspace.agents)?.name ?? task.agentName)
      : undefined
  const limit = snapshot?.unattendedSpendLimitUsd
  return (
    <p className="text-xs text-muted-foreground">
      {uiText('Starts work on {computer} with {agent}. Usage may incur charges.', {
        computer: overview?.profile.name ?? uiText('This computer'),
        agent: agent || uiText('the thread agent'),
      })}
      {limit != null && ' ' + uiText('Unattended limit: {limit}', { limit: formatSpendUsd(limit) })}
    </p>
  )
}
