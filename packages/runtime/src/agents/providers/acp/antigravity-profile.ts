import { homedir } from 'node:os'
import { isAbsolute, join, normalize, sep } from 'node:path'
import type { AcpLaunch } from '../../execution/types.js'

function flagValue(args: readonly string[], names: readonly string[]) {
  let found: string | undefined
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    for (const name of names) {
      if (arg === name && typeof args[index + 1] === 'string') {
        found = args[index + 1]
        index++
        break
      }
      if (arg.startsWith(`${name}=`)) {
        found = arg.slice(name.length + 1)
        break
      }
    }
  }
  return found?.trim() || undefined
}

function expandHome(path: string, home: string) {
  if (path === '~') return home
  if (path.startsWith('~/') || path.startsWith('~\\')) return join(home, path.slice(2))
  return path
}

export function antigravityProfile(launch: AcpLaunch) {
  if (launch.sandbox) return
  const home = launch.env.HOME || process.env.HOME || homedir()
  const configured = flagValue(launch.args, ['--gemini-dir', '--gemini_dir'])
  const geminiHome =
    launch.env.GEMINI_HOME !== undefined ? launch.env.GEMINI_HOME : process.env.GEMINI_HOME
  const raw = configured
    ? isAbsolute(expandHome(configured, home))
      ? expandHome(configured, home)
      : join(home, configured)
    : expandHome(geminiHome?.trim() || join(home, '.gemini'), home)
  if (isAbsolute(raw)) return raw
}

/** Resolve Antigravity app-data roots (`antigravity-cli` on agy >= 1.5, plus legacy `antigravity-acp`). */
export function antigravityAppDataDirs(launch: AcpLaunch): string[] {
  const profile = antigravityProfile(launch)
  if (!profile) return []
  const home = launch.env.HOME ?? process.env.HOME ?? homedir()
  const configured = flagValue(launch.args, ['--app-data-dir', '--app_data_dir'])
  if (configured) {
    const expanded = expandHome(configured, home)
    if (isAbsolute(expanded)) return [expanded]
    const normalized = normalize(expanded)
    if (
      normalized &&
      normalized !== '.' &&
      normalized !== '..' &&
      !normalized.startsWith(`..${sep}`) &&
      !normalized.split(/[\\/]/).includes('..')
    )
      return [join(profile, normalized)]
    return []
  }
  return [join(profile, 'antigravity-cli'), join(profile, 'antigravity-acp')]
}

export const antigravitySessionId = /^[\w-]{1,128}$/
