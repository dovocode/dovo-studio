import { Schema } from 'effect'
import { maxValue, mutableArray, mutableStruct } from '../shared/schema.js'

export const mcpSchemaSanitizeReportSchema = mutableStruct({
  cyclesBroken: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  unresolvedRefsReplaced: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  maxDepthClamped: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
export type McpSchemaSanitizeReport = Schema.Schema.Type<typeof mcpSchemaSanitizeReportSchema>

export const mcpBotProtectionReportSchema = mutableStruct({
  blocked: Schema.Boolean,
  provider: Schema.optional(Schema.Literals(['cloudflare', 'aws-waf', 'akamai', 'generic-waf'])),
  reason: Schema.optional(maxValue(Schema.String, 320)),
  suggestion: Schema.optional(maxValue(Schema.String, 320)),
})
export type McpBotProtectionReport = Schema.Schema.Type<typeof mcpBotProtectionReportSchema>

function resolveJsonPointer(root: unknown, ref: string): unknown {
  if (!ref.startsWith('#/')) return undefined
  const parts = ref
    .slice(2)
    .split('/')
    .map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'))
  let current: unknown = root
  for (const part of parts) {
    if (!current || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[part]
  }
  return current
}

/** Recursively sanitize an MCP tool JSON Schema before sending it to an AI provider.
 * Breaks circular `$ref` loops, resolves local `#/$defs/...` references up to `maxDepth`,
 * and removes `$defs`/`definitions` cycles that crash strict provider validators. */
export function sanitizeMcpToolSchema(
  schema: unknown,
  options?: { maxDepth?: number },
): { schema: Record<string, unknown>; report: McpSchemaSanitizeReport } {
  const maxDepth = Math.max(2, Math.min(options?.maxDepth ?? 12, 32))
  const report: McpSchemaSanitizeReport = {
    cyclesBroken: 0,
    unresolvedRefsReplaced: 0,
    maxDepthClamped: 0,
  }

  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    return { schema: { type: 'object', properties: {} }, report }
  }

  const root = schema as Record<string, unknown>

  function visit(
    node: unknown,
    depth: number,
    activeRefs: ReadonlySet<string>,
    seenObjects: ReadonlySet<object>,
  ): unknown {
    if (node === null || typeof node !== 'object') return node
    if (depth > maxDepth) {
      report.maxDepthClamped += 1
      return { type: 'object', description: 'Nested schema omitted for depth safety' }
    }
    if (seenObjects.has(node)) {
      report.cyclesBroken += 1
      return { type: 'object', description: 'Recursive schema reference omitted' }
    }

    if (Array.isArray(node)) {
      const nextSeen = new Set(seenObjects)
      nextSeen.add(node)
      return node.map((item) => visit(item, depth + 1, activeRefs, nextSeen))
    }

    const record = node as Record<string, unknown>
    if (typeof record.$ref === 'string') {
      const ref = record.$ref
      if (activeRefs.has(ref)) {
        report.cyclesBroken += 1
        return {
          type: 'object',
          description:
            typeof record.description === 'string'
              ? record.description
              : `Recursive reference (${ref})`,
        }
      }
      const target = resolveJsonPointer(root, ref)
      if (!target || typeof target !== 'object') {
        report.unresolvedRefsReplaced += 1
        return {
          type: 'object',
          description:
            typeof record.description === 'string'
              ? record.description
              : `External reference (${ref})`,
        }
      }
      const nextRefs = new Set(activeRefs)
      nextRefs.add(ref)
      const resolved = visit(target, depth + 1, nextRefs, seenObjects)
      if (resolved && typeof resolved === 'object' && !Array.isArray(resolved)) {
        const merged = { ...(resolved as Record<string, unknown>) }
        if (typeof record.description === 'string' && !merged.description) {
          merged.description = record.description
        }
        return merged
      }
      return resolved
    }

    const nextSeen = new Set(seenObjects)
    nextSeen.add(node)
    const out: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(record)) {
      if (key === '$defs' || key === 'definitions') continue
      out[key] = visit(value, depth + 1, activeRefs, nextSeen)
    }
    return out
  }

  const sanitized = visit(root, 0, new Set(), new Set()) as Record<string, unknown>
  if (!sanitized.type && sanitized.properties) {
    sanitized.type = 'object'
  }
  return { schema: sanitized, report }
}

/** Detect Cloudflare, AWS WAF, Akamai, or generic bot-protection HTML challenges on MCP HTTP responses
 * so Dovo reports a clear actionable diagnosis instead of a generic JSON parse failure. */
export function detectMcpBotProtection(input: {
  status: number
  headers?: Record<string, string | undefined>
  body?: string
}): McpBotProtectionReport {
  const headers: Record<string, string> = {}
  for (const [k, v] of Object.entries(input.headers ?? {})) {
    if (typeof v === 'string') headers[k.toLowerCase()] = v
  }
  const body = (input.body ?? '').slice(0, 8192)
  const contentType = headers['content-type'] ?? ''
  const isHtml = /text\/html/i.test(contentType) || /^\s*<!doctype html|^\s*<html/i.test(body)

  if (
    headers['cf-mitigated'] === 'challenge' ||
    ((headers['cf-ray'] || /cloudflare/i.test(headers.server ?? '')) &&
      (input.status === 403 || input.status === 503) &&
      (isHtml || /just a moment|cf-browser-verification|turnstile|attention required/i.test(body)))
  ) {
    return {
      blocked: true,
      provider: 'cloudflare',
      reason: `Cloudflare bot protection blocked this MCP endpoint (HTTP ${input.status}).`,
      suggestion:
        'Whitelist the MCP path or client User-Agent in Cloudflare, or connect through a local MCP tunnel.',
    }
  }

  if (
    (headers['x-amzn-waf-action'] || /awswaf/i.test(body)) &&
    (input.status === 403 || input.status === 405 || input.status === 202)
  ) {
    return {
      blocked: true,
      provider: 'aws-waf',
      reason: `AWS WAF blocked or challenged this MCP endpoint (HTTP ${input.status}).`,
      suggestion: 'Allow MCP JSON-RPC requests on this path in your AWS WAF rules.',
    }
  }

  if (
    (headers['x-akamai-transformed'] || /akamai|reference\s+#[0-9a-f.]+/i.test(body)) &&
    input.status === 403 &&
    isHtml
  ) {
    return {
      blocked: true,
      provider: 'akamai',
      reason: `Akamai edge protection blocked this MCP endpoint (HTTP ${input.status}).`,
      suggestion: 'Check Akamai bot management rules for this MCP server URL.',
    }
  }

  if (
    (input.status === 403 || input.status === 429 || input.status === 503) &&
    isHtml &&
    /verify you are human|captcha|access denied|bot protection|ddos protection/i.test(body)
  ) {
    return {
      blocked: true,
      provider: 'generic-waf',
      reason: `An upstream WAF or bot-protection page intercepted this MCP request (HTTP ${input.status}).`,
      suggestion: 'Bypass bot-challenge middleware for the MCP API endpoint or authenticate first.',
    }
  }

  return { blocked: false }
}

export const sanitizedMcpToolsSummarySchema = mutableStruct({
  serverId: Schema.String,
  toolCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  cyclesBroken: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  warnings: mutableArray(Schema.String),
})
