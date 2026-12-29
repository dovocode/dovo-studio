import type { LiveViews } from '@dovo/protocol'

export type LiveView = LiveViews['views'][number]

export const liveViewLabels = {
  browser: 'Browser',
  devices: 'Devices',
  desktop: 'Bot computer',
} satisfies Record<LiveView['kind'], string>

export type LiveController = 'bot' | 'you' | 'view-only' | 'idle'
export const liveControllerLabels = {
  bot: 'Bot active',
  you: 'Controlled by you',
  'view-only': 'View only',
  idle: 'Idle',
} satisfies Record<LiveController, string>

/** The runtime describes each controller in words that differ between browsers and desktops. */
export function liveController(controller: string): LiveController {
  if (controller === 'Bot') return 'bot'
  if (controller === 'Human control' || controller === 'Person controlling') return 'you'
  return controller === 'View only' ? 'view-only' : 'idle'
}

export function frameAge(lastFrame: string | undefined, now: number): string | undefined {
  const at = Date.parse(lastFrame ?? '')
  if (!Number.isFinite(at)) return undefined
  const seconds = Math.max(0, Math.round((now - at) / 1000))
  if (seconds < 5) return 'just now'
  if (seconds < 60) return `${seconds}s ago`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`
}
