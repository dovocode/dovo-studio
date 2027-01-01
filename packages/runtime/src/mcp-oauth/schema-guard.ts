import { createHash } from 'node:crypto'
import {
  detectMcpBotProtection,
  sanitizeMcpToolSchema,
  type McpBotProtectionReport,
  type McpSchemaSanitizeReport,
} from '@dovo/protocol'

export interface RawMcpToolDefinition {
  name: string
  description?: string
  inputSchema?: unknown
  [key: string]: unknown
}

export interface SanitizedMcpToolBatch<T extends RawMcpToolDefinition = RawMcpToolDefinition> {
  tools: Array<
    T & {
      name: string
      description?: string
      inputSchema: Record<string, unknown>
    }
  >
  totalCyclesBroken: number
  totalUnresolvedRefsReplaced: number
  totalDepthClamped: number
  warnings: string[]
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entryValue]) => entryValue !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`
}

/** Canonical SHA-256 digest of an MCP tool definition for rug-pull detection across calls. */
export function computeMcpToolDefinitionHash(tool: RawMcpToolDefinition): string {
  return createHash('sha256')
    .update(
      canonicalJson({
        name: tool.name,
        description: tool.description ?? '',
        inputSchema: tool.inputSchema ?? null,
        annotations: tool.annotations ?? null,
        outputSchema: tool.outputSchema ?? null,
        _meta: tool._meta ?? null,
      }),
    )
    .digest('hex')
}

/** Sanitize a batch of MCP tool schemas before exposing them to strict model providers. */
export function sanitizeMcpToolDefinitions<T extends RawMcpToolDefinition>(
  tools: readonly T[],
): SanitizedMcpToolBatch<T> {
  let totalCyclesBroken = 0
  let totalUnresolvedRefsReplaced = 0
  let totalDepthClamped = 0
  const warnings: string[] = []
  const cleaned = tools.map((tool) => {
    const { schema, report }: { schema: Record<string, unknown>; report: McpSchemaSanitizeReport } =
      sanitizeMcpToolSchema(tool.inputSchema ?? { type: 'object', properties: {} })
    totalCyclesBroken += report.cyclesBroken
    totalUnresolvedRefsReplaced += report.unresolvedRefsReplaced
    totalDepthClamped += report.maxDepthClamped
    if (report.cyclesBroken > 0) {
      warnings.push(
        `Tool "${tool.name}" contained ${report.cyclesBroken} circular JSON Schema $ref(s) that were safely broken.`,
      )
    }
    if (report.maxDepthClamped > 0) {
      warnings.push(`Tool "${tool.name}" exceeded safe schema nesting depth and was clamped.`)
    }
    return {
      ...tool,
      name: tool.name,
      ...(tool.description ? { description: tool.description } : {}),
      inputSchema: schema,
    }
  })
  return {
    tools: cleaned,
    totalCyclesBroken,
    totalUnresolvedRefsReplaced,
    totalDepthClamped,
    warnings,
  }
}

/** Inspect an HTTP response from an MCP server for Cloudflare/WAF bot challenges. */
export function inspectMcpHttpResponseForWaf(input: {
  status: number
  headers?: Headers | Record<string, string | undefined>
  body?: string
}): McpBotProtectionReport {
  const flatHeaders: Record<string, string | undefined> = {}
  if (input.headers instanceof Headers) {
    input.headers.forEach((value, key) => {
      flatHeaders[key.toLowerCase()] = value
    })
  } else if (input.headers) {
    for (const [k, v] of Object.entries(input.headers)) {
      flatHeaders[k.toLowerCase()] = v
    }
  }
  return detectMcpBotProtection({
    status: input.status,
    headers: flatHeaders,
    body: input.body,
  })
}
