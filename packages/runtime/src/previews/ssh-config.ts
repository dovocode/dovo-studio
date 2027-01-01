import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { SshConfigHost, SshConfigImportResult } from '@dovo/protocol'

const MAX_SSH_CONFIG_BYTES = 128 * 1024
const SAFE_HOST_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9.:%_-]*$/
const SAFE_USER_PATTERN = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/

function isConcreteHostPattern(pattern: string): boolean {
  if (!pattern || pattern.startsWith('!')) return false
  if (/[*?[\]]/.test(pattern)) return false
  return SAFE_HOST_PATTERN.test(pattern)
}

function stripInlineComment(line: string): string {
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') inQuotes = !inQuotes
    else if (ch === '#' && !inQuotes) return line.slice(0, i)
  }
  return line
}

function unquote(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

/**
 * Parse concrete SSH host blocks from an OpenSSH config file.
 * Ignores wildcard/negated Host blocks and preserves first-match precedence per OpenSSH rules.
 */
export function parseSshConfig(content: string): SshConfigHost[] {
  type Block = {
    aliases: string[]
    hostName?: string
    user?: string
    port?: number
    identityFile?: string
  }

  const blocks: Block[] = []
  let current: Block | null = null

  for (const rawLine of content.split(/\r?\n/)) {
    const line = stripInlineComment(rawLine).trim()
    if (!line) continue
    const match = /^([a-zA-Z][a-zA-Z0-9]*)\s*(?:=\s*|\s+)(.+)$/.exec(line)
    if (!match) continue
    const keyword = match[1]!.toLowerCase()
    const rawValue = match[2]!.trim()

    if (keyword === 'host') {
      const aliases = rawValue.split(/\s+/).map(unquote).filter(isConcreteHostPattern)
      current = aliases.length > 0 ? { aliases } : null
      if (current) blocks.push(current)
      continue
    }
    if (keyword === 'match') {
      current = null
      continue
    }
    if (!current) continue

    const value = unquote(rawValue)
    if (keyword === 'hostname' && !current.hostName && SAFE_HOST_PATTERN.test(value)) {
      current.hostName = value
    } else if (keyword === 'user' && !current.user && SAFE_USER_PATTERN.test(value)) {
      current.user = value
    } else if (keyword === 'port' && current.port === undefined) {
      const parsed = Number.parseInt(value, 10)
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) {
        current.port = parsed
      }
    } else if (keyword === 'identityfile' && !current.identityFile && value.length <= 4096) {
      const safe = value.split('').every((ch) => ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) !== 127)
      if (safe) current.identityFile = value
    }
  }

  const byAlias = new Map<string, SshConfigHost>()
  for (const block of blocks) {
    for (const alias of block.aliases) {
      const existing = byAlias.get(alias)
      if (!existing) {
        byAlias.set(alias, {
          alias,
          hostName: block.hostName ?? alias,
          ...(block.user ? { user: block.user } : {}),
          ...(block.port !== undefined ? { port: block.port } : {}),
          ...(block.identityFile ? { identityFile: block.identityFile } : {}),
        })
      } else {
        if (existing.hostName === alias && block.hostName) existing.hostName = block.hostName
        if (!existing.user && block.user) existing.user = block.user
        if (existing.port === undefined && block.port !== undefined) existing.port = block.port
        if (!existing.identityFile && block.identityFile) existing.identityFile = block.identityFile
      }
    }
  }

  return [...byAlias.values()].slice(0, 100)
}

export async function readLocalSshConfig(configPath?: string): Promise<SshConfigImportResult> {
  const path = configPath ?? join(homedir(), '.ssh', 'config')
  try {
    const raw = await readFile(path, 'utf8')
    const bounded = raw.length > MAX_SSH_CONFIG_BYTES ? raw.slice(0, MAX_SSH_CONFIG_BYTES) : raw
    return { hosts: parseSshConfig(bounded), path }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code
    if (code === 'ENOENT' || code === 'EACCES') return { hosts: [], path }
    throw error
  }
}
