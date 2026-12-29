import { setTimeout as delay } from 'node:timers/promises'
import { Agent, JsonlLocalAgentStore } from '@cursor/sdk'
import type {
  AgentOptions,
  SDKAgent,
  Run,
  ModelListItem,
  ModelSelection,
  ToolApprovalDecision,
  ToolApprovalHandler,
  ToolApprovalRequest,
} from '@cursor/sdk'
import { isAbsolute, relative, resolve } from 'node:path'
import { z } from 'zod'

const parameter = z.object({ id: z.string().min(1), value: z.string() })
const selection = z.object({ id: z.string().min(1), params: z.array(parameter).optional() })
const strings = z.record(z.string(), z.string())
const mcp = z.union([
  z.object({
    type: z.literal('stdio'),
    command: z.string(),
    args: z.array(z.string()),
    env: strings,
  }),
  z.object({ type: z.enum(['http', 'sse']), url: z.string(), headers: strings }),
])
export const cursorInputSchema = z.object({
  cwd: z.string().min(1),
  sessionId: z.string().optional(),
  compact: z.boolean().optional(),
  model: z.string(),
  reasoning: z.string(),
  permission: z.enum(['read-only', 'ask', 'workspace-write', 'auto', 'full-access']),
  tools: z.literal('none').optional(),
  prompt: z.string(),
  images: z.array(z.object({ data: z.string(), mimeType: z.string() })),
  mcpServers: z.record(z.string(), mcp),
  storeDirectory: z.string().optional(),
})
export type CursorInput = z.infer<typeof cursorInputSchema>
export const cursorEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }),
  z.object({ type: z.literal('boundary') }),
  z.object({ type: z.literal('session'), id: z.string().min(1) }),
  z.object({ type: z.literal('run'), id: z.string().min(1), sessionId: z.string().min(1) }),
  z.object({ type: z.literal('accepted'), steer: z.boolean() }),
  z.object({ type: z.literal('event'), name: z.string(), payload: z.unknown() }),
])
export type CursorEvent = z.infer<typeof cursorEventSchema>

export function cursorSelection(model: string, reasoning: string): ModelSelection {
  if (!model.trim()) throw new Error('Choose a Cursor model before starting a thread')
  const chosen = model.startsWith('{') ? selection.parse(JSON.parse(model)) : { id: model }
  const params = [...(chosen.params ?? [])]
  if (reasoning) {
    const effort = parameter.parse(JSON.parse(reasoning))
    const index = params.findIndex((value) => value.id === effort.id)
    if (index >= 0) params.splice(index, 1)
    params.push(effort)
  }
  return { id: chosen.id, ...(params.length ? { params } : {}) }
}

export function cursorModels(rows: ModelListItem[]) {
  const models = rows.flatMap((row) => {
    const effort = row.parameters?.find((value) =>
      /^(reasoning_effort|reasoning|effort)$/.test(value.id),
    )
    const reasoning = effort
      ? effort.values.map((value) => ({
          id: JSON.stringify({ id: effort.id, value: value.value }),
          name: value.displayName || value.value,
        }))
      : []
    const base = { description: row.description, reasoning }
    if (row.variants?.length)
      return row.variants.map((variant) => ({
        ...base,
        id: JSON.stringify({ id: row.id, params: variant.params }),
        name: `${row.displayName} · ${variant.displayName}`,
        description: variant.description || row.description,
        isDefault: variant.isDefault,
        defaultReasoning:
          effort && variant.params.find((value) => value.id === effort.id)
            ? JSON.stringify(variant.params.find((value) => value.id === effort.id))
            : undefined,
      }))
    return [{ ...base, id: row.id, name: row.displayName }]
  })
  return {
    models,
    reasoning: [
      ...new Map(
        models.flatMap((model) => model.reasoning).map((value) => [value.id, value]),
      ).values(),
    ],
  }
}

export const cursorApprovalDecisionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('approved') }),
  z.object({
    kind: z.literal('rejected'),
    reason: z.string(),
    interrupt: z.boolean().optional(),
  }),
])

