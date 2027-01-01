import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { open, statfs, stat } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { dirname } from 'node:path'
import { decode } from '@dovo/protocol'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  commandsSchema,
  commandSettingsResponse,
  snapshotSchema,
  runtimeDiagnosticsSchema,
  type RuntimeDiagnostics,
  type Agent,
} from '@dovo/protocol'
import { desktopImageSource, checkAdapterUpdates } from '@dovo/runtime'
import { readConnection } from './connection.js'
import { packagedServiceWarning } from './server-update-recovery.js'
import { serverStatus } from './server-manager.js'
export async function serverDoctor(directory: string, checkUpdates = false) {
  const status = await serverStatus(directory).catch(() => undefined)
  let settings = decode(commandsSchema, {})
  let agents: Agent[] = []
  let diagnostics: RuntimeDiagnostics | null = null
  const warnings: string[] = []
  const serviceWarning = packagedServiceWarning(directory)
  if (serviceWarning) warnings.push('The packaged service needs attention. Inspect service status.')
  if (status?.running) {
    try {
      const connection = readConnection(join(directory, 'runtime-connection.json'))
      const headers = {
        Authorization: `Bearer ${connection.token}`,
        'Content-Type': 'application/json',
      }
      const [commands, snapshot, diagnostic] = await Promise.all([
        fetch(connection.address + '/api/commands/read', {
          method: 'POST',
          body: '{}',
          headers,
          redirect: 'error',
          signal: AbortSignal.timeout(5000),
        }),
        fetch(connection.address + '/api/snapshot?scope=overview', {
          headers,
          redirect: 'error',
          signal: AbortSignal.timeout(5000),
        }),
        fetch(connection.address + '/api/runtime/diagnostics', {
          method: 'POST',
          body: '{}',
          headers,
          redirect: 'error',
          signal: AbortSignal.timeout(5000),
        }),
      ])
      if (!commands.ok || !snapshot.ok) throw new Error('Runtime settings could not be read.')
      if (diagnostic.ok) {
        diagnostics = decode(runtimeDiagnosticsSchema, await diagnostic.json())
        if (diagnostics.warnings.length) {
          warnings.push('Runtime diagnostics reported warnings. Check Computer Settings.')
          for (const warning of diagnostics.warnings) {
            if (!warnings.includes(warning)) warnings.push(warning)
          }
        }
      } else
        warnings.push(
          'Runtime diagnostics are unavailable. Update the runtime to enable readiness checks.',
        )
      settings = decode(commandSettingsResponse, await commands.json()).settings
      agents = decode(snapshotSchema, await snapshot.json()).workspace.agents
    } catch {
      warnings.push('Cannot read runtime settings. Checking default executable names.')
    }
  } else warnings.push('Runtime offline. Checking default executable names.')
  if (!status) warnings.push('No valid server configuration. Check the data directory.')
  const manifest: unknown = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  )
  const version =
    manifest &&
    typeof manifest === 'object' &&
    'version' in manifest &&
    typeof manifest.version === 'string'
      ? manifest.version
      : 'unknown'
  const adapters = await checkAdapterUpdates(settings, {
    checkUpdates,
    readOnly: true,
    agents,
  })
  const port = status?.port ?? 51464
  const [docker, portStatus, storage] = await Promise.all([
    dockerHealth(),
    status?.running ? 'runtime' : probePort(port),
    databaseHealth(status?.databasePath ?? join(directory, 'runtime.sqlite')),
  ])
  if (!docker.running)
    warnings.push('Docker or Podman unavailable. Check the installation and start the daemon.')
  if (docker.image === 'stale') warnings.push('Refresh the Bot desktop image in Bot Settings.')
  if (portStatus === 'occupied')
    warnings.push('Port ' + port + ' is occupied. Choose another --port.')
  if (storage.wal === 'disabled') warnings.push('WAL mode is disabled. Check the runtime database.')
  if (storage.btrfs && storage.noCow === false)
    warnings.push(
      'Database directory is on Btrfs without NOCOW (+C). Run chattr +C on the data directory to reduce write amplification.',
    )
  return {
    version,
    nodeVersion: process.version,
    platform: `${process.platform}/${process.arch}`,
    runtime: {
      running: status?.running ?? false,
      port,
      portStatus,
      address: origin(status?.address),
      addresses: status?.addresses.map((entry) => origin(entry.address)).filter(Boolean) ?? [],
    },
    diagnostics: diagnostics
      ? { warningCount: diagnostics.warnings.length, warnings: diagnostics.warnings }
      : null,
    storage,
    docker,
    warnings,
    adapters: adapters.map(
      ({ provider, kind, available, installedVersion, latestVersion, updateStatus }) => ({
        name: provider + ' ' + kind,
        provider,
        kind,
        available,
        installedVersion: versionNumber(installedVersion),
        latestVersion: versionNumber(latestVersion),
        updateStatus,
        guidance: available
          ? 'Available.'
          : kind === 'sdk'
            ? 'Reinstall the runtime dependencies.'
            : 'Install the CLI or check its configured path.',
      }),
    ),
  }
}

