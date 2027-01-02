import { ProviderEndedTurn } from '../../execution/turn-end.js'
import { tmpdir } from 'node:os'
import { configureAcpV2 } from './acp-v2-config.js'
import { grokSteering } from './grok-steering.js'
import {
  SessionUpdate,
  RequestError,
  RequestPermissionSubject,
  type InitializeResponse,
  type NewSessionResponse,
  type ResumeSessionResponse,
} from '@agentclientprotocol/sdk/experimental/v2'
import { goalCommandText, isImageAttachment } from '@dovo/protocol'
import { AcpCompactUnsupportedError } from '../../tasks/compaction.js'
import {
  SessionForkUnsupportedError,
  type AgentRun,
  type AcpLaunch,
} from '../../execution/types.js'
import { acpMcpServers } from '../../configuration/mcp-settings.js'
import { checkedPolicyRun } from '../shared/permission-policy.js'
import {
  acpPermissionDisposition,
  acpPermissionProvider,
  mergeAcpToolCall,
} from './acp-permissions.js'
import { formQuestions } from '../shared/form-questions.js'
import {
  IdleProviders,
  releaseIdleProvider,
  stripVolatilePrewarmEnv,
} from '../../execution/warm-processes.js'
import { openAcpV2Connection, AcpV1Fallback } from './acp-v2-connection.js'
import { NativeForegroundCancelled, NativeSessionBusyError } from '../../execution/handover.js'
import { AcpV2Updates } from './acp-v2-updates.js'

type Connection = ReturnType<typeof openAcpV2Connection>
type V2Handlers = NonNullable<Parameters<typeof openAcpV2Connection>[1]>
type Session = NewSessionResponse | ResumeSessionResponse

type V2Spare = {
  key: string
  connection: Connection
  handlers: V2Handlers
  initialization: InitializeResponse
}

