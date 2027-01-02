import { createAcpV2Adapter } from './acp-v2.js'
import {
  decode as decodeProtocol,
  mutableStruct as protocolMutableStruct,
  redactAcpMcpHeaders,
  type AcpSessionForkRequest,
} from '@dovo/protocol'
import { Schema as AcpSchema } from 'effect'

/** #47 (Zed #68078 / Goose #13435): Fork an ACP session via `session/fork` when advertised, redacting headers for diagnostics. */
export async function forkAcpSession(input: {
  rpc: { request: (method: string, params: unknown) => Promise<unknown> }
  request: AcpSessionForkRequest
  mcpServers?: ReadonlyArray<{
    name: string
    headers?: ReadonlyArray<{ name: string; value: string }>
  }>
}): Promise<{
  sessionId: string
  redactedServers: Array<{ name: string; headers: Array<{ name: string; value: string }> }>
}> {
  const response = await input.rpc.request('session/fork', {
    sessionId: input.request.sourceSessionId,
    cwd: input.request.workingDirectory,
    ...(input.request.atTurnId ? { turnId: input.request.atTurnId } : {}),
  })
  const parsed = decodeProtocol(protocolMutableStruct({ sessionId: AcpSchema.String }), response)
  const redactedServers = (input.mcpServers ?? []).map((s) => ({
    name: s.name,
    headers: redactAcpMcpHeaders(s.headers ?? []),
  }))
  return { sessionId: parsed.sessionId, redactedServers }
}

/** ACP schema v1.38 / v2.0-beta.7 (#3112): Rewind an ACP session cleanly to a prior cursor. */
export async function rewindAcpSessionViaRpc(input: {
  rpc: { request: (method: string, params: unknown) => Promise<unknown> }
  sessionId: string
  cursorId: string
}): Promise<{ rewound: boolean; cursorId: string }> {
  await input.rpc.request('session/rewind', {
    sessionId: input.sessionId,
    cursorId: input.cursorId,
  })
  return { rewound: true, cursorId: input.cursorId }
}

/** ACP lifecycle (Mistral Vibe v3.2.1): Delete a stored ACP session when a thread is permanently removed. */
export async function deleteAcpSessionViaRpc(input: {
  rpc: { request: (method: string, params: unknown) => Promise<unknown> }
  sessionId: string
}): Promise<{ deleted: boolean }> {
  await input.rpc.request('session/delete', { sessionId: input.sessionId })
  return { deleted: true }
}

/** ACP lifecycle (Mistral Vibe v3.2.1): Log out of an ACP agent and clear its stored credentials. */
export async function logoutAcpViaRpc(input: {
  rpc: { request: (method: string, params: unknown) => Promise<unknown> }
}): Promise<{ loggedOut: boolean }> {
  await input.rpc.request('logout', {})
  return { loggedOut: true }
}

/** Copilot CLI v1.0.125 / ACP mid-turn steer: Send a follow-up prompt without cancelling the active turn. */
export async function sendAcpMidTurnFollowUpViaRpc(input: {
  rpc: { request: (method: string, params: unknown) => Promise<unknown> }
  sessionId: string
  text: string
}): Promise<{ accepted: boolean }> {
  await input.rpc.request('session/prompt', {
    sessionId: input.sessionId,
    prompt: [{ type: 'text', text: input.text }],
    followUp: true,
  })
  return { accepted: true }
}

/** Goose #14150: Preserve `CallToolResult._meta` for MCP App rendering over ACP. */
export function preserveAcpToolResultMeta<T extends Record<string, unknown>>(
  rawResult: unknown,
  normalized: T,
): T & { _meta?: Record<string, unknown> } {
  if (
    rawResult &&
    typeof rawResult === 'object' &&
    '_meta' in rawResult &&
    (rawResult as { _meta?: unknown })._meta &&
    typeof (rawResult as { _meta?: unknown })._meta === 'object' &&
    !Array.isArray((rawResult as { _meta?: unknown })._meta)
  ) {
    return {
      ...normalized,
      _meta: (rawResult as { _meta: Record<string, unknown> })._meta,
    }
  }
  return normalized
}
import { grokSteering } from './grok-steering.js'
import { acpV2Enabled } from './acp-v2-connection.js'
import type { AcpClient } from './acp-client.js'
import { checkedPolicyRun } from '../shared/permission-policy.js'
import { acpModelOption, acpReasoningOption, legacyAcpModels } from './acp-models.js'
import {
  acpV1ModeOption,
  acpV1OptionOffers,
  applyAcpV1Option,
  setAcpV1Mode,
  splitAcpModelAndReasoning,
} from './acp-v1-config.js'
import {
  acpPermissionDisposition,
  acpPermissionModeOption,
  acpPermissionProvider,
  kiroAutopilot,
  mergeAcpToolCall,
} from './acp-permissions.js'
import {
  decodeResult,
  decode,
  goalCommandText,
  isImageAttachment,
  mutableStruct,
  nativeAgentWorking,
  type Subagent,
} from '@dovo/protocol'
import { acpMcpHttp } from './acp-mcp.js'
import { acpMcpServers, mcpHeaders } from '../../configuration/mcp-settings.js'
import { AcpCompactUnsupportedError } from '../../tasks/compaction.js'
import { acpModels } from '../../catalogs/acp.js'
import { formQuestions } from '../shared/form-questions.js'
import { Schema } from 'effect'
import { gte, valid } from 'semver'
import {
  methods,
  type NewSessionResponse,
  type ResumeSessionResponse,
  type LoadSessionResponse,
  type PromptRequest,
  type PromptResponse,
  type SubagentUpdate,
  type McpServer,
  type SessionConfigOption,
  type ToolCallUpdate,
} from '@agentclientprotocol/sdk/unstable'
import {
  SessionForkUnsupportedError,
  type AgentAdapter,
  type AgentRun,
} from '../../execution/types.js'
import { probeResult } from '../shared/probe.js'
import { executableAvailable } from '../../../process.js'
import {
  acpControl,
  initializeAcp,
  legacyAcpLaunch,
  openAcpConnection,
  type AcpInitialization,
} from './acp-connection.js'
import { acpClientTools } from './acp-client-tools.js'
import { updateSubagents } from '../../execution/subagents.js'
import {
  IdleProviders,
  releaseIdleProvider,
  stripVolatilePrewarmEnv,
} from '../../execution/warm-processes.js'
import { watchAntigravityTurn } from './antigravity-outcome.js'
import { isCorruptedProviderHistory, NativeSessionBusyError } from '../../execution/handover.js'
import { readAntigravityTranscript } from './antigravity-transcript.js'
import { antigravityProfile } from './antigravity-profile.js'
import { antigravityPluginSkills } from './antigravity-skills.js'
import {
  knownAntigravityMcpRequest,
  mergeAntigravityMcpRequest,
  type AntigravityMcpRequest,
} from './antigravity-mcp-request.js'
import { providerFailureKind } from '../../execution/provider-failure.js'
import { ProviderEndedTurn } from '../../execution/turn-end.js'
import { AcpPrewarmer } from './acp-prewarm.js'
import type { ClientCapabilities } from '@agentclientprotocol/sdk/unstable'
import type { AcpLaunch } from '../../execution/types.js'
type AcpConnection = ReturnType<typeof openAcpConnection>
type AcpSession = NewSessionResponse | ResumeSessionResponse | LoadSessionResponse
type WarmAcp = {
  connection: AcpConnection
  client: AcpClient
  initialization: AcpInitialization
  session: AcpSession
  sessionId: string
  launchKey: string
  cwd: string
  compactAvailable: boolean
  goalAvailable: boolean
  commandsReceived: boolean
  lastCostUsd?: number
  processStartedAtMs: number
  native: {
    agents: Subagent[]
    children: Map<string, SubagentUpdate>
    tools: Awaited<ReturnType<typeof acpClientTools>>
    toolRun: AgentRun
    lifetime: AbortController
    owner: AgentRun
    prompting: boolean
    model: string
    reasoning?: string
    configOptions?: SessionConfigOption[]
  }
}
function antigravitySupportsSystemPromptAppend(meta: Record<string, unknown> | null | undefined) {
  const antigravity =
    meta && typeof meta.antigravity === 'object' && meta.antigravity !== null
      ? (meta.antigravity as Record<string, unknown>)
      : undefined
  const systemPrompt =
    antigravity && typeof antigravity.systemPrompt === 'object' && antigravity.systemPrompt !== null
      ? (antigravity.systemPrompt as Record<string, unknown>)
      : undefined
  return systemPrompt?.append === true
}

