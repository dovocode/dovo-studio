import type { AppPreferences } from '@dovo/studio-core'
import type { taskNotificationEvents } from '@dovo/protocol'

type NotificationEvent = Pick<
  ReturnType<typeof taskNotificationEvents>[number],
  'kind' | 'automation'
>
type NotificationPreferences = Pick<
  AppPreferences,
  'notifyInput' | 'notifyDone' | 'notifyAutomations' | 'notifySkipFinishedTurns'
>

const routine: ReadonlySet<NotificationEvent['kind']> = new Set(['done', 'checks-passed'])

/** Whether an event may raise a system notification on this device. */
export function systemNotificationAllowed(
  { kind, automation }: NotificationEvent,
  preferences: NotificationPreferences,
) {
  if (preferences.notifySkipFinishedTurns && routine.has(kind)) return false
  if (automation) return preferences.notifyAutomations
  return kind === 'input' ? preferences.notifyInput : preferences.notifyDone
}
