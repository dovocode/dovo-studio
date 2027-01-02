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
  projectToolActionSchema,
  searchActionEntries,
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
    'Run top-level async JS with return (do not wrap in an uncalled main()). ALWAYS search before claiming a tool is missing/disabled: return await tools.search({query:"...",action?:"...",source?:"dovo"|"harness"|"mcp",server?,limit?,offset?,detail?:"auto"|"summary"|"actions"|"full"}) (returns an object; return directly). Call tools.dovo.NAME(args), tools.harness.NAME(args), or tools.mcp[SERVER][NAME](args). Built-ins: tools.read, tools.edit, tools.bash, tools.grep, tools.ls. No host globals/imports/network. Use data(result) for text/data; return full results for images/audio. Calls keep access/approval rules.',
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
    action: z.string().min(1).max(120).optional(),
    limit: z.number().int().min(1).max(100).optional(),
    offset: z.number().int().min(0).max(500).optional(),
    detail: z.enum(['auto', 'summary', 'full', 'actions']).optional(),
  })
  .strict()
const serverSchema = z.object({ servers: z.array(z.string()) })

const AUTO_RESPONSE_BYTE_BUDGET = 8 * 1024
const AUTO_MAX_FULL_SCHEMAS = 3
const DEFAULT_BROWSE_LIMIT = 10
const DEFAULT_QUERY_LIMIT = 12
const MAX_FANOUT_MCP_SERVERS = 8

function isExactToolNameQuery(toolName: string, query: string | undefined): boolean {
  if (!query) return false
  const normalizedQuery = query.trim().toLowerCase()
  const normalizedName = toolName.trim().toLowerCase()
  return normalizedQuery === normalizedName
}

function buildSearchEnvelope(input: {
  tools: Array<CodeCatalogTool | Record<string, unknown>>
  totalMatches: number
  offset: number
  truncatedSchemas: boolean
  oversizedTools: string[]
  query?: string
  action?: string
  servers?: string[]
  unavailableServers?: string[]
  uninspectedServers?: string[]
}): Record<string, unknown> {
  const nextOffset =
    input.offset + input.tools.length < input.totalMatches
      ? input.offset + input.tools.length
      : undefined
  const oversizedHint = input.oversizedTools.length
    ? `Oversized schemas summarized (${input.oversizedTools.slice(0, 3).join(', ')}): pass action:"<action>" for a compact single-action schema, or detail:"full".`
    : undefined
  const hint =
    oversizedHint ??
    (input.truncatedSchemas
      ? input.query
        ? 'Narrow query, pass action:"<action>" for a single-action schema, or pass detail:"full".'
        : 'Pass query:"<keywords>" for matching schemas, offset for next page, or detail:"full".'
      : nextOffset !== undefined
        ? 'More results available; pass offset to inspect the next page.'
        : undefined)
  return {
    tools: input.tools,
    ...(input.truncatedSchemas || nextOffset !== undefined || input.offset > 0
      ? { totalMatches: input.totalMatches }
      : {}),
    ...(input.offset > 0 ? { offset: input.offset } : {}),
    ...(nextOffset !== undefined ? { nextOffset, truncated: true } : {}),
    ...(input.truncatedSchemas ? { truncatedSchemas: true } : {}),
    ...(hint ? { hint } : {}),
    ...(input.servers !== undefined ? { servers: input.servers } : {}),
    ...(input.unavailableServers?.length ? { unavailableServers: input.unavailableServers } : {}),
    ...(input.uninspectedServers?.length ? { uninspectedServers: input.uninspectedServers } : {}),
  }
}

/** Pack ranked catalog tools so `tools.search` enforces a strict 8 KiB serialized response budget
 * in `'auto'` mode (including summaries, metadata, hints, and server names) while preserving
 * exact-match and action-projected schemas and explicit `detail:"full"` discovery. */
