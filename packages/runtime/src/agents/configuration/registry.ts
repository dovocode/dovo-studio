import { sandboxRun } from '../../sandbox/run.js'
import { homedir } from 'node:os'
import type { ManagedPolicy } from '../../policy/managed-policy.js'
import { SecretReferences } from './secret-references.js'
import { isAbsolute, join } from 'node:path'
import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { Effect } from 'effect'
import { runtimeOperation, runtimeFailure } from '../../errors.js'
import { decode } from '@dovo/protocol'
import { ExtensionHost, runClientEffect } from '@dovo/client-runtime'
import { commandsSchema, type CommandSettings, type AgentDiscovery } from '@dovo/protocol'
import type { Agent, ProviderStatus } from '@dovo/protocol'
import type { AcpLaunch, AgentAdapter } from '../execution/types.js'
import type { SandboxSession } from '../../sandbox/launcher.js'
import { ExternalSecretResolver } from '../../storage/external-secret-resolver.js'
import { ProviderLaunches } from './provider-launch.js'
import type { OutputSecretScrubber } from '../execution/secret-scrubber.js'
const expandHome = (path: string) =>
  path === '~' ? homedir() : path.startsWith('~/') ? join(homedir(), path.slice(2)) : path

const sandboxWritableDetail = (command: string) =>
  `Dovo did not run ${command} to check it, because a sandboxed thread can change that file. Dovo still starts it when a thread uses this agent.`

