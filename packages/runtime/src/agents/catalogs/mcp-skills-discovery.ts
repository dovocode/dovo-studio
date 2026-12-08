import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import {
  decode,
  MCP_SKILL_MAX_BYTES,
  MCP_SKILLS_MAX_PER_SERVER,
  MCP_SKILLS_PROTOCOL_VERSION,
  mcpDiscoveredSkillSchema,
  type McpDiscoveredSkill,
} from '@dovo/protocol'
import { HttpError } from '../../errors.js'

/** Cache and integrity ledger for MCP Skills Discovery Protocol (2026-07-28)
 * and cross-host private skill sharing across paired computers. */
export class McpSkillsDiscoveryStore {
  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS mcp_discovered_skills (
      server TEXT NOT NULL,
      name TEXT NOT NULL,
      payload TEXT NOT NULL,
      content TEXT NOT NULL,
      cached_at TEXT NOT NULL,
      PRIMARY KEY (server, name)
    )`)
  }

  syncServerSkills(
    server: string,
    incoming: readonly { name: string; description: string; version?: string; content: string }[],
  ): McpDiscoveredSkill[] {
    const bounded = incoming.slice(0, MCP_SKILLS_MAX_PER_SERVER)
    const now = new Date().toISOString()
    const results: McpDiscoveredSkill[] = []

    for (const item of bounded) {
      const bytes = Buffer.byteLength(item.content, 'utf8')
      if (bytes > MCP_SKILL_MAX_BYTES) continue
      const digest = createHash('sha256').update(item.content, 'utf8').digest('hex')
      const existingRow = this.db
        .prepare<[string, string], { payload: string }>(
          'SELECT payload FROM mcp_discovered_skills WHERE server = ? AND name = ?',
        )
        .get(server, item.name)
      const existing = existingRow
        ? decode(mcpDiscoveredSkillSchema, JSON.parse(existingRow.payload))
        : undefined
      // Re-require owner approval whenever the content digest changes!
      const approvedByOwner =
        existing !== undefined && existing.digestSha256 === digest && existing.approvedByOwner
      const skill = decode(mcpDiscoveredSkillSchema, {
        server,
        name: item.name,
        description: item.description.slice(0, 1000),
        ...(item.version ? { version: item.version.slice(0, 64) } : {}),
        digestSha256: digest,
        contentBytes: bytes,
        protocolVersion: MCP_SKILLS_PROTOCOL_VERSION,
        approvedByOwner,
        sharedAcrossPairedHosts: existing?.sharedAcrossPairedHosts ?? false,
        cachedAt: now,
      })
      this.db
        .prepare(
          `INSERT INTO mcp_discovered_skills (server, name, payload, content, cached_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(server, name) DO UPDATE SET
             payload = excluded.payload,
             content = excluded.content,
             cached_at = excluded.cached_at`,
        )
        .run(server, skill.name, JSON.stringify(skill), item.content, now)
      results.push(skill)
    }
    return results
  }

  list(): McpDiscoveredSkill[] {
    const rows = this.db
      .prepare<[], { payload: string }>(
        'SELECT payload FROM mcp_discovered_skills ORDER BY server ASC, name ASC',
      )
      .all()
    return rows.map((r) => decode(mcpDiscoveredSkillSchema, JSON.parse(r.payload)))
  }

  listSharedSkills(): { skill: McpDiscoveredSkill; content: string }[] {
    const rows = this.db
      .prepare<[], { payload: string; content: string }>(
        'SELECT payload, content FROM mcp_discovered_skills ORDER BY server ASC, name ASC',
      )
      .all()
    const out: { skill: McpDiscoveredSkill; content: string }[] = []
    for (const row of rows) {
      const skill = decode(mcpDiscoveredSkillSchema, JSON.parse(row.payload))
      if (skill.approvedByOwner && skill.sharedAcrossPairedHosts) {
        out.push({ skill, content: row.content })
      }
    }
    return out
  }

  setApproval(
    server: string,
    name: string,
    approved: boolean,
    sharedAcrossPairedHosts?: boolean,
  ): McpDiscoveredSkill {
    const row = this.db
      .prepare<[string, string], { payload: string }>(
        'SELECT payload FROM mcp_discovered_skills WHERE server = ? AND name = ?',
      )
      .get(server, name)
    if (!row) throw new HttpError(404, 'Discovered MCP skill not found.')
    const current = decode(mcpDiscoveredSkillSchema, JSON.parse(row.payload))
    const next: McpDiscoveredSkill = {
      ...current,
      approvedByOwner: approved,
      ...(sharedAcrossPairedHosts !== undefined ? { sharedAcrossPairedHosts } : {}),
    }
    this.db
      .prepare('UPDATE mcp_discovered_skills SET payload = ? WHERE server = ? AND name = ?')
      .run(JSON.stringify(next), server, name)
    return next
  }
}

export interface DiscoveredMcpSkillPayload {
  name: string
  description: string
  version?: string
  content: string
}

/** Speak MCP Skills Discovery Protocol (`2026-07-28`): paginate `skills/list` and read
 * bounded `SKILL.md` contents via `skills/read` (max 100 skills/server, 64 KiB/skill). */
export async function discoverMcpServerSkills(
  callRpc: (method: string, params?: Record<string, unknown>) => Promise<unknown>,
): Promise<DiscoveredMcpSkillPayload[]> {
  const discovered: DiscoveredMcpSkillPayload[] = []
  const seenCursors = new Set<string>()
  let cursor: string | undefined

  while (discovered.length < MCP_SKILLS_MAX_PER_SERVER) {
    let rawList: unknown
    try {
      rawList = await callRpc('skills/list', cursor ? { cursor } : {})
    } catch {
      // Server does not implement MCP Skills Discovery 2026-07-28.
      break
    }
    if (!rawList || typeof rawList !== 'object') break
    const listObj = rawList as {
      skills?: unknown[]
      nextCursor?: unknown
    }
    const items = Array.isArray(listObj.skills) ? listObj.skills : []
    for (const rawItem of items) {
      if (discovered.length >= MCP_SKILLS_MAX_PER_SERVER) break
      if (!rawItem || typeof rawItem !== 'object') continue
      const item = rawItem as {
        name?: unknown
        description?: unknown
        version?: unknown
        content?: unknown
      }
      const name = typeof item.name === 'string' ? item.name.trim() : ''
      if (!name) continue
      const description = typeof item.description === 'string' ? item.description.trim() : ''
      const version =
        typeof item.version === 'string' && item.version.trim() ? item.version.trim() : undefined
      let content = typeof item.content === 'string' ? item.content : ''
      if (!content) {
        try {
          const rawRead = await callRpc('skills/read', { name })
          if (rawRead && typeof rawRead === 'object') {
            const readObj = rawRead as { content?: unknown; text?: unknown }
            if (typeof readObj.content === 'string') content = readObj.content
            else if (typeof readObj.text === 'string') content = readObj.text
          }
        } catch {
          continue
        }
      }
      if (!content || Buffer.byteLength(content, 'utf8') > MCP_SKILL_MAX_BYTES) continue
      discovered.push({ name, description, ...(version ? { version } : {}), content })
    }
    const nextCursor =
      typeof listObj.nextCursor === 'string' && listObj.nextCursor.trim()
        ? listObj.nextCursor.trim()
        : undefined
    if (!nextCursor || seenCursors.has(nextCursor)) break
    seenCursors.add(nextCursor)
    cursor = nextCursor
  }

  return discovered
}
