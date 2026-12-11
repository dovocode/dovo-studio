import { Schema } from 'effect'
import {
  isoDateTime,
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
  urlSchema,
} from '../shared/schema.js'

export const mcpGatewayAuthSourceSchema = Schema.Literals(['none', 'env', 'vault', 'oauth'])
export type McpGatewayAuthSource = Schema.Schema.Type<typeof mcpGatewayAuthSourceSchema>

export const mcpGatewayServerSchema = mutableStruct({
  id: maxValue(
    minValue(Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-z0-9][a-z0-9._-]{0,63}$/i))), 1),
    64,
  ),
  name: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 120),
  upstreamUrl: Schema.String.pipe(Schema.decodeTo(urlSchema({ protocol: /^https?$/ }))),
  enabled: Schema.Boolean,
  authSource: mcpGatewayAuthSourceSchema,
  /** Header name injected by the runtime proxy (defaults to Authorization). */
  authHeader: Schema.optional(maxValue(minValue(Schema.String, 1), 80)),
  /** Prefix prepended to the resolved secret (defaults to "Bearer "). */
  authPrefix: Schema.optional(maxValue(Schema.String, 40)),
  /** Host env var name or vault locator; literal secret values never enter this field. */
  secretRef: Schema.optional(maxValue(Schema.String, 400)),
  hasCredentials: Schema.Boolean,
  createdAt: isoDateTime(Schema.String),
  updatedAt: isoDateTime(Schema.String),
})
export type McpGatewayServer = Schema.Schema.Type<typeof mcpGatewayServerSchema>

export const mcpGatewayUpsertSchema = mutableStruct({
  id: Schema.optional(
    maxValue(
      minValue(
        Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-z0-9][a-z0-9._-]{0,63}$/i))),
        1,
      ),
      64,
    ),
  ),
  name: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 120),
  upstreamUrl: Schema.String.pipe(Schema.decodeTo(urlSchema({ protocol: /^https?$/ }))),
  enabled: Schema.optional(Schema.Boolean),
  authSource: Schema.optional(mcpGatewayAuthSourceSchema),
  authHeader: Schema.optional(maxValue(minValue(Schema.String, 1), 80)),
  authPrefix: Schema.optional(maxValue(Schema.String, 40)),
  secretRef: Schema.optional(maxValue(Schema.String, 400)),
})
export type McpGatewayUpsert = Schema.Schema.Type<typeof mcpGatewayUpsertSchema>

export const mcpImportSourceSchema = Schema.Literals(['claude', 'codex', 'project'])
export type McpImportSource = Schema.Schema.Type<typeof mcpImportSourceSchema>

export const mcpImportCandidateSchema = mutableStruct({
  source: mcpImportSourceSchema,
  sourcePath: maxValue(Schema.String, 4096),
  name: maxValue(minValue(Schema.String, 1), 120),
  transport: Schema.Literals(['http', 'stdio']),
  url: Schema.optional(maxValue(Schema.String, 2048)),
  command: Schema.optional(maxValue(Schema.String, 500)),
  args: Schema.optional(maxValue(mutableArray(maxValue(Schema.String, 500)), 64)),
  /** Names of env vars referenced by the source config — values are never returned to clients. */
  envKeys: maxValue(mutableArray(maxValue(Schema.String, 120)), 64),
  alreadyConfigured: Schema.Boolean,
})
export type McpImportCandidate = Schema.Schema.Type<typeof mcpImportCandidateSchema>

/** Normalize a display name into a URL-safe MCP gateway route slug (`/api/mcp/up/<slug>`). */
export function normalizeMcpGatewayId(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '')
    .slice(0, 64)
  return slug || 'mcp-server'
}