const ANTIGRAVITY_EXECUTOR_ERROR_PREFIX = '⚠ agent executor error:'

function couldBeAntigravityExecutorError(text: string): boolean {
  const normalized = text.trimStart().toLowerCase()
  if (!normalized) return true
  if (normalized.length < ANTIGRAVITY_EXECUTOR_ERROR_PREFIX.length) {
    return ANTIGRAVITY_EXECUTOR_ERROR_PREFIX.startsWith(normalized)
  }
  return normalized.startsWith(ANTIGRAVITY_EXECUTOR_ERROR_PREFIX)
}

function isAntigravityExecutorErrorBanner(text: string): boolean {
  return text.trimStart().toLowerCase().startsWith(ANTIGRAVITY_EXECUTOR_ERROR_PREFIX)
}

function antigravitySupportsPromptSteering(initialization: AcpInitialization) {
  const raw = initialization.agentInfo?.version
  if (!raw) return false
  const version = valid(raw.replace(/^(?:v|agy_acp_server_)/i, ''))
  return Boolean(version && gte(version, '1.5.0'))
}

function rawOutputExitCode(rawOutput: unknown): number | undefined {
  if (!rawOutput || typeof rawOutput !== 'object') return undefined
  const record = rawOutput as Record<string, unknown>
  if (typeof record.exitCode === 'number') return record.exitCode
  if (typeof record.exit_code === 'number') return record.exit_code
  if (record.exitStatus && typeof record.exitStatus === 'object') {
    const nested = (record.exitStatus as Record<string, unknown>).exitCode
    if (typeof nested === 'number') return nested
  }
  return undefined
}