export class AgentRegistry {
  readonly secretReferences = new SecretReferences()
  private launches = new ProviderLaunches()
  get secretGeneration() {
    return this.secretReferences.generation
  }
  private adapters = new Map<Agent['provider'], AgentAdapter>()
  private accountEnvResolver?: (provider: AgentDiscovery['provider']) => Record<string, string>
  private externalSecretResolver?: ExternalSecretResolver
  private secretScrubber?: OutputSecretScrubber
  readonly host = new ExtensionHost()
  setAccountEnvResolver(
    resolver: (provider: AgentDiscovery['provider']) => Record<string, string>,
  ) {
    this.accountEnvResolver = resolver
  }
  setExternalSecretResolver(resolver: ExternalSecretResolver) {
    this.externalSecretResolver = resolver
  }
  setSecretScrubber(scrubber: OutputSecretScrubber) {
    this.secretScrubber = scrubber
  }
  constructor(
    private settings: () => CommandSettings = () => decode(commandsSchema, {}),
    private acpLaunch?: (id: string) => AcpLaunch,
    private policy?: ManagedPolicy,
    readonly refreshPath?: () => Promise<void>,
    private prewarmCodex: () => boolean = () => false,
    private waitForPath?: () => Promise<void>,
  ) {
    const providers = [
      ['vibe', () => import('../providers/vibe/vibe.js').then((m) => m.createVibeAdapter())],
      [
        'codex',
        () =>
          import('../providers/codex/codex.js').then((m) =>
            m.createCodexAdapter(120_000, { prewarm: () => this.prewarmCodex() }),
          ),
      ],
      ['pi', () => import('../providers/pi/pi.js').then((m) => m.createPiAdapter())],
      [
        'opencode',
        () => import('../providers/opencode/opencode.js').then((m) => m.createOpenCodeAdapter()),
      ],
      [
        'claude',
        () => import('../providers/claude/claude.js').then((m) => m.createClaudeAdapter()),
      ],
      [
        'hermes',
        () => import('../providers/hermes/hermes.js').then((m) => m.createHermesAdapter()),
      ],
      [
        'copilot',
        () => import('../providers/copilot/copilot.js').then((m) => m.createCopilotAdapter()),
      ],
      ['grok', () => import('../providers/grok/grok.js').then((m) => m.createGrokAdapter())],
      ['muse', () => import('../providers/muse/muse.js').then((m) => m.createMuseAdapter())],
      [
        'cursor',
        () => import('../providers/cursor/cursor.js').then((m) => m.createCursorAdapter()),
      ],
      [
        'acp',
        () =>
          import('../providers/acp/acp.js').then((m) =>
            m.createAcpAdapter({ prewarm: () => this.prewarmCodex() }),
          ),
      ],
    ] as const
    for (const [id, load] of providers)
      this.host.register({
        manifest: {
          id: `dovo.provider.${id}`,
          name: id,
          version: '0.1.0',
          activationEvents: [`onCommand:agent.${id}.run`],
        },
        activate: (context) =>
          Effect.gen({ self: this }, function* () {
            this.adapters.set(id, yield* runtimeOperation(load))
            context.subscriptions.push({
              dispose: () => {
                this.adapters.delete(id)
              },
            })
          }),
      })
  }
  configure<T extends AgentDiscovery>(agent: T): T {
    agent = this.policy?.configure(agent) ?? agent
    if (agent.provider === 'cursor') return { ...agent, endpoint: '' }
    const isolatedEnv =
      !agent.configDirectory && this.accountEnvResolver
        ? this.accountEnvResolver(agent.provider)
        : {}
    const mergedAccountEnv: Record<string, string> = {}
    for (const [k, v] of Object.entries(isolatedEnv)) {
      if (!(agent.env && k in agent.env)) mergedAccountEnv[k] = v
    }
    const hasAccountEnv = Object.keys(mergedAccountEnv).length > 0
    return {
      ...agent,
      ...(agent.configDirectory ? { configDirectory: expandHome(agent.configDirectory) } : {}),
      ...(hasAccountEnv && !agent.configDirectory
        ? { env: { ...mergedAccountEnv, ...agent.env } }
        : {}),
      ...(agent.configDirectory &&
      (agent.provider === 'codex' ||
        agent.provider === 'claude' ||
        agent.provider === 'hermes' ||
        agent.provider === 'pi' ||
        agent.provider === 'vibe')
        ? {
            env: {
              ...agent.env,
              [agent.provider === 'pi'
                ? 'PI_CODING_AGENT_DIR'
                : agent.provider === 'vibe'
                  ? 'VIBE_HOME'
                  : agent.provider === 'hermes'
                    ? 'HERMES_HOME'
                    : agent.provider === 'codex'
                      ? 'CODEX_HOME'
                      : 'CLAUDE_CONFIG_DIR']: expandHome(agent.configDirectory),
            },
          }
        : {}),
      endpoint: expandHome(
        (agent.provider !== 'opencode' ? agent.executablePath : undefined) ||
          agent.endpoint ||
          (agent.provider === 'hermes' ? agent.env?.HERMES_PYTHON : undefined) ||
          (agent.provider === 'opencode' ? '' : this.settings()[agent.provider]),
      ),
    }
  }
  authorize(agent: Agent) {
    return this.policy?.agent(agent) ?? agent
  }
  launch(agent: AgentDiscovery): AcpLaunch | undefined {
    if (agent.provider !== 'acp' || !agent.acpInstallationId) return undefined
    if (!this.acpLaunch) throw new Error('Managed ACP installations are unavailable')
    const launch = this.acpLaunch(agent.acpInstallationId)
    return {
      command: expandHome(agent.executablePath || launch.command),
      args: [...launch.args, ...(agent.args ?? [])],
      env: { ...launch.env, ...agent.env },
    }
  }
  getEffect(provider: Agent['provider']) {
    return Effect.gen({ self: this }, function* () {
      yield* this.host.activateEffect(`dovo.provider.${provider}`)
      const adapter = this.adapters.get(provider)
      if (!adapter)
        return yield* Effect.fail(runtimeFailure(new Error('Provider failed to activate')))
      const models = adapter.models
      const readNativeThread = adapter.readNativeThread
      const nativeSkills = adapter.nativeSkills
      const recoveredSessionIdle = adapter.recoveredSessionIdle
      const cursorRunCheckpointed = adapter.cursorRunCheckpointed
      return {
        ...(nativeSkills
          ? {
              nativeSkills: async (agent: Agent, cwd: string, signal: AbortSignal) => {
                const resolved = await this.secretReferences.resolve(this.configure(agent), signal)
                const launch = this.launch(resolved)
                const blocked = await this.sandboxWritableCommand(resolved, launch)
                if (blocked) throw new Error(sandboxWritableDetail(blocked))
                return nativeSkills(resolved, cwd, signal, launch)
              },
            }
          : {}),
        ...(cursorRunCheckpointed
          ? {
              cursorRunCheckpointed: (
                agent: Agent,
                cwd: string,
                sessionId: string,
                runId: string,
                signal: AbortSignal,
              ) =>
                this.secretReferences
                  .resolve(this.configure(agent), signal)
                  .then((resolved) =>
                    cursorRunCheckpointed(resolved, cwd, sessionId, runId, signal),
                  ),
            }
          : {}),
        ...(recoveredSessionIdle
          ? {
              recoveredSessionIdle: (
                agent: Agent,
                sessionId: string,
                workerIds: readonly string[],
                cwd: string,
                signal: AbortSignal,
              ) =>
                this.secretReferences
                  .resolve(this.configure(agent), signal)
                  .then((resolved) =>
                    recoveredSessionIdle(resolved, sessionId, workerIds, cwd, signal),
                  ),
            }
          : {}),
        ...(readNativeThread
          ? {
              readNativeThread: async (
                agent: Agent,
                id: string,
                sessionId: string | undefined,
                cwd?: string,
                sandbox?: SandboxSession,
              ) => {
                const configured = this.configure(agent)
                const resolved = await this.secretReferences.resolve(configured)
                let launch: AcpLaunch | undefined
                try {
                  launch = this.launch(resolved)
                } catch {
                  // A removed managed installation has no authoritative profile to read.
                  return undefined
                }
                return readNativeThread(resolved, id, sessionId, cwd, sandbox, launch)
              },
            }
          : {}),
        run: async (run) => {
          const managed = this.policy?.agent(run.agent) ?? run.agent
          const configuredAgent = this.configure(managed)
          let agent = await this.secretReferences.resolve(configuredAgent, run.signal)
          const registeredSecrets: string[] = []
          const trackResolvedRecord = (
            before: Readonly<Record<string, string>> | undefined,
            after: Readonly<Record<string, string>> | undefined,
          ) => {
            if (!after) return
            for (const [k, v] of Object.entries(after)) {
              if (!v || v.trim().length < 8) continue
              if (before?.[k] !== v) registeredSecrets.push(v)
            }
          }
          trackResolvedRecord(configuredAgent.env, agent.env)
          if (agent.resources?.mcpServers) {
            for (let i = 0; i < agent.resources.mcpServers.length; i++) {
              const beforeSrv = configuredAgent.resources?.mcpServers?.[i]
              const afterSrv = agent.resources.mcpServers[i]
              trackResolvedRecord(beforeSrv?.envValues, afterSrv.envValues)
              trackResolvedRecord(beforeSrv?.headerValues, afterSrv.headerValues)
            }
          }
          if (this.externalSecretResolver) {
            const preExternalEnv = agent.env
            const resolvedEnv = await this.externalSecretResolver.resolveRecordValues(agent.env)
            trackResolvedRecord(preExternalEnv, resolvedEnv)
            const mcpServers = agent.resources?.mcpServers
            const resolvedServers = mcpServers
              ? await Promise.all(
                  mcpServers.map(async (server) => {
                    const envValues = await this.externalSecretResolver!.resolveRecordValues(
                      server.envValues,
                    )
                    const headerValues = await this.externalSecretResolver!.resolveRecordValues(
                      server.headerValues,
                    )
                    trackResolvedRecord(server.envValues, envValues)
                    trackResolvedRecord(server.headerValues, headerValues)
                    return envValues === server.envValues && headerValues === server.headerValues
                      ? server
                      : {
                          ...server,
                          ...(envValues ? { envValues } : {}),
                          ...(headerValues ? { headerValues } : {}),
                        }
                  }),
                )
              : undefined
            if (
              resolvedEnv !== agent.env ||
              (resolvedServers &&
                resolvedServers.some((server, idx) => server !== mcpServers?.[idx]))
            ) {
              agent = {
                ...agent,
                ...(resolvedEnv ? { env: resolvedEnv } : {}),
                ...(agent.resources && resolvedServers
                  ? { resources: { ...agent.resources, mcpServers: resolvedServers } }
                  : {}),
              }
            }
          }
          const scrubber = this.secretScrubber
          if (scrubber) {
            for (const secret of registeredSecrets) scrubber.registerSecret(secret)
          }
          try {
            const acpLaunch = this.launch(agent)
            await this.waitForPath?.()
            if (!run.prepareSandbox) {
              const turn = this.launches.watchTurn(run.agent.id, agent, acpLaunch)
              return await adapter.run({
                ...run,
                agent,
                acpLaunch,
                onOwnedProcess: (child) => {
                  turn.owned(child)
                  run.onOwnedProcess?.(child)
                },
                onSession: (id) => {
                  turn.session()
                  run.onSession(id)
                },
              })
            }
            const sandbox = await run.prepareSandbox(agent, acpLaunch)
            run.signal.throwIfAborted()
            return await adapter.run(await sandboxRun({ ...run, agent, acpLaunch }, sandbox))
          } finally {
            if (scrubber) {
              for (const secret of registeredSecrets) scrubber.unregisterSecret(secret)
            }
          }
        },
        probe: (agent) => {
          const configured = this.configure(agent)
          this.launch(configured)
          return this.secretReferences.resolve(configured).then(async (resolved) => {
            await this.waitForPath?.()
            const launch = this.launch(resolved)
            const blocked = await this.sandboxWritableCommand(resolved, launch)
            if (!blocked) return adapter.probe(resolved, launch)
            return {
              provider: resolved.provider,
              // Only a file check: the command itself does not run.
              available:
                !isAbsolute(blocked) ||
                (await access(blocked, constants.X_OK).then(
                  () => true,
                  () => false,
                )),
              detail: sandboxWritableDetail(blocked),
            }
          })
        },
        ...(models
          ? {
              models: (agent: AgentDiscovery) => {
                const configured = this.configure(agent)
                this.launch(configured)
                return this.secretReferences.resolve(configured).then(async (resolved) => {
                  await this.waitForPath?.()
                  const launch = this.launch(resolved)
                  const blocked = await this.sandboxWritableCommand(resolved, launch)
                  if (blocked) throw new Error(sandboxWritableDetail(blocked))
                  return models(resolved, launch)
                })
              },
            }
          : {}),
      } satisfies AgentAdapter
    })
  }
  /** Check a profile and report the executable that its next turn starts. */
  async check(agent: Agent): Promise<ProviderStatus> {
    const adapter = await this.get(agent.provider)
    const status = await adapter.probe(agent)
    const resolved = await this.secretReferences.resolve(this.configure(agent))
    const launch = this.launch(resolved)
    const blocked = await this.sandboxWritableCommand(resolved, launch)
    const report = await this.launches.report(agent.id, resolved, launch, {
      available: status.available,
      ran: !blocked,
    })
    return report ? { ...status, launch: report } : status
  }
  private hostCommandWritable?: (
    command: string,
    env: Readonly<Record<string, string | undefined>>,
  ) => Promise<boolean>
  /** Container sandboxes report the commands that a sandboxed agent can change. */
  setHostCommandGuard(
    guard: (command: string, env: Readonly<Record<string, string | undefined>>) => Promise<boolean>,
  ) {
    this.hostCommandWritable = guard
  }
  /** The configured command when a sandboxed agent can change it. Availability checks and
   * model discovery must not run it on the host. */
  private async sandboxWritableCommand(agent: AgentDiscovery, launch?: AcpLaunch) {
    const command = launch?.command || agent.endpoint
    if (!command || !this.hostCommandWritable) return undefined
    return (await this.hostCommandWritable(command, { ...agent.env, ...launch?.env }))
      ? command
      : undefined
  }
  private disposed = false
  get(provider: Agent['provider']) {
    return runClientEffect(this.getEffect(provider))
  }
  /** Best-effort background warmup for providers that support prewarmed spare processes. */
  prewarm(agent: Agent, options?: { cwd?: string; claudePlugins?: string[] }) {
    if (this.disposed || !this.prewarmCodex()) return
    if (agent.provider !== 'codex' && agent.provider !== 'claude' && agent.provider !== 'acp')
      return
    void (async () => {
      await this.waitForPath?.()
      await this.host.activate(`dovo.provider.${agent.provider}`)
      if (this.disposed) return
      const adapter = this.adapters.get(agent.provider)
      if (!adapter?.prewarm) return
      const resolved = await this.secretReferences.resolve(
        this.configure(agent),
        AbortSignal.timeout(5_000),
      )
      if (this.disposed) return
      const launch = this.launch(resolved)
      const blocked = await this.sandboxWritableCommand(resolved, launch)
      if (blocked || this.disposed) return
      adapter.prewarm(resolved, { ...options, ...(launch ? { acpLaunch: launch } : {}) })
    })().catch(() => undefined)
  }
  async releaseTask(taskId: string) {
    const results = await Promise.allSettled(
      [...this.adapters.values()].map(async (adapter) => adapter.releaseTask?.(taskId)),
    )
    const failures = results.flatMap((result) =>
      result.status === 'rejected' ? [result.reason] : [],
    )
    if (failures.length) throw new AggregateError(failures, 'Could not release task providers')
  }
  async dispose() {
    this.disposed = true
    const secrets = await Promise.allSettled([this.secretReferences.close()])
    const adapters = [...this.adapters.values()]
    const results = await Promise.allSettled(adapters.map(async (adapter) => adapter.dispose?.()))
    const host = await Promise.allSettled([this.host.dispose()])
    const failures = [...secrets, ...results, ...host].flatMap((result) =>
      result.status === 'rejected' ? [result.reason] : [],
    )
    if (failures.length) throw new AggregateError(failures, 'Could not close all agent providers')
  }
}
