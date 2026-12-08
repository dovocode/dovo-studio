import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DEFAULT_PERSIST_SECONDS = 120
// Keep UNIX domain socket paths safely below macOS sun_path (104 bytes) and Linux (108 bytes).
const DEFAULT_MAX_SOCKET_PATH_BYTES = 96

const SCHEME_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//
const WINDOWS_DRIVE_RE = /^[a-zA-Z]:[\\/]/
const SCP_REMOTE_RE = /^(?:([^/@:\s]+)@)?(\[[0-9a-fA-F:]+\]|[a-zA-Z0-9._-]+):(.+)$/
const PLAIN_SSH_COMMAND_RE = /^(?:\/(?:usr\/(?:local\/)?|opt\/homebrew\/)?bin\/)?ssh(?:\s|$)/
const UNSAFE_SHELL_META_RE = /[;&|`><\n\r]|\$\(/
const EXISTING_MULTIPLEX_RE =
  /\b(?:ControlMaster|ControlPath|ControlPersist)\b|(?:^|\s)(?:-S|--)(?:\s|$)/i

/**
 * Extracts a normalized SSH host key (`user@host:port`) when `remoteUrl` uses SSH transport
 * (`ssh://`, `git+ssh://`, or SCP-style `[user@]host:path`). Returns `undefined` for HTTP(S),
 * `file://`, `git://`, and local filesystem paths.
 */
export function parseSshRemoteTarget(remoteUrl: string): string | undefined {
  const trimmed = remoteUrl.trim()
  if (!trimmed) return undefined
  const schemeMatch = SCHEME_RE.exec(trimmed)
  if (schemeMatch) {
    const scheme = schemeMatch[1]!.toLowerCase()
    if (scheme !== 'ssh' && scheme !== 'git+ssh') return undefined
    try {
      const normalized =
        scheme === 'git+ssh' ? `ssh://${trimmed.slice('git+ssh://'.length)}` : trimmed
      const parsed = new URL(normalized)
      if (!parsed.hostname) return undefined
      const user = decodeURIComponent(parsed.username)
      const host = parsed.hostname.toLowerCase()
      const port = parsed.port || '22'
      return `${user}@${host}:${port}`
    } catch {
      return undefined
    }
  }
  if (
    trimmed.startsWith('/') ||
    trimmed.startsWith('./') ||
    trimmed.startsWith('../') ||
    trimmed.startsWith('~') ||
    trimmed.startsWith('\\') ||
    WINDOWS_DRIVE_RE.test(trimmed)
  )
    return undefined
  const scpMatch = SCP_REMOTE_RE.exec(trimmed)
  if (!scpMatch) return undefined
  const [, user = '', host = '', pathPart = ''] = scpMatch
  if (!host || !pathPart) return undefined
  return `${user}@${host.toLowerCase()}:22`
}

/**
 * True when `remoteUrl` points to a network remote (`ssh`, `https`, `http`, `git`, `ftp`, or
 * SCP-style SSH) rather than a local filesystem path or `file://` URL.
 */
export function isNetworkRemoteUrl(remoteUrl: string): boolean {
  const trimmed = remoteUrl.trim()
  if (!trimmed) return false
  const schemeMatch = SCHEME_RE.exec(trimmed)
  if (schemeMatch) {
    const scheme = schemeMatch[1]!.toLowerCase()
    return scheme !== 'file'
  }
  return parseSshRemoteTarget(trimmed) !== undefined
}

/** Single-quotes an argument for POSIX `/bin/sh` (`GIT_SSH_COMMAND`). */
export function shellQuotePosix(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`
}

/** Builds a non-intrusive OpenSSH `GIT_SSH_COMMAND` with ControlMaster connection reuse. */
export function buildSshMultiplexCommand(
  socketPath: string,
  persistSeconds = DEFAULT_PERSIST_SECONDS,
  baseCommand = 'ssh',
): string {
  const persist = Math.max(1, Math.floor(persistSeconds))
  return [
    baseCommand,
    '-o',
    'ControlMaster=auto',
    '-o',
    `ControlPersist=${persist}`,
    '-o',
    'ServerAliveInterval=15',
    '-o',
    'ServerAliveCountMax=2',
    '-o',
    `ControlPath=${shellQuotePosix(socketPath)}`,
  ].join(' ')
}

/**
 * Returns `command` when it is a plain OpenSSH invocation safe to append `-o Control*` options
 * onto (for example `ssh -o IdentitiesOnly=yes -o IdentityAgent=... -i key`), or `undefined` when
 * it is a custom script, contains shell operators, or already configures SSH multiplexing.
 */
export function wrappableSshCommand(command: string): string | undefined {
  const trimmed = command.trim()
  if (!trimmed) return undefined
  if (!PLAIN_SSH_COMMAND_RE.test(trimmed)) return undefined
  if (UNSAFE_SHELL_META_RE.test(trimmed)) return undefined
  if (EXISTING_MULTIPLEX_RE.test(trimmed)) return undefined
  return trimmed
}

export interface SshMultiplexerOptions {
  platform?: NodeJS.Platform
  baseDir?: string
  persistSeconds?: number
  maxSocketPathBytes?: number
}

/**
 * Runtime-scoped OpenSSH ControlMaster pool for repeated Git SSH fetches on POSIX.
 * Keeps connections warm for `persistSeconds` (default 120s), respects user `GIT_SSH_COMMAND`,
 * `GIT_SSH`, and repo `core.sshCommand`, and shuts down active masters cleanly on `dispose()`.
 */
export class SshMultiplexer {
  private readonly platform: NodeJS.Platform
  private readonly baseDir?: string
  private readonly persistSeconds: number
  private readonly maxSocketPathBytes: number
  private dirPromise?: Promise<string | undefined>
  private dirPath?: string
  private readonly sockets = new Map<string, string>()
  private disposed = false

  constructor(options: SshMultiplexerOptions = {}) {
    this.platform = options.platform ?? process.platform
    this.baseDir = options.baseDir
    this.persistSeconds = options.persistSeconds ?? DEFAULT_PERSIST_SECONDS
    this.maxSocketPathBytes = options.maxSocketPathBytes ?? DEFAULT_MAX_SOCKET_PATH_BYTES
  }

  /**
   * Returns a `GIT_SSH_COMMAND` override for `remoteUrl` when POSIX multiplexing is eligible,
   * or an empty object when disabled, non-SSH, Windows, or overridden by an incompatible SSH
   * wrapper/multiplex config. Plain `ssh ...` overrides (such as per-org `core.sshCommand` key
   * selection) are preserved and isolated into separate control sockets per command.
   */
  async environment(
    remoteUrl: string,
    baseEnv: NodeJS.ProcessEnv,
    coreSshCommand?: string,
  ): Promise<{ env?: NodeJS.ProcessEnv; target?: string }> {
    if (this.disposed || this.platform === 'win32') return {}
    if (baseEnv.GIT_SSH?.trim()) return {}
    const customCommand = baseEnv.GIT_SSH_COMMAND?.trim() || coreSshCommand?.trim()
    let baseCommand = 'ssh'
    if (customCommand) {
      const wrapped = wrappableSshCommand(customCommand)
      if (!wrapped) return {}
      baseCommand = wrapped
    }
    const hostTarget = parseSshRemoteTarget(remoteUrl)
    if (!hostTarget) return {}
    const dir = await this.ensureDir()
    if (!dir || this.disposed) return {}
    // Isolate control sockets by both host and SSH command so multi-account keys never collide.
    const target = customCommand ? `${hostTarget}\0${baseCommand}` : hostTarget
    const hash = createHash('sha256').update(target).digest('hex').slice(0, 16)
    const socketPath = join(dir, hash)
    if (Buffer.byteLength(socketPath, 'utf8') > this.maxSocketPathBytes) return {}
    this.sockets.set(target, socketPath)
    return {
      target,
      env: {
        GIT_SSH_COMMAND: buildSshMultiplexCommand(socketPath, this.persistSeconds, baseCommand),
      },
    }
  }

  /** Tears down a single ControlMaster socket (e.g. after a failed fetch on a stale network). */
  async evict(target: string): Promise<void> {
    const socketPath = this.sockets.get(target)
    if (!socketPath) return
    this.sockets.delete(target)
    await closeControlSocket(socketPath)
  }

  /** Stops all active ControlMaster processes and removes the private socket directory. */
  async dispose(): Promise<void> {
    this.disposed = true
    const dir = this.dirPath ?? (await this.dirPromise?.catch(() => undefined))
    const sockets = [...this.sockets.values()]
    this.sockets.clear()
    await Promise.allSettled(sockets.map((socketPath) => closeControlSocket(socketPath)))
    if (dir) {
      this.dirPath = undefined
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  private ensureDir(): Promise<string | undefined> {
    if (this.dirPath) return Promise.resolve(this.dirPath)
    if (this.dirPromise) return this.dirPromise
    this.dirPromise = (async () => {
      const candidates = this.baseDir
        ? [this.baseDir]
        : tmpdir().length > 24
          ? ['/tmp', tmpdir()]
          : [tmpdir()]
      for (const root of candidates) {
        try {
          const dir = await mkdtemp(join(root, 'dovo-ssh-'))
          await chmod(dir, 0o700).catch(() => undefined)
          if (this.disposed) {
            await rm(dir, { recursive: true, force: true }).catch(() => undefined)
            return undefined
          }
          this.dirPath = dir
          return dir
        } catch {
          // Try the next temp directory candidate.
        }
      }
      return undefined
    })()
    return this.dirPromise
  }
}

async function closeControlSocket(socketPath: string): Promise<void> {
  await new Promise<void>((resolve) => {
    execFile(
      'ssh',
      ['-S', socketPath, '-O', 'exit', '-o', 'BatchMode=yes', 'placeholder'],
      { timeout: 2000, windowsHide: true },
      () => resolve(),
    )
  })
  await rm(socketPath, { force: true }).catch(() => undefined)
}