const BACKGROUND_TASK_ID = /Tool is running as a background task with task id:\s*([^\s"'`\n]+)/i

function isDaemonToolInput(rawInput: unknown): boolean {
  return Boolean(
    rawInput &&
    typeof rawInput === 'object' &&
    (rawInput as Record<string, unknown>).IsDaemon === true,
  )
}

function isNonDaemonScheduleTool(title: string | undefined, rawInput: unknown): boolean {
  if (isDaemonToolInput(rawInput)) return false
  if (title && title.trim().toLowerCase() === 'schedule') return true
  if (rawInput && typeof rawInput === 'object') {
    const input = rawInput as Record<string, unknown>
    if (input.DurationSeconds !== undefined || input.CronExpression !== undefined) return true
  }
  return false
}

function extractToolText(rawOutput: unknown, content: unknown): string {
  const parts: string[] = []
  if (typeof rawOutput === 'string') parts.push(rawOutput)
  else if (rawOutput && typeof rawOutput === 'object') {
    const record = rawOutput as Record<string, unknown>
    for (const key of ['output', 'stdout', 'text', 'content', 'message']) {
      if (typeof record[key] === 'string') parts.push(record[key])
    }
  }
  if (Array.isArray(content)) {
    for (const item of content) {
      if (!item || typeof item !== 'object') continue
      const block = item as { content?: { type?: unknown; text?: unknown }; text?: unknown }
      if (typeof block.text === 'string') parts.push(block.text)
      else if (block.content?.type === 'text' && typeof block.content.text === 'string')
        parts.push(block.content.text)
    }
  }
  return parts.join('\n')
}

function acpSpareKey(launch: AcpLaunch, capabilities: ClientCapabilities) {
  const normalizedEnv = Object.entries(stripVolatilePrewarmEnv(launch.env) ?? {})
    .filter((entry): entry is [string, string] => entry[1] !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
  return JSON.stringify([launch.command, launch.args, normalizedEnv, capabilities])
}

export function createAcpAdapter(options?: {
  prewarm?: boolean | (() => boolean)
  antigravitySteerSettleMs?: number
  antigravityIdleSettleMs?: number
}): AgentAdapter {
  const isPrewarmEnabled = () =>
    typeof options?.prewarm === 'function' ? options.prewarm() : (options?.prewarm ?? false)
  const antigravitySteerSettleMs = options?.antigravitySteerSettleMs ?? 1500
  const antigravityIdleSettleMs = options?.antigravityIdleSettleMs ?? 5000
  const v2 = createAcpV2Adapter({ prewarm: isPrewarmEnabled })
  const spares = new AcpPrewarmer()
  const idle = new IdleProviders<WarmAcp>(
    (value) => close(value),
    (value) => value.native.agents.some(nativeAgentWorking),
  )
  const close = async (value: WarmAcp) => {
    value.native.lifetime.abort()
    try {
      await value.connection.close()
    } finally {
      try {
        await value.native.tools.close()
      } finally {
        value.native.owner.onSubagentEvent?.('dovo/session/closed', {}, value.sessionId)
      }
    }
  }
  return {
    releaseTask: async (taskId) => {
      await idle.release(taskId)
      await v2.releaseTask(taskId)
    },
    models: acpModels,
    async nativeSkills(agent, _cwd, signal, managed) {
      const launch = managed ?? {
        ...legacyAcpLaunch(agent.endpoint, agent.args),
        env: agent.env ?? {},
      }
      if (acpPermissionProvider(launch, agent) !== 'antigravity') return []
      const profile = antigravityProfile(launch)
      return profile ? antigravityPluginSkills(profile, signal) : []
    },
    async readNativeThread(agent, id, sessionId, _cwd, sandbox, managed) {
      if (sandbox) return
      const launch = managed ?? {
        ...legacyAcpLaunch(agent.endpoint, agent.args),
        env: agent.env ?? {},
      }
      if (acpPermissionProvider(launch, agent) === 'antigravity')
        return readAntigravityTranscript(launch, id, sessionId)
    },
    probe: async (agent, launch) => ({
      provider: 'acp',
      ...probeResult(
        !!(launch?.command || agent.endpoint) &&
          (await executableAvailable(launch?.command || agent.endpoint, launch?.env ?? agent.env)),
      ),
      detail:
        launch?.command || agent.endpoint
          ? 'ACP executable configured.'
          : 'Set an ACP executable and arguments.',
    }),
    async run(run) {
      run = checkedPolicyRun(run, 'acp')
      run.signal.throwIfAborted()
      if (!run.acpLaunch && !run.agent.endpoint)
        throw new Error('Configure an ACP executable and arguments first')
      const launch = {
        ...(run.acpLaunch ?? {
          ...legacyAcpLaunch(run.agent.endpoint, run.agent.args ?? []),
          env: run.agent.env ?? {},
        }),
        ...(run.sandbox ? { sandbox: run.sandbox } : {}),
      }
      const permissionProvider = acpPermissionProvider(launch, run.agent)
      if (
        permissionProvider === 'kiro' &&
        (run.agent.permission === 'auto' || run.agent.permission === 'workspace-write')
      )
        run = { ...run, agent: { ...run.agent, permission: 'ask' } }
      const { model, reasoning, ...agentSettings } = run.agent
      const antigravity = permissionProvider === 'antigravity' ? run.agent : undefined
      const launchKey = JSON.stringify(
        [
          launch,
          antigravity ? agentSettings : run.agent,
          run.tools,
          run.coordinatorOnly,
          run.linkedDirectories,
        ],
        (key, value: unknown) =>
          key === 'DOVO_TASK_RUN_ID' || key === 'X-Dovo-Run-Id' ? undefined : value,
      )
      const sameSelection = (value: WarmAcp) =>
        value.native.model === model && value.native.reasoning === reasoning
      const canReuse = (value: WarmAcp | undefined) => {
        if (
          !value ||
          value.launchKey !== launchKey ||
          value.sessionId !== run.sessionId ||
          value.cwd !== run.cwd ||
          value.connection.signal.aborted
        )
          return false
        if (sameSelection(value)) return true
        const option = antigravity && acpModelOption(value.native.configOptions)
        const resolved =
          option && model ? splitAcpModelAndReasoning(option, model, reasoning) : undefined
        return (
          !!option &&
          !!resolved?.model &&
          (resolved.model !== value.native.model || !!resolved.reasoning) &&
          acpV1OptionOffers(option, resolved.model) &&
          !value.native.agents.some(nativeAgentWorking)
        )
      }
      const held = run.taskId ? idle.get(run.taskId) : undefined
      const knownV1 = canReuse(held)
      if (acpV2Enabled(launch) && !knownV1) {
        if (held?.native.agents.some(nativeAgentWorking))
          throw new NativeSessionBusyError(
            'Stop native ACP agents before changing protocol versions',
          )
        if (run.taskId) await idle.release(run.taskId)
        if (await v2.run(run, launch)) return
      } else if (run.taskId) await v2.beforeV1(run.taskId)
      const previous = run.taskId ? idle.get(run.taskId) : undefined
      if (run.taskId) idle.delete(run.taskId)
      const reusable = !run.forkSession && canReuse(previous) ? previous : undefined
      if (previous && !reusable) {
        if (previous.native.agents.some(nativeAgentWorking)) {
          if (run.taskId) idle.set(run.taskId, previous)
          throw new NativeSessionBusyError(
            'Stop native ACP agents before changing their session configuration',
          )
        }
        await close(previous)
      }
      let cancelling = false
      let loading = false
      let sessionId: string | undefined = reusable?.sessionId
      let compactAvailable = reusable?.compactAvailable ?? false
      let goalAvailable = reusable?.goalAvailable ?? false
      let commandsReceived = reusable?.commandsReceived ?? false
      let commandsWaiter: (() => void) | undefined
      let lastCostUsd: number | undefined = reusable
        ? reusable.lastCostUsd
        : run.sessionId
          ? undefined
          : 0
      const completedCompactions = new Set<string>()
      let compactionCompletedThisTurn = false
      let updatedConfig: SessionConfigOption[] | undefined
      const processStartedAtMs = reusable?.processStartedAtMs ?? Date.now()
      let turnWatcher: ReturnType<typeof watchAntigravityTurn>
      let settlePrompt:
        | ((outcome: { result: PromptResponse; withoutReceipt: boolean }) => void)
        | undefined
      let failPrompt: ((error: unknown) => void) | undefined
      let failedBeforeReceipt = false
      let completedWithoutReceipt = false
      let sawUsage = false
      let sawReplyUsage = false
      let sawAssistantText = false
      let bufferingExecutorError = false
      let executorErrorBuffer = ''
      let diagnosticTail = ''
      let openInteractions = 0
      const openForegroundTools = new Set<string>()
      const daemonToolIds = new Set<string>()
      const backgroundTaskIds = new Set<string>()
      let hasActiveSchedule = false
      let promptSequence = 0
      let steeredCount = 0
      let settleTimer: ReturnType<typeof setTimeout> | undefined
      let settleScan: AbortController | undefined
      let settleRetries = 0
      const flushExecutorErrorBuffer = () => {
        bufferingExecutorError = false
        if (!executorErrorBuffer) return
        const buffered = executorErrorBuffer
        executorErrorBuffer = ''
        run.onPromptAccepted?.()
        sawAssistantText = true
        run.onText(buffered)
      }
      const settleExecutorErrorBufferBeforeActivity = (rearm: boolean) => {
        if (isAntigravityExecutorErrorBanner(executorErrorBuffer)) {
          run.onActivity(executorErrorBuffer.trim(), 'status')
          executorErrorBuffer = ''
          bufferingExecutorError = rearm
          return
        }
        flushExecutorErrorBuffer()
        if (rearm) bufferingExecutorError = true
      }
      const clearSettleTimer = () => {
        settleScan?.abort()
        settleScan = undefined
        if (!settleTimer) return
        clearTimeout(settleTimer)
        settleTimer = undefined
      }
      const readyToSettle = () =>
        prompting &&
        !cancelling &&
        settlePrompt !== undefined &&
        sawReplyUsage &&
        openInteractions === 0 &&
        openForegroundTools.size === 0 &&
        !hasActiveSchedule &&
        !nativeAgents.some(nativeAgentWorking)
      /** Stop, an approval or newer provider activity aborts the scan, so its result is dropped. */
      const settleFromRecords = async (watcher: NonNullable<typeof turnWatcher>) => {
        const scan = new AbortController()
        settleScan = scan
        const outcome = await watcher.inspect({ backgroundTaskIds, signal: scan.signal })
        if (scan.signal.aborted || !readyToSettle()) return
        settleScan = undefined
        if (outcome.kind === 'error') {
          failedBeforeReceipt = true
          const failure =
            isAntigravityExecutorErrorBanner(executorErrorBuffer) &&
            isCorruptedProviderHistory(executorErrorBuffer) &&
            !isCorruptedProviderHistory(outcome.error)
              ? new Error(executorErrorBuffer.trim(), { cause: outcome.error })
              : outcome.error
          failPrompt?.(failure)
          return
        }
        if (outcome.kind === 'completed') {
          settlePrompt?.({ result: { stopReason: 'end_turn' }, withoutReceipt: true })
          return
        }
        if ((steeredCount > 0 || outcome.kind === 'incomplete') && settleRetries < 3) {
          settleRetries += 1
          scheduleAntigravitySettle(Math.min(antigravitySteerSettleMs, 1000))
        }
      }
      const scheduleAntigravitySettle = (delayMs?: number) => {
        clearSettleTimer()
        if (!antigravity || !readyToSettle()) return
        if (
          !turnWatcher &&
          (steeredCount === 0 || !sawAssistantText) &&
          !(
            isAntigravityExecutorErrorBanner(executorErrorBuffer) &&
            isCorruptedProviderHistory(executorErrorBuffer)
          )
        )
          return
        const waitMs =
          delayMs ??
          (steeredCount > 0 && turnWatcher ? antigravitySteerSettleMs : antigravityIdleSettleMs)
        settleTimer = setTimeout(() => {
          settleTimer = undefined
          if (!readyToSettle()) return
          if (turnWatcher) {
            void settleFromRecords(turnWatcher)
            return
          }
          if (
            isAntigravityExecutorErrorBanner(executorErrorBuffer) &&
            isCorruptedProviderHistory(executorErrorBuffer)
          ) {
            failedBeforeReceipt = true
            failPrompt?.(new Error(executorErrorBuffer.trim()))
            return
          }
          if (steeredCount > 0 && sawAssistantText)
            settlePrompt?.({ result: { stopReason: 'end_turn' }, withoutReceipt: true })
        }, waitMs)
        settleTimer.unref()
      }
      const children = reusable?.native.children ?? new Map<string, SubagentUpdate>()
      const lifetime = reusable?.native.lifetime ?? new AbortController()
      const native = reusable?.native
      let nativeAgents = native?.agents ?? []
      let nativeState: WarmAcp['native'] | undefined = native
      const ownsChild = (id: string) =>
        (nativeState?.agents ?? nativeAgents).some(
          (agent) => agent.id === id && nativeAgentWorking(agent),
        )
      const requestRun = (id: string): AgentRun | undefined => {
        if (id === sessionId) return prompting ? run : undefined
        const interactions = run.nativeAgentInteractions
        if (!ownsChild(id) || !interactions) return
        return {
          ...run,
          approve: (title, detail, kind, options, signal) =>
            interactions.approve(
              title,
              detail,
              signal ? AbortSignal.any([lifetime.signal, signal]) : lifetime.signal,
              kind,
              options,
            ),
          ask: interactions.ask,
        }
      }
      const toolRun: AgentRun = native?.toolRun ?? { ...run, signal: lifetime.signal }
      Object.assign(toolRun, {
        ...run,
        signal: lifetime.signal,
        approve: (
          title: string,
          detail: string,
          kind?: 'web' | 'command',
          options?: { session?: boolean; always?: boolean },
        ) =>
          prompting
            ? run.approve(title, detail, kind, options)
            : (run.nativeAgentInteractions?.approve(
                title,
                detail,
                lifetime.signal,
                kind,
                options,
              ) ?? Promise.resolve('deny' as const)),
      })
      const tools =
        native?.tools ??
        (await acpClientTools(
          toolRun,
          () => sessionId,
          (id) => (id === sessionId && (nativeState?.prompting ?? prompting)) || ownsChild(id),
        ))
      let prompting = false
      const permissionTools = new Map<string, ToolCallUpdate>()
      const mcpRequests = new Map<string, AntigravityMcpRequest>()
      const toolKey = (session: string, tool: string) => JSON.stringify([session, tool])
      const handlers: AcpClient = {
        ...tools.client,
        createElicitation: async (params, withdrawn) => {
          const owner =
            'sessionId' in params && typeof params.sessionId === 'string'
              ? requestRun(params.sessionId)
              : prompting
                ? run
                : undefined
          if (lifetime.signal.aborted || !owner) return { action: 'cancel' }
          openInteractions += 1
          clearSettleTimer()
          try {
            if (prompting) run.onPromptAccepted?.()
            run.onEvent?.('elicitation/create', params)
            const form = decodeResult(
              mutableStruct({
                mode: Schema.optional(Schema.Literal('form')),
                message: Schema.String,
                requestedSchema: Schema.Unknown,
              }),
              params,
            )
            if (!form.success) {
              run.onActivity('This ACP input request is not a supported form', 'status')
              return {
                action: 'cancel',
              }
            }
            const content = await formQuestions(
              form.data.message,
              form.data.requestedSchema,
              owner,
              AbortSignal.any([lifetime.signal, owner.signal, ...(withdrawn ? [withdrawn] : [])]),
            )
            if (withdrawn?.aborted) return { action: 'cancel' }
            return content
              ? {
                  action: 'accept',
                  content,
                }
              : {
                  action: 'decline',
                }
          } finally {
            openInteractions -= 1
          }
        },
        requestPermission: async (params, withdrawn) => {
          const owner = requestRun(params.sessionId)
          if (cancelling || lifetime.signal.aborted || withdrawn?.aborted || !owner)
            return { outcome: { outcome: 'cancelled' } }
          openInteractions += 1
          clearSettleTimer()
          try {
            if (prompting) run.onPromptAccepted?.()
            run.onEvent?.('permission', params)
            const key = toolKey(params.sessionId, params.toolCall.toolCallId)
            const toolCall = mergeAcpToolCall(permissionTools.get(key), params.toolCall)
            const mcpRequest = antigravity
              ? knownAntigravityMcpRequest(
                  mergeAntigravityMcpRequest(mcpRequests.get(key), params.toolCall),
                )
              : undefined
            const disposition = await acpPermissionDisposition(
              owner,
              ['read', 'search', 'think'].includes(toolCall.kind ?? '')
                ? 'read'
                : toolCall.kind === 'edit'
                  ? 'edit'
                  : 'other',
              permissionProvider,
              toolCall,
            )
            const allow =
              disposition === 'allow' ||
              (disposition === 'ask' &&
                (await owner.approve(
                  mcpRequest
                    ? `Use ${mcpRequest.tool} on ${mcpRequest.server}`
                    : (toolCall.title ?? 'ACP tool request'),
                  JSON.stringify(mcpRequest ? { mcpRequest, ...toolCall } : toolCall, null, 2),
                  toolCall.kind === 'fetch' ? 'web' : undefined,
                  undefined,
                  withdrawn,
                )) !== 'deny')
            // A withdrawn request takes no decision, not even a rejection.
            if (cancelling || run.signal.aborted || withdrawn?.aborted)
              return { outcome: { outcome: 'cancelled' } }
            const option = allow
              ? params.options.find((option) => option.kind === 'allow_once')
              : (params.options.find((option) => option.kind === 'reject_once') ??
                params.options.find((option) => option.kind === 'reject_always'))
            return {
              outcome: option
                ? {
                    outcome: 'selected',
                    optionId: option.optionId,
                  }
                : {
                    outcome: 'cancelled',
                  },
            }
          } finally {
            openInteractions -= 1
          }
        },
        sessionUpdate: (params) => {
          const { update } = params
          if (
            (params.sessionId === sessionId || ownsChild(params.sessionId)) &&
            (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update')
          ) {
            const key = toolKey(params.sessionId, update.toolCallId)
            if (update.status === 'completed' || update.status === 'failed') {
              permissionTools.delete(key)
              mcpRequests.delete(key)
            } else {
              permissionTools.set(key, mergeAcpToolCall(permissionTools.get(key), update))
              if (antigravity)
                mcpRequests.set(key, mergeAntigravityMcpRequest(mcpRequests.get(key), update))
            }
          }
          // Cold load can replay child identities before session setup returns. Only
          // child announcements from the requested parent may establish ownership.
          const parentId = sessionId ?? (loading ? run.sessionId : undefined)
          const child =
            params.update.sessionUpdate === 'subagent_update' &&
            (params.sessionId === parentId || children.has(params.sessionId))
              ? params.update
              : undefined
          // Only an accepted prompt can start a worker, so a retry must not send it again.
          if (child && prompting && !loading && !children.has(child.sessionId))
            run.onPromptAccepted?.()
          if (child) children.set(child.sessionId, { ...children.get(child.sessionId), ...child })
          if (child || params.sessionId === sessionId || children.has(params.sessionId)) {
            nativeAgents = updateSubagents(
              nativeAgents,
              'acp',
              params,
              new Date().toISOString(),
              params.update.sessionUpdate,
              parentId,
            )
            if (nativeState) nativeState.agents = nativeAgents
            run.onSubagentEvent?.(params.update.sessionUpdate, params, parentId)
          }

          if (
            params.sessionId === (sessionId ?? run.sessionId) &&
            params.update.sessionUpdate === 'available_commands_update'
          ) {
            commandsReceived = true
            compactAvailable = params.update.availableCommands.some(
              (command) => command.name === 'compact',
            )
            goalAvailable = params.update.availableCommands.some(
              (command) => command.name === 'goal',
            )
            if (sessionId)
              run.onEvent?.('dovo/acp/capabilities', { sessionId, goals: goalAvailable })
            commandsWaiter?.()
          }
          if (
            params.sessionId === (sessionId ?? run.sessionId) &&
            update.sessionUpdate === 'usage_update' &&
            update.cost &&
            update.cost.currency.toUpperCase() === 'USD' &&
            Number.isFinite(update.cost.amount) &&
            update.cost.amount >= 0
          )
            lastCostUsd = update.cost.amount
          if (
            params.sessionId === (sessionId ?? run.sessionId) &&
            params.update.sessionUpdate === 'config_option_update'
          ) {
            updatedConfig = params.update.configOptions
            if (nativeState) nativeState.configOptions = updatedConfig
          }
          if (loading || !prompting) return
          if (params.sessionId !== sessionId) return
          if (update.sessionUpdate === 'compaction_update') {
            if (update.status === 'completed') {
              if (completedCompactions.has(update.compactionId)) return
              completedCompactions.add(update.compactionId)
              compactionCompletedThisTurn = true
              run.onEvent?.('compaction_update', params)
              run.onActivity('Context compacted', 'status')
              return
            }
            run.onEvent?.('compaction_update', params)
            if (update.status === 'in_progress') run.onActivity('Compacting context', 'status')
            else if (update.status === 'failed')
              run.onActivity(update.error || 'Context compaction failed', 'status')
            return
          }
          if (
            prompting &&
            bufferingExecutorError &&
            update.sessionUpdate === 'agent_message_chunk' &&
            update.content.type === 'text'
          ) {
            const candidate = executorErrorBuffer + update.content.text
            const newlineIndex = candidate.indexOf('\n')
            if (newlineIndex >= 0 && isAntigravityExecutorErrorBanner(candidate)) {
              const banner = candidate.slice(0, newlineIndex).trim()
              const remainder = candidate.slice(newlineIndex + 1)
              if (remainder.trim().length > 0) {
                run.onActivity(banner, 'status')
                executorErrorBuffer = ''
                bufferingExecutorError = false
                diagnosticTail = (diagnosticTail + update.content.text.slice(-512)).slice(-512)
                sawReplyUsage = false
                settleRetries = 0
                clearSettleTimer()
                run.onPromptAccepted?.()
                sawAssistantText = true
                run.onText(remainder)
                return
              }
            }
            if (candidate.length <= 4096 && couldBeAntigravityExecutorError(candidate)) {
              executorErrorBuffer = candidate
              diagnosticTail = (diagnosticTail + update.content.text.slice(-512)).slice(-512)
              sawReplyUsage = false
              settleRetries = 0
              clearSettleTimer()
              return
            }
            flushExecutorErrorBuffer()
          }
          if (
            prompting &&
            ['agent_thought_chunk', 'tool_call', 'tool_call_update'].includes(
              params.update.sessionUpdate,
            )
          ) {
            const isToolEvent =
              params.update.sessionUpdate === 'tool_call' ||
              params.update.sessionUpdate === 'tool_call_update'
            const rearmAfterThought =
              Boolean(antigravity) &&
              (isToolEvent ||
                bufferingExecutorError ||
                isAntigravityExecutorErrorBanner(executorErrorBuffer))
            settleExecutorErrorBufferBeforeActivity(rearmAfterThought)
          }
          if (
            prompting &&
            [
              'agent_message_chunk',
              'agent_thought_chunk',
              'tool_call',
              'tool_call_update',
            ].includes(params.update.sessionUpdate)
          )
            run.onPromptAccepted?.()
          if (params.update.sessionUpdate === 'tool_call') run.onTextBoundary?.()
          if (
            antigravity &&
            (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update')
          ) {
            if (isDaemonToolInput(update.rawInput)) {
              daemonToolIds.add(update.toolCallId)
              openForegroundTools.delete(update.toolCallId)
            }
            if (isNonDaemonScheduleTool(update.title ?? undefined, update.rawInput))
              hasActiveSchedule = true
            if (
              update.rawInput &&
              typeof update.rawInput === 'object' &&
              (update.rawInput as Record<string, unknown>).Action === 'kill' &&
              typeof (update.rawInput as Record<string, unknown>).TaskId === 'string'
            ) {
              backgroundTaskIds.delete(
                (update.rawInput as Record<string, unknown>).TaskId as string,
              )
            }
            if (!daemonToolIds.has(update.toolCallId)) {
              const outputText = extractToolText(update.rawOutput, update.content)
              const bgMatch = BACKGROUND_TASK_ID.exec(outputText)
              if (bgMatch?.[1]) backgroundTaskIds.add(bgMatch[1])
            }
            const status = String(update.status ?? '')
            if (
              status === 'completed' ||
              status === 'failed' ||
              status === 'cancelled' ||
              status === 'canceled'
            )
              openForegroundTools.delete(update.toolCallId)
            else if (!daemonToolIds.has(update.toolCallId))
              openForegroundTools.add(update.toolCallId)
          }
          // agy reports run_command as completed even when the shell exits non-zero.
          const exitCode =
            antigravity &&
            (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') &&
            update.status === 'completed'
              ? rawOutputExitCode(update.rawOutput)
              : undefined
          const emitted =
            exitCode !== undefined && exitCode !== 0
              ? { ...params, update: { ...update, status: 'failed' as const } }
              : params
          run.onEvent?.(params.update.sessionUpdate, emitted)
          if (update.sessionUpdate === 'usage_update') {
            sawUsage = true
            sawReplyUsage = true
            settleRetries = 0
            scheduleAntigravitySettle()
          } else if (
            [
              'agent_message_chunk',
              'agent_thought_chunk',
              'tool_call',
              'tool_call_update',
              'compaction_update',
              'subagent_update',
            ].includes(update.sessionUpdate)
          ) {
            sawReplyUsage = false
            settleRetries = 0
            clearSettleTimer()
            if (
              update.sessionUpdate === 'agent_message_chunk' &&
              update.content.type === 'text' &&
              update.content.text.length > 0
            )
              sawAssistantText = true
          }
          if (turnWatcher && failPrompt) {
            if (update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text')
              diagnosticTail = (diagnosticTail + update.content.text.slice(-512)).slice(-512)
            if (sawUsage && /\b(?:auth_not_found|UNAUTHENTICATED)\b/i.test(diagnosticTail)) {
              // Usage and output can arrive in either order. Only a current terminal error in
              // the provider log can end a prompt that never returned its ACP receipt.
              const failure = turnWatcher.error()
              if (failure && providerFailureKind(failure) === 'authentication') {
                failedBeforeReceipt = true
                failPrompt(failure)
              }
            }
          }
          if (update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text')
            run.onText(update.content.text)
          if (update.sessionUpdate === 'tool_call') run.onActivity(update.title, 'tool')
        },
      }
      nativeState = reusable?.native ?? {
        agents: nativeAgents,
        children,
        tools,
        toolRun,
        lifetime,
        owner: run,
        prompting: false,
        model,
        reasoning,
      }
      nativeState.owner = run
      const state = nativeState
      const initCapabilities: ClientCapabilities = {
        ...tools.capabilities,
        session: { configOptions: { boolean: {} }, compaction: {} },
        elicitation: { form: {} },
        subagents: {},
      }
      const spareKey = acpSpareKey(launch, initCapabilities)
      const prewarmed =
        !reusable &&
        isPrewarmEnabled() &&
        !run.sandbox &&
        !run.sessionId &&
        !run.ephemeral &&
        run.tools !== 'none'
          ? spares.claim(spareKey)
          : undefined
      if (
        isPrewarmEnabled() &&
        !run.sandbox &&
        !run.ephemeral &&
        run.tools !== 'none' &&
        !acpV2Enabled(launch)
      ) {
        spares.remember({
          key: spareKey,
          launch: { ...launch, env: stripVolatilePrewarmEnv(launch.env) ?? {} },
          capabilities: initCapabilities,
        })
        spares.prepare()
      }
      const client = reusable?.client ?? prewarmed?.client ?? handlers
      if (reusable || prewarmed) Object.assign(client, handlers)
      const connection =
        reusable?.connection ?? prewarmed?.connection ?? openAcpConnection(launch, client, run.cwd)
      run.onOwnedProcess?.(connection.child)
      tools.rebindProcesses()
      if (!reusable)
        void connection.exited
          .catch(async () => {
            lifetime.abort()
            await connection.close()
            await tools.close()
            if (sessionId) state.owner.onSubagentEvent?.('dovo/session/closed', {}, sessionId)
            for (const [taskId, value] of idle)
              if (value.connection === connection) idle.delete(taskId)
          })
          .catch((error) => console.error('Could not drain exited ACP process:', error))
      const { rpc, exited } = connection
      let succeeded = false
      let heldSession: (() => WarmAcp) | undefined
      let heldForWorkers = false
      let canCloseSession =
        (reusable?.initialization ?? prewarmed?.initialization)?.agentCapabilities
          ?.sessionCapabilities?.close ?? false
      let canDeleteSession =
        (reusable?.initialization ?? prewarmed?.initialization)?.agentCapabilities
          ?.sessionCapabilities?.delete ?? false
      let cleanupError: unknown
      const abort = () => {
        cancelling = true
        clearSettleTimer()
        if (sessionId) {
          setTimeout(() => {
            void connection.close()
          }, 1500).unref()
          void rpc.notify(methods.agent.session.cancel, { sessionId }).catch(() => {})
        } else void connection.close()
      }
      run.signal.addEventListener('abort', abort, {
        once: true,
      })
      try {
        if (!reusable && !prewarmed) run.onStartup?.('initializing')
        const initialization =
          reusable?.initialization ??
          prewarmed?.initialization ??
          (await initializeAcp(connection, initCapabilities))
        canCloseSession = !!initialization.agentCapabilities?.sessionCapabilities?.close
        canDeleteSession = !!initialization.agentCapabilities?.sessionCapabilities?.delete
        const canForkSession = !!(
          initialization.agentCapabilities?.sessionCapabilities as { fork?: unknown } | undefined
        )?.fork
        if (run.sessionId && run.forkSession && !canForkSession)
          throw new SessionForkUnsupportedError(
            'This ACP agent does not advertise session/fork support.',
          )
        if (
          run.sessionId &&
          !run.forkSession &&
          !reusable &&
          !initialization.agentCapabilities?.sessionCapabilities?.resume &&
          !initialization.agentCapabilities?.loadSession
        )
          throw new Error('This ACP agent cannot resume sessions. Start a new session explicitly.')
        const configuredServers =
          run.tools === 'none' ? [] : (run.agent.resources?.mcpServers ?? [])
        // Antigravity (`agy acp >= 1.5.1`) natively supports Streamable HTTP MCP even though
        // `mcpCapabilities` is omitted in its initialize payload. Other ACP harnesses require an
        // explicit `mcpCapabilities.http` advertisement; otherwise `dovo_task` falls back to stdio.
        const supportsInProcessHttpMcp =
          !!initialization.agentCapabilities?.mcpCapabilities?.http || !!antigravity
        const mcpServers: McpServer[] = reusable
          ? []
          : acpMcpServers(configuredServers, { allowInProcessHttp: supportsInProcessHttpMcp })
        if (!reusable && initialization.agentCapabilities?.mcpCapabilities?.acp) {
          for (const server of configuredServers.filter(
            (server) => server.enabled && server.transport === 'http' && server.acpTransport,
          )) {
            const headers = mcpHeaders(server)
            const registration = connection.mcp.registerServer(rpc, {
              name: server.name,
              handler: (context) => acpMcpHttp(server.url, headers, context),
            })
            const index = mcpServers.findIndex((entry) => entry.name === server.name)
            mcpServers[index] = registration.declaration
          }
        }
        if (
          mcpServers.some((server) => 'type' in server && server.type === 'http') &&
          !supportsInProcessHttpMcp
        )
          throw new Error('This ACP harness does not support HTTP MCP servers')
        const additionalDirectories =
          initialization.agentCapabilities?.sessionCapabilities?.additionalDirectories &&
          run.linkedDirectories?.length
            ? run.linkedDirectories.map((link) => link.path)
            : undefined
        const instructions = run.agent.instructions.trim()
        const supportsStandardSystemPrompt =
          !!initialization.agentCapabilities?.sessionCapabilities?.systemPrompt
        const supportsAntigravitySystemPrompt =
          !supportsStandardSystemPrompt &&
          !!antigravity &&
          antigravitySupportsSystemPromptAppend(initialization.agentCapabilities?._meta)
        const usesSystemPrompt =
          !!instructions && (supportsStandardSystemPrompt || supportsAntigravitySystemPrompt)
        const sessionOptions = {
          ...(additionalDirectories ? { additionalDirectories } : {}),
          ...(usesSystemPrompt && supportsStandardSystemPrompt
            ? {
                systemPrompt: {
                  mode: 'append' as const,
                  content: [{ type: 'text' as const, text: instructions }],
                },
              }
            : usesSystemPrompt && supportsAntigravitySystemPrompt
              ? {
                  _meta: {
                    antigravity: { systemPrompt: { append: instructions } },
                  },
                }
              : {}),
        }
        loading = !!run.sessionId && !reusable
        let session = reusable?.session
        if (!session) {
          run.onStartup?.(run.sessionId ? 'resuming-session' : 'opening-session')
          try {
            session = await acpControl(
              connection,
              run.sessionId && run.forkSession
                ? rpc.request('session/fork' as typeof methods.agent.session.resume, {
                    sessionId: run.sessionId,
                    cwd: run.cwd,
                    mcpServers,
                    ...sessionOptions,
                  })
                : run.sessionId
                  ? initialization.agentCapabilities?.sessionCapabilities?.resume
                    ? rpc.request(methods.agent.session.resume, {
                        sessionId: run.sessionId,
                        cwd: run.cwd,
                        mcpServers,
                        ...sessionOptions,
                      })
                    : rpc.request(methods.agent.session.load, {
                        sessionId: run.sessionId,
                        cwd: run.cwd,
                        mcpServers,
                        ...sessionOptions,
                      })
                  : rpc.request(methods.agent.session.new, {
                      cwd: run.cwd,
                      mcpServers,
                      ...sessionOptions,
                    }),
              'session setup',
            )
          } catch (error) {
            if (error instanceof Error && /auth[_ ]required/i.test(error.message))
              throw new Error(
                'This ACP agent needs authentication. Open its Agent settings to sign in.',
                { cause: error },
              )
            throw error
          }
        }
        if (!session) throw new Error('ACP session setup returned no session')
        loading = false
        const id =
          (run.forkSession ? undefined : run.sessionId) ??
          decode(
            mutableStruct({
              sessionId: Schema.String,
            }),
            session,
          ).sessionId
        if (!id) throw new Error('ACP agent did not return a session id')
        sessionId = id
        heldSession = () => ({
          connection,
          client,
          initialization,
          session,
          sessionId: id,
          launchKey,
          cwd: run.cwd,
          compactAvailable,
          goalAvailable,
          commandsReceived,
          lastCostUsd,
          processStartedAtMs,
          native: state,
        })
        const openSession = heldSession
        run.onSession(id)
        if (commandsReceived)
          run.onEvent?.('dovo/acp/capabilities', { sessionId: id, goals: goalAvailable })
        run.onNativeSession?.(
          {
            ...(antigravity && !launch.sandbox
              ? { readThread: (childId: string) => readAntigravityTranscript(launch, childId, id) }
              : {}),
            stop: async (childId) => {
              const selected = state.agents.filter(
                (agent) => nativeAgentWorking(agent) && (!childId || agent.id === childId),
              )
              if (selected.some((agent) => !children.get(agent.id)?.capabilities?.cancel)) {
                if (childId || state.prompting)
                  throw new Error(
                    'This ACP agent does not advertise cancellation for this child; stop the thread instead',
                  )
                await close(openSession())
                if (run.taskId) idle.delete(run.taskId)
                return
              }
              for (const agent of selected)
                await rpc.notify(methods.agent.session.cancel, { sessionId: agent.id })
            },
          },
          id,
        )
        if (!reusable || !sameSelection(reusable)) {
          const restrictive = run.agent.permission === 'read-only' || run.tools === 'none'
          let configOptions = updatedConfig ?? state.configOptions ?? session.configOptions
          if (!antigravity && (restrictive || run.agent.acpMode)) {
            configOptions =
              (await setAcpV1Mode(
                connection,
                id,
                { ...session, configOptions },
                run.agent.acpMode,
                restrictive,
              )) ??
              updatedConfig ??
              configOptions
          }
          let resolvedReasoning = run.agent.reasoning
          if (run.agent.model) {
            const model = acpModelOption(configOptions)
            if (!model) {
              const legacy = legacyAcpModels(session)
              if (!legacy?.availableModels.some((model) => model.modelId === run.agent.model))
                throw new Error('ACP agent does not advertise the selected model')
              if (legacy.currentModelId !== run.agent.model) {
                updatedConfig = undefined
                await acpControl(
                  connection,
                  rpc.request('session/set_model', { sessionId: id, modelId: run.agent.model }),
                  'model selection',
                )
                configOptions = updatedConfig ?? configOptions
              }
            } else if (configOptions) {
              const resolved = splitAcpModelAndReasoning(model, run.agent.model, resolvedReasoning)
              resolvedReasoning = resolved.reasoning
              configOptions = await applyAcpV1Option(
                connection,
                id,
                configOptions,
                model,
                resolved.model,
                'model selection',
              )
            }
          }
          if (resolvedReasoning) {
            const option = acpReasoningOption(configOptions)
            if (!option || !configOptions)
              throw new Error('This ACP model does not advertise reasoning configuration')
            configOptions = await applyAcpV1Option(
              connection,
              id,
              configOptions,
              option,
              resolvedReasoning,
              'reasoning selection',
            )
          }
          for (const [configId, value] of Object.entries(run.agent.acpConfig ?? {})) {
            const option = configOptions?.find((item) => item.id === configId)
            if (!configOptions || !option)
              throw new Error(`ACP configuration ${configId} is unavailable`)
            if (
              ((run.coordinatorOnly || antigravity) && acpPermissionModeOption(option, configId)) ||
              (permissionProvider === 'kiro' && configId === 'autopilot') ||
              (run.agent.model && acpModelOption(configOptions)?.id === configId) ||
              (run.agent.reasoning && acpReasoningOption(configOptions)?.id === configId)
            )
              continue
            if (restrictive && option.category === 'mode')
              throw new Error('ACP mode configuration cannot override read-only execution')
            if (run.agent.acpMode && acpV1ModeOption(configOptions)?.id === configId) continue
            configOptions = await applyAcpV1Option(connection, id, configOptions, option, value)
          }
          if (antigravity) {
            const storedMode =
              acpV1ModeOption(configOptions) ??
              configOptions?.find(
                (option) => option.type === 'select' && acpPermissionModeOption(option, option.id),
              )
            configOptions =
              (await setAcpV1Mode(
                connection,
                id,
                { ...session, configOptions },
                run.agent.acpMode ??
                  (storedMode ? run.agent.acpConfig?.[storedMode.id] : undefined),
                restrictive,
                antigravity,
              )) ??
              updatedConfig ??
              configOptions
          }
          if (permissionProvider === 'kiro') {
            const autopilot = configOptions?.find((option) => option.id === 'autopilot')
            if (!configOptions || !autopilot)
              throw new Error('Kiro does not advertise its Autopilot setting')
            const value = kiroAutopilot(run.agent)
            await applyAcpV1Option(
              connection,
              id,
              configOptions,
              autopilot,
              autopilot.type === 'boolean' ? String(value === 'on') : value,
            )
          }
          state.configOptions = configOptions ?? undefined
          state.model = model
          state.reasoning = reasoning
        }
        if (run.signal.aborted) throw new Error('Task cancelled')
        if (
          !commandsReceived &&
          ((run.compact && !compactAvailable) || (run.goal && !goalAvailable))
        ) {
          await new Promise<void>((resolve) => {
            const done = () => {
              clearTimeout(timer)
              commandsWaiter = undefined
              run.signal.removeEventListener('abort', done)
              resolve()
            }
            const timer = setTimeout(done, 250)
            timer.unref()
            commandsWaiter = done
            run.signal.addEventListener('abort', done, { once: true })
            void exited.catch(() => {}).finally(done)
          })
          if (run.signal.aborted) throw new Error('Task cancelled')
        }
        if (run.compact && !compactAvailable) throw new AcpCompactUnsupportedError()
        if (run.goal && !goalAvailable)
          throw new Error('This ACP agent does not advertise a goal command')
        if (lastCostUsd !== undefined)
          run.onEvent?.('dovo/acp/usage/baseline', { sessionId: id, costUsd: lastCostUsd })
        const supportsImages =
          launch.authentication === 'grok' ||
          !!initialization.agentCapabilities?.promptCapabilities?.image
        if (run.attachments?.some(isImageAttachment) && !supportsImages && run.tools === 'none')
          throw new Error('This ACP agent does not accept image input for tool-free reviews.')
        if (run.attachments?.some(isImageAttachment) && !supportsImages)
          run.onActivity(
            'This ACP agent does not accept image input; images are available as attached files only.',
            'status',
          )
        prompting = true
        state.prompting = true
        const promptOutcome = new Promise<{ result: PromptResponse; withoutReceipt: boolean }>(
          (resolve, reject) => {
            let done = false
            settlePrompt = (outcome) => {
              if (done) return
              done = true
              clearSettleTimer()
              settlePrompt = undefined
              failPrompt = undefined
              resolve(outcome)
            }
            failPrompt = (error) => {
              if (done) return
              done = true
              clearSettleTimer()
              settlePrompt = undefined
              failPrompt = undefined
              reject(error)
            }
          },
        )
        const dispatchPrompt = (request: PromptRequest, isSteer: boolean) => {
          const sequence = ++promptSequence
          if (isSteer) {
            settleExecutorErrorBufferBeforeActivity(!!antigravity)
            steeredCount += 1
            hasActiveSchedule = false
            turnWatcher?.advanceBaseline()
          } else {
            bufferingExecutorError = !!antigravity
            executorErrorBuffer = ''
          }
          sawReplyUsage = false
          sawAssistantText = false
          settleRetries = 0
          clearSettleTimer()
          const pending = rpc.request(methods.agent.session.prompt, request)
          void pending.then(
            (response) => {
              run.onTextBoundary?.()
              const responseUsage =
                'usage' in response ? (response as { usage?: unknown }).usage : undefined
              if (responseUsage)
                run.onEvent?.('dovo/acp/usage', { sessionId: id, usage: responseUsage })
              if (sequence !== promptSequence) return
              settlePrompt?.({ result: response, withoutReceipt: false })
            },
            (error) => {
              if (sequence !== promptSequence) return
              if (isSteer && !connection.signal.aborted) {
                run.onActivity?.(
                  `Steer could not be delivered: ${error instanceof Error ? error.message : String(error)}`,
                  'status',
                )
                return
              }
              failPrompt?.(error)
            },
          )
        }
        if (launch.authentication === 'grok' && !run.compact && !run.goal)
          run.onSteer?.(
            grokSteering(
              run,
              id,
              () => prompting && !connection.signal.aborted,
              (params) =>
                acpControl(connection, rpc.request('_x.ai/interject', params), 'Grok interjection'),
            ),
          )
        else if (
          antigravity &&
          !run.compact &&
          !run.goal &&
          antigravitySupportsPromptSteering(initialization)
        )
          run.onSteer?.(async (input) => {
            run.signal.throwIfAborted()
            if (!prompting || connection.signal.aborted)
              throw new Error('This Antigravity turn has ended')
            if (openInteractions > 0)
              throw new Error(
                'Answer the pending permission or question before steering this Antigravity turn',
              )
            const steerPrompt: PromptRequest = {
              sessionId: id,
              prompt: [
                ...(supportsImages
                  ? (input.attachments ?? []).filter(isImageAttachment).map((file) => ({
                      type: 'image' as const,
                      data: file.data,
                      mimeType: file.mime,
                    }))
                  : []),
                { type: 'text', text: input.prompt },
              ],
            }
            dispatchPrompt(steerPrompt, true)
          })
        const prompt: PromptRequest = {
          sessionId: id,
          prompt: [
            ...(supportsImages
              ? (run.attachments ?? []).filter(isImageAttachment).map((file) => ({
                  type: 'image' as const,
                  data: file.data,
                  mimeType: file.mime,
                }))
              : []),
            {
              type: 'text',
              text: run.goal
                ? goalCommandText(run.goal)
                : run.compact
                  ? '/compact'
                  : usesSystemPrompt
                    ? run.prompt
                    : [run.agent.instructions, run.prompt].filter(Boolean).join('\n\n'),
            },
          ],
        }
        if (antigravity) turnWatcher = watchAntigravityTurn(launch, id, { processStartedAtMs })
        run.onStartup?.('sending-prompt')
        dispatchPrompt(prompt, false)
        const settled = await Promise.race([promptOutcome, exited])
        const { result } = settled
        completedWithoutReceipt = settled.withoutReceipt
        if (completedWithoutReceipt) run.onTextBoundary?.()
        if (result.stopReason !== 'cancelled') {
          const failure = turnWatcher?.error()
          if (failure) {
            if (
              isAntigravityExecutorErrorBanner(executorErrorBuffer) &&
              isCorruptedProviderHistory(executorErrorBuffer) &&
              !isCorruptedProviderHistory(failure)
            )
              throw new Error(executorErrorBuffer.trim(), { cause: failure })
            throw failure
          }
          if (
            isAntigravityExecutorErrorBanner(executorErrorBuffer) &&
            isCorruptedProviderHistory(executorErrorBuffer)
          )
            throw new Error(executorErrorBuffer.trim())
        }
        flushExecutorErrorBuffer()
        if (result.stopReason !== 'cancelled') run.onPromptAccepted?.()
        if (result.stopReason !== 'end_turn' && !(cancelling && result.stopReason === 'cancelled'))
          throw new ProviderEndedTurn(`ACP stopped: ${result.stopReason}`)
        if (run.compact && !cancelling && !compactionCompletedThisTurn)
          run.onEvent?.('dovo/compaction/completed', { sessionId: id })
        run.onNativeTurnEnd?.()
        succeeded = true
        if (!completedWithoutReceipt && run.taskId && run.tools !== 'none' && !run.signal.aborted) {
          idle.set(run.taskId, openSession())
          await idle.prune(releaseIdleProvider())
        }
      } catch (error) {
        // A provider limit stops the parent only. Closing the session would stop its workers,
        // and a replacement session would start them again.
        if (
          heldSession &&
          run.taskId &&
          run.tools !== 'none' &&
          !run.signal.aborted &&
          !connection.signal.aborted &&
          ['quota', 'capacity'].includes(providerFailureKind(error)) &&
          state.agents.some(nativeAgentWorking)
        ) {
          idle.set(run.taskId, heldSession())
          heldForWorkers = true
          throw new NativeSessionBusyError(error instanceof Error ? error.message : String(error))
        }
        throw error
      } finally {
        clearSettleTimer()
        prompting = false
        settlePrompt = undefined
        failPrompt = undefined
        turnWatcher = undefined
        state.prompting = false
        run.onSteer?.(undefined)
        if (sessionId) await tools.stopSession(sessionId)
        run.signal.removeEventListener('abort', abort)
        if (
          !completedWithoutReceipt &&
          !heldForWorkers &&
          (!succeeded || !run.taskId || run.tools === 'none' || run.signal.aborted) &&
          sessionId &&
          !run.signal.aborted &&
          !failedBeforeReceipt &&
          !connection.signal.aborted &&
          canCloseSession
        ) {
          try {
            await acpControl(
              connection,
              rpc.request(methods.agent.session.close, { sessionId }),
              'session close',
            )
          } catch (error) {
            run.onActivity(
              `ACP session cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
              'status',
            )
          }
        }
        if (
          run.ephemeral &&
          !run.sessionId &&
          sessionId &&
          canDeleteSession &&
          !connection.signal.aborted
        ) {
          try {
            await acpControl(
              connection,
              rpc.request(methods.agent.session.delete, { sessionId }),
              'session deletion',
            )
          } catch (error) {
            cleanupError = error
            console.error('Could not delete ephemeral ACP session:', error)
          }
        }
        if (
          !heldForWorkers &&
          (completedWithoutReceipt ||
            !succeeded ||
            !run.taskId ||
            run.tools === 'none' ||
            run.signal.aborted)
        ) {
          lifetime.abort()
          await connection.close()
          await tools.close()
          if (sessionId) run.onSubagentEvent?.('dovo/session/closed', {}, sessionId)
        }
      }
      if (cleanupError) throw cleanupError
    },
    prewarm: (agent, prewarmOptions) => {
      if (!isPrewarmEnabled()) return
      const launch =
        prewarmOptions?.acpLaunch ??
        (agent.endpoint
          ? { ...legacyAcpLaunch(agent.endpoint, agent.args ?? []), env: agent.env ?? {} }
          : undefined)
      if (!launch) return
      const canWrite = agent.permission !== 'read-only'
      const capabilities: ClientCapabilities = {
        fs: { readTextFile: true, writeTextFile: canWrite },
        terminal: canWrite,
        session: { configOptions: { boolean: {} }, compaction: {} },
        elicitation: { form: {} },
        subagents: {},
      }
      const cleanLaunch: AcpLaunch = {
        ...launch,
        env: stripVolatilePrewarmEnv(launch.env) ?? {},
      }
      if (acpV2Enabled(cleanLaunch)) {
        v2.prewarm(cleanLaunch)
        return
      }
      const key = acpSpareKey(cleanLaunch, capabilities)
      spares.remember({ key, launch: cleanLaunch, capabilities })
      spares.prepare()
    },
    dispose: async () => {
      const connections = [...idle.values()]
      idle.clear()
      await Promise.all([v2.dispose(), spares.dispose(), ...connections.map(close)])
    },
  }
}
export const acpAdapter = createAcpAdapter()
