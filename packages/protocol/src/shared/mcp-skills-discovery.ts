import { Schema } from 'effect'
import { isoDateTime, maxValue, minValue, mutableStruct } from '../shared/schema.js'

export const MCP_SKILLS_PROTOCOL_VERSION = '2026-07-28'
export const MCP_SKILL_MAX_BYTES = 64 * 1024
export const MCP_SKILLS_MAX_PER_SERVER = 100

export const mcpDiscoveredSkillSchema = mutableStruct({
  server: maxValue(minValue(Schema.String, 1), 80),
  name: maxValue(minValue(Schema.String, 1), 120),
  description: maxValue(Schema.String, 1000),
  version: Schema.optional(maxValue(Schema.String, 64)),
  digestSha256: maxValue(minValue(Schema.String, 64), 64),
  contentBytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  protocolVersion: Schema.Literal(MCP_SKILLS_PROTOCOL_VERSION),
  approvedByOwner: Schema.Boolean,
  sharedAcrossPairedHosts: Schema.Boolean,
  cachedAt: isoDateTime(Schema.String),
})
export type McpDiscoveredSkill = Schema.Schema.Type<typeof mcpDiscoveredSkillSchema>
