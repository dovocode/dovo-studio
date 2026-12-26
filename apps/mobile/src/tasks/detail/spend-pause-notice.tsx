import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { formatSpendUsd, responses, type Task } from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { useAction } from '../../ui/controls/use-action'
import { ThreadNotice } from './thread-notice'

const selectSpendPauseRuntime = (runtime: Runtime) => ({
  connected: runtime.connected,
  callEffect: runtime.callEffect,
})
/** New unattended work in this thread waits at the computer's spend limit. */
export function SpendPauseNotice({ task }: { task: Task }) {
  const uiText = useInterfaceText()
  const { connected, callEffect } = useSelectedRuntime(runtimeProvider, selectSpendPauseRuntime)
  const action = useAction()
  const pause = task.spendPause
  if (!pause) return null
  const unpriced =
    pause.unpricedTurns === 1
      ? uiText('1 turn has no price, so the total is unknown.')
      : pause.unpricedTurns
        ? uiText('{value0} turns have no price, so the total is unknown.', {
            value0: pause.unpricedTurns,
          })
        : ''
  return (
    <ThreadNotice
      icon="pause"
      tone="warning"
      message={[
        uiText(
          'Paused: spend limit. {value0} estimated since your last message (limit {value1}).',
          {
            value0: formatSpendUsd(pause.spentUsd),
            value1: formatSpendUsd(pause.limitUsd),
          },
        ),
        unpriced,
        uiText('Costs are estimates. Continue starts the held work.'),
      ]
        .filter(Boolean)
        .join(' ')}
      actions={[
        {
          label: uiText('Continue'),
          disabled: !connected || action.busy,
          onPress: () =>
            action.act(() =>
              callEffect('/api/tasks/spend-limit/continue', { id: task.id }, responses.ok),
            ),
        },
      ]}
      error={action.error}
    />
  )
}
