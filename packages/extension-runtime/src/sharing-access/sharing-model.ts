import type { ThreadGuestShare } from '@dovo/protocol'
import {
  preferenceValue,
  type PreferenceField,
  type Preferences,
} from '../computer-settings/computer-preferences'
import type { ComputerChange } from '../computer-settings/apply-to-computers'

export type PairedDevice = { id: string; name: string; createdAt: string; revokedAt: string | null }
export type SharingComputer = {
  id: string
  name: string
  connected: boolean
  /** Only the computer's own client can list and revoke the devices that others paired. */
  owner: boolean
  devices: readonly PairedDevice[]
}

export type ClientAccess = { computerId: string; computerName: string; device: PairedDevice }
export type PairedClient = { name: string; access: ClientAccess[] }

/**
 * One row per client name. Each computer gives the same phone its own device id, so the name is
 * the only thing they share. Two devices with one name on one computer both stay visible.
 */
export function pairedClients(
  computers: readonly SharingComputer[],
  { showRevoked }: { showRevoked: boolean },
): PairedClient[] {
  const rows = new Map<string, ClientAccess[]>()
  for (const computer of computers)
    for (const device of computer.devices) {
      if (device.revokedAt && !showRevoked) continue
      const name = device.name.trim()
      rows.set(name, [
        ...(rows.get(name) ?? []),
        { computerId: computer.id, computerName: computer.name, device },
      ])
    }
  return [...rows]
    .map(([name, access]) => ({ name, access }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** The trusted devices of these clients that this app is allowed to revoke. */
export function revocableAccess(
  clients: readonly PairedClient[],
  computers: readonly SharingComputer[],
): ClientAccess[] {
  const managed = new Set(
    computers.filter(({ owner, connected }) => owner && connected).map(({ id }) => id),
  )
  return clients.flatMap(({ access }) =>
    access.filter(({ computerId, device }) => managed.has(computerId) && !device.revokedAt),
  )
}

export const accessSwitches = [
  {
    field: 'enableStudioPeerRegistration',
    label: 'Studio Tools on paired computers',
    description: 'Agents here may use your other computers.',
  },
  {
    field: 'enableRemoteDesktop',
    label: 'Remote desktop',
    description: 'Paired devices may view this screen.',
  },
  {
    field: 'enableSharedRetrieval',
    label: 'Share GitHub and Jira reads',
    description: 'Paired computers may reuse provider data.',
  },
] as const satisfies readonly { field: PreferenceField; label: string; description: string }[]
export type AccessField = (typeof accessSwitches)[number]['field']

/** A missing shared retrieval preference means On, as on the pull request settings page. */
export const accessEnabled = (preferences: Preferences, field: AccessField) =>
  field === 'enableSharedRetrieval'
    ? (preferences.enableSharedRetrieval ?? true)
    : preferences[field]

export type AccessComputer = { id: string; name: string; preferences: Preferences }

export function accessSummary(
  computers: readonly AccessComputer[],
  field: AccessField,
): { on: number; total: number; allOn: boolean } {
  const on = computers.filter(({ preferences }) => accessEnabled(preferences, field)).length
  return { on, total: computers.length, allOn: computers.length > 0 && on === computers.length }
}

/** Only the computers that a bulk switch really changes. */
export function accessChanges(
  computers: readonly AccessComputer[],
  field: AccessField,
  enabled: boolean,
): ComputerChange[] {
  return computers.flatMap(({ id, name, preferences }) =>
    accessEnabled(preferences, field) === enabled
      ? []
      : [{ id, name, current: preferenceValue(preferences, field), next: enabled }],
  )
}

export type SharedThread = ThreadGuestShare & { title: string }
export type SharedThreadRow = SharedThread & { computerId: string; computerName: string }

/** The share that ends first is the one to check first. */
export const sortSharedThreads = (rows: readonly SharedThreadRow[]): SharedThreadRow[] =>
  [...rows].sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt))

const EXPIRING_SOON_WINDOW_MS = 24 * 60 * 60 * 1000

export type ShareExpiryState = 'expired' | 'expiring-soon' | 'active'

export function shareExpiryState(expiresAt: string, nowMs: number): ShareExpiryState {
  const remaining = Date.parse(expiresAt) - nowMs
  if (!Number.isFinite(remaining) || remaining <= 0) return 'expired'
  if (remaining <= EXPIRING_SOON_WINDOW_MS) return 'expiring-soon'
  return 'active'
}

export function formatExpiryCountdown(expiresAt: string, nowMs: number): string {
  const remaining = Date.parse(expiresAt) - nowMs
  if (!Number.isFinite(remaining) || remaining <= 0) return 'Expired'
  const minutes = Math.max(1, Math.ceil(remaining / 60_000))
  if (minutes < 60) return `Ends in ${minutes}m`
  const hours = Math.floor(minutes / 60)
  const remMinutes = minutes % 60
  if (hours < 24) return remMinutes > 0 ? `Ends in ${hours}h ${remMinutes}m` : `Ends in ${hours}h`
  const days = Math.floor(hours / 24)
  const remHours = hours % 24
  return remHours > 0 ? `Ends in ${days}d ${remHours}h` : `Ends in ${days}d`
}

export function filterSharedThreads(
  rows: readonly SharedThreadRow[],
  filter: 'all' | 'expiring-soon',
  nowMs: number,
): SharedThreadRow[] {
  if (filter === 'all') return [...rows]
  return rows.filter((row) => shareExpiryState(row.expiresAt, nowMs) !== 'active')
}
