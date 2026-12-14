import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import {
  decode,
  newerRuntimeVersion,
  serverUpdateStatusSchema,
  type ServerUpdateStatus,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'
import { rotateRuntimeLog } from '../storage/log-rotation.js'

const directory = () =>
  dirname(process.env.DOVO_DATABASE_PATH ?? join(homedir(), '.dovo', 'runtime.sqlite'))
const statusPath = () => join(directory(), 'server-update-status.json')
const recordPath = () => join(directory(), 'server-service.json')
function writeStatus(value: ServerUpdateStatus) {
  const temporary = `${statusPath()}.${process.pid}.tmp`
  writeFileSync(temporary, JSON.stringify({ ...value, updatedAt: new Date().toISOString() }), {
    mode: 0o600,
  })
  renameSync(temporary, statusPath())
}

let canUpdateServerCache: { key: string; result: boolean } | undefined

export function canUpdateServer() {
  if (process.env.DOVO_SERVER_DISTRIBUTION !== 'archive') return false
  const filePath = recordPath()
  let stamp: string
  try {
    const info = statSync(filePath, { bigint: true })
    stamp = `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`
  } catch {
    return false
  }
  const cacheKey = `${filePath}\0${stamp}\0${process.platform}\0${homedir()}`
  if (canUpdateServerCache && canUpdateServerCache.key === cacheKey) {
    return canUpdateServerCache.result
  }
  let result = false
  try {
    const record: unknown = JSON.parse(readFileSync(filePath, 'utf8'))
    if (
      record &&
      typeof record === 'object' &&
      'launcher' in record &&
      typeof record.launcher === 'string'
    ) {
      const launcher = resolve(record.launcher)
      result =
        process.platform === 'linux' &&
        launcher.startsWith(join(homedir(), '.local', 'share', 'dovo', 'server') + '/')
    }
  } catch {
    result = false
  }
  canUpdateServerCache = { key: cacheKey, result }
  return result
}

function activationCommitted() {
  try {
    const journal: unknown = JSON.parse(
      readFileSync(join(directory(), 'server-update-transaction.json'), 'utf8'),
    )
    return (
      !!journal &&
      typeof journal === 'object' &&
      'phase' in journal &&
      journal.phase === 'committed'
    )
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return true
    throw error
  }
}

export function serverUpdateStatus(): ServerUpdateStatus {
  try {
    const state = decode(serverUpdateStatusSchema, JSON.parse(readFileSync(statusPath(), 'utf8')))
    const installed = process.env.DOVO_RELEASE_VERSION
    if (
      state.version &&
      installed &&
      ['queued', 'downloading', 'installing', 'error'].includes(state.status) &&
      (installed === state.version || newerRuntimeVersion(installed, state.version)) &&
      activationCommitted()
    )
      return { status: 'complete', version: installed, progress: 100, updatedAt: state.updatedAt }
    const deadline = state.status === 'queued' ? 45_000 : 15 * 60 * 1000
    if (
      ['queued', 'downloading', 'installing'].includes(state.status) &&
      state.updatedAt &&
      Date.now() - Date.parse(state.updatedAt) > deadline
    )
      return {
        ...state,
        status: 'error',
        error:
          'Update helper stopped before reporting completion. Check server-update.log and retry.',
      }
    return state
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
      return { status: 'idle' }
    throw error
  }
}
export function startServerUpdate(version: string) {
  if (!canUpdateServer())
    throw new HttpError(409, 'This server uses an external installer. Update it on its host.')
  if (!/^\d+\.\d+\.\d+(?:-nightly\.\d+)?$/.test(version))
    throw new HttpError(400, 'Invalid release version')
  if (
    serverUpdateStatus().status === 'queued' ||
    serverUpdateStatus().status === 'downloading' ||
    serverUpdateStatus().status === 'installing'
  )
    throw new HttpError(409, 'A server update is already running')
  const entrypoint = process.argv[1]
  const cli = entrypoint && join(dirname(entrypoint), 'server-cli.js')
  if (!cli || !existsSync(cli))
    throw new HttpError(409, 'This server cannot launch its update helper')
  writeStatus({ status: 'queued', version })
  const logPath = join(directory(), 'server-update.log')
  let log: number | undefined
  let child
  try {
    rotateRuntimeLog(logPath)
    log = openSync(logPath, 'a', 0o600)
    // A detached process still belongs to the runtime's systemd cgroup and is killed on stop.
    // Give the updater its own user service so it can restart Dovo and verify the new runtime.
    child = spawn(
      'systemd-run',
      [
        '--user',
        '--collect',
        '--quiet',
        `--unit=dovo-server-update-${randomUUID()}`,
        '--property=Type=exec',
        `--property=StandardOutput=append:${logPath}`,
        `--property=StandardError=append:${logPath}`,
        '--setenv=DOVO_SERVER_DISTRIBUTION=archive',
        // With no value, systemd-run copies the caller's variable without putting secrets in argv.
        ...['GH_TOKEN', 'GITHUB_TOKEN', 'GH_CONFIG_DIR', 'XDG_CONFIG_HOME', 'PATH']
          .filter((key) => process.env[key] !== undefined)
          .map((key) => `--setenv=${key}`),
        ...(process.env.DOVO_RELEASE_VERSION
          ? [`--setenv=DOVO_RELEASE_VERSION=${process.env.DOVO_RELEASE_VERSION}`]
          : []),
        process.execPath,
        cli,
        'remote-update',
        '--data-dir',
        directory(),
        '--version',
        version,
      ],
      { stdio: ['ignore', log, log] },
    )
  } catch (error) {
    writeStatus({
      status: 'error',
      version,
      error: error instanceof Error ? error.message : String(error),
    })
    throw error
  } finally {
    if (log !== undefined) closeSync(log)
  }
  child.once('error', (error) => writeStatus({ status: 'error', version, error: error.message }))
  child.once('exit', (code) => {
    if (code !== 0)
      writeStatus({
        status: 'error',
        version,
        error: `Could not start update service (exit ${code}). Check server-update.log.`,
      })
  })
  child.unref()
  return { status: 'queued', version }
}