function packCatalogResponse(options: {
  tools: readonly CodeCatalogTool[]
  totalMatches: number
  offset: number
  detail: 'auto' | 'summary' | 'full'
  query?: string
  action?: string
  servers?: string[]
  unavailableServers?: string[]
  uninspectedServers?: string[]
}): Record<string, unknown> {
  const { tools, totalMatches, offset, detail, query, action } = options
  const projectedTools = action
    ? tools.map((tool) => projectToolActionSchema(tool, action) ?? tool)
    : [...tools]

  if (detail === 'full') {
    return buildSearchEnvelope({
      tools: projectedTools,
      totalMatches,
      offset,
      truncatedSchemas: false,
      oversizedTools: [],
      query,
      action,
      servers: options.servers,
      unavailableServers: options.unavailableServers,
      uninspectedServers: options.uninspectedServers,
    })
  }

  const summaries = projectedTools.map(summarizeCodeTool)
  const makeEnvelope = (
    entries: Array<CodeCatalogTool | Record<string, unknown>>,
    truncatedSchemas: boolean,
    oversizedTools: string[],
  ) =>
    buildSearchEnvelope({
      tools: entries,
      totalMatches,
      offset,
      truncatedSchemas,
      oversizedTools,
      query,
      action,
      servers: options.servers,
      unavailableServers: options.unavailableServers,
      uninspectedServers: options.uninspectedServers,
    })

  if (detail === 'summary' || !query) {
    const kept: Array<CodeCatalogTool | Record<string, unknown>> = []
    for (const summary of summaries) {
      const candidate = makeEnvelope([...kept, summary], true, [])
      if (
        kept.length > 0 &&
        Buffer.byteLength(JSON.stringify(candidate), 'utf8') > AUTO_RESPONSE_BYTE_BUDGET
      ) {
        break
      }
      kept.push(summary)
    }
    return makeEnvelope(kept, kept.length > 0, [])
  }

  // Queried `auto` mode: keep full (or action-projected) schemas for top matches that strictly
  // fit within the 8 KiB serialized response budget; summarize oversized or trailing matches,
  // and trim trailing summaries if the serialized envelope itself would exceed 8 KiB.
  const packed: Array<CodeCatalogTool | Record<string, unknown>> = []
  const oversizedTools: string[] = []
  let fullCount = 0
  let truncatedSchemas = false
  for (let i = 0; i < projectedTools.length; i++) {
    const tool = projectedTools[i]!
    const summary = summaries[i]!
    const exactMatch = isExactToolNameQuery(tool.name, query)
    const allowFull =
      fullCount < AUTO_MAX_FULL_SCHEMAS && (Boolean(action) || exactMatch || !truncatedSchemas)
    if (allowFull) {
      const remainingSummaries = summaries.slice(i + 1)
      const fullCandidate = makeEnvelope(
        [...packed, tool, ...remainingSummaries],
        truncatedSchemas || remainingSummaries.length > 0,
        oversizedTools,
      )
      if (Buffer.byteLength(JSON.stringify(fullCandidate), 'utf8') <= AUTO_RESPONSE_BYTE_BUDGET) {
        packed.push(tool)
        fullCount++
        continue
      }
      // Also allow keeping full schema if it fits by itself with already-packed entries (trims tail via pagination).
      const soloFullCandidate = makeEnvelope([...packed, tool], true, oversizedTools)
      if (
        packed.length === 0 &&
        Buffer.byteLength(JSON.stringify(soloFullCandidate), 'utf8') <= AUTO_RESPONSE_BYTE_BUDGET
      ) {
        packed.push(tool)
        fullCount++
        continue
      }
      if (
        Buffer.byteLength(JSON.stringify(tool), 'utf8') > AUTO_RESPONSE_BYTE_BUDGET - 1024 &&
        extractToolActions(tool).length > 0
      ) {
        oversizedTools.push(tool.name)
      }
    }
    const summaryWithNote = oversizedTools.includes(tool.name)
      ? { ...summary, schemaOversized: true }
      : summary
    const summaryCandidate = makeEnvelope([...packed, summaryWithNote], true, oversizedTools)
    if (
      packed.length > 0 &&
      Buffer.byteLength(JSON.stringify(summaryCandidate), 'utf8') > AUTO_RESPONSE_BYTE_BUDGET
    ) {
      truncatedSchemas = true
      break
    }
    packed.push(summaryWithNote)
    truncatedSchemas = true
  }
  return makeEnvelope(packed, truncatedSchemas, oversizedTools)
}