function isInsideWorkspace(cwd: string, targetPath: string) {
  const root = resolve(cwd)
  const resolved = resolve(root, targetPath)
  const rel = relative(root, resolved)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

export function cursorOptions(input: CursorInput, approve?: ToolApprovalHandler): AgentOptions {
  const restricted = input.tools === 'none' || input.permission === 'read-only'
  const needsApproval =
    !restricted &&
    (input.permission === 'ask' ||
      input.permission === 'workspace-write' ||
      input.permission === 'auto')
  const onToolApproval: ToolApprovalHandler | undefined =
    needsApproval && approve
      ? async (request, context) => {
          if (
            input.permission === 'workspace-write' &&
            (request.kind === 'write' || request.kind === 'delete') &&
            isInsideWorkspace(input.cwd, request.path)
          ) {
            return { kind: 'approved' }
          }
          return approve(request, context)
        }
      : undefined
  return {
    model: cursorSelection(input.model, input.reasoning),
    ...(restricted ? { tools: input.tools === 'none' ? [] : ['read', 'grep', 'glob', 'ls'] } : {}),
    // SDK questions have no public response API. Thread MCP questions remain available.
    disallowedTools: restricted ? ['mcp', 'task', 'askQuestion'] : ['askQuestion'],
    mcpServers: restricted ? {} : input.mcpServers,
    local: {
      cwd: input.cwd,
      autoReview: !restricted && input.permission === 'auto',
      ...(onToolApproval ? { onToolApproval } : {}),
      settingSources: restricted ? [] : ['all'],
      enableAgentRetries: false,
      // Child sessions inherit exclusions, including the unsupported SDK question tool.
      subagentInherit: {},
      ...(input.storeDirectory ? { store: new JsonlLocalAgentStore(input.storeDirectory) } : {}),
    },
  }
}

export type CursorToolApprovalRequest = ToolApprovalRequest
export type CursorToolApprovalDecision = ToolApprovalDecision

type CursorAgent = Pick<SDKAgent, 'agentId' | 'send' | 'summarize' | typeof Symbol.asyncDispose>
export function cursorFailure(error: unknown) {
  const record = error && typeof error === 'object' ? (error as Record<string, unknown>) : {}
  const text = error instanceof Error ? error.message : String(record.message ?? error)
  const nested =
    typeof record.error === 'object' && record.error !== null
      ? (record.error as Record<string, unknown>)
      : {}
  const code = String(nested.code ?? nested.type ?? record.code ?? record.type ?? '')
  if (
    /(?:insufficient_quota|quota_exceeded|usage_limit|plan_limit|quota exhausted|usage limit|plan limit)/i.test(
      code + ' ' + text,
    )
  )
    return new Error('Cursor usage limit reached. ' + text)
  if (record.status === 429 || record.statusCode === 429 || /\b429\b|too many requests/i.test(text))
    return new Error('Cursor is temporarily busy. Retry shortly.')
  return error
}
type CursorFactory = {
  create(options: AgentOptions): Promise<CursorAgent>
  resume(id: string, options: AgentOptions): Promise<CursorAgent>
}

/** One isolated worker owns one SDK run. No process-global credential changes in the runtime. */
export function cursorSession(
  emit: (event: CursorEvent) => void,
  factory: CursorFactory = Agent,
  approve?: ToolApprovalHandler,
) {
  const controller = new AbortController()
  let active: Run | undefined,
    cancelled = false,
    steering = false
  return {
    async cancel() {
      cancelled = true
      controller.abort(new Error('Cursor run cancelled'))
      await active?.cancel()
    },
    async steer(text: string) {
      if (!active?.steer || cancelled || steering)
        throw new Error('Cursor cannot accept this steering input')
      steering = true
      // Only complete_delivered transfers ownership; the outbox retries a follow-up otherwise.
      if ((await active.steer(text)) !== 'complete_delivered')
        throw new Error('Cursor did not accept steering; send this as a follow-up')
    },
    async run(input: CursorInput) {
      if (input.sessionId?.startsWith('bc-'))
        throw new Error('Cursor cloud sessions cannot run on a local Dovo runtime')
      if (input.compact && !input.sessionId)
        throw new Error('Cursor compaction requires an existing local session')
      const { signal } = controller
      const options = { ...cursorOptions(input, approve), signal }
      const start = async () => {
        for (let attempt = 0; ; attempt++) {
          signal.throwIfAborted()
          try {
            const agent = await (input.sessionId
              ? factory.resume(input.sessionId, options)
              : factory.create(options))
            if (signal.aborted) {
              await agent[Symbol.asyncDispose]()
              signal.throwIfAborted()
            }
            return agent
          } catch (error) {
            const failure = cursorFailure(error)
            if (
              attempt >= 2 ||
              !(failure instanceof Error) ||
              !failure.message.startsWith('Cursor is temporarily busy')
            )
              throw failure
            await delay(250 * 2 ** attempt, undefined, { signal })
          }
        }
      }
      const agent = await Promise.race([
        start(),
        new Promise<never>((_, reject) => {
          signal.throwIfAborted()
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        }),
      ])
      let succeeded = false
      let boundary = false,
        emitted = false,
        usageIndex = 0,
        thinkingIndex = 0
      try {
        if (cancelled) throw new Error('Cursor run cancelled')
        emit({ type: 'session', id: agent.agentId })
        let summary: { fallback?: boolean } | undefined
        active = input.compact
          ? await agent.summarize()
          : await agent.send(
              { text: input.prompt, images: input.images },
              {
                signal,
                model: options.model,
                mcpServers: options.mcpServers,
                onStep: ({ step }) => {
                  if (step.type === 'assistantMessage') boundary = true
                },
                onDelta: ({ update }) => {
                  if (update.type === 'text-delta' && update.text) {
                    if (boundary && emitted) emit({ type: 'boundary' })
                    boundary = false
                    emitted = true
                    emit({ type: 'text', text: update.text })
                  } else if (update.type === 'thinking-delta')
                    emit({
                      type: 'event',
                      name: 'cursor/thinking',
                      payload: { id: thinkingIndex, text: update.text },
                    })
                  else if (update.type === 'thinking-completed') {
                    emit({
                      type: 'event',
                      name: 'cursor/thinking-completed',
                      payload: { id: thinkingIndex++ },
                    })
                  } else if (update.type === 'summary-completed')
                    emit({ type: 'event', name: 'cursor/summary-completed', payload: {} })
                },
              },
            )
        if (cancelled) {
          await active.cancel()
          throw new Error('Cursor run cancelled')
        }
        if (!input.compact) emit({ type: 'run', id: active.id, sessionId: agent.agentId })
        emit({ type: 'accepted', steer: !input.compact && typeof active.steer === 'function' })
        const stream = async () => {
          for await (const message of active!.stream()) {
            if (message.type === 'summary' && input.compact) {
              if (message.status === 'error')
                throw new Error('Cursor compaction failed; conversation unchanged')
              if (message.status === 'completed') summary = { fallback: message.fallback }
            }
            if (message.type === 'tool_call' || message.type === 'usage')
              emit({
                type: 'event',
                name: `cursor/${message.type}`,
                payload: {
                  ...message,
                  ...(message.type === 'usage'
                    ? { usageId: `${message.run_id}:${usageIndex++}` }
                    : {}),
                },
              })
          }
        }
        const [result] = await Promise.all([active.wait(), stream()])
        if (result.status !== 'finished')
          throw cursorFailure(result.error ?? new Error('Cursor run ' + result.status))
        if (input.compact) {
          if (!summary) throw new Error('Cursor did not report a completed compaction')
          emit({ type: 'event', name: 'dovo/compaction/completed', payload: summary })
          emit({
            type: 'text',
            text: summary.fallback
              ? 'Context compacted using a trimmed transcript because Cursor could not generate a summary.'
              : result.result || 'Context compacted.',
          })
        } else if (!emitted && result.result) emit({ type: 'text', text: result.result })
        succeeded = true
      } catch (error) {
        throw cursorFailure(error)
      } finally {
        try {
          if (!succeeded) await active?.cancel()
        } finally {
          active = undefined
          await agent[Symbol.asyncDispose]()
        }
      }
    },
  }
}
