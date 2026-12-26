import { quotaRetryTurn, responses, type Task } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import * as runtimeProvider from '../../runtime/connection/provider'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { ThreadNotice, type ThreadNoticeAction } from './thread-notice'
import { useAction } from '../../ui/controls/use-action'

export function QuotaResumeNotice({ task }: { task: Task }) {
  const uiText = useInterfaceText()
  const { quotaResumeSupported, isAutomationOrigin, connected, activeId, callEffect } =
    useSelectedRuntime(runtimeProvider, (runtime) => ({
      quotaResumeSupported: runtime.snapshot?.quotaResumeSupported === true,
      isAutomationOrigin:
        !!task.origin &&
        !!runtime.snapshot?.workspace?.automations?.some((routine) => routine.id === task.origin),
      connected: runtime.connected,
      activeId: runtime.activeId,
      callEffect: runtime.callEffect,
    }))
  const continuation = task.quotaContinuation
  const offer =
    quotaResumeSupported && !continuation?.resume && !isAutomationOrigin
      ? quotaRetryTurn(task, task.turns?.at(-1), Date.now())
      : undefined
  const turnId = offer?.turnId ?? continuation?.turnId
  const at = continuation?.at ?? offer?.at
  const quota = useAction(JSON.stringify([activeId, task.id, turnId]))
  if (!at) return null
  const time = new Date(at).toLocaleString()
  const actions: ThreadNoticeAction[] = []
  if (offer)
    actions.push({
      label: uiText('Auto-resume after rate limit'),
      disabled: !connected || quota.busy,
      onPress: () =>
        quota.act(() =>
          callEffect(
            '/api/tasks/quota/schedule',
            { id: task.id, turnId: offer.turnId },
            responses.ok,
          ),
        ),
    })
  if (continuation)
    actions.push({
      label: uiText('Cancel quota continuation'),
      disabled: !connected || quota.busy,
      onPress: () =>
        quota.act(() =>
          callEffect(
            '/api/tasks/quota/cancel',
            { id: task.id, turnId: continuation.turnId },
            responses.ok,
          ),
        ),
    })
  return (
    <ThreadNotice
      icon="history"
      message={
        continuation
          ? uiText('{value0} at {value1}', {
              value0: continuation.resume ? uiText('Scheduled to resume') : uiText('Snoozed'),
              value1: time,
            })
          : uiText('Rate limit resets at {value0}', { value0: time })
      }
      actions={actions}
      error={quota.error}
    />
  )
}
