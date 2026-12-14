import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { decode, desktopUpdateHostSchema, serverUpdateStatusSchema } from '@dovo/protocol'
import { localSettingsPath, readLocalSettingsSection } from '@dovo/protocol/local-settings'
import { HttpError } from '../errors.js'

type DesktopHost = ReturnType<typeof decode<typeof desktopUpdateHostSchema>>
const hostFileCache = new Map<string, { stamp: string; host: DesktopHost | undefined }>()
let channelCache:
  | { path: string; stamp: string; channel: 'stable' | 'nightly' | undefined }
  | undefined

function fileStamp(filePath: string): string | undefined {
  try {
    const info = statSync(filePath, { bigint: true })
    return `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`
  } catch {
    return undefined
  }
}

function readDesktopHost(shared = false): DesktopHost | undefined {
  if (!shared && process.env.DOVO_RELEASE_DISTRIBUTION !== 'desktop') return undefined
  const directory = shared
    ? (process.env.DOVO_DATA_ROOT ?? join(homedir(), '.dovo'))
    : dirname(process.env.DOVO_DATABASE_PATH ?? join(homedir(), '.dovo', 'runtime.sqlite'))
  const filePath = join(directory, 'desktop-update-host.json')
  const stamp = fileStamp(filePath)
  if (!stamp) {
    hostFileCache.delete(filePath)
    return undefined
  }
  const cached = hostFileCache.get(filePath)
  if (cached && cached.stamp === stamp) return cached.host
  try {
    const host = decode(desktopUpdateHostSchema, JSON.parse(readFileSync(filePath, 'utf8')))
    if (hostFileCache.size > 8) hostFileCache.clear()
    hostFileCache.set(filePath, { stamp, host })
    return host
  } catch {
    hostFileCache.set(filePath, { stamp, host: undefined })
    return undefined
  }
}
function isPidAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
function desktopHost(shared = false) {
  const host = readDesktopHost(shared)
  if (!host) return undefined
  return isPidAlive(host.pid) ? host : undefined
}
function readUpdateChannel(): 'stable' | 'nightly' | undefined {
  const settingsPath = localSettingsPath()
  const stamp = fileStamp(settingsPath) ?? 'missing'
  if (channelCache && channelCache.path === settingsPath && channelCache.stamp === stamp) {
    return channelCache.channel
  }
  let channel: 'stable' | 'nightly' | undefined
  try {
    const value = readLocalSettingsSection('updates', settingsPath)
    if (value === 'stable' || value === 'nightly') channel = value
  } catch {
    console.warn('Could not read desktop update channel; using the installed release channel.')
  }
  channelCache = { path: settingsPath, stamp, channel }
  return channel
}
let updateInfoCache:
  | { version: string; canUpdate: boolean; channel: 'stable' | 'nightly' | undefined }
  | undefined
export function desktopAppUpdateInfo() {
  const host = readDesktopHost(true)
  if (!host?.version) return undefined
  const canUpdate = isPidAlive(host.pid)
  const channel = readUpdateChannel()
  if (
    updateInfoCache &&
    updateInfoCache.version === host.version &&
    updateInfoCache.canUpdate === canUpdate &&
    updateInfoCache.channel === channel
  )
    return updateInfoCache
  updateInfoCache = { version: host.version, canUpdate, channel }
  return updateInfoCache
}
export const canUpdateDesktop = () => !!desktopHost()
export async function desktopUpdate(
  action: 'status' | 'download' | 'restart',
  version?: string,
  shared = false,
  restartAfterDownload?: boolean,
  resumeInterrupted?: boolean,
) {
  const host = desktopHost(shared)
  if (!host)
    throw new HttpError(409, 'Open the signed desktop app on this computer to update it remotely.')
  const response = await fetch(`http://127.0.0.1:${host.port}/${action}`, {
    method: action === 'status' ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${host.token}`, 'Content-Type': 'application/json' },
    body:
      action === 'status'
        ? undefined
        : JSON.stringify({ version, restartAfterDownload, resumeInterrupted }),
    signal: AbortSignal.timeout(5000),
  })
  const value: unknown = await response.json()
  if (!response.ok)
    throw new HttpError(
      response.status,
      value && typeof value === 'object' && 'error' in value && typeof value.error === 'string'
        ? value.error
        : 'Desktop updater is unavailable',
    )
  return decode(serverUpdateStatusSchema, value)
}