const execute = promisify(execFile)
const versionNumber = (v: string | null) => (v && /^\d+\.\d+\.\d+$/.test(v) ? v : null)
function origin(value?: string) {
  if (!value || !URL.canParse(value)) return
  const url = new URL(value)
  if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password)
    return url.origin
}
async function dockerHealth(): Promise<{
  running: boolean
  cli: 'docker' | 'podman' | null
  image: string
}> {
  const candidates: Array<'docker' | 'podman'> = ['docker', 'podman']
  let activeCli: 'docker' | 'podman' | null = null
  for (const cli of candidates) {
    try {
      await execute(cli, ['version', '--format', '{{.Server.Version}}'], {
        timeout: 3500,
        maxBuffer: 256 * 1024,
        windowsHide: true,
      })
      activeCli = cli
      break
    } catch {
      /* Try next container CLI. */
    }
  }
  if (!activeCli) return { running: false, cli: null, image: 'unknown' }
  try {
    const { image } = await desktopImageSource([], [])
    const tags = (
      await execute(
        activeCli,
        ['image', 'ls', '--format', '{{.Repository}}:{{.Tag}}', 'dovo-bot-desktop'],
        { timeout: 3500, maxBuffer: 256 * 1024, windowsHide: true },
      )
    ).stdout
      .trim()
      .split('\n')
      .filter(Boolean)
    return {
      running: true,
      cli: activeCli,
      image: tags.includes(image) ? 'current' : tags.length ? 'stale' : 'missing',
    }
  } catch {
    return { running: true, cli: activeCli, image: 'unknown' }
  }
}
function probePort(port: number) {
  return new Promise<string>((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port })
    const done = (state: string) => {
      socket.destroy()
      resolve(state)
    }
    socket
      .once('connect', () => done('occupied'))
      .once('error', (e) =>
        done((e as NodeJS.ErrnoException).code === 'ECONNREFUSED' ? 'available' : 'unknown'),
      )
      .setTimeout(1500, () => done('unknown'))
  })
}
async function databaseHealth(path: string) {
  const btrfs =
    process.platform === 'linux' &&
    (await statfs(dirname(path)).catch(() => undefined))?.type === 0x9123683e
  const walBytes = await stat(path + '-wal').then(
    (file) => file.size,
    () => 0,
  )
  let wal = 'unavailable'
  try {
    const file = await open(path, 'r')
    try {
      const header = Buffer.alloc(20)
      await file.read(header, 0, 20, 0)
      if (header.toString('ascii', 0, 16) === 'SQLite format 3\0')
        wal = header[18] === 2 && header[19] === 2 ? 'enabled' : 'disabled'
    } finally {
      await file.close()
    }
  } catch {
    wal = 'unavailable'
  }
  const noCow = btrfs
    ? await execute('lsattr', ['-d', dirname(path)], { timeout: 1500 }).then(
        (result) => result.stdout.split(/\s/)[0]?.includes('C'),
        () => undefined,
      )
    : undefined
  return { btrfs, noCow, wal, walBytes }
}
export function doctorText(report: Awaited<ReturnType<typeof serverDoctor>>) {
  return [
    'Dovo ' + report.version + ' · Node ' + report.nodeVersion + ' · ' + report.platform,
    'Runtime ' +
      (report.runtime.running ? 'running' : 'offline') +
      ' · Port ' +
      report.runtime.port +
      ' ' +
      report.runtime.portStatus,
    'Pairing ' + (report.runtime.addresses.join(', ') || report.runtime.address || 'unavailable'),
    'Container runtime ' +
      (report.docker.running ? `running (${report.docker.cli ?? 'docker'})` : 'unavailable') +
      ' · Base Bot desktop image ' +
      report.docker.image,
    'SQLite WAL ' +
      report.storage.wal +
      ' (' +
      report.storage.walBytes +
      ' bytes) · btrfs ' +
      report.storage.btrfs +
      (report.storage.btrfs ? ` (noCow ${String(report.storage.noCow ?? 'unknown')})` : ''),
    ...report.warnings,
    ...report.adapters.map((a) =>
      [
        a.name,
        a.installedVersion,
        a.latestVersion ? 'latest ' + a.latestVersion : undefined,
        a.guidance,
      ]
        .filter(Boolean)
        .join(' · '),
    ),
  ].join('\n')
}
