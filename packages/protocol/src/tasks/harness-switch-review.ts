import { turnSettingsMatchHarness, type Task, type TaskHarness } from '../workspace.js'
import { planModeIssue } from '../conversation/workflow/plan-mode.js'

export type HeldQueuedMessage = {
  readonly id: string
  readonly text: string
  readonly files: readonly string[]
  /** What the owner must change before this message can run with the new harness. */
  readonly issue?: string
}

/** The queued messages that a harness switch keeps as paused drafts, in their current order. */
export function harnessSwitchQueue(
  queue: Task['queue'],
  next: TaskHarness,
): readonly HeldQueuedMessage[] {
  return (queue ?? []).map((message) => {
    const issue =
      message.turnSettings && !turnSettingsMatchHarness(message.turnSettings, next)
        ? 'Its model settings belong to the previous harness. Edit them before you resume it.'
        : message.plan
          ? planModeIssue(next)
          : undefined
    return {
      id: message.id,
      text: message.text,
      files: message.attachments?.map((file) => file.name) ?? [],
      ...(issue ? { issue } : {}),
    }
  })
}
