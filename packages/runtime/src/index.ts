import { serveRetrieval } from './retrieval/host.js'
import { disposeRuntimeSync } from './http/support/runtime-sync.js'
import { disposeMemoryAttribution } from './diagnostics/memory-attribution.js'
import { Housekeeping } from './agents/tasks/housekeeping.js'
import { TaskPullWatcher } from './scm/tasks/task-pulls.js'
import { Context, Data, Effect, Layer, ManagedRuntime, type Scope } from 'effect'
import { openDatabase } from './storage/database.js'
import { resumeRaceChecks } from './http/endpoints/race-comparison.js'
import { createServices, type Services } from './services.js'
import { createRuntimeServer } from './http/server.js'
import { syncCuaDaemonForSettings } from './computer-use/cua.js'
import { ExternalListener } from './http/external-listener.js'
import { LanDiscoveryResponder } from './http/lan-discovery.js'
import { errorMessage } from './errors.js'
import { startupProfile } from './diagnostics/startup-profile.js'
export { startupProfile } from './diagnostics/startup-profile.js'
export * from './server-maintenance.js'
export { recordLastCrash } from './storage/last-crash.js'
export { desktopImageSource } from './computer-use/bot-desktop.js'
export { checkAdapterUpdates, type AdapterDiagnostic } from './agents/execution/diagnostics.js'
export {
  createExternalBriefMcpServer,
  runExternalBriefMcpStdio,
  type ExternalBriefMcpOptions,
} from './briefs/external-mcp.js'

export interface RuntimeOptions {
  development?: boolean
  databasePath: string
  ownerToken: string
  host?: string
  port?: number
  external?: { host: string; port: number; enabled: boolean }
  refreshProviderPath?: () => Promise<void>
  waitForProviderPath?: () => Promise<void>
  /** While this runs, the bound listener serves readiness and workers stay paused. */
  waitForActivation?: (
    port: number,
    services: Services,
  ) => Effect.Effect<void, RuntimeStartupError, Scope.Scope>
}
export class RuntimeStartupError extends Data.TaggedError('RuntimeStartupError')<{
  readonly operation: string
  readonly cause: unknown
}> {
  get message() {
    return `Runtime ${this.operation} failed: ${errorMessage(this.cause)}`
  }
}
export class RuntimeHost extends Context.Service<
  RuntimeHost,
  {
    readonly services: Services
    readonly port: number
  }
>()('dovo/RuntimeHost') {}

const release = (close: () => void | Promise<void>) =>
  Effect.promise(async () => {
    await close()
  })

