import { redact } from '../../../storage/activity.js'

const NAME = /^[\w.:@/ -]{1,128}$/
const MAX_ARGUMENTS = 12
const MAX_ARGUMENT_CHARACTERS = 80

type Reported = { readonly value: string } | 'conflicting' | undefined
/** What an agent has reported so far about the MCP call behind one tool call. */
export type AntigravityMcpRequest = {
  readonly server: Reported
  readonly tool: Reported
  readonly arguments?: Record<string, unknown>
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined

/** Two different names for one call mean the destination cannot be trusted. */
function report(previous: Reported, candidates: readonly unknown[]): Reported {
  let reported = previous
  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null) continue
    if (typeof candidate !== 'string' || !NAME.test(candidate)) return 'conflicting'
    if (reported === undefined) reported = { value: candidate }
    else if (reported === 'conflicting' || reported.value !== candidate) return 'conflicting'
  }
  return reported
}

/** Collects the server and tool in any order. Later updates never replace the first name. */
export function mergeAntigravityMcpRequest(
  previous: AntigravityMcpRequest | undefined,
  update: { readonly rawInput?: unknown; readonly _meta?: unknown },
): AntigravityMcpRequest {
  const input = record(update.rawInput)
  const mcp = record(record(update._meta)?.mcp)
  return {
    server: report(previous?.server, [input?.ServerName, mcp?.server, mcp?.serverName]),
    tool: report(previous?.tool, [input?.ToolName, mcp?.tool, mcp?.toolName]),
    arguments: record(input?.Arguments) ?? previous?.arguments,
  }
}

function argumentText(value: unknown) {
  if (typeof value === 'string')
    return value.length > MAX_ARGUMENT_CHARACTERS
      ? `text, ${value.length} characters`
      : value || '(empty)'
  if (Array.isArray(value)) return `${value.length} ${value.length === 1 ? 'item' : 'items'}`
  return value !== null && typeof value === 'object' ? 'object' : String(value)
}

/** Returns nothing until one server and one tool are both known. */
export function knownAntigravityMcpRequest(request: AntigravityMcpRequest) {
  const { server, tool } = request
  if (!server || !tool || server === 'conflicting' || tool === 'conflicting') return undefined
  const entries = Object.entries(record(redact(request.arguments)) ?? {})
  return {
    server: server.value,
    tool: tool.value,
    ...(entries.length
      ? {
          arguments: Object.fromEntries([
            ...entries.slice(0, MAX_ARGUMENTS).map(([name, value]) => [name, argumentText(value)]),
            ...(entries.length > MAX_ARGUMENTS
              ? [['more', `${entries.length - MAX_ARGUMENTS} not shown`]]
              : []),
          ]),
        }
      : {}),
  }
}
