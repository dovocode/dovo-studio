import { z } from 'zod'
import type { JSONSchema } from 'zod/v4/core'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv-provider.js'
import {
  ToolSchema,
  CallToolResultSchema,
  type Tool,
  type CallToolResult,
} from '@modelcontextprotocol/sdk/types.js'
import { CodeExecutionError, runToolCode } from './code-runtime.js'
import { checkCodeToolResult, codeResponseTextLimit, type CodeResults } from './code-results.js'
import {
  codeCatalog,
  codeCatalogQuery,
  codeFileAliases,
  findActionOwnerTools,
  formatToolSchemaHint,
  searchCodeCatalog,
  summarizeCodeTool,
  type CodeCatalogTool,
} from './code-catalog.js'

type CodeTool = Omit<Tool, 'inputSchema'> & {
  inputSchema: JSONSchema.JSONSchema & { type: 'object' }
}
export const codeToolDefinition: CodeTool = {
  name: 'code',
  description:
    'Run isolated async JavaScript. ALWAYS search before claiming any tool is missing/disabled: await tools.search({query:"...",source?:"dovo"|"harness"|"mcp",server?,limit?}) (ranked across names, descriptions, actions and MCP servers; or tools.search("keywords")). Call tools.dovo.NAME(args), tools.harness.NAME(args), or tools.mcp[SERVER][NAME](args). Built-ins: tools.read, tools.edit, tools.bash, tools.grep, tools.ls. No host globals, imports or network. Use data(result) for text/data; return full tool results to keep images/audio. Calls retain access, approval and cancellation rules. Inspect state before retrying side effects.',
  inputSchema: {
    type: 'object',
    properties: { code: { type: 'string', minLength: 1, maxLength: 100000 } },
    required: ['code'],
    additionalProperties: false,
  },
}
const callSchema = z
  .object({
    source: z.enum(['dovo', 'harness', 'mcp', 'catalog']),
    name: z.string().min(1).max(200),
    server: z.string().min(1).max(200).optional(),
    arguments: z.unknown().optional(),
  })
  .strict()
const searchSchema = z
  .object({
    source: z.enum(['dovo', 'harness', 'mcp']).optional(),
    server: z.string().min(1).max(200).optional(),
    query: codeCatalogQuery,
    q: codeCatalogQuery,
    limit: z.number().int().min(1).max(100).optional(),
    detail: z.enum(['auto', 'summary', 'full']).optional(),
  })
  .strict()
const serverSchema = z.object({ servers: z.array(z.string()) })

