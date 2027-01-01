import { isNotificationMuted, type AppPreferences } from '@dovo/studio-core'
import type { taskNotificationEvents } from '@dovo/protocol'

type NotificationEvent = Pick<
  ReturnType<typeof taskNotificationEvents>[number],
  'kind' | 'automation'
> & {
  repositoryId?: string | null
}
type NotificationPreferences = Pick<
  AppPreferences,
  'notifyInput' | 'notifyDone' | 'notifyAutomations' | 'notifySkipFinishedTurns'
> &
  Partial<Pick<AppPreferences, 'notificationQuietHours' | 'mutedProjectIds'>>

const routine: ReadonlySet<NotificationEvent['kind']> = new Set(['done', 'checks-passed'])

/** Whether an event may raise a system notification on this device. */
export function systemNotificationAllowed(
  { kind, automation, repositoryId }: NotificationEvent,
  preferences: NotificationPreferences,
  now?: Date,
) {
  if (
    isNotificationMuted(
      {
        notificationQuietHours: preferences.notificationQuietHours ?? {
          enabled: false,
          startHour: 22,
          endHour: 8,
        },
        mutedProjectIds: preferences.mutedProjectIds ?? [],
      },
      { projectId: repositoryId, now },
    )
  ) {
    return false
  }
  if (preferences.notifySkipFinishedTurns && routine.has(kind)) return false
  if (automation) return preferences.notifyAutomations
  return kind === 'input' ? preferences.notifyInput : preferences.notifyDone
}
