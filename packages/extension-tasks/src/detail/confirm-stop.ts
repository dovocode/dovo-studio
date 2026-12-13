import { useConfirmation } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { Task } from '@dovo/protocol'

export function useConfirmStopSubagents(task: Task) {
  const confirm = useConfirmation(task.id)
  const uiText = useInterfaceText()
  return () =>
    confirm({
      title: uiText('Stop all subagents in {thread}?', { thread: task.title }),
      description: uiText(
        'This stops child agents and their descendants and clears pending subagent messages.',
      ),
      confirmLabel: uiText('Stop all subagents'),
      destructive: true,
    })
}