const AUTO_SUMMARY_BYTE_THRESHOLD = 44 * 1024
const DEFAULT_QUERY_LIMIT = 12
const MAX_FANOUT_MCP_SERVERS = 8

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function stripServerNameFromQuery(query: string, server: string): string | undefined {
  const escaped = server.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const stripped = query
    .replace(new RegExp(`\\b${escaped}\\b`, 'gi'), ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return stripped || undefined
}

export async function executeCodeTool(options: {
  code: string
  signal: AbortSignal
  tools: CodeTool[]
  results?: { store: CodeResults; scope: string }
  dovo: (
    name: string,
    input: Record<string, unknown>,
    signal: AbortSignal,
  ) => Promise<CallToolResult>
  remote: (
    command: {
      source: 'harness' | 'mcp'
      name: string
      server?: string
      arguments?: Record<string, unknown>
    },
    signal: AbortSignal,
  ) => Promise<unknown>
}): Promise<CallToolResult> {
  const tools = options.tools.filter((tool) => tool.name !== 'code')
  const terminalRun = tools.find((tool) => tool.name === 'terminal_run')
  const bash = terminalRun && {
    ...terminalRun,
    name: 'bash',
    description:
      'Run a command in a Studio terminal using the platform shell. Returns exit status and a bounded tail by default.',
    inputSchema: { ...terminalRun.inputSchema, additionalProperties: false },
  }
  const validator = new AjvJsonSchemaValidator()
  const retention = options.results
  const execution = await runToolCode({
    code: options.code,
    signal: options.signal,
    retainResult:
      retention && ((value) => retention.store.retain(retention.scope, value, Date.now(), 0)),
    call: async (raw, signal) => {
      const call = callSchema.parse(raw)
      if (call.source === 'catalog') {
        if (call.name !== 'search') throw new Error('Unknown catalog operation')
        const rawSearchArgs =
          typeof call.arguments === 'string'
            ? { query: call.arguments }
            : call.arguments === undefined
              ? {}
              : isPlainRecord(call.arguments)
                ? call.arguments
                : (() => {
                    throw new Error(
                      'tools.search expects an options object like { query: "...", source?: "dovo"|"harness"|"mcp", server?, limit? } or a query string.',
                    )
                  })()
        const args = searchSchema.parse(rawSearchArgs)
        const query = (args.query ?? args.q)?.trim() || undefined
        const detail = args.detail ?? 'auto'
        if (args.server && args.source !== 'mcp')
          throw new Error('Select source:"mcp" when choosing a server')

        if (args.source === 'mcp' && args.server) {
          const catalog = await options.remote(
            {
              source: 'mcp',
              name: '__catalog',
              server: args.server,
              arguments: { query },
            },
            signal,
          )
          // Catalogs can also exceed the transport limit. Keep their recovery details visible.
          const retained = z
            .object({ toolCompleted: z.literal(true), retained: z.boolean() })
            .passthrough()
            .safeParse(catalog)
          if (retained.success) return { ...retained.data, tools: [] }
          const parsedTools = codeCatalog.parse(catalog).tools
          const ranked = query
            ? searchCodeCatalog(parsedTools, query, args.limit ?? DEFAULT_QUERY_LIMIT).map(
                (m) => m.tool,
              )
            : args.limit
              ? parsedTools.slice(0, args.limit)
              : parsedTools
          if (
            detail === 'summary' ||
            (detail === 'auto' &&
              !query &&
              Buffer.byteLength(JSON.stringify(ranked)) > AUTO_SUMMARY_BYTE_THRESHOLD)
          ) {
            return {
              tools: ranked.map(summarizeCodeTool),
              totalMatches: parsedTools.length,
              truncatedSchemas: true,
              hint: 'Pass query:"<keywords>" or detail:"full" to inspect full JSON schemas.',
            }
          }
          return { tools: ranked }
        }

        const found: CodeCatalogTool[] = []
        if (!args.source || args.source === 'dovo')
          found.push(...tools.map((tool) => ({ ...tool, source: 'dovo', origin: 'studio' })))
        if (!args.source || args.source === 'harness') {
          const files = codeCatalog.parse(
            await options.remote({ source: 'harness', name: '__catalog' }, signal),
          )
          for (const [name, target] of codeFileAliases) {
            const tool = files.tools.find((tool) => tool.name === target)
            if (tool) found.push({ ...tool, name })
          }
          if (bash) found.push({ ...bash, source: 'harness', origin: 'studio-equivalent' })
          found.push(
            ...files.tools,
            ...tools
              .filter((tool) => tool.name.startsWith('terminal_'))
              .map((tool) => ({ ...tool, source: 'harness', origin: 'studio-equivalent' })),
          )
        }

        let servers: string[] | undefined
        if (!args.source || (args.source === 'mcp' && !args.server)) {
          servers = serverSchema.parse(
            await options.remote({ source: 'mcp', name: '__servers' }, signal),
          ).servers
          // When searching with a query across MCP servers without specifying `server`,
          // fan out in parallel so the agent discovers matching MCP tools in a single turn.
          if (query && servers.length) {
            const queryLower = query.toLowerCase()
            const prioritized = [...servers].sort((a, b) => {
              const aHit = queryLower.includes(a.toLowerCase()) ? 1 : 0
              const bHit = queryLower.includes(b.toLowerCase()) ? 1 : 0
              return bHit - aHit || a.localeCompare(b)
            })
            const toInspect = prioritized.slice(0, MAX_FANOUT_MCP_SERVERS)
            const remoteCatalogs = await Promise.all(
              toInspect.map(async (serverName) => {
                try {
                  const serverQuery = stripServerNameFromQuery(query, serverName)
                  const rawCatalog = await options.remote(
                    {
                      source: 'mcp',
                      name: '__catalog',
                      server: serverName,
                      arguments: serverQuery ? { query: serverQuery } : {},
                    },
                    signal,
                  )
                  const parsed = codeCatalog.safeParse(rawCatalog)
                  if (!parsed.success) return []
                  return parsed.data.tools.map((tool) => ({
                    ...tool,
                    source: 'mcp',
                    server: serverName,
                  }))
                } catch {
                  return []
                }
              }),
            )
            for (const batch of remoteCatalogs) found.push(...batch)
          }
        }

        const effectiveLimit = args.limit ?? (query ? DEFAULT_QUERY_LIMIT : undefined)
        const rankedMatches = searchCodeCatalog(found, query)
        const totalMatches = rankedMatches.length
        const selectedTools = (
          effectiveLimit ? rankedMatches.slice(0, effectiveLimit) : rankedMatches
        ).map((m) => m.tool)

        const shouldSummarize =
          detail === 'summary' ||
          (detail === 'auto' &&
            !query &&
            Buffer.byteLength(JSON.stringify(selectedTools)) > AUTO_SUMMARY_BYTE_THRESHOLD)

        return {
          tools: shouldSummarize ? selectedTools.map(summarizeCodeTool) : selectedTools,
          ...(shouldSummarize
            ? {
                totalMatches,
                truncatedSchemas: true,
                hint: 'Pass query:"<keywords>" to get full inputSchema for matching tools, or detail:"full".',
              }
            : query && totalMatches > selectedTools.length
              ? { totalMatches, truncated: true }
              : {}),
          ...(servers !== undefined ? { servers } : {}),
        }
      }

      if (call.name.startsWith('__')) throw new Error('Use tools.search for discovery')
      if (call.arguments !== undefined && !isPlainRecord(call.arguments)) {
        const example =
          call.source === 'harness' && call.name === 'bash'
            ? 'tools.bash({ command: "..." })'
            : `tools.${call.source}.${call.name}({ ... })`
        throw new Error(
          `Arguments for "${call.name}" must be an object (received ${Array.isArray(call.arguments) ? 'array' : typeof call.arguments}), e.g. ${example}.`,
        )
      }
      const callArgs = call.arguments
      const resultId = callArgs?.resultId
      if (
        call.source === 'harness' &&
        call.name === 'read_tool_result' &&
        typeof resultId === 'string' &&
        retention?.store.has(retention.scope, resultId)
      ) {
        await options.remote({ source: 'harness', name: '__check' }, signal)
        return retention.store.read(retention.scope, callArgs)
      }
      if (
        call.source === 'dovo' ||
        (call.source === 'harness' && (call.name === 'bash' || call.name.startsWith('terminal_')))
      ) {
        const isBash = call.source === 'harness' && call.name === 'bash'
        const tool = isBash ? bash : tools.find((tool) => tool.name === call.name)
        if (!tool) {
          const actionOwners = findActionOwnerTools(tools, call.name)
          if (actionOwners.length) {
            const first = actionOwners[0]!
            const callExample =
              first.actionField === 'command.action'
                ? `tools.dovo.${first.tool.name}({ command: { action: ${JSON.stringify(first.action)} } })`
                : `tools.dovo.${first.tool.name}({ action: ${JSON.stringify(first.action)} })`
            const schemaHint = formatToolSchemaHint(first.tool)
            throw new Error(
              `Tool "${call.name}" is disabled or unavailable as a top-level tool — it is an action on "${first.tool.name}". Call ${callExample}${schemaHint ? ` (${schemaHint})` : ''}. Search enabled tools with await tools.search({source:"dovo"|"harness"|"mcp"}) (similar: ${actionOwners.map((o) => o.tool.name).join(', ')}).`,
            )
          }
          const tokens = call.name
            .toLowerCase()
            .split(/[_-]+/)
            .filter((token) => token.length >= 2)
          const nameHits = tools.filter((candidate) => {
            const lower = candidate.name.toLowerCase()
            return tokens.some((token) => lower.includes(token))
          })
          const rankedRest =
            nameHits.length >= 6
              ? []
              : searchCodeCatalog(tools, call.name.replace(/[_-]+/g, ' '), 6)
                  .map((m) => m.tool)
                  .filter((candidate) => !nameHits.includes(candidate))
          const hints = [...nameHits, ...rankedRest].slice(0, 6).map((candidate) => candidate.name)
          throw new Error(
            `Tool "${call.name}" is disabled or unavailable in this run. Search enabled tools with await tools.search({source:"dovo"|"harness"|"mcp"})${hints.length ? ` (similar: ${hints.join(', ')})` : ''}.`,
          )
        }
        const args = isBash ? { check: true, ...callArgs } : (callArgs ?? {})
        const validation = validator.getValidator(ToolSchema.parse(tool).inputSchema)(args)
        if (!validation.valid) {
          const schemaHint = formatToolSchemaHint(tool)
          throw new Error(
            `Arguments do not match the ${tool.name} input schema${validation.errorMessage ? `: ${validation.errorMessage.slice(0, 320)}` : ''}${schemaHint ? `. ${schemaHint}` : ''}`,
          )
        }
        return checkCodeToolResult(
          await options.dovo(isBash ? 'terminal_run' : tool.name, args, signal),
        )
      }
      const name =
        call.source === 'harness' ? (codeFileAliases.get(call.name) ?? call.name) : call.name
      return checkCodeToolResult(
        await options.remote(
          { source: call.source, name, server: call.server, arguments: callArgs },
          signal,
        ),
      )
    },
  }).catch((error: unknown) => {
    if (error instanceof CodeExecutionError) return error
    throw error
  })
  const content: CallToolResult['content'] = []
  const selected = (value: unknown) => {
    if (!value || typeof value !== 'object' || !('content' in value)) return value
    const parsed = CallToolResultSchema.safeParse(value)
    if (!parsed.success) return value
    content.push(...parsed.data.content.filter((item) => item.type !== 'text'))
    // Keep binary payloads in MCP blocks instead of duplicating them as base64 text.
    return {
      ...parsed.data,
      content: parsed.data.content.map((item) =>
        item.type === 'text' ? item : { type: item.type },
      ),
    }
  }
  const failed = execution instanceof CodeExecutionError
  const summary = {
    result: failed ? undefined : selected(execution.result),
    output: execution.output.map((values) =>
      Array.isArray(values) ? values.map(selected) : selected(values),
    ),
    calls: execution.calls,
    ...(failed && { callOutcomes: execution.callOutcomes }),
  }
  const inline = retention
    ? retention.store.retain(retention.scope, summary, Date.now(), codeResponseTextLimit, !failed)
    : summary
  content.unshift({ type: 'text', text: JSON.stringify(inline) })
  if (!failed) return { content }
  content.unshift({ type: 'text', text: execution.message })
  return { isError: true, content }
}
