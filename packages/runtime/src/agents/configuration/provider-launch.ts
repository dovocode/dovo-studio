import type { ChildProcess } from 'node:child_process'
import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { homedir, hostname } from 'node:os'
import { delimiter, isAbsolute, join, resolve, sep } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { valid } from 'semver'
import type { AgentDiscovery, ExecutableSource, ProviderLaunch } from '@dovo/protocol'
import { exec, processEnvironment } from '../../process.js'
import type { AcpLaunch } from '../execution/types.js'

export function reportedVersion(output: string) {
  const clean = stripVTControlCharacters(output)
  const candidate = clean.match(
    /(?:^|\s|\()v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)(?=$|\s|\))/,
  )?.[1]
  return candidate ? valid(candidate) : null
}

const startsAsCommand = (provider: AgentDiscovery['provider']) =>
  provider !== 'opencode' && provider !== 'cursor'

const isExecutable = async (path: string) => {
  try {
    await access(path, process.platform === 'win32' ? constants.F_OK : constants.X_OK)
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

function sourceOf(directory: string, home: string): ExecutableSource {
  const inside = (folder: string) => directory === folder || directory.startsWith(folder + sep)
  if (directory.endsWith(join('mise', 'shims'))) return 'mise'
  if (directory.endsWith(join('.asdf', 'shims'))) return 'asdf'
  if (directory.endsWith(join('.volta', 'bin'))) return 'volta'
  if (inside('/opt/homebrew') || inside('/home/linuxbrew/.linuxbrew')) return 'homebrew'
  if (directory === join(home, '.local', 'bin')) return 'user-bin'
  return 'path'
}

/** The file that `spawn(command, { env })` starts, found with the same search order. */
async function findExecutable(command: string, env: NodeJS.ProcessEnv) {
  const home = env.HOME || homedir()
  const extensions =
    process.platform === 'win32' && !/\.[^\\/]+$/.test(command)
      ? ['', ...(env.PATHEXT || '.EXE;.CMD;.BAT').split(';')]
      : ['']
  if (isAbsolute(command) || /[\\/]/.test(command)) {
    const path = resolve(command)
    return (await isExecutable(path)) ? { path, source: 'profile' as const } : undefined
  }
  const directories = (env.PATH ?? '').split(delimiter).filter(Boolean)
  // The Claude and Hermes adapters also look in the folder that their installers use.
  if (command === 'claude' || command === 'hermes') directories.push(join(home, '.local', 'bin'))
  for (const directory of directories)
    for (const extension of extensions) {
      const path = join(directory, command + extension)
      if (await isExecutable(path)) return { path, source: sourceOf(directory, home) }
    }
  return undefined
}

const launchCommand = (agent: AgentDiscovery, launch?: AcpLaunch) =>
  startsAsCommand(agent.provider) ? launch?.command || agent.endpoint : ''
const launchEnvironment = (agent: AgentDiscovery, launch?: AcpLaunch) =>
  processEnvironment(launch?.env ?? agent.env)

type Connection = NonNullable<ProviderLaunch['lastConnected']>

/** Remembers which executable last answered for each profile. */
export class ProviderLaunches {
  private connections = new Map<string, Connection>()
  private started = new WeakMap<ChildProcess, Promise<string | undefined>>()

  private connected(profile: string, executable: string, by: Connection['by']) {
    this.connections.set(profile, { at: new Date().toISOString(), by, executable })
  }

  /** `agent` and `launch` must be the resolved values that the adapter receives. */
  async report(
    profile: string,
    agent: AgentDiscovery,
    launch: AcpLaunch | undefined,
    outcome: { available: boolean; ran: boolean },
  ): Promise<ProviderLaunch | undefined> {
    const command = launchCommand(agent, launch)
    if (!command) return undefined
    const env = launchEnvironment(agent, launch)
    const found = await findExecutable(command, env)
    const version =
      found && outcome.available && outcome.ran
        ? await exec(command, ['--version'], { env, timeout: 5000, maxBuffer: 64 * 1024 }).then(
            ({ stdout }) => reportedVersion(stdout),
            () => null,
          )
        : null
    if (found && outcome.available && outcome.ran) this.connected(profile, found.path, 'check')
    const lastConnected = this.connections.get(profile)
    return {
      computer: hostname(),
      command,
      ...(found ? { executable: found.path, source: found.source } : {}),
      ...(version ? { version } : {}),
      ...(lastConnected ? { lastConnected } : {}),
    }
  }

  /** Follow one turn. A kept process keeps the executable that it was started with. */
  watchTurn(profile: string, agent: AgentDiscovery, launch: AcpLaunch | undefined) {
    const command = launchCommand(agent, launch)
    let executable: Promise<string | undefined> | undefined
    return {
      owned: (child: ChildProcess) => {
        const known = this.started.get(child)
        if (known) {
          executable = known
          return
        }
        if (!command || child.spawnfile !== command) return
        executable = findExecutable(command, launchEnvironment(agent, launch)).then(
          (found) => found?.path,
        )
        this.started.set(child, executable)
      },
      session: () => {
        void executable?.then((path) => {
          if (path) this.connected(profile, path, 'turn')
        })
      },
    }
  }
}