/** The host scope owns SQLite, accepted HTTP work, schedulers and native resources. */
export const runtimeLayer = (options: RuntimeOptions) =>
  Layer.effect(
    RuntimeHost,
    Effect.gen(function* () {
      const profile = startupProfile('runtime')
      profile?.('begin')
      const db = yield* Effect.acquireRelease(
        Effect.try({
          try: () => openDatabase(options.databasePath),
          catch: (cause) =>
            new RuntimeStartupError({ operation: 'database initialization', cause }),
        }),
        (db) =>
          Effect.sync(() => {
            try {
              if (!db.memory && db.open) db.pragma('optimize')
            } catch {
              // Ignore optimize failures during shutdown so close always runs.
            }
            db.close()
          }),
      )
      profile?.('database opened')
      const afterActivation: Array<() => void> = []
      let verifying = Boolean(options.waitForActivation)
      const paused =
        options.development &&
        process.env.DOVO_DEV_PAUSE_WORKERS !== '0' &&
        !!db.prepare("SELECT 1 FROM documents WHERE id!='development' LIMIT 1").get() &&
        !db.prepare("SELECT 1 FROM documents WHERE id='development'").get()
      if (options.development && !paused)
        db.prepare("INSERT OR IGNORE INTO documents VALUES('development','true')").run()
      if (paused)
        console.warn(
          'Copied development database detected. Background workflows are paused. Set DOVO_DEV_PAUSE_WORKERS=0 to resume.',
        )
      const services = yield* Effect.try({
        try: () =>
          createServices(
            db,
            options.ownerToken,
            undefined,
            options.refreshProviderPath,
            verifying ? (start) => afterActivation.push(start) : undefined,
            options.waitForProviderPath,
          ),
        catch: (cause) => new RuntimeStartupError({ operation: 'service initialization', cause }),
      })
      const startOptional = (name: string, start: () => void | Promise<void>) =>
        Effect.tryPromise({
          try: async () => {
            await start()
          },
          catch: () => new Error(`${name} is unavailable; stored data was preserved`),
        }).pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              console.error(error.message)
              services.activity.add('runtime', 'startup', error.message, {})
            }),
          ),
        )
      profile?.('services initialized')
      // Scope runs every finalizer even if one fails. This list is shutdown order;
      // register it backwards because Effect releases in last-in-first-out order.
      // Dependants stop first and SQLite remains available through the final flush.
      let titlesClosing: Promise<void> | undefined
      let tasksClosing: Promise<void> | undefined
      const closeTitles = () => (titlesClosing ??= services.titles.dispose())
      const closeTasks = () => (tasksClosing ??= services.tasks.dispose())
      const housekeeping = new Housekeeping(services)
      const taskPulls = new TaskPullWatcher(services)
      let network: ExternalListener | undefined
      let lanDiscovery: LanDiscoveryResponder | undefined
      let peerHttp: ReturnType<typeof createRuntimeServer> | undefined
      const startRetrieval = () =>
        services.retrieval.start(
          async (request) => (await serveRetrieval(services, request, true)).value,
        )
      if (!verifying && !paused) startRetrieval()
      const finalizers = [
        () => services.stateReplication.stop(),
        () => services.retrieval.stop(),
        () => housekeeping.dispose(),
        () => taskPulls.dispose(),
        () => services.pullRequestWatch.dispose(),
        () => services.pipelineWatch.dispose(),
        () => services.scheduledMoves.dispose(),
        () => services.projectTransfers.dispose(),
        () => services.threadWatch.dispose(),
        () => services.acpInstallations.dispose(),
        () => services.acpController.abort(),
        () => services.secureInputs.close(),
        () => services.pullCodeReviews.dispose(),
        () => services.botAvatars.dispose(),
        () => services.botMemoryReview.dispose(),
        () => services.botWakeups.dispose(),
        closeTitles,
        () => services.dictation.dispose(),
        closeTasks,
        () => services.sandboxes.dispose(),
        () => services.agents.dispose(),
        () => services.forges.dispose(),
        () => services.runCredentials.dispose(),
        () => services.store.usageHubs.dispose(),
        () => services.artifactFeeds.dispose(),
        () => services.dashboards.dispose(),
        () => services.studioExtensions.dispose(),
        () => services.sharedThreads.dispose(),
        () => services.mcpApps.dispose(),
        () => services.computerUseBroker.dispose(),
        () => services.sessionDesktops.dispose(),
        () => services.lockedUseProvider.dispose(),
        () => services.displaySleepGuard.dispose(),
        () => services.privateDesktop.dispose(),
        () => services.remoteDesktop.dispose(),
        () => services.backups.settle(),
        () => services.attachments.dispose(),
        () => services.serverUploads.dispose(),
        () => services.liveActivities.flush(),
        () => services.liveActivities.dispose(),
        () => services.pushNotifications.dispose(),
        () => services.deviceHosts.dispose(),
        () => services.deviceHostUploads.dispose(),
        () => services.simulators.dispose(),
        () => services.browsers.dispose(),
        () => services.desktopBrowsers.closeAll(),
        () => services.terminals.dispose(),
        () => services.questions.dispose(),
        () => services.approvals.dispose(),
        () => services.competitive.dispose(),
        () => services.pullCache.dispose(),
        () => services.runtimeScope.shutdown(),
        () => disposeRuntimeSync(services),
        () => disposeMemoryAttribution(services),
      ]
      for (const close of [...finalizers].reverse())
        yield* Effect.addFinalizer(() => release(close))
      const startResources = Effect.gen(function* () {
        yield* startOptional('Shared state replication', () => services.stateReplication.start())
        // Sandboxes wait for reconciliation. Other work can proceed during slow Docker cleanup.
        yield* startOptional('Sandboxes', () => {
          void services.sandboxes
            .reconcile()
            .catch((error: unknown) => console.error('Sandbox reconcile failed:', error))
        })
        // Playwright Chromium downloads lazily on first RemoteBrowsers launch rather than blocking boot.
      })
      if (!verifying && !paused) yield* startResources
      const http = yield* Effect.acquireRelease(
        Effect.try({
          try: () =>
            createRuntimeServer(
              services,
              Boolean(options.external),
              true,
              undefined,
              verifying ? () => verifying : undefined,
            ),
          catch: (cause) => new RuntimeStartupError({ operation: 'HTTP initialization', cause }),
        }),
        (http) =>
          Effect.gen(function* () {
            // Stop admission and cancel owned workers while accepted requests drain.
            // Waiting for HTTP first deadlocks requests awaiting those workers.
            // Capture exits so all drains finish before dependencies and SQLite close.
            services.acpController.abort()
            const results = yield* Effect.all(
              [
                Effect.exit(
                  release(() => (http.server.listening ? http.close() : http.closeSockets())),
                ),
                Effect.exit(release(() => lanDiscovery?.stop())),
                Effect.exit(release(() => network?.close())),
                Effect.exit(
                  release(async () => {
                    await services.peers.dispose()
                    if (peerHttp?.server.listening) await peerHttp.close()
                    else peerHttp?.closeSockets()
                  }),
                ),
                Effect.exit(
                  Effect.gen(function* () {
                    const schedulers = yield* Effect.all(
                      [
                        () => services.stateReplication.stop(),
                        () => services.store.usageHubs.dispose(),
                        () => services.retrieval.stop(),
                        () => services.scheduledMoves.dispose(),
                        () => services.projectTransfers.dispose(),
                        () => housekeeping.dispose(),
                        () => taskPulls.dispose(),
                        () => services.pullRequestWatch.dispose(),
                        () => services.pipelineWatch.dispose(),
                        () => services.threadWatch.dispose(),
                      ].map((close) => Effect.exit(release(close))),
                      { concurrency: 'unbounded' },
                    )
                    const workers = yield* Effect.all(
                      [
                        () => services.jobs.shutdown(),
                        () => services.checkpointApps.close(),
                        () => services.secureInputs.close(),
                        () => services.acpInstallations.dispose(),
                        () => services.pullCodeReviews.dispose(),
                        () => services.botAvatars.dispose(),
                        () => services.botMemoryReview.dispose(),
                        () => services.botWakeups.dispose(),
                        closeTitles,
                        () => services.dictation.dispose(),
                        () => services.checkouts.dispose(),
                        closeTasks,
                        () => services.computerUseBroker.dispose(),
                        () => services.lockedUseProvider.dispose(),
                        () => services.displaySleepGuard.dispose(),
                        () => services.privateDesktop.dispose(),
                        () => services.sessionDesktops.dispose(),
                        // Stops sandbox admission and drains startup cleanup before SQLite
                        // closes and a replacement runtime can start its own cleanup.
                        () => services.sandboxes.dispose(),
                      ].map((close) => Effect.exit(release(close))),
                      { concurrency: 'unbounded' },
                    )
                    for (const result of [...schedulers, ...workers]) yield* result
                  }),
                ),
              ],
              { concurrency: 'unbounded' },
            )
            for (const result of results) yield* result
          }),
      )
      yield* Effect.callback<void, RuntimeStartupError>((resume) => {
        const cleanup = () => {
          http.server.removeListener('error', error)
          http.server.removeListener('listening', listening)
        }
        const error = (cause: Error) => {
          cleanup()
          resume(Effect.fail(new RuntimeStartupError({ operation: 'listen', cause })))
        }
        const listening = () => {
          cleanup()
          resume(Effect.void)
        }
        http.server.once('error', error)
        http.server.once('listening', listening)
        http.server.listen({
          port: options.port ?? 8787,
          host: options.host ?? '127.0.0.1',
          exclusive: true,
        })
        return Effect.sync(cleanup)
      })
      const address = http.server.address()
      yield* Effect.tryPromise({
        try: http.verifyOwnership,
        catch: (cause) => new RuntimeStartupError({ operation: 'listen', cause }),
      })
      profile?.('HTTP listening')
      if (!address || typeof address === 'string')
        return yield* Effect.fail(
          new RuntimeStartupError({
            operation: 'listen',
            cause: new Error('Runtime failed to listen'),
          }),
        )
      services.terminalBrowserOpen.setOrigin(`http://127.0.0.1:${address.port}`)
      services.setLocalHttpOrigin(`http://127.0.0.1:${address.port}`)
      if (options.waitForActivation) {
        yield* options.waitForActivation(address.port, services)
        for (const start of afterActivation) start()
        startRetrieval()
        yield* startResources
        verifying = false
      }
      const external = options.external
      // Every tunnel connection is dialed from loopback; the listener resolves its device from
      // PeerConnections and refuses anything else, including other local processes.
      const peerListener = createRuntimeServer(services, false, false, (socket) =>
        services.peers.origin(socket),
      )
      peerHttp = peerListener
      yield* Effect.tryPromise({
        try: () =>
          new Promise<void>((resolve, reject) => {
            peerListener.server.once('error', reject)
            peerListener.server.listen(0, '127.0.0.1', () => {
              peerListener.server.removeListener('error', reject)
              resolve()
            })
          }),
        catch: (cause) => new RuntimeStartupError({ operation: 'internet listener', cause }),
      })
      const peerAddress = peerListener.server.address()
      const startupNetworkEffects: Array<Effect.Effect<void>> = []
      if (peerAddress && typeof peerAddress !== 'string')
        startupNetworkEffects.push(
          startOptional('Internet peer connections', () => services.peers.start(peerAddress.port)),
        )
      if (external) {
        const listener = new ExternalListener(services, external.host, external.port)
        network = listener
        services.network = listener
        if (external.enabled)
          startupNetworkEffects.push(
            Effect.promise(() =>
              listener.set(external.host, external.port, true).catch((error) => {
                console.error('External listener could not start:', error)
              }),
            ),
          )
      }
      if (startupNetworkEffects.length)
        yield* Effect.all(startupNetworkEffects, { concurrency: 'unbounded', discard: true })
      yield* Effect.sync(() => {
        services.tasks.setTaskTools(address.port, options.ownerToken, address.address)
        if (paused) return
        resumeRaceChecks(services)
        services.tasks.continueAfterRestart(
          () => services.preferences.get().autoContinueAfterRestart,
          (id) => services.jobs.ownsTask(id),
        )
        services.jobs.startScheduler()
        services.tasks.startScheduler()
        services.botMemoryReview.start()
        if (options.databasePath !== ':memory:' && services.commands.get().cuaEnabled) {
          void syncCuaDaemonForSettings(services.commands.get())
        }
        services.botWakeups.start()
        if (
          options.databasePath !== ':memory:' &&
          services.preferences.get().enableStandbyWorktrees
        ) {
          const workspace = services.store.get()
          const latestGitTask = [...workspace.tasks]
            .filter((task) => !task.archived && !task.archivedAt)
            .sort((a, b) => (b.updatedAt ?? b.createdAt).localeCompare(a.updatedAt ?? a.createdAt))
            .find((task) => {
              const repo = workspace.repositories.find((item) => item.id === task.repositoryId)
              return repo && !repo.kind
            })
          const activeRepo =
            (latestGitTask &&
              workspace.repositories.find((item) => item.id === latestGitTask.repositoryId)) ??
            workspace.repositories.find((item) => !item.kind)
          if (activeRepo) services.checkouts.maybeWarmStandby(activeRepo.id)
          const defaultAgent = workspace.agents.find(
            (agent) =>
              agent.provider === 'claude' || agent.provider === 'codex' || agent.provider === 'acp',
          )
          if (defaultAgent) services.agents.prewarm(defaultAgent, { cwd: activeRepo?.path })
        }
      })
      if (!paused && options.databasePath !== ':memory:') {
        const responder = new LanDiscoveryResponder(() => {
          const ext = services.network?.status()
          return {
            enabled: Boolean(
              ext?.enabled && services.preferences.get().enableLanDiscovery !== false,
            ),
            runtimeId: services.runtimeId,
            port: ext?.port ?? address.port,
          }
        })
        lanDiscovery = responder
        yield* startOptional('LAN mDNS discovery', () => responder.start())
      }
      if (!paused)
        for (const [name, start] of [
          ['Live activities', () => services.liveActivities.start()],
          ['Push notifications', () => services.pushNotifications.start()],
          ['MCP apps', () => services.mcpApps.start()],
          ['Artifact feeds', () => services.artifactFeeds.start()],
          ['Shared threads', () => services.sharedThreads.start()],
          ['Housekeeping', () => housekeeping.start()],
          ['Task pull watcher', () => taskPulls.start()],
          ['Pull request watcher', () => services.pullRequestWatch.start()],
          ['Pipeline watcher', () => services.pipelineWatch.start()],
          ['Thread watcher', () => services.threadWatch.start()],
          ['Scheduled thread moves', () => services.scheduledMoves.start()],
        ] as const)
          yield* startOptional(name, start)
      profile?.('workers started')
      return { services, port: address.port }
    }),
  )

/** Native/application entry boundary; callers can instead provide runtimeLayer. */
export async function startRuntime(options: RuntimeOptions): Promise<{
  services: Services
  port: number
  close: () => Promise<void>
}> {
  const runtime = ManagedRuntime.make(runtimeLayer(options))
  try {
    const host = await runtime.runPromise(RuntimeHost)
    return { ...host, close: () => runtime.dispose() }
  } catch (error) {
    await runtime.dispose()
    throw error
  }
}
export { initializeAgentDefaults } from './agents/configuration/automatic-defaults.js'

export { startStudioMcp } from './studio/mcp.js'
