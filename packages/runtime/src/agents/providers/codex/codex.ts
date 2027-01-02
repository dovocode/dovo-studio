import { probeResult } from '../shared/probe.js'
import { ProviderConnectionLost } from '../../execution/turn-end.js'
import { effectivePermissionPolicy, filterUiResourcesForModel } from '@dovo/protocol'
import { checkedPolicyRun } from '../shared/permission-policy.js'

/** OpenCode #69443 / Orca #61174: Filter MCP Apps `ui://` resources out of Codex model resource catalogs. */
export function filterCodexMcpResourcesForModel<T extends { uri: string }>(
  resources: readonly T[],
): T[] {
  return filterUiResourcesForModel(resources)
}

/** Orca #61174: Enable Dovo's MCP Apps bridge endpoint inside Codex `mcp_servers` configuration. */
export function withCodexMcpAppsServer(
  servers: Record<string, Record<string, unknown>> | undefined,
  bridgeUrl?: string,
  bearerToken?: string,
): Record<string, Record<string, unknown>> | undefined {
  if (!bridgeUrl) return servers
  return {
    ...(servers ?? {}),
    dovo_mcp_apps: {
      url: bridgeUrl,
      enabled: true,
      ...(bearerToken ? { headers: { Authorization: `Bearer ${bearerToken}` } } : {}),
    },
  }
}
import { mutableStruct, nativeAgentWorking, type Subagent } from '@dovo/protocol'
import { updateSubagents } from '../../execution/subagents.js'
import { decodeResult, decode } from '@dovo/protocol'
import { codexMcpServers } from '../../configuration/mcp-settings.js'
import { isFastServiceTier, isImageAttachment, serviceTierValue } from '@dovo/protocol'
import {
  supportsCodexDaybreak,
  supportsCodexInstantInterrupt,
  supportsCodexNativeAgents,
} from '../../configuration/codex-modes.js'
import {
  codexAuthenticated,
  codexFastModeBlocked,
  codexModels,
  codexTurnDefaults,
} from '../../catalogs/codex.js'
import { codexQuestions, codexAsyncQuestions } from './codex-questions.js'
import { formQuestions } from '../shared/form-questions.js'
import { OwnedProcessShutdownError, stopOwnedChild } from '../../execution/stop-owned-child.js'
import {
  IdleProviders,
  releaseIdleProvider,
  stripVolatilePrewarmEnv,
} from '../../execution/warm-processes.js'
import { serializeWarmConfigKey } from '../../execution/secret-scrubber.js'
import type { ChildProcess } from 'node:child_process'
import { spawnHarness } from '../../../sandbox/launcher.js'
import { createMessageConnection, ErrorCodes, ResponseError } from 'vscode-jsonrpc/node'
import { Schema } from 'effect'
import type { AgentAdapter, AgentInput, AgentRun } from '../../execution/types.js'
import { processEnvironment } from '../../../process.js'
import { JsonLineReader, JsonLineWriter } from './codex-transport.js'
import { codexThreadEntries } from '../../execution/native-thread.js'
import { readCodexThread } from './codex-thread.js'
import { nativeWait } from '../shared/native.js'
import { isContextRejection } from '../../execution/handover.js'
import { codexRateLimitUpdates } from './codex-rate-limits.js'
import { codexGoal, codexGoalStatus } from './codex-goal.js'
import { CodexPrewarmer } from './codex-prewarm.js'
import { tmpdir } from 'node:os'
import { CUA_SERVER_NAME } from '../../../computer-use/cua.js'