function acpV2SpareKey(launch: AcpLaunch) {
  const normalizedEnv = Object.entries(stripVolatilePrewarmEnv(launch.env) ?? {})
    .filter((entry): entry is [string, string] => entry[1] !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
  return JSON.stringify([launch.command, launch.args, normalizedEnv])
}

type Warm = {
  handlers: V2Handlers
  connection: Connection
  session: Session
  sessionId: string
  key: string
  image: boolean
  usesSystemPrompt: boolean
  state: {
    run: AgentRun
    updates?: AcpV2Updates
    interactions: number
    prompting: boolean
    resuming: boolean
    compact: boolean
    goal: boolean
    configOptions?: Session['configOptions']
    foreground?: string
    idle?: () => void
    cancelled?: () => void
    fail?: (message: string) => void
  }
}

function working(value: Warm) {
  return (
    value.state.interactions > 0 ||
    !!value.state.updates?.background ||
    (!!value.state.foreground && value.state.foreground !== 'idle')
  )
}

export function createAcpV2Adapter(options?: { prewarm?: boolean | (() => boolean) }) {
  const isPrewarmEnabled = () =>
    typeof options?.prewarm === 'function' ? options.prewarm() : (options?.prewarm ?? false)
  const shutdown = new WeakMap<Connection, Promise<void>>()
  const close = (connection: Connection, state: Warm['state'], sessionId?: string) => {
    const pending = shutdown.get(connection)
    if (pending) return pending
    const closing = connection.close().then(() => {
      if (sessionId) state.run.onSubagentEvent?.('dovo/session/closed', {}, sessionId)
    })
    shutdown.set(connection, closing)
    return closing
  }
  const release = (value: Warm) => close(value.connection, value.state, value.sessionId)
  const idle = new IdleProviders<Warm>(release, working)
  const spares = new IdleProviders<V2Spare>(async (spare) => {
    await spare.connection.close().catch(() => undefined)
  })
  const pendingSpares = new Set<Promise<void>>()
  const pendingSpareAborts = new Set<AbortController>()
  let spareSeq = 0
  let spareGen = 0
  let spareStopped = false
  const unavailableSpareBackoff = new Map<string, { until: number; failures: number }>()
  const SPARE_BASE_COOLDOWN_MS = 60_000
  const SPARE_MAX_COOLDOWN_MS = 5 * 60_000
  let pendingSpareKey: string | undefined
  let spareTemplate: { key: string; launch: AcpLaunch } | undefined
  const prepareSpare = (targetCount = 1) => {
    if (spareStopped || !isPrewarmEnabled() || releaseIdleProvider() || !spareTemplate) return
    const template = spareTemplate
    const desired = Math.max(1, Math.min(2, targetCount))
    let matching = 0
    for (const [slotId, existing] of [...spares.entries()]) {
      if (existing.key === template.key && !existing.connection.signal.aborted) {
        matching++
      } else {
        spares.delete(slotId)
        void existing.connection.close().catch(() => undefined)
      }
    }
    if (pendingSpares.size > 0 && pendingSpareKey !== template.key) {
      spareGen++
      for (const controller of pendingSpareAborts) controller.abort()
      pendingSpareAborts.clear()
      pendingSpares.clear()
      pendingSpareKey = undefined
    }
    const spareBackoff = unavailableSpareBackoff.get(template.key)
    if (spareBackoff && Date.now() < spareBackoff.until) return
    const needed = desired - matching - pendingSpares.size
    if (needed <= 0) return
    pendingSpareKey = template.key
    const gen = spareGen
    for (let i = 0; i < needed; i++) {
      const controller = new AbortController()
      pendingSpareAborts.add(controller)
      const promise = (async () => {
        const handlers: V2Handlers = {}
        const connection = openAcpV2Connection(
          template.launch,
          handlers,
          tmpdir(),
          controller.signal,
        )
        try {
          const initialization = await connection.initialize()
          if (
            spareStopped ||
            gen !== spareGen ||
            releaseIdleProvider() ||
            connection.signal.aborted
          ) {
            await connection.close().catch(() => undefined)
            return
          }
          unavailableSpareBackoff.delete(template.key)
          const slotId = `spare:${++spareSeq}`
          const entry: V2Spare = { key: template.key, connection, handlers, initialization }
          spares.set(slotId, entry)
          void connection.exited
            .catch(() => undefined)
            .finally(() => {
              if (spares.get(slotId) === entry) spares.delete(slotId)
            })
          await spares.prune()
        } catch {
          await connection.close().catch(() => undefined)
          if (!controller.signal.aborted && !spareStopped) {
            const prev = unavailableSpareBackoff.get(template.key)?.failures ?? 0
            const failures = prev + 1
            const delayMs = Math.min(
              SPARE_MAX_COOLDOWN_MS,
              SPARE_BASE_COOLDOWN_MS * 2 ** (failures - 1),
            )
            unavailableSpareBackoff.set(template.key, { until: Date.now() + delayMs, failures })
          }
        }
      })().finally(() => {
        pendingSpareAborts.delete(controller)
        pendingSpares.delete(promise)
      })
      pendingSpares.add(promise)
    }
  }
  const claimSpare = (key: string): V2Spare | undefined => {
    for (const [slotId, spare] of [...spares.entries()]) {
      spares.delete(slotId)
      if (spare.key === key && !spare.connection.signal.aborted && !releaseIdleProvider())
        return spare
      void spare.connection.close().catch(() => undefined)
    }
    return undefined
  }
  return {
    releaseTask: (taskId: string) => idle.release(taskId),
    prewarm: (launch: AcpLaunch) => {
      if (!isPrewarmEnabled() || launch.sandbox) return
      const cleanLaunch: AcpLaunch = {
        ...launch,
        env: stripVolatilePrewarmEnv(launch.env) ?? {},
      }
      spareTemplate = { key: acpV2SpareKey(cleanLaunch), launch: cleanLaunch }
      prepareSpare()
    },
    beforeV1: async (taskId: string) => {
      const held = idle.get(taskId)
      if (held && working(held))
        throw new NativeSessionBusyError(
          'Stop ACP background work before changing protocol versions',
        )
      await idle.release(taskId)
    },
    dispose: async () => {
      spareStopped = true
      spareGen++
      for (const controller of pendingSpareAborts) controller.abort()
      pendingSpareAborts.clear()
      const inflight = [...pendingSpares]
      pendingSpares.clear()
      const spareValues = [...spares.values()]
      spares.clear()
      const values = [...idle.values()]
      idle.clear()
      await Promise.all([
        ...values.map(release),
        ...spareValues.map((spare) => spare.connection.close().catch(() => undefined)),
        ...(inflight.length
          ? [Promise.race([Promise.allSettled(inflight), new Promise((r) => setTimeout(r, 1500))])]
          : []),
      ])
    },
    /** False means explicit v1 negotiation. No session or prompt has been sent. */
    async run(input: AgentRun, launch: AcpLaunch): Promise<boolean> {
      const run = checkedPolicyRun(input, 'acp')
      const permissionProvider = acpPermissionProvider(launch, run.agent)
      run.signal.throwIfAborted()
      const key = JSON.stringify(
        [launch, run.agent, run.tools, run.coordinatorOnly, run.cwd, run.linkedDirectories],
        (field, value: unknown) =>
          field === 'DOVO_TASK_RUN_ID' || field === 'X-Dovo-Run-Id' ? undefined : value,
      )
      const previous = run.taskId ? idle.get(run.taskId) : undefined
      if (run.taskId) idle.delete(run.taskId)
      let warm =
        previous?.key === key &&
        previous.sessionId === run.sessionId &&
        !previous.connection.signal.aborted
          ? previous
          : undefined
      if (previous && !warm) {
        if (working(previous)) {
          if (run.taskId) idle.set(run.taskId, previous)
          throw new NativeSessionBusyError(
            'Stop ACP background work before changing its session configuration',
          )
        }
        await release(previous)
      }
      const state: Warm['state'] = warm?.state ?? {
        run,
        interactions: 0,
        prompting: false,
        resuming: false,
        compact: false,
        goal: false,
      }
      state.run = run
      state.resuming = !!warm
      let sessionId = warm?.sessionId ?? run.sessionId
      let synchronized = !!warm || !run.sessionId
      let cancelling = false
      let acknowledgedCancellation = false
      const sessionUpdates = state.updates ?? new AcpV2Updates(run, () => {})
      state.updates = sessionUpdates
      sessionUpdates.attach(run)
      const interactionPhase = () => {
        if (state.prompting) return 'prompt'
        if (state.resuming && state.foreground && state.foreground !== 'idle') return 'resume'
      }
      const spareKey = acpV2SpareKey(launch)
      const prewarmed =
        !warm &&
        isPrewarmEnabled() &&
        !run.sandbox &&
        !run.sessionId &&
        !run.ephemeral &&
        run.tools !== 'none'
          ? claimSpare(spareKey)
          : undefined
      if (isPrewarmEnabled() && !run.sandbox && !run.ephemeral && run.tools !== 'none') {
        spareTemplate = {
          key: spareKey,
          launch: { ...launch, env: stripVolatilePrewarmEnv(launch.env) ?? {} },
        }
        prepareSpare()
      }
      const liveHandlers: V2Handlers = {
        permission: async ({ params, signal: withdrawn }) => {
          state.interactions++
          try {
            const owner = state.run
            const phase = interactionPhase()
            if (
              !phase ||
              params.sessionId !== sessionId ||
              owner.signal.aborted ||
              withdrawn.aborted
            )
              return { outcome: { outcome: 'cancelled' } }
            const subject = params.subject
            let operation: 'read' | 'edit' | 'execute' | 'other' = 'other'
            const toolCall =
              subject && RequestPermissionSubject.isToolCall(subject)
                ? mergeAcpToolCall(
                    state.updates?.tools.get(subject.toolCall.toolCallId),
                    subject.toolCall,
                  )
                : undefined
            if (subject && RequestPermissionSubject.isToolCall(subject)) {
              if (phase === 'prompt') state.updates?.tool(subject.toolCall, params.sessionId)
              const kind = toolCall?.kind
              operation = ['read', 'search', 'think'].includes(kind ?? '')
                ? 'read'
                : kind === 'edit'
                  ? 'edit'
                  : 'other'
            } else if (subject && RequestPermissionSubject.isCommand(subject)) operation = 'execute'
            const permissionTool = toolCall
              ? { ...toolCall, title: toolCall.title ?? params.title }
              : operation !== 'execute' && params.title
                ? { title: params.title }
                : undefined
            const disposition = await acpPermissionDisposition(
              owner,
              operation,
              permissionProvider,
              permissionTool,
            )
            const allow =
              disposition === 'allow' ||
              (disposition === 'ask' &&
                (await owner.approve(
                  params.title,
                  [params.description, JSON.stringify(toolCall ?? subject, null, 2)]
                    .filter(Boolean)
                    .join('\n'),
                  operation === 'execute' ? 'command' : undefined,
                  undefined,
                  withdrawn,
                )) !== 'deny')
            if (
              owner.signal.aborted ||
              withdrawn.aborted ||
              owner !== state.run ||
              phase !== interactionPhase()
            )
              return { outcome: { outcome: 'cancelled' } }
            const option = allow
              ? params.options.find((option) => option.kind === 'allow_once')
              : (params.options.find((option) => option.kind === 'reject_once') ??
                params.options.find((option) => option.kind === 'reject_always'))
            return {
              outcome: option
                ? { outcome: 'selected', optionId: option.optionId }
                : { outcome: 'cancelled' },
            }
          } finally {
            state.interactions--
          }
        },
        elicitation: async ({ params, signal: withdrawn }) => {
          state.interactions++
          try {
            const owner = state.run
            const phase = interactionPhase()
            if (
              !phase ||
              !('sessionId' in params) ||
              params.sessionId !== sessionId ||
              owner.signal.aborted ||
              (params.mode !== undefined && params.mode !== 'form')
            )
              return { action: 'cancel' }
            if (phase === 'prompt') owner.onPromptAccepted?.()
            owner.onEvent?.('elicitation/create', params)
            const content = await formQuestions(
              params.message,
              params.requestedSchema,
              owner,
              AbortSignal.any([owner.signal, withdrawn]),
            )
            if (
              owner.signal.aborted ||
              withdrawn.aborted ||
              owner !== state.run ||
              phase !== interactionPhase()
            )
              return { action: 'cancel' }
            return content ? { action: 'accept', content } : { action: 'decline' }
          } finally {
            state.interactions--
          }
        },
        update: (params) => {
          if (params.sessionId !== sessionId) return
          if (SessionUpdate.isStateUpdate(params.update)) {
            state.foreground = params.update.state
            synchronized = true
          }
          if (SessionUpdate.isAvailableCommandsUpdate(params.update)) {
            state.compact = params.update.availableCommands.some(
              (command) => command.name === 'compact',
            )
            state.goal = params.update.availableCommands.some((command) => command.name === 'goal')
            if (sessionId)
              state.run.onEvent?.('dovo/acp/capabilities', { sessionId, goals: state.goal })
          }
          if (SessionUpdate.isConfigOptionUpdate(params.update))
            state.configOptions = params.update.configOptions
          try {
            sessionUpdates.accept(params, state.prompting, synchronized)
          } catch (error) {
            state.fail?.(error instanceof Error ? error.message : String(error))
          }
          if (SessionUpdate.isStateUpdate(params.update) && params.update.state === 'idle') {
            if (params.update.stopReason === 'cancelled') state.cancelled?.()
            state.idle?.()
          }
        },
        idleUsage: (sid, usage) => {
          if (state.prompting && sid === sessionId && sessionUpdates.foregroundStarted)
            state.run.onEvent?.('dovo/acp/usage', { sessionId: sid, usage })
        },
      }
      const handlers = warm?.handlers ?? prewarmed?.handlers ?? liveHandlers
      Object.assign(handlers, liveHandlers)
      const connection =
        warm?.connection ??
        prewarmed?.connection ??
        openAcpV2Connection(launch, liveHandlers, run.cwd)
      run.onOwnedProcess?.(connection.child)
      if (!warm)
        void connection.exited
          .catch(async () => {
            await close(connection, state, sessionId)
            for (const [taskId, value] of idle)
              if (value.connection === connection) idle.delete(taskId)
          })
          .catch((error: unknown) => console.error('Could not close ACP v2 connection:', error))
      let retained = false
      let ephemeralDelete = false
      let abortTimer: ReturnType<typeof setTimeout> | undefined
      const cancellation = new Promise<void>((resolve) => {
        state.cancelled = () => {
          if (!cancelling) return
          acknowledgedCancellation = true
          resolve()
        }
      })
      const abort = () => {
        cancelling = true
        if (sessionId) {
          void connection.rpc.notify('session/cancel', { sessionId }).catch(() => {})
          abortTimer = setTimeout(() => {
            void connection.close()
          }, 1500)
          abortTimer.unref()
        } else void connection.close()
      }
      const registerSession = (id: string) => {
        run.onSession(id)
        run.onNativeSession?.(
          {
            foregroundCancellation: true,
            stop: async (childId) => {
              if (childId) throw new Error('Stop the ACP v2 session to stop its background work')
              try {
                await connection.control(
                  connection.rpc.request('session/close', { sessionId: id }),
                  'session close',
                )
              } finally {
                await close(connection, state, id)
                if (run.taskId && idle.get(run.taskId)?.connection === connection)
                  idle.delete(run.taskId)
              }
            },
          },
          id,
        )
      }
      const waitForIdle = async () => {
        if (!state.foreground || state.foreground === 'idle') return
        run.onActivity('Waiting for the existing ACP foreground work to finish', 'status')
        const ready = new Promise<void>((resolve) => {
          state.idle = resolve
        })
        try {
          await Promise.race([ready, connection.exited])
        } finally {
          state.idle = undefined
        }
        run.signal.throwIfAborted()
      }
      let completed = false
      const retain = () => {
        if (
          warm &&
          run.taskId &&
          !run.ephemeral &&
          run.tools !== 'none' &&
          !connection.signal.aborted
        ) {
          idle.set(run.taskId, warm)
          retained = true
        }
      }
      run.signal.addEventListener('abort', abort, { once: true })
      try {
        if (!warm) {
          let initialization
          try {
            initialization = prewarmed?.initialization ?? (await connection.initialize())
          } catch (error) {
            if (error instanceof AcpV1Fallback) return false
            throw error
          }
          const capabilities = initialization.capabilities?.session
          if (!capabilities) throw new Error('This ACP v2 agent does not support sessions')
          ephemeralDelete = !!capabilities.delete
          if (run.ephemeral && !ephemeralDelete)
            throw new Error('This ACP v2 agent cannot delete temporary sessions')
          const supportsInProcessHttpMcp =
            !!capabilities.mcp?.http || permissionProvider === 'antigravity'
          const mcpServers =
            run.tools === 'none'
              ? []
              : acpMcpServers(run.agent.resources?.mcpServers ?? [], {
                  allowInProcessHttp: supportsInProcessHttpMcp,
                }).map((server) =>
                  server.type === 'http' ? server : { ...server, type: 'stdio' as const },
                )
          for (const server of mcpServers) {
            const kind = 'type' in server ? server.type : 'stdio'
            if (
              (kind === 'stdio' && !capabilities.mcp?.stdio) ||
              (kind === 'http' && !supportsInProcessHttpMcp)
            )
              throw new Error(`This ACP v2 agent does not support ${kind} MCP servers`)
          }
          const additionalDirectories =
            capabilities.additionalDirectories && run.linkedDirectories?.length
              ? run.linkedDirectories.map((link) => link.path)
              : undefined
          const instructions = run.agent.instructions.trim()
          const usesSystemPrompt = !!instructions && !!capabilities.systemPrompt
          const sessionOptions = {
            ...(additionalDirectories ? { additionalDirectories } : {}),
            ...(usesSystemPrompt
              ? {
                  systemPrompt: {
                    mode: 'append' as const,
                    content: [{ type: 'text' as const, text: instructions }],
                  },
                }
              : {}),
          }
          const canFork = !!(capabilities as { fork?: unknown }).fork
          if (run.sessionId && run.forkSession && !canFork)
            throw new SessionForkUnsupportedError(
              'This ACP v2 agent does not advertise session/fork support.',
            )
          if (!run.sessionId) sessionUpdates.lastCostUsd = 0
          state.resuming = !!run.sessionId && !run.forkSession
          if (run.sessionId && !run.forkSession) registerSession(run.sessionId)
          const session = await connection.control(
            run.sessionId && run.forkSession
              ? (connection.rpc.request as (method: string, params: unknown) => Promise<Session>)(
                  'session/fork',
                  {
                    sessionId: run.sessionId,
                    cwd: run.cwd,
                    mcpServers,
                    ...sessionOptions,
                  },
                )
              : run.sessionId
                ? connection.rpc.request('session/resume', {
                    sessionId: run.sessionId,
                    cwd: run.cwd,
                    mcpServers,
                    ...sessionOptions,
                  })
                : connection.rpc.request('session/new', {
                    cwd: run.cwd,
                    mcpServers,
                    ...sessionOptions,
                  }),
            'session setup',
          )
          const returnedId = 'sessionId' in session ? session.sessionId : undefined
          sessionId =
            (run.forkSession ? undefined : run.sessionId) ??
            (typeof returnedId === 'string' ? returnedId : undefined)
          if (run.forkSession && sessionId) registerSession(sessionId)
          if (!sessionId) throw new Error('ACP v2 agent did not return a session id')
          state.compact =
            session.availableCommands?.some((command) => command.name === 'compact') ??
            state.compact
          state.goal =
            session.availableCommands?.some((command) => command.name === 'goal') ?? state.goal
          warm = {
            handlers,
            connection,
            session,
            sessionId,
            key,
            state,
            image: launch.authentication === 'grok' || !!capabilities.prompt?.image,
            usesSystemPrompt,
          }
          if (!run.sessionId) registerSession(sessionId)
          run.onEvent?.('dovo/acp/capabilities', { sessionId, goals: state.goal })
          const id = sessionId
          await waitForIdle()
          await configureAcpV2(
            connection,
            id,
            state.configOptions ?? session.configOptions,
            run.agent,
            run.tools === 'none',
            permissionProvider,
          )
        }
        run.signal.throwIfAborted()
        if (previous === warm) {
          registerSession(warm.sessionId)
          run.onEvent?.('dovo/acp/capabilities', { sessionId: warm.sessionId, goals: state.goal })
        }
        await waitForIdle()
        if (run.compact && !state.compact) throw new AcpCompactUnsupportedError()
        if (run.goal && !state.goal)
          throw new Error('This ACP agent does not advertise a goal command')
        if (sessionUpdates.lastCostUsd !== undefined)
          run.onEvent?.('dovo/acp/usage/baseline', {
            sessionId: warm.sessionId,
            costUsd: sessionUpdates.lastCostUsd,
          })
        let finish: (reason: string, error?: string) => void = () => {}
        const finished = new Promise<{ reason: string; error?: string }>((resolve) => {
          finish = (reason, error) => {
            if (reason !== 'error') state.prompting = false
            resolve({ reason, error })
          }
        })
        sessionUpdates.begin(run, finish)
        state.fail = (message) => finish('error', message)
        state.resuming = false
        state.prompting = true
        if (!run.compact && !run.goal && launch.authentication === 'grok')
          run.onSteer?.(
            grokSteering(
              run,
              warm.sessionId,
              () => state.run === run && state.prompting && !connection.signal.aborted,
              (params) =>
                connection.control(
                  connection.rpc.request('_x.ai/interject', params),
                  'Grok interjection',
                ),
            ),
          )
        if (!warm.image && run.attachments?.some(isImageAttachment) && run.tools === 'none')
          throw new Error('This ACP agent does not accept image input for tool-free reviews.')
        // The response only acknowledges insertion. Only a subsequent foreground idle state ends work.
        const inserted = await Promise.race([
          connection.rpc.request('session/prompt', {
            sessionId: warm.sessionId,
            prompt: [
              ...(warm.image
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
                    : warm.usesSystemPrompt
                      ? run.prompt
                      : [run.agent.instructions, run.prompt].filter(Boolean).join('\n\n'),
              },
            ],
          }),
          connection.exited,
        ]).catch(async (error: unknown) => {
          // ACP rejects a held prompt when cancel withdraws it. The rejection
          // can precede the idle snapshot that confirms foreground cancellation.
          if (!cancelling || !(error instanceof RequestError) || error.code !== -32800) throw error
          await Promise.race([cancellation, connection.exited])
          return undefined
        })
        if (!inserted) {
          if (acknowledgedCancellation && sessionUpdates.background)
            throw new NativeForegroundCancelled()
          return true
        }
        run.onPromptAccepted?.()
        if (!warm.image && run.attachments?.some(isImageAttachment))
          run.onActivity(
            'ACP v2 attachments are available as files in the prompt context.',
            'status',
          )
        const result = await Promise.race([finished, connection.exited])
        if (result.reason !== 'end_turn' && !(cancelling && result.reason === 'cancelled'))
          throw new ProviderEndedTurn(result.error ?? `ACP v2 stopped: ${result.reason}`)
        run.onTextBoundary?.()
        if (run.compact && !cancelling && !sessionUpdates.compactionCompleted)
          run.onEvent?.('dovo/compaction/completed', { sessionId })
        run.onNativeTurnEnd?.()
        completed = true
        if (acknowledgedCancellation && sessionUpdates.background)
          throw new NativeForegroundCancelled()
        return true
      } catch (error) {
        if (!run.signal.aborted && warm && working(warm) && !connection.signal.aborted) {
          retain()
          throw new NativeSessionBusyError(error instanceof Error ? error.message : String(error))
        }
        throw error
      } finally {
        if (state.prompting && sessionId) state.updates?.flush(sessionId)
        state.resuming = false
        state.prompting = false
        run.onSteer?.(undefined)
        state.fail = undefined
        state.cancelled = undefined
        clearTimeout(abortTimer)
        run.signal.removeEventListener('abort', abort)
        const keepCancelled = acknowledgedCancellation && sessionUpdates.background
        if (keepCancelled || (completed && !run.signal.aborted)) retain()
        if (retained) {
          await idle.prune(releaseIdleProvider())
        } else {
          try {
            if (sessionId && !connection.signal.aborted && !run.signal.aborted) {
              try {
                await connection.control(
                  connection.rpc.request('session/close', { sessionId }),
                  'session close',
                )
              } catch (error) {
                run.onActivity(
                  `ACP v2 session cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
                  'status',
                )
              }
            }
            if (
              run.ephemeral &&
              !run.sessionId &&
              sessionId &&
              ephemeralDelete &&
              !connection.signal.aborted
            )
              await connection.control(
                connection.rpc.request('session/delete', { sessionId }),
                'session deletion',
              )
          } finally {
            await close(connection, state, sessionId)
          }
        }
      }
    },
  }
}
