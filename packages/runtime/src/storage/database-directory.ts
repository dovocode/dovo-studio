import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, statfsSync } from 'node:fs'
import { resolve } from 'node:path'

const btrfsSuperMagic = 0x9123683e
let warned = false

/** The server lock and SQLite files inherit No_COW only if it is set before their creation. */
export function prepareDatabaseDirectory(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  if (process.platform !== 'linux') return
  try {
    if (statfsSync(directory).type === btrfsSuperMagic && !readdirSync(directory).length)
      execFileSync('chattr', ['+C', resolve(directory)], { stdio: 'ignore', timeout: 2000 })
  } catch {
    if (!warned)
      console.warn(
        'Could not prepare SQLite directory for No_COW. Continuing with filesystem defaults.',
      )
    warned = true
  }
}
