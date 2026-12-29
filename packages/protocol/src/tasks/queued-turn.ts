import { permissionPolicyWithinCeiling, type PermissionPolicy } from '../auth/permission-policy.js'
import { accessLabel } from '../auth/access.js'
import { planModeAgent } from '../conversation/workflow/plan-mode.js'
import {
  agentTurnSettings,
  applyTurnSettings,
  queuedModelAgent,
  turnSettingsMatchHarness,
  type Task,
  type TaskHarness,
} from '../workspace.js'
import { turnSettingsBadge } from './acp-harness.js'
import type { AcpInstallation } from '../auth/acp-registry.js'

type QueuedMessage = NonNullable<Task['queue']>[number]

/** The settings that this queued message starts with, if nothing changes before its turn. */
export function queuedTurnAgent<T extends TaskHarness>(
  agent: T,
  message: Pick<QueuedMessage, 'id' | 'turnSettings' | 'plan'>,
  queue: readonly Pick<QueuedMessage, 'id' | 'turnSettings'>[] = [],
): T {
  const inherited = queuedModelAgent(agent, queue, message.id)
  const selected =
    message.turnSettings && turnSettingsMatchHarness(message.turnSettings, inherited)
      ? applyTurnSettings(inherited, message.turnSettings)
      : inherited
  return message.plan ? planModeAgent(selected) : selected
}

export const queuedAccess = ({
  provider,
  permission,
  approvalPolicy,
  sandboxMode,
}: PermissionPolicy): NonNullable<QueuedMessage['accessAtQueue']> => ({
  provider,
  permission,
  ...(approvalPolicy ? { approvalPolicy } : {}),
  ...(sandboxMode ? { sandboxMode } : {}),
})

/** The turn would now start with more access than its author saw. Less access never waits. */
export const queuedAccessIncreased = (
  message: Pick<QueuedMessage, 'accessAtQueue'>,
  agent: PermissionPolicy,
) => !!message.accessAtQueue && !permissionPolicyWithinCeiling(message.accessAtQueue, agent)

export function queuedTurnPreview(
  agent: TaskHarness,
  message: QueuedMessage,
  queue: readonly QueuedMessage[],
  installations: readonly AcpInstallation[] = [],
) {
  const selected = queuedTurnAgent(agent, message, queue)
  const before = message.accessAtQueue?.permission
  return {
    settings: turnSettingsBadge(agentTurnSettings(selected), installations).fullLabel,
    access: accessLabel(selected.permission),
    /** Set while the message waits for a decision about its new access. */
    previousAccess:
      message.accessReview && before && queuedAccessIncreased(message, selected)
        ? accessLabel(before)
        : undefined,
  }
}