function extractToolActions(tool: CodeCatalogTool): string[] {
  const summary = summarizeCodeTool(tool)
  const actions = summary.actions ?? summary.commandActions
  return Array.isArray(actions) ? actions.filter((v): v is string => typeof v === 'string') : []
}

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
  coordinatorOnly?: boolean
  code: string
  signal: AbortSignal
  tools: CodeTool[]
  searchTools?: CodeTool[]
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
  const searchableTools = (options.searchTools ?? options.tools).filter(
    (tool) => tool.name !== 'code',
  )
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
      if (
        options.coordinatorOnly &&
        (call.source === 'mcp' ||
          /^(bash|shell|execute|write|write_file|edit|multi_edit|multiEdit|apply_patch|terminal_.*)$/.test(
            call.name,
          ))
      )
        throw new Error('Coordinator mode does not allow shell commands or file writes')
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
        const action = args.action?.trim() || undefined
        const offset = args.offset ?? 0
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
          if (detail === 'actions') {
            return {
              actions: searchActionEntries(parsedTools, query, args.limit ?? 20),
            }
          }
          const rankedAll = query
            ? searchCodeCatalog(parsedTools, query).map((m) => m.tool)
            : parsedTools
          const effectiveLimit =
            args.limit ??
            (detail === 'full' ? undefined : query ? DEFAULT_QUERY_LIMIT : DEFAULT_BROWSE_LIMIT)
          const selected =
            effectiveLimit !== undefined
              ? rankedAll.slice(offset, offset + effectiveLimit)
              : rankedAll.slice(offset)
          return packCatalogResponse({
            tools: selected,
            totalMatches: rankedAll.length,
            offset,
            detail,
            query,
            action,
          })
        }

        const found: CodeCatalogTool[] = []
        if (!args.source || args.source === 'dovo')
          found.push(
            ...searchableTools.map((tool) => ({ ...tool, source: 'dovo', origin: 'studio' })),
          )
        if (!args.source || args.source === 'harness') {
          const files = codeCatalog.parse(
            await options.remote({ source: 'harness', name: '__catalog' }, signal),
          )
          for (const [name, target] of codeFileAliases) {
            const tool = files.tools.find((tool) => tool.name === target)
            if (tool) found.push({ ...tool, name })
          }
          if (bash) found.push({ ...bash, source: 'harness', origin: 'studio-equivalent' })
          const editTool = files.tools.find((tool) => tool.name === 'edit')
          if (editTool) found.push(editTool)
          found.push(
            ...files.tools.filter((tool) => tool.name !== 'edit'),
            ...tools
              .filter((tool) => tool.name.startsWith('terminal_'))
              .map((tool) => ({ ...tool, source: 'harness', origin: 'studio-equivalent' })),
          )
        }

        let servers: string[] | undefined
        const unavailableServers: string[] = []
        let uninspectedServers: string[] | undefined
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
            const remainder = prioritized.slice(MAX_FANOUT_MCP_SERVERS)
            if (remainder.length) uninspectedServers = remainder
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
                  if (!parsed.success) {
                    unavailableServers.push(serverName)
                    return []
                  }
                  return parsed.data.tools.map((tool) => ({
                    ...tool,
                    source: 'mcp',
                    server: serverName,
                  }))
                } catch {
                  unavailableServers.push(serverName)
                  return []
                }
              }),
            )
            for (const batch of remoteCatalogs) found.push(...batch)
          }
        }

        if (detail === 'actions') {
          return {
            actions: searchActionEntries(found, query, args.limit ?? 20),
            ...(servers !== undefined ? { servers } : {}),
            ...(unavailableServers.length ? { unavailableServers } : {}),
            ...(uninspectedServers?.length ? { uninspectedServers } : {}),
          }
        }
        const effectiveLimit =
          args.limit ??
          (detail === 'full' ? undefined : query ? DEFAULT_QUERY_LIMIT : DEFAULT_BROWSE_LIMIT)
        const rankedMatches = searchCodeCatalog(found, query)
        const totalMatches = rankedMatches.length
        const selectedTools = (
          effectiveLimit !== undefined
            ? rankedMatches.slice(offset, offset + effectiveLimit)
            : rankedMatches.slice(offset)
        ).map((m) => m.tool)

        return packCatalogResponse({
          tools: selectedTools,
          totalMatches,
          offset,
          detail,
          query,
          action,
          servers,
          unavailableServers,
          uninspectedServers,
        })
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
              `Tool "${call.name}" is disabled or unavailable as a top-level tool. It is an action on "${first.tool.name}". Call ${callExample}${schemaHint ? ` (${schemaHint})` : ''}. Search enabled tools with await tools.search({source:"dovo"|"harness"|"mcp"}) (similar: ${actionOwners.map((o) => o.tool.name).join(', ')}).`,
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
          const schemaHint = formatToolSchemaHint(tool, args)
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
  const emptyUncalledMain =
    !failed &&
    execution.result === undefined &&
    execution.output.length === 0 &&
    execution.calls === 0 &&
    /\b(?:async\s+)?function\s+main\s*\(/.test(options.code)
  const summary = {
    result: failed ? undefined : selected(execution.result),
    output: execution.output.map((values) =>
      Array.isArray(values) ? values.map(selected) : selected(values),
    ),
    calls: execution.calls,
    ...(emptyUncalledMain && {
      hint: 'Script defined main() without calling it. dovo_task code runs top-level async JS directly: use top-level await and return.',
    }),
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