// Codex reports completion before it checks for more goal work. An active
// saved goal alone does not guarantee that it will start another turn.
const goalHandoffMs = 2000
const turnInput = (input: Pick<AgentInput, 'prompt' | 'attachments'>) => [
  {
    type: 'text',
    text: input.prompt,
    text_elements: [],
  },
  ...(input.attachments ?? []).filter(isImageAttachment).map((file) => ({
    type: 'localImage',
    path: file.path,
  })),
]
const object = Schema.Record(Schema.String, Schema.mutableKey(Schema.Unknown))
type CodexConnection = {
  child: ChildProcess
  rpc: ReturnType<typeof createMessageConnection>
  sessionId: string
  endpoint: string
  launchConfig: string
  cwd: string
  /** Container that owns this process; a host process never serves a sandboxed run. */
  container?: string
  initialized: unknown
  rateLimitUpdates: ReturnType<typeof codexRateLimitUpdates>
  stderr: string
  onSubagentEvent?: AgentRun['onSubagentEvent']
  childInputs: Map<string, AbortController>
  nativeAgents: Subagent[]
  lifetime: AbortController
  requests?: { dispose: () => void }
  closing?: Promise<void>
  transportError?: Error
  transportTimer?: ReturnType<typeof setTimeout>
  rejectTransport?: (error: Error) => void
  consumeNotification?: (method: string, params: unknown) => void
}
function codexSpareKey(
  endpoint: string,
  args: readonly string[] | undefined,
  env: Readonly<Record<string, string | undefined>> | undefined,
  providerArgs: readonly string[],
) {
  const normalizedEnv = Object.entries(stripVolatilePrewarmEnv(env) ?? {})
    .filter((entry): entry is [string, string] => entry[1] !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
  return JSON.stringify([endpoint, args ?? [], normalizedEnv, providerArgs])
}

export function createCodexAdapter(
  turnAcceptanceMs = 120_000,
  options?: { prewarm?: boolean | (() => boolean) },
): AgentAdapter {
  const isPrewarmEnabled = () =>
    typeof options?.prewarm === 'function' ? options.prewarm() : (options?.prewarm ?? false)
  const spares = new CodexPrewarmer()
  const idle = new IdleProviders<CodexConnection>(
    (connection) => close(connection),
    (connection) => connection.nativeAgents.some(nativeAgentWorking),
  )
  const idleUtility = new IdleProviders<CodexConnection>((connection) => close(connection))
  let utilitySlotSequence = 0
  const close = (connection: CodexConnection): Promise<void> => {
    if (connection.closing) return connection.closing
    const finish = () => {
      connection.onSubagentEvent?.('dovo/session/closed', {}, connection.sessionId)
      connection.onSubagentEvent = undefined
    }
    connection.closing = (async () => {
      clearTimeout(connection.transportTimer)
      connection.lifetime.abort()
      connection.requests?.dispose()
      connection.rpc.dispose()
      try {
        await stopOwnedChild(connection.child)
      } catch (error) {
        if (error instanceof OwnedProcessShutdownError && error.confirmed)
          void error.confirmed
            .then(() => {
              finish()
              connection.closing = Promise.resolve()
            })
            .catch((error: unknown) =>
              console.error('Could not report a confirmed Codex shutdown:', error),
            )
        throw error
      }
      finish()
    })()
    return connection.closing
  }

  return {
    readNativeThread: (agent, id, _sessionId, cwd, sandbox) =>
      readCodexThread(agent, id, cwd, sandbox),
    releaseTask: (taskId) => idle.release(taskId),
    models: codexModels,
    probe: async (agent) => ({
      provider: 'codex',
      ...probeResult(await codexAuthenticated(agent)),
      detail:
        'Requires an authenticated Codex login, API-key login, or configured custom provider on this runtime host.',
    }),
    async run(run) {
      run = checkedPolicyRun(run, 'codex')
      const policy = effectivePermissionPolicy(run.agent, { textOnly: run.tools === 'none' })
      run.signal.throwIfAborted()
      const endpoint = run.agent.endpoint || 'codex'
      const mcpServers =
        run.tools !== 'none' && run.agent.resources?.mcpServers.length
          ? codexMcpServers(run.agent.resources.mcpServers)
          : undefined
      // Apply before plugin/skill discovery and again when resuming saved threads.
      // These overrides belong only to this Dovo process, never the user's config.
      const providerConfig = {
        ...(run.coordinatorOnly
          ? { 'features.shell_tool': false, 'features.multi_agent': false }
          : {}),
        ...(mcpServers?.[CUA_SERVER_NAME]?.enabled
          ? {
              'features.computer_use': false,
              'plugins."computer-use@openai-bundled".enabled': false,
            }
          : {}),
        ...(run.tools === 'none' || run.agent.cloudIntegrations !== undefined
          ? { 'features.apps': run.tools !== 'none' && run.agent.cloudIntegrations === true }
          : {}),
      }
      const providerArgs = Object.entries(providerConfig).flatMap(([key, value]) => [
        '-c',
        `${key}=${value}`,
      ])
      // A loaded Codex thread retains its MCP connections. Dovo supplies a session
      // binding; an external configuration change still requires a fresh process.
      const launchConfig = serializeWarmConfigKey([
        run.agent.args,
        run.agent.env,
        mcpServers,
        policy,
        providerConfig,
      ])
      const previous = run.taskId ? idle.get(run.taskId) : undefined
      if (run.taskId) idle.delete(run.taskId)
      let utilityReusable: CodexConnection | undefined
      if (
        !previous &&
        run.ephemeral &&
        !run.taskId &&
        !run.sandbox &&
        !run.sessionId &&
        !run.signal.aborted &&
        isPrewarmEnabled()
      ) {
        for (const [slotKey, candidate] of idleUtility) {
          if (
            candidate.endpoint === endpoint &&
            candidate.launchConfig === launchConfig &&
            candidate.container === undefined &&
            candidate.child.exitCode === null &&
            !candidate.transportError &&
            !candidate.closing &&
            !candidate.lifetime.signal.aborted
          ) {
            idleUtility.delete(slotKey)
            utilityReusable = candidate
            break
          }
        }
      }
      const reusable = run.forkSession
        ? undefined
        : (utilityReusable ??
          (previous &&
          previous.sessionId === run.sessionId &&
          previous.endpoint === endpoint &&
          previous.launchConfig === launchConfig &&
          previous.cwd === run.cwd &&
          previous.container === run.sandbox?.container &&
          previous.child.exitCode === null &&
          !previous.transportError &&
          !previous.closing &&
          !run.signal.aborted
            ? previous
            : undefined))
      if (previous && !reusable) {
        if (
          !previous.transportError &&
          !previous.closing &&
          previous.nativeAgents.some(nativeAgentWorking)
        ) {
          if (run.taskId) idle.set(run.taskId, previous)
          throw new Error('Stop native Codex agents before changing their session configuration')
        }
        await close(previous)
      }
      const spareKey = codexSpareKey(endpoint, run.agent.args, run.agent.env, providerArgs)
      const prewarmed =
        !reusable && isPrewarmEnabled() && !run.sandbox && !run.sessionId
          ? spares.claim(spareKey)
          : undefined
      if (isPrewarmEnabled() && !run.sandbox && !run.ephemeral && run.tools !== 'none') {
        spares.remember({
          key: spareKey,
          endpoint,
          args: [...(run.agent.args ?? []), ...providerArgs],
          cwd: tmpdir(),
          env: stripVolatilePrewarmEnv(run.agent.env),
        })
        spares.prepare()
      }
      const processCwd = run.ephemeral && !run.sandbox ? tmpdir() : run.cwd
      const child =
        reusable?.child ??
        prewarmed?.child ??
        spawnHarness(
          run.sandbox,
          endpoint,
          ['app-server', '--listen', 'stdio://', ...(run.agent.args ?? []), ...providerArgs],
          {
            windowsHide: true,
            cwd: processCwd,
            detached: process.platform !== 'win32',
            env: processEnvironment(run.agent.env),
            stdio: ['pipe', 'pipe', 'pipe'],
          },
        )
      run.onOwnedProcess?.(child)
      if (!child.stdout || !child.stdin || !child.stderr)
        throw new Error('Codex stdio pipes are unavailable')
      if (!reusable) child.on('error', (error) => console.error('Codex process failed:', error))
      const rpc =
        reusable?.rpc ??
        prewarmed?.rpc ??
        createMessageConnection(new JsonLineReader(child.stdout), new JsonLineWriter(child.stdin))
      const transport: CodexConnection = reusable ?? {
        child,
        rpc,
        sessionId: run.sessionId ?? '',
        endpoint,
        launchConfig,
        cwd: run.cwd,
        container: run.sandbox?.container,
        initialized: prewarmed?.initialized,
        rateLimitUpdates: codexRateLimitUpdates(),
        stderr: '',
        childInputs: new Map(),
        nativeAgents: [],
        lifetime: new AbortController(),
      }
      transport.onSubagentEvent = run.onSubagentEvent
      const emitEvent = (method: string, params: unknown) => {
        const update = transport.rateLimitUpdates(method, params)
        if (update !== undefined) run.onEvent?.(method, update)
      }
      if (!reusable)
        rpc.onNotification((method, params) => {
          transport.nativeAgents = updateSubagents(
            transport.nativeAgents,
            'codex',
            params,
            new Date().toISOString(),
            method,
            transport.sessionId || undefined,
          )
          transport.onSubagentEvent?.(method, params, transport.sessionId)
          transport.consumeNotification?.(method, params)
        })
      if (!reusable)
        child.stderr.on('data', (data: Buffer) => {
          transport.stderr = (transport.stderr + String(data)).slice(-4000)
        })
      if (!reusable)
        child.on('exit', () => {
          transport.lifetime.abort()
          if (!transport.closing)
            void close(transport).catch((error) =>
              console.error('Could not drain exited Codex process:', error),
            )
          for (const [taskId, connection] of idle) if (connection === transport) idle.delete(taskId)
          for (const [slotId, connection] of idleUtility)
            if (connection === transport) idleUtility.delete(slotId)
          rpc.dispose()
        })
      if (!reusable) {
        const failTransport = (error: Error) => {
          if (transport.closing || transport.transportError) return
          transport.transportError = error
          // stdout may close before Node reports the exit reason. Also let JSON-RPC
          // dispatch buffered cancellation/completion messages before retiring the turn.
          transport.transportTimer = setTimeout(() => {
            if (transport.closing) return
            if (transport.rejectTransport) transport.rejectTransport(error)
            else {
              for (const [taskId, connection] of idle)
                if (connection === transport) idle.delete(taskId)
              for (const [slotId, connection] of idleUtility)
                if (connection === transport) idleUtility.delete(slotId)
              void close(transport).catch((error) =>
                console.error('Could not drain disconnected Codex process:', error),
              )
            }
          }, 1000)
        }
        rpc.onClose(() => failTransport(new Error('Codex RPC transport closed')))
        rpc.onError(([error]) =>
          failTransport(
            new Error(`Codex RPC transport failed: ${error.message}`, { cause: error }),
          ),
        )
      }
      const questionItems = new Set<string>()
      let threadId = run.sessionId
      let turnFinished = false
      let promptAccepted = false
      const acceptPrompt = () => {
        promptAccepted = true
        run.onPromptAccepted?.()
      }
      let submitted = false
      let awaitingTurn = false
      let activeTurnId: string | undefined
      let goalStatus: typeof codexGoalStatus.Type | undefined
      let goalHandoff: ReturnType<typeof setTimeout> | undefined
      let turnAcceptance: ReturnType<typeof setTimeout> | undefined
      const followsGoal = !run.ephemeral && run.tools !== 'none' && !run.compact
      const pendingNotifications: { method: string; params: unknown }[] = []
      let pendingBytes = 0
      let admitTurn: () => void = () => {}
      const admission = new Promise<void>((resolve) => {
        admitTurn = resolve
      })
      let compacted = false
      let compactStarted = false
      let resolveTurn: () => void = () => {},
        rejectTurn: (error: Error) => void = () => {}
      const completed = new Promise<void>((resolve, reject) => {
        resolveTurn = resolve
        rejectTurn = reject
      })
      const finishTurn = (error?: Error) => {
        turnFinished = true
        run.onNativeTurnEnd?.()
        if (error) rejectTurn(error)
        else resolveTurn()
      }
      const waitForGoalTurn = (initial = false) => {
        goalHandoff = setTimeout(() => {
          goalHandoff = undefined
          finishTurn(
            initial ? new Error('Codex saved the goal but did not start a turn') : undefined,
          )
        }, goalHandoffMs)
      }
      const bindSteer = (expectedTurnId: string) => {
        run.onSteer?.(async (input) => {
          run.signal.throwIfAborted()
          if (turnFinished || goalHandoff || activeTurnId !== expectedTurnId)
            throw new Error('This Codex turn has ended')
          promptAccepted = true
          await Promise.race([
            rpc.sendRequest('turn/steer', {
              threadId,
              expectedTurnId,
              clientUserMessageId: input.id,
              input: turnInput(input),
            }),
            new Promise<never>((_, reject) => {
              const timer = setTimeout(
                () => reject(new Error('Codex steer timed out after 30s')),
                30_000,
              )
              timer.unref?.()
            }),
          ])
        })
      }
      // Attach a rejection handler immediately; the turn may fail during initialization.
      void completed.catch(() => {})
      transport.rejectTransport = rejectTurn
      const onExit = (code: number | null) => {
        // Report why Codex stopped before disposal rejects its pending requests generically.
        rejectTurn(
          new ProviderConnectionLost(`Codex exited (${code}). ${transport.stderr.trim()}`.trim()),
        )
        rpc.dispose()
      }
      child.on('error', rejectTurn)
      child.on('exit', onExit)
      // A request races the process: if Codex dies, the turn fails with its exit reason. Its
      // pipes close just before the exit event, so briefly prefer that explanation over the
      // connection's generic "pending response rejected".
      const request = (method: string, params?: object) =>
        Promise.race([
          rpc.sendRequest(method, params),
          completed.then(() => {
            throw new Error('Codex finished before answering')
          }),
        ]).catch(async (error: unknown) => {
          // A server rejection is already the answer. Only transport failures need time
          // for the child exit event; optional account reads must not delay every start.
          if (
            error instanceof ResponseError &&
            ![
              ErrorCodes.MessageWriteError,
              ErrorCodes.MessageReadError,
              ErrorCodes.PendingResponseRejected,
              ErrorCodes.ConnectionInactive,
            ].some((code) => code === error.code)
          )
            throw error
          throw await Promise.race([
            completed.then(
              () => error,
              (reason: unknown) => reason,
            ),
            new Promise((resolve) => setTimeout(() => resolve(error), 1000)),
          ])
        })
      transport.requests?.dispose()
      const requests = rpc.onRequest(async (method, params: unknown, token) => {
        const scope = decodeResult(object, params).data
        const native =
          typeof scope?.threadId === 'string' &&
          scope.threadId !== threadId &&
          transport.nativeAgents.some(
            (agent) => agent.id === scope.threadId && nativeAgentWorking(agent),
          )
        if (typeof scope?.threadId === 'string' && scope.threadId !== threadId && !native)
          throw new Error('Unknown Codex child request')
        const interactions = run.nativeAgentInteractions
        let lifetime = transport.lifetime.signal
        if (native && typeof scope?.threadId === 'string') {
          const child = transport.childInputs.get(scope.threadId) ?? new AbortController()
          transport.childInputs.set(scope.threadId, child)
          lifetime = AbortSignal.any([lifetime, child.signal])
          if (lifetime.aborted) throw new Error('Codex child has stopped')
        }
        const requestRun: AgentRun =
          native && interactions
            ? {
                ...run,
                approve: (title, detail, kind, options, signal) =>
                  interactions.approve(
                    title,
                    detail,
                    signal ? AbortSignal.any([signal, lifetime]) : lifetime,
                    kind,
                    options,
                  ),
                ask: (prompt, signal, validate) =>
                  interactions.ask(
                    prompt,
                    signal ? AbortSignal.any([signal, lifetime]) : lifetime,
                    validate,
                  ),
              }
            : run
        if (!run.compact && !native) {
          const root =
            !threadId || typeof scope?.threadId !== 'string' || scope.threadId === threadId
          const execution = method.startsWith('item/') || typeof scope?.turnId === 'string'
          if (root && execution && awaitingTurn) await Promise.race([admission, completed])
          if (
            turnFinished ||
            (root && execution && goalHandoff) ||
            run.signal.aborted ||
            (root && execution && !submitted) ||
            (root &&
              activeTurnId &&
              typeof scope?.turnId === 'string' &&
              scope.turnId !== activeTurnId)
          )
            throw new Error('This Codex request belongs to a retired turn')
        }
        if (!native) {
          if (method.startsWith('item/')) promptAccepted = true
          run.onEvent?.(method, params)
        }
        if (
          method === 'item/commandExecution/requestApproval' ||
          method === 'item/fileChange/requestApproval'
        ) {
          // A managed HTTP request has no shell command or extra filesystem grant.
          const context = scope?.networkApprovalContext
          const web =
            method.includes('command') &&
            !scope?.command &&
            !scope?.additionalPermissions &&
            !!context &&
            typeof context === 'object' &&
            'protocol' in context &&
            ['http', 'https'].includes(String(context.protocol))
          // Codex withdraws a request with serverRequest/resolved. Close the pending card then.
          const controller = new AbortController()
          const cancellation = token.onCancellationRequested(() => controller.abort())
          if (token.isCancellationRequested) controller.abort()
          let allowed = false
          try {
            allowed =
              requestRun.tools !== 'none' &&
              requestRun.agent.permission !== 'read-only' &&
              requestRun.agent.approvalPolicy !== 'never' &&
              !(
                requestRun.agent.sandboxMode &&
                requestRun.agent.sandboxMode !== 'danger-full-access' &&
                (scope?.additionalPermissions || scope?.grantRoot)
              ) &&
              (await requestRun.approve(
                web
                  ? 'Web request'
                  : method.includes('command')
                    ? 'Run command'
                    : 'Apply file changes',
                JSON.stringify(params, null, 2),
                web
                  ? 'web'
                  : method === 'item/commandExecution/requestApproval'
                    ? 'command'
                    : undefined,
                undefined,
                controller.signal,
              )) !== 'deny' &&
              !controller.signal.aborted
          } finally {
            cancellation.dispose()
          }
          return {
            decision: allowed ? 'accept' : 'decline',
          }
        }
        if (method === 'item/permissions/requestApproval')
          return {
            permissions: {},
            scope: 'turn',
          }
        if (method === 'item/tool/requestUserInput' || method === 'mcpServer/elicitation/request') {
          const controller = new AbortController()
          const cancellation = token.onCancellationRequested(() => controller.abort())
          if (token.isCancellationRequested) controller.abort()
          try {
            if (method === 'item/tool/requestUserInput')
              return await codexQuestions(params, requestRun, controller.signal)
            const form = decodeResult(
              mutableStruct({
                mode: Schema.Literal('form'),
                message: Schema.String,
                requestedSchema: Schema.Unknown,
              }),
              params,
            )
            if (!form.success) {
              run.onActivity('This Codex MCP input request is not a supported form', 'status')
              return {
                action: 'cancel',
                content: null,
                _meta: null,
              }
            }
            const content = await formQuestions(
              form.data.message,
              form.data.requestedSchema,
              requestRun,
              controller.signal,
            )
            return {
              action: content ? 'accept' : 'decline',
              content,
              _meta: null,
            }
          } finally {
            cancellation.dispose()
          }
        }
        throw new Error(`Unsupported Codex request: ${method}`)
      })
      transport.requests = requests
      const consumeNotification = (method: string, params: unknown) => {
        const execution = method.startsWith('turn/') || method.startsWith('item/')
        if (!run.compact && execution) {
          if (!submitted || turnFinished) return
          if (awaitingTurn) {
            pendingBytes += JSON.stringify(params)?.length ?? 0
            if (pendingNotifications.length >= 256 || pendingBytes > 1024 * 1024) {
              rejectTurn(
                new Error('Codex did not identify its turn before sending excessive events'),
              )
              return
            }
            pendingNotifications.push({ method, params })
            return
          }
        }
        const value = decodeResult(object, params)
        if (!value.success) return
        const nestedTurn = decodeResult(object, value.data.turn).data
        const nativeTurn =
          typeof value.data.turnId === 'string'
            ? value.data.turnId
            : typeof nestedTurn?.id === 'string'
              ? nestedTurn.id
              : undefined
        const root =
          !threadId || typeof value.data.threadId !== 'string' || value.data.threadId === threadId
        if (followsGoal && threadId && value.data.threadId === threadId) {
          if (method === 'thread/goal/cleared') goalStatus = undefined
          if (method === 'thread/goal/updated') {
            const goal = decodeResult(object, value.data.goal).data
            const status = decodeResult(codexGoalStatus, goal?.status)
            if (status.success) goalStatus = status.data
          }
          if (
            goalHandoff &&
            goalStatus !== 'active' &&
            (method === 'thread/goal/cleared' || method === 'thread/goal/updated')
          ) {
            clearTimeout(goalHandoff)
            goalHandoff = undefined
            finishTurn()
          }
        }
        if (!run.compact && root && execution && goalHandoff) {
          if (
            method !== 'turn/started' ||
            value.data.threadId !== threadId ||
            !nativeTurn ||
            nativeTurn === activeTurnId
          )
            return
          clearTimeout(goalHandoff)
          goalHandoff = undefined
          activeTurnId = nativeTurn
          run.onTextBoundary?.()
          bindSteer(nativeTurn)
        }
        if (!run.compact && root && activeTurnId && nativeTurn && nativeTurn !== activeTurnId)
          return
        emitEvent(method, params)
        // Child notifications feed the Agents panel, never the parent transcript or completion.
        if (threadId && typeof value.data.threadId === 'string' && value.data.threadId !== threadId)
          return
        if (method === 'turn/started' || method === 'turn/completed' || method === 'item/started')
          acceptPrompt()
        if (method === 'item/agentMessage/delta' && typeof value.data.delta === 'string')
          run.onText(value.data.delta)
        if (method === 'item/completed') {
          const item = decodeResult(object, value.data.item)
          if (item.success && item.data.type === 'agentMessage') run.onTextBoundary?.()
        }
        if ((method === 'item/started' || method === 'item/completed') && run.onQuestions) {
          const form = codexAsyncQuestions(value.data.item)
          if (form && !questionItems.has(form.id)) {
            questionItems.add(form.id)
            run.onQuestions(form.prompt)
          }
        }
        if (method === 'item/started') {
          const item = decodeResult(object, value.data.item)
          if (item.success && typeof item.data.type === 'string')
            run.onActivity(
              item.data.type,
              [
                'reasoning',
                'agentMessage',
                'userMessage',
                'plan',
                'contextCompaction',
                'enteredReviewMode',
                'exitedReviewMode',
              ].includes(item.data.type)
                ? 'status'
                : 'tool',
            )
        }
        if (method === 'item/mcpToolCall/progress' && typeof value.data.message === 'string')
          run.onActivity(value.data.message, 'tool')
        if (method === 'model/rerouted') {
          const from = typeof value.data.fromModel === 'string' ? value.data.fromModel : ''
          const to = typeof value.data.toModel === 'string' ? value.data.toModel : ''
          const reason = typeof value.data.reason === 'string' ? ` (${value.data.reason})` : ''
          if (from || to) run.onActivity(`Model rerouted: ${from} → ${to}${reason}`, 'status')
        }
        if (
          (method === 'modelProvider/authRecoveryStarted' ||
            method === 'modelProvider/authRecoveryCompleted') &&
          typeof value.data.message === 'string'
        )
          run.onActivity(value.data.message, 'status')
        if (
          (method === 'guardianWarning' || method === 'warning') &&
          typeof value.data.message === 'string'
        )
          run.onActivity(`Warning: ${value.data.message}`, 'status')
        if (method === 'item/autoApprovalReview/started')
          run.onActivity('Auto-reviewing approval request', 'status')
        if (method === 'item/autoApprovalReview/completed') {
          const review = decodeResult(object, value.data.review).data
          const status = typeof review?.status === 'string' ? ` (${review.status})` : ''
          run.onActivity(`Auto-review completed${status}`, 'status')
        }
        if (method === 'autoApprovalReview/strictReviewRequired')
          run.onActivity('Strict approval review required', 'status')
        if (method === 'thread/compacted') {
          run.onActivity('Compacted thread context', 'status')
          if (run.compact) {
            compacted = true
            if (compactStarted) resolveTurn()
          }
        }
        if (run.compact && method === 'item/completed') {
          const item = decodeResult(object, value.data.item)
          if (item.success && item.data.type === 'contextCompaction') {
            compacted = true
            if (compactStarted) resolveTurn()
          }
        }
        if (method === 'turn/completed') {
          run.onSteer?.(undefined)
          const turn = decodeResult(
            mutableStruct({
              status: Schema.String,
              error: Schema.optional(
                Schema.NullOr(
                  mutableStruct({
                    message: Schema.String,
                  }),
                ),
              ),
            }),
            value.data.turn,
          )
          // An unreadable completion must still settle the turn, or the task runs until its limit.
          if (!turn.success) finishTurn(new Error('Codex sent an unreadable turn/completed event'))
          else if (turn.data.status === 'completed') {
            if (followsGoal && goalStatus === 'active') waitForGoalTurn()
            else if (!run.compact || (compacted && compactStarted)) finishTurn()
          } else finishTurn(new Error(turn.data.error?.message ?? `Turn ${turn.data.status}`))
        }
      }
      transport.consumeNotification = consumeNotification
      const replayPending = () => {
        for (const event of pendingNotifications.splice(0))
          consumeNotification(event.method, event.params)
        pendingBytes = 0
      }
      const abort = () => rejectTurn(new Error('Task cancelled'))
      run.signal.addEventListener('abort', abort, {
        once: true,
      })
      const timeout = setTimeout(() => {
        rejectTurn(new Error('Codex initialization timed out'))
      }, 30000)
      const alreadyInitialized = !!reusable || !!prewarmed
      if (!alreadyInitialized) rpc.listen()
      let succeeded = false
      let rejectedBeforeAcceptance = false
      let initialized: unknown = reusable?.initialized ?? prewarmed?.initialized
      try {
        if (run.signal.aborted) throw new Error('Task cancelled')
        if (!alreadyInitialized) {
          run.onStartup?.('initializing')
          initialized = await request('initialize', {
            clientInfo: {
              name: 'dovo_studio',
              title: 'Dovo Studio',
              version: '0.1.0',
            },
            // Structured request_user_input is part of the experimental app-server surface.
            capabilities: {
              experimentalApi: true,
            },
          })
        }
        if (!alreadyInitialized) await rpc.sendNotification('initialized', {})
        // Account & rate-limit metadata is informational UI telemetry; fire concurrently off
        // the turn startup critical path and skip completely on silent ephemeral utility runs.
        const collectAccountTelemetry = !run.ephemeral || !!run.onEvent
        const accountTelemetry = collectAccountTelemetry
          ? Promise.allSettled([
              request('account/read', { refreshToken: false }).then(
                (res) => emitEvent('account/read', res),
                () => undefined,
              ),
              request('account/rateLimits/read', {}).then(
                (res) => emitEvent('account/rateLimits/read', res),
                () => undefined,
              ),
            ])
          : undefined
        const startsGoal = run.goal?.action === 'set' || run.goal?.action === 'resume'
        if (run.goal && !startsGoal && run.sessionId) {
          // Resuming a saved Codex thread can wake its active goal.
          run.onStartup?.('sending-prompt')
          await codexGoal(request, run.sessionId, run.goal, acceptPrompt, run.onText)
          turnFinished = true
          succeeded = true
          return
        }
        const program = run.tools === 'none' ? undefined : run.agent.cyberAccessProgram
        if (program && !supportsCodexDaybreak(initialized))
          throw new Error(
            'Daybreak mode requires Codex 0.155.1 or newer. Update the harness or choose Automatic.',
          )
        const tier = serviceTierValue(run.agent.serviceTier)
        if (isFastServiceTier(tier) && (await codexFastModeBlocked(request)))
          throw new Error(
            'Codex policy blocks the selected service tier. Select Standard and retry.',
          )
        const config = {
          ...providerConfig,
          ...(startsGoal && run.agent.reasoning
            ? { model_reasoning_effort: run.agent.reasoning }
            : {}),
          ...(supportsCodexInstantInterrupt(initialized)
            ? { 'features.instant_interrupt': true }
            : {}),
          ...(supportsCodexNativeAgents(initialized) &&
          run.tools !== 'none' &&
          !run.disableSubagents
            ? { 'features.multi_agent': true }
            : {}),
          ...(run.agent.sandboxMode === 'workspace-write' ||
          run.linkedDirectories?.some((item) => item.access === 'edit')
            ? {
                'sandbox_workspace_write.writable_roots': [
                  run.cwd,
                  ...(run.linkedDirectories ?? [])
                    .filter((item) => item.access === 'edit')
                    .map((item) => item.path),
                ],
              }
            : {}),
          ...(isFastServiceTier(tier)
            ? {
                'features.fast_mode': true,
              }
            : {}),
          ...(run.isolateSettings || run.tools === 'none' || run.disableSubagents
            ? {
                ...(run.isolateSettings || run.tools === 'none'
                  ? { project_doc_max_bytes: 0 }
                  : {}),
                'features.multi_agent': false,
              }
            : {}),
          ...(run.tools === 'none'
            ? {
                'features.shell_tool': false,
                'features.multi_agent': false,
                web_search: 'disabled',
              }
            : mcpServers
              ? {
                  mcp_servers: mcpServers,
                }
              : {}),
        }
        submitted = startsGoal
        awaitingTurn = startsGoal
        run.onStartup?.(run.sessionId ? 'resuming-session' : 'opening-session')
        const method = run.sessionId
          ? run.forkSession
            ? 'thread/fork'
            : 'thread/resume'
          : 'thread/start'
        const response = await request(method, {
          ...(run.sessionId
            ? {
                threadId: run.sessionId,
              }
            : {}),
          cwd: run.cwd,
          ...(run.agent.model
            ? {
                model: run.agent.model,
              }
            : {}),
          serviceTier: tier,
          ...(Object.keys(config).length
            ? {
                config,
              }
            : {}),
          ...(run.ephemeral || run.tools === 'none'
            ? {
                ephemeral: true,
              }
            : {}),
          developerInstructions: run.agent.instructions,
          approvalPolicy: policy.approvalPolicy,
          approvalsReviewer: policy.automaticReview ? 'auto_review' : 'user',
          sandbox: policy.sandboxMode,
        })
        if (
          policy.automaticReview &&
          !decodeResult(
            mutableStruct({
              approvalsReviewer: Schema.Literals(['auto_review', 'guardian_subagent']),
            }),
            response,
          ).success
        )
          throw new Error(
            'This Codex harness did not enable automatic approval review. Update the harness or choose another access mode.',
          )
        if (
          policy.approvalPolicy === 'never' &&
          policy.sandboxMode === 'danger-full-access' &&
          !decodeResult(
            mutableStruct({
              approvalPolicy: Schema.Literal('never'),
              sandbox: mutableStruct({
                type: Schema.Literal('dangerFullAccess'),
              }),
            }),
            response,
          ).success
        )
          throw new Error(
            'This Codex harness did not grant full access. Check its policy or choose another access mode.',
          )
        if (run.agent.approvalPolicy || run.agent.sandboxMode) {
          const settings = decodeResult(
            mutableStruct({
              approvalPolicy: Schema.Literals(['untrusted', 'on-failure', 'on-request', 'never']),
              sandbox: mutableStruct({
                type: Schema.Literals(['readOnly', 'workspaceWrite', 'dangerFullAccess']),
                writableRoots: Schema.optional(Schema.mutable(Schema.Array(Schema.String))),
              }),
            }),
            response,
          ).data
          const nativeSandbox = {
            'read-only': 'readOnly',
            'workspace-write': 'workspaceWrite',
            'danger-full-access': 'dangerFullAccess',
          }[policy.sandboxMode]
          const allowedRoots = [
            run.cwd,
            ...(run.linkedDirectories ?? [])
              .filter((link) => link.access === 'edit')
              .map((link) => link.path),
          ]
          if (
            !settings ||
            settings.approvalPolicy !== policy.approvalPolicy ||
            settings.sandbox.type !== nativeSandbox ||
            (run.agent.sandboxMode === 'workspace-write' &&
              settings.sandbox.writableRoots?.some((root) => !allowedRoots.includes(root)))
          )
            throw new Error(
              'This Codex harness did not apply the requested approval policy and sandbox. No prompt was submitted.',
            )
        }
        const thread = decode(
          mutableStruct({
            thread: mutableStruct({
              id: Schema.String,
              daybreakEnabled: Schema.optional(Schema.NullOr(Schema.Boolean)),
            }),
          }),
          response,
        ).thread
        threadId = thread.id
        transport.sessionId = thread.id
        run.onSession(thread.id)
        run.onNativeSession?.(
          {
            readThread: async (id) =>
              transport.closing
                ? readCodexThread(run.agent, id, run.cwd, run.sandbox)
                : codexThreadEntries(
                    await nativeWait(
                      rpc.sendRequest('thread/read', { threadId: id, includeTurns: true }),
                      transport.lifetime.signal,
                      10000,
                    ),
                  ),
            stop: async (id) => {
              for (const [child, controller] of transport.childInputs)
                if (!id || id === child) controller.abort()
              if (!id && turnFinished) {
                if (run.taskId) idle.delete(run.taskId)
                await close(transport)
                return
              }
              for (const agent of transport.nativeAgents.filter(
                (agent) => nativeAgentWorking(agent) && (!id || agent.id === id),
              )) {
                const response = decodeResult(
                  object,
                  await rpc.sendRequest('thread/read', { threadId: agent.id, includeTurns: true }),
                ).data
                const turns = response
                  ? decodeResult(
                      Schema.mutable(Schema.Array(object)),
                      decodeResult(object, response.thread).data?.turns,
                    ).data
                  : undefined
                const turn = turns
                  ?.slice()
                  .reverse()
                  .find((turn) => turn.status === 'inProgress' && typeof turn.id === 'string')
                if (!turn) throw new Error('Codex has not reported a cancellable child turn yet')
                await rpc.sendRequest('turn/interrupt', { threadId: agent.id, turnId: turn.id })
              }
            },
          },
          thread.id,
        )
        if (
          run.tools !== 'none' &&
          (program || (supportsCodexDaybreak(initialized) && thread.daybreakEnabled === true))
        )
          await request('thread/metadata/update', {
            threadId: thread.id,
            daybreakEnabled: !!program && program !== 'standard',
          })
        let model = run.agent.model || undefined
        let effort = run.agent.reasoning || undefined
        if (run.sessionId && !run.compact) {
          const saved = decode(
            mutableStruct({
              model: Schema.optional(Schema.String),
              reasoningEffort: Schema.optional(Schema.NullOr(Schema.String)),
            }),
            response,
          )
          if ((!model && saved.model) || (!effort && saved.reasoningEffort)) {
            ;({ model, effort } = await codexTurnDefaults(request, run.cwd, model ?? '', effort))
            if (!effort && saved.reasoningEffort)
              run.onActivity(
                'Codex did not report a default reasoning level for this model',
                'status',
              )
          }
          if (
            startsGoal &&
            saved.model &&
            ((model && model !== saved.model) || (effort && effort !== saved.reasoningEffort))
          ) {
            // Goal commands start their own turn and cannot use turn/start settings.
            await request('thread/settings/update', {
              threadId: thread.id,
              model,
              effort,
              serviceTier: tier,
            }).catch((error: unknown) => {
              if (!(error instanceof ResponseError && error.code === -32601)) throw error
            })
          }
        }
        clearTimeout(timeout)
        run.onStartup?.('sending-prompt')
        if (run.goal) {
          goalStatus = await codexGoal(request, thread.id, run.goal, acceptPrompt, run.onText)
          if (startsGoal && goalStatus === 'active') {
            waitForGoalTurn(true)
            awaitingTurn = false
            replayPending()
            admitTurn()
            await completed
          } else {
            turnFinished = true
          }
          succeeded = true
          return
        }
        if (run.compact) {
          await request('thread/compact/start', { threadId: thread.id })
          compactStarted = true
          acceptPrompt()
          if (compacted) resolveTurn()
          let confirmationTimeout: ReturnType<typeof setTimeout> | undefined
          try {
            await Promise.race([
              completed,
              new Promise<never>((_, reject) => {
                confirmationTimeout = setTimeout(
                  () => reject(new Error('Codex did not confirm compaction')),
                  60000,
                )
              }),
            ])
          } finally {
            clearTimeout(confirmationTimeout)
          }
          succeeded = true
          return
        }
        submitted = true
        awaitingTurn = true
        turnAcceptance = setTimeout(() => {
          rejectTurn(
            new Error('Codex did not confirm the turn start. Check the thread before retrying.'),
          )
        }, turnAcceptanceMs)
        const started = await request('turn/start', {
          threadId: thread.id,
          ...(run.outputSchema ? { outputSchema: run.outputSchema } : {}),
          ...(run.agent.approvalPolicy || run.agent.sandboxMode
            ? {
                approvalPolicy: policy.approvalPolicy,
                approvalsReviewer: policy.automaticReview ? 'auto_review' : 'user',
                sandboxPolicy:
                  policy.sandboxMode === 'workspace-write'
                    ? {
                        type: 'workspaceWrite',
                        writableRoots: [
                          run.cwd,
                          ...(run.linkedDirectories ?? [])
                            .filter((link) => link.access === 'edit')
                            .map((link) => link.path),
                        ],
                        networkAccess: false,
                        excludeTmpdirEnvVar: false,
                        excludeSlashTmp: false,
                      }
                    : {
                        type: policy.sandboxMode === 'read-only' ? 'readOnly' : 'dangerFullAccess',
                      },
              }
            : {}),
          model,
          effort,
          serviceTier: tier,
          ...(program
            ? {
                cyberAccessProgram: program,
              }
            : {}),
          input: turnInput(run),
        })
        clearTimeout(turnAcceptance)
        acceptPrompt()
        const turn = decodeResult(
          mutableStruct({
            turn: mutableStruct({
              id: Schema.String,
              status: Schema.String,
            }),
          }),
          started,
        )
        activeTurnId = turn.success ? turn.data.turn.id : undefined
        awaitingTurn = false
        admitTurn()
        // Admit requests received before the start acknowledgement before replaying terminal events.
        // Cancelled questions still return their protocol-level empty answer below.
        await Promise.resolve()
        replayPending()
        if (
          !turnFinished &&
          !goalHandoff &&
          turn.success &&
          turn.data.turn.status === 'inProgress' &&
          activeTurnId === turn.data.turn.id
        )
          bindSteer(activeTurnId)
        await completed
        if (accountTelemetry)
          await Promise.race([accountTelemetry, new Promise((resolve) => setTimeout(resolve, 250))])
        succeeded = true
      } catch (error) {
        rejectedBeforeAcceptance =
          !!run.sessionId &&
          submitted &&
          !promptAccepted &&
          !run.compact &&
          isContextRejection(error)
        if (rejectedBeforeAcceptance) {
          // Retire only this input. The loaded session still owns native jobs and
          // must continue consuming their notifications and interaction requests.
          turnFinished = true
          awaitingTurn = false
          rejectTurn(error instanceof Error ? error : new Error(String(error)))
        }
        throw error
      } finally {
        run.onSteer?.(undefined)
        clearTimeout(timeout)
        clearTimeout(turnAcceptance)
        clearTimeout(goalHandoff)
        run.signal.removeEventListener('abort', abort)
        transport.consumeNotification = undefined
        transport.rejectTransport = undefined
        child.off('error', rejectTurn)
        child.off('exit', onExit)
        if (
          (succeeded || rejectedBeforeAcceptance) &&
          run.taskId &&
          run.tools !== 'none' &&
          threadId &&
          !run.signal.aborted &&
          child.exitCode === null &&
          !transport.transportError &&
          !transport.lifetime.signal.aborted
        ) {
          transport.sessionId = threadId
          transport.initialized = initialized
          idle.set(run.taskId, transport)
          await idle.prune(releaseIdleProvider())
          if (isPrewarmEnabled() && !run.sandbox) {
            const cleanEnv = run.agent.env
              ? Object.fromEntries(
                  Object.entries(run.agent.env).filter(
                    ([key]) => !key.startsWith('DOVO_STUDIO_SERVER_'),
                  ),
                )
              : undefined
            spares.remember({
              key: spareKey,
              endpoint,
              args: [...(run.agent.args ?? []), ...providerArgs],
              cwd: tmpdir(),
              env: cleanEnv,
            })
            spares.prepare()
          }
        } else if (
          succeeded &&
          run.ephemeral &&
          !run.taskId &&
          !run.sandbox &&
          isPrewarmEnabled() &&
          !run.signal.aborted &&
          child.exitCode === null &&
          !transport.transportError &&
          !transport.lifetime.signal.aborted
        ) {
          // Reuse initialized utility processes across back-to-back Scope -> Tune/Maestro -> Title runs.
          transport.sessionId = ''
          transport.initialized = initialized
          const existingKeys = [...idleUtility.entries()].map(([slotKey]) => slotKey)
          while (existingKeys.length >= 2) {
            const oldest = existingKeys.shift()
            if (oldest) await idleUtility.release(oldest)
          }
          idleUtility.set(`utility:${++utilitySlotSequence}`, transport)
          await idleUtility.prune(releaseIdleProvider())
        } else await close(transport)
      }
    },
    prewarm: (agent) => {
      if (!isPrewarmEnabled()) return
      const endpoint = agent.endpoint || 'codex'
      const providerConfig = {
        ...(agent.cloudIntegrations !== undefined
          ? { 'features.apps': agent.cloudIntegrations === true }
          : {}),
      }
      const providerArgs = Object.entries(providerConfig).flatMap(([key, value]) => [
        '-c',
        `${key}=${value}`,
      ])
      const key = codexSpareKey(endpoint, agent.args, agent.env, providerArgs)
      spares.remember({
        key,
        endpoint,
        args: [...(agent.args ?? []), ...providerArgs],
        cwd: tmpdir(),
        env: stripVolatilePrewarmEnv(agent.env),
      })
      spares.prepare()
    },
    dispose: async () => {
      const connections = [...idle.values(), ...idleUtility.values()]
      idle.clear()
      idleUtility.clear()
      await Promise.all([...connections.map(close), spares.dispose()])
    },
  }
}
export const codexAdapter = createCodexAdapter()
