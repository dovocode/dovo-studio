import type { RuntimeSnapshot, Task } from '@dovo/protocol'
import { botWakeupState } from './wakeup-state'

export type CapabilityId = 'desktop' | 'mode' | 'wakeups' | 'budget' | 'rooms'
/** Where a pill leads. Rooms are a tab of Bot Home. */
export type CapabilityTarget = 'settings' | 'routines' | 'rooms'

export type Capability = {
  id: CapabilityId
  label: string
  value: string
  state: 'on' | 'off' | 'attention'
  target: CapabilityTarget
}

type Snapshot = Pick<
  RuntimeSnapshot,
  | 'botDesktopSupported'
  | 'botOrchestratorSupported'
  | 'botWakeupsSupported'
  | 'botRoomsSupported'
  | 'botRooms'
  | 'unattendedSpendLimitSupported'
  | 'unattendedSpendLimitUsd'
>

/** What this Bot can do now, from saved settings only. Unsupported features are left out. */
export function botCapabilities(
  task: Pick<Task, 'id' | 'bot' | 'spendPause'>,
  snapshot: Partial<Snapshot> | null | undefined,
  now: number,
): Capability[] {
  const { bot } = task
  if (!bot) return []
  const wakeups = botWakeupState(bot, now)
  const scheduled = (bot.wakeups ?? []).filter((wakeup) => wakeup.enabled).length
  const failing = (bot.wakeups ?? []).some(
    (wakeup) => wakeup.enabled && wakeup.lastOutcome === 'failed',
  )
  const rooms = (snapshot?.botRooms ?? []).filter(
    (room) => !room.archivedAt && room.members.some((member) => member.botId === task.id),
  ).length
  const limit = snapshot?.unattendedSpendLimitUsd
  const followed = bot.followedThreadIds
  return [
    ...(snapshot?.botDesktopSupported
      ? [
          {
            id: 'desktop' as const,
            label: 'Desktop',
            value: bot.desktop ? 'Own computer' : 'Shared',
            state: bot.desktop ? ('on' as const) : ('off' as const),
            target: 'settings' as const,
          },
        ]
      : []),
    {
      id: 'mode',
      label: 'Mode',
      value: bot.state === 'paused' ? 'Paused' : followed ? 'Orchestrator' : 'Assistant',
      state: bot.state === 'paused' ? 'attention' : followed ? 'on' : 'off',
      target: 'settings',
    },
    ...(snapshot?.botWakeupsSupported
      ? [
          {
            id: 'wakeups' as const,
            label: 'Wakeups',
            value: failing
              ? 'Failing'
              : wakeups.state === 'paused'
                ? 'Paused'
                : wakeups.state === 'quiet'
                  ? 'Quiet hours'
                  : scheduled
                    ? `${scheduled} on`
                    : 'None',
            state:
              failing || wakeups.state === 'paused'
                ? ('attention' as const)
                : scheduled
                  ? ('on' as const)
                  : ('off' as const),
            target: 'routines' as const,
          },
        ]
      : []),
    ...(snapshot?.unattendedSpendLimitSupported
      ? [
          {
            id: 'budget' as const,
            label: 'Budget',
            value: task.spendPause
              ? 'Limit reached'
              : typeof limit === 'number'
                ? `$${limit} limit`
                : 'No limit',
            state: task.spendPause
              ? ('attention' as const)
              : typeof limit === 'number'
                ? ('on' as const)
                : ('off' as const),
            target: 'settings' as const,
          },
        ]
      : []),
    ...(snapshot?.botRoomsSupported
      ? [
          {
            id: 'rooms' as const,
            label: 'Rooms',
            value: rooms ? String(rooms) : 'None',
            state: rooms ? ('on' as const) : ('off' as const),
            target: 'rooms' as const,
          },
        ]
      : []),
  ]
}
