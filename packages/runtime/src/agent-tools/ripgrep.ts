import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findExecutableOnPath } from './lsp-client.js'

export type RipgrepBinaryOptions = {
  envBinary?: string
  execPath?: string
  entrypoint?: string
  platform?: NodeJS.Platform
  arch?: string
  moduleUrl?: string
  exists?: (path: string) => boolean
}

export function bundledRipgrepBinary(options: RipgrepBinaryOptions = {}): string {
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch
  const name = platform === 'win32' ? 'rg.exe' : 'rg'
  const exists = options.exists ?? existsSync
  const envBinary =
    options.envBinary !== undefined ? options.envBinary : process.env.DOVO_RIPGREP_BINARY
  if (envBinary && exists(envBinary)) return envBinary
  const execPath = options.execPath ?? process.execPath
  const entrypoint = options.entrypoint !== undefined ? options.entrypoint : process.argv[1]
  const moduleUrl = options.moduleUrl ?? import.meta.url
  const candidates = [
    // Packaged dovo-server archive: <root>/libexec/node -> <root>/libexec/ripgrep/<name>
    join(dirname(execPath), 'ripgrep', name),
    // Packaged Desktop runtime: <resources>/runtime/bin/node -> <resources>/ripgrep/<name>
    resolve(dirname(execPath), '..', '..', 'ripgrep', name),
    // Packaged Desktop or self-updated dovo-server entrypoint:
    // <resources>/runtime/dist/index.js -> <resources>/ripgrep/<name>
    // <archive>/libexec/server/dist/index.js -> <archive>/libexec/ripgrep/<name>
    ...(entrypoint ? [resolve(dirname(entrypoint), '..', '..', 'ripgrep', name)] : []),
  ]
  for (const candidate of candidates) if (exists(candidate)) return candidate
  if (envBinary) return envBinary
  return resolve(
    dirname(fileURLToPath(moduleUrl)),
    '../../../..',
    'work/ripgrep',
    `${platform}-${arch}`,
    'bundle',
    name,
  )
}

export function findRipgrepBinary(
  cwd?: string,
  options: RipgrepBinaryOptions = {},
): { binary: string; bundled: boolean } | null {
  const exists = options.exists ?? existsSync
  const bundled = bundledRipgrepBinary(options)
  if (bundled && exists(bundled)) return { binary: bundled, bundled: true }
  const onPath = findExecutableOnPath('rg', cwd)
  if (onPath) return { binary: onPath, bundled: false }
  return null
}
