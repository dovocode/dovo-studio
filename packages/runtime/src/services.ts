import { isDeepStrictEqual } from 'node:util'
import { remoteMcpTool } from './studio/remote-mcp.js'
import { studioDataDirectory } from './dashboards/data-sources.js'
import { StudioExtensions } from './studio-extensions/extensions.js'
import { HarnessPlugins } from './agents/plugins/harness-plugins.js'
import { Dashboards } from './dashboards/dashboards.js'
import { BriefStore } from './storage/briefs.js'
import { BriefGitReader } from './briefs/git-reader.js'
import { BriefService } from './briefs/brief-service.js'
import { DirectorStore } from './storage/directors.js'
import { CaptainReceiptStore } from './storage/captain-receipts.js'
import { CaptainWakeCoordinator } from './agents/tasks/captain-wake.js'
import { runClientEffect } from '@dovo/client-runtime'
import {
  forgeWorkOptionsSchema,
  forgeWorkResultSchema,
  isDirector,
  SCRATCH_PROJECT_ID,
} from '@dovo/protocol'
import { QueueTemplates } from './agents/tasks/queue-templates.js'
import { piSessionStorage, recoverPiSessionCopies } from './agents/providers/pi/session-copies.js'
import { reconcileTransferOwnership } from './scm/repositories/project-transfer-fences.js'
import { LinearSettings } from './scm/work/linear-issues.js'
import { BrowserLiveTools } from './previews/browser-live-tools.js'
import { DeviceReservationStore } from './previews/device-reservations.js'
import { FleetDeltaLog } from './storage/fleet-delta.js'
import { McpActionReceiptStore } from './storage/mcp-action-receipts.js'
import { MoonshotStore } from './storage/moonshots.js'
import { RevisionCheckStore } from './storage/revision-checks.js'
import { DatabaseSpaceRecovery } from './storage/database-space.js'
import { applyBotBackup } from './agents/tasks/bot-backup.js'
import { reconcileBotItemAutoWaits } from './agents/tasks/bot-item-auto-wait.js'
import { tickScheduledBotLookArounds } from './agents/tasks/bot-look-around-runner.js'
import { maybeAutoVerifyTask } from './scm/reviews/auto-verify.js'
import { applyPendingHarness } from './agents/tasks/pending-harness.js'
import { UnattendedSpend } from './agents/tasks/spend-limit.js'
import { BotMemoryReview } from './memory/bot-review.js'
import { BotAvatars } from './agents/tasks/bot-avatar.js'
import { RuntimeDictation } from './speech/runtime-dictation.js'
import { ManagedPolicy } from './policy/managed-policy.js'
import { indexTaskInputOwners, taskRemoteHumanInputs } from '@dovo/protocol'
import { indexTaskFamilyWorking, taskIsWorking } from '@dovo/protocol'
import { PeerConnections } from './http/peer-connections.js'
import { RemoteDesktop, openDesktopDriver } from './computer-use/remote-desktop.js'
import { desktopReadiness } from './computer-use/desktop-lock.js'
import { DisplaySleepGuard } from './computer-use/display-sleep-guard.js'
import { PrivateDesktopManager } from './computer-use/private-desktop.js'
import { LockedUseProvider } from './computer-use/locked-use-provider.js'
import { bindTurnBroker, ComputerUseBroker } from './computer-use/computer-use-broker.js'
import { checkCua, resolveCuaMcpLaunch } from './computer-use/cua.js'
import {
  SessionDesktopManager,
  type PersistedSessionDesktopRecord,
} from './computer-use/session-desktops.js'
import { createDefaultMacOsSystemProbe } from './computer-use/session-desktop-macos.js'
import { familyWatchCounts } from './studio/thread-snapshot.js'
import type { ThreadWatchEntry } from '@dovo/protocol'
import { ThreadWatch } from './studio/thread-watch.js'
import { routedStudioTool } from './studio/peers.js'
import { SharedRetrieval } from './retrieval/coordinator.js'
import { RetrievalPeers } from './retrieval/peers.js'
import { ScheduledMoves } from './scm/repositories/scheduled-moves.js'
import { ProjectTransfers } from './scm/repositories/project-transfers.js'
import { enabledStudioTools } from '@dovo/protocol'
import { ModelSelection } from './agents/tasks/model-selection.js'
import { agentDiscoveryCache } from './agents/catalogs/discovery-cache.js'
import { configuredModelCatalogKey } from './agents/catalogs/model-cache.js'
import { runCredentials, type RunCredentials } from './auth/run-credentials.js'
import { permissionPolicyReadOnly } from '@dovo/protocol'
import { resolveTaskAgent } from '@dovo/protocol'
import { PullCodeReviews } from './scm/reviews/pull-code-reviews.js'
import { TaskReviews } from './scm/reviews/task-reviews.js'
import { ReviewMarks } from './scm/reviews/progress.js'
import {
  FileReviews,
  pullReviewScope,
  pullReviewFiles,
  pullReviewRevision,
} from './scm/reviews/reviews.js'
import { DeviceHosts, splitDeviceId } from './previews/device-hosts.js'
import { previewDevices } from './previews/devices.js'
import { DeviceHostUploads } from './previews/device-host-install.js'
import { DesktopBrowserStream } from './previews/desktop-browser-stream.js'
import { Memory } from './memory/memory.js'
import { RuntimeBackups } from './storage/backups.js'
import { MutationReceipts } from './storage/mutation-receipts.js'
import { McpApps } from './mcp-apps/bridge.js'
import { Artifacts } from './artifacts/artifacts.js'
import { ArtifactFeeds } from './artifacts/feeds.js'
import { SharedThreads } from './studio/shared-threads.js'
import { ScratchWorkspaces } from './scm/repositories/scratch-workspaces.js'
import { AcpInstallations } from './agents/configuration/acp-installations.js'
import type { ExternalListener } from './http/external-listener.js'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { RuntimeDefaults } from './storage/runtime-defaults.js'
import { RuntimePreferences } from './storage/runtime-preferences.js'
import { releaseManagement } from './agents/tasks/director-claims.js'
import { notifyDirectors } from './agents/tasks/director-attention.js'
import { settleThread } from './agents/tasks/settle-thread.js'
import { PushNotifications } from './notifications/push.js'
import { LiveActivities } from './notifications/live-activities.js'
import { TitleGeneration } from './agents/tasks/title-generation.js'
import { Attachments } from './storage/attachments.js'
import { ServerUploads } from './storage/server-uploads.js'
import { Activity } from './storage/activity.js'
import { migrateLegacyTelemetryTables, openTelemetryDatabase } from './storage/telemetry-db.js'
import { AgentThreadStore } from './storage/agent-thread.js'
import { PullCache } from './scm/pulls/pull-cache.js'
import { PipelineWatch } from './scm/tasks/pipeline-watch.js'
import { PullRequestWatch } from './scm/tasks/pull-request-watch.js'
import { ForgePullRequests } from './scm/forges/integration/forge-pulls.js'
import { ForgeCliAccounts } from './scm/forges/integration/forge-cli-accounts.js'
import { ForgeWork } from './scm/work/forge-work.js'
import { ForgeConnections } from './scm/forges/integration/forge-connections.js'
import { Commands } from './storage/commands.js'
import { isStandbyWorktreePath } from './scm/tasks/standby-worktrees.js'
import { TaskCheckout } from './scm/tasks/task-checkout.js'
import { AgentWidgetStore } from './storage/agent-widgets.js'
import { MdxSignalStore } from './storage/mdx-signals.js'
import { BackgroundCompactionCoordinator } from './agents/tasks/background-compaction.js'
import { TerminalBrowserOpenService } from './terminal/browser-open.js'
import type Database from 'better-sqlite3'
import { WorkspaceStore } from './storage/workspace.js'
import { SharedStateReplication } from './storage/state-replication.js'
import { Devices } from './auth/devices.js'
import { Pairing } from './auth/pairing.js'
import { GitService } from './scm/git/git.js'
import { cliRead } from './scm/git/command-read.js'
import { Terminals } from './terminal/terminals.js'
import { TerminalRecovery } from './terminal/recovery.js'
import { AgentRegistry } from './agents/configuration/registry.js'
import { Approvals } from './agents/execution/approvals.js'
import { Questions } from './agents/execution/questions.js'
import { SecureInputs } from './agent-tools/secure-input.js'
import { Tasks } from './agents/tasks/tasks.js'
import { Jobs } from './jobs/jobs.js'
import { BotWakeups } from './jobs/bot-wakeups.js'
import { resolveBotAutoWakeContext } from './agents/tasks/bot-auto-wake-context.js'
import { BotItemStore } from './storage/bot-items.js'
import { BotSuggestionStore } from './storage/bot-suggestions.js'
import { McpGatewayStore } from './mcp-oauth/gateway.js'
import { HostResourceMonitor } from './diagnostics/host-resources.js'
import { ThreadGroupStore } from './storage/thread-groups.js'
import { SessionGrantStore } from './agents/execution/session-grants.js'
import { GuestShareStore } from './storage/guest-shares.js'
import { AgentFeedbackStore } from './storage/agent-feedback.js'
import { TabSnapshotDiffStore, WorkflowEnhancementStore } from './jobs/gate-and-workflows.js'
import { Round34RuntimeStore } from './runtime-round3-4.js'
import { CompetitiveRuntimeStore } from './runtime-competitive.js'
import { BrowserTransfers } from './storage/browser-transfers.js'
import { EncryptedClipboard } from './storage/encrypted-clipboard.js'
import { DailyErgonomicsStore } from './runtime-daily-ergonomics.js'
import { LeapfrogStore } from './runtime-leapfrog.js'
import { BotIntelligenceStore } from './runtime-bot-intelligence.js'
import { ThreadWaitBarrierStore } from './agents/tasks/thread-barriers.js'
import { applyRuntimeOomProtection } from './diagnostics/oom-protect.js'
import {
  detectTerminalUsageLimit,
  TerminalAccountFailoverCoordinator,
} from './terminal/account-failover.js'
import { OutputSecretScrubber } from './agents/execution/secret-scrubber.js'
import { BrowserTakeoverRegistry } from './previews/browser-takeover.js'
import { ObservationGuard } from './previews/observation-guard.js'
import { McpSessionStates } from './agent-tools/mcp-session-states.js'
import { RuntimeCommit } from './storage/runtime-commit.js'
import { RuntimeScope } from './kernel/runtime-scope.js'
import { SnapshotProjector } from './http/support/snapshot-projector.js'
import { OperationJournal } from './kernel/operation-journal.js'
import { ToolGateway } from './kernel/tool-gateway.js'
import { DurableWaitStore } from './kernel/durable-wait.js'
import { AttemptStore } from './kernel/attempt.js'
import { ProviderDriverRegistry } from './kernel/provider-driver.js'
import { ContextLedger } from './kernel/context-ledger.js'
import { ScopedCredentialResolver } from './kernel/credential-resolver.js'
import { CheckoutCoordinator } from './kernel/checkout-coordinator.js'
import { SourceInbox } from './kernel/source-inbox.js'
import { SurfaceControl } from './kernel/surface-control.js'
import { PeerDirectory } from './kernel/peer-directory.js'
import {
  shouldCompactWhileCacheWarm,
  WarmCacheCompactionCoordinator,
} from './agents/tasks/warm-cache-compaction.js'
import { BrowserCookieImportStore } from './previews/browser-cookie-import.js'
import { LineAttributionStore } from './scm/reviews/line-attribution.js'
import { BotRoomStore } from './storage/bot-rooms.js'
import { ExternalTrustAndConnectorStore } from './connectors/external-connectors.js'
import { LocalConnectorManager } from './connectors/local-connector-runners.js'
import { completeBotRoomDispatchOnTurnEnd } from './agents/tasks/bot-room-fanout.js'
import { RepoConfigAndWorkspaceStore } from './scm/repositories/repo-config-store.js'
import { ExternalSecretResolver } from './storage/external-secret-resolver.js'
import { BotMemoryReaddGuard } from './memory/readd-guard.js'
import { ProviderAccountStore } from './agents/configuration/provider-accounts.js'
import { McpSkillsDiscoveryStore } from './agents/catalogs/mcp-skills-discovery.js'
import { SessionLifecycleStore } from './terminal/chat-handoff.js'
import { SocketTickets } from './http/support/socket-tickets.js'
import { SimulatorPreviews } from './previews/simulators.js'
import { RemoteBrowsers } from './previews/browser.js'
import {
  browserSessionEndSchema,
  decode,
  lockedUseEnrolledDeviceSchema,
  mutableArray,
  nextScheduleTime,
  type LockedUseEnrolledDevice,
  type TaskSummary,
} from '@dovo/protocol'
import { BrowserTransferStorage } from './previews/browser-transfer-storage.js'
import { errorMessage, HttpError } from './errors.js'
import { CheckpointApps } from './previews/checkpoint-app.js'
import { ThreadServers } from './previews/thread-servers.js'
import { ProjectFiles } from './scm/repositories/project-files.js'
import { Sandboxes, sandboxThreadRetention } from './sandbox/sandboxes.js'
import { threadContainerSandbox } from './sandbox/thread-terminal.js'
import { containerSandboxEnabled } from '@dovo/protocol'
import { ThreadReplicationJournal } from './storage/thread-replication-journal.js'
import { LegacyThreadArchive } from './storage/legacy-thread-archive.js'
import { TaskListUndo } from './storage/task-list-undo.js'
import { RuntimeRecordStore } from './storage/runtime-records.js'
import { RuntimeSigner } from './scm/proof-ledger.js'
import { CapabilityLeases } from './policy/capability-leases.js'
import { EgressProxy } from './policy/egress-proxy.js'
import { SovereignApps } from './sovereign-apps/sovereign-apps.js'
import { ClientVaults } from './vaults/client-vaults.js'
import { Missions } from './missions/mission-programs.js'
import { KnowledgeBrain } from './memory/knowledge-brain.js'
import { BugCapsules } from './previews/bug-capsules.js'
import { DECISION_DECK_PAUSE_ERROR, DecisionDeck } from './decision-deck/decision-deck.js'
import { Frontier } from './workflows/frontier-workflows.js'
import { TacticCommons } from './tactics/tactic-commons.js'
import { CounterfactualSovereignty } from './sovereignty/counterfactual-sovereignty.js'
import { ProtocolCompiler } from './protocol-compiler/protocol-compiler.js'
import { MeshwareFabric } from './meshware/meshware-fabric.js'
import { PeerSyncScheduler } from './sync/peer-sync-scheduler.js'
import { studioPeers } from './studio/peers.js'
import { ensureDeviceSyncKey, ensureRuntimeIdentity } from './storage/runtime-identity.js'
export function createServices(
  db: Database.Database,
  ownerToken: string,
  policy = ManagedPolicy.load(),
  refreshProviderPath?: () => Promise<void>,
  whenActive: (start: () => void) => void = (start) => start(),
  waitForProviderPath?: () => Promise<void>,
): Services {
  const runtimeId = ensureRuntimeIdentity(db)
  const deviceSyncKey = ensureDeviceSyncKey(db)
  const telemetryDb = openTelemetryDatabase(db)
  migrateLegacyTelemetryTables(db, telemetryDb)
  const activity = new Activity(telemetryDb)
  const agentThread = new AgentThreadStore(db)
  const threadServers = new ThreadServers(runtimeId)
  const commands = new Commands(db)
  const preferences = new RuntimePreferences(
    db,
    () => {
      store.update((workspace) => workspace)
      pullRequestWatch.watchSettingsChanged()
    },
    policy,
  )
  const deviceHostUploads = new DeviceHostUploads()
  const deviceHosts = new DeviceHosts(
    db,
    (id) => simulators.closeHost(id),
    () => simulators.closeAll(),
    () => deviceHostUploads.cancelAll(),
  )
  const simulators = new SimulatorPreviews({
    authorize: () => deviceHosts.assertEnabled(),
    devices: (taskId, deviceId, foreignOwner) => {
      const selected = splitDeviceId(deviceId)
      return foreignOwner || !selected.hostId
        ? previewDevices(deviceId)
        : deviceHosts.list(taskId, selected.hostId, false, selected.id)
    },
    driver: (taskId, device, authorize, signal) =>
      deviceHosts.driver(taskId, device, authorize, signal),
  })
  const defaults = new RuntimeDefaults(db)
  const acpInstallations = new AcpInstallations(
    db,
    db.name === ':memory:'
      ? join(tmpdir(), `dovo-acp-${randomUUID()}`)
      : join(dirname(resolve(db.name)), 'acp'),
  )
  let artifacts: Artifacts | undefined
  let pushNotifications: PushNotifications
  let scheduleInputNotificationCheck: (() => void) | undefined
  const taskListUndo = new TaskListUndo(db)
  const store = new WorkspaceStore(
    db,
    (change) => {
      if (change.before.tasks !== change.after.tasks)
        taskListUndo.invalidateChangedFamilies(change.after.tasks)
      activity.workspace(change)
      artifacts?.workspace(change)
      pushNotifications?.workspace(change)
    },
    { runtimeId },
  )
  activity.recoverBotConversationActivity(store)
  artifacts = new Artifacts(db, store, activity, () => preferences.get())
  const forgeCli = new ForgeCliAccounts(() => commands.get())
  const forges = new ForgeConnections(
    db,
    (id, revision) => {
      if (!store.get().repositories.some((repo) => repo.forge?.connectionId === id)) return
      store.update((workspace) => ({
        ...workspace,
        repositories: workspace.repositories.map((repo) =>
          repo.forge?.connectionId === id ? { ...repo, forge: { ...repo.forge, revision } } : repo,
        ),
      }))
    },
    forgeCli,
    (fn) => store.transaction(fn),
  )
  const mutations = new MutationReceipts(db)
  const studioChanged = () => store.bumpRevision()
  // Devices may expire during construction, before the peer service exists. Once started,
  // revocation closes encrypted streams synchronously rather than waiting for the reaper.
  let peerConnections: PeerConnections | undefined
  const devices = new Devices(
      db,
      ownerToken,
      (id) => {
        peerConnections?.internet.revoke(id)
        peerConnections?.disable(id)
        mutations.revoke(id)
        deviceHostUploads.cancelDevice(id)
        void simulators
          .closeForeignDevice(id)
          .catch((error) => console.warn('Revoked device preview cleanup failed', error))
      },
      (id, name) => {
        activity.add('pairing', id, `Device paired · ${name}`, {
          alert: 'new-device-signin',
          deviceId: id,
          deviceName: name,
        })
      },
    ),
    pairing = new Pairing(devices),
    git: GitService = new GitService(
      () => commands.get(),
      (cwd, args, result) => {
        // Do not persist either edge of routine reads. A failed read still retains
        // its command and error; writes and unknown commands retain their audit.
        if (result?.error === undefined && cliRead(args, commands.get())) return
        activity.add(
          'command',
          cwd,
          `${args[0] ?? 'command'} · ${result ? (result.error ? 'failed' : 'completed') : 'started'}`,
          { args, ...result },
        )
      },
      (connectionId, remote, cwd) => forges.gitAuthorization(connectionId, remote, cwd),
      (cwd) => pulls.githubEnvironment(cwd),
      (common, directory) => {
        if (!isStandbyWorktreePath(directory, preferences.worktreesRoot()))
          store.rememberWorktree(common, directory)
      },
      (identity) => {
        const host = identity.split('/')[0]
        const connections = forges
          .list()
          .filter((connection) => new URL(connection.baseUrl).host.toLowerCase() === host)
        return connections.length &&
          connections.every((connection) => connection.provider === 'github')
          ? 'github'
          : undefined
      },
      db.memory ? undefined : dirname(resolve(db.name)),
      () => preferences.get().enableWorktreeCopyOnWrite,
    ),
    pulls: ForgePullRequests = new ForgePullRequests(git, forges, store),
    agents = new AgentRegistry(
      () => commands.get(),
      (id) => acpInstallations.launch(id),
      policy,
      refreshProviderPath,
      () => preferences.get().enableStandbyWorktrees,
      waitForProviderPath,
    ),
    browserLiveTools = new BrowserLiveTools(),
    deviceReservations = new DeviceReservationStore(),
    fleetDelta = new FleetDeltaLog(db),
    mcpActionReceipts = new McpActionReceiptStore(db),
    moonshots = new MoonshotStore(db),
    revisionChecks = new RevisionCheckStore(db),
    runtimeRecords = new RuntimeRecordStore(db),
    proofSigner = new RuntimeSigner(runtimeRecords),
    decisionDeck = new DecisionDeck(runtimeRecords, runtimeId, studioChanged),
    egressProxy = new EgressProxy(
      runtimeRecords,
      (ref) => (/^[A-Z][A-Z0-9_]*$/.test(ref) ? process.env['DOVO_EGRESS_' + ref] : undefined),
      (prompt) => decisionDeck.enqueueEgress(prompt),
    ),
    capabilityLeases = new CapabilityLeases(runtimeRecords, studioChanged),
    knowledgeBrain = new KnowledgeBrain(runtimeRecords, { onLessonsChanged: studioChanged }),
    sovereignApps = new SovereignApps(runtimeRecords, studioChanged),
    clientVaults = new ClientVaults(runtimeRecords),
    missions = new Missions(runtimeRecords, proofSigner),
    bugCapsules = new BugCapsules(runtimeRecords),
    frontierWorkflows = new Frontier(runtimeRecords),
    tacticCommons = new TacticCommons(runtimeRecords, proofSigner, runtimeId),
    counterfactualSovereignty = new CounterfactualSovereignty(runtimeRecords),
    protocolCompiler = new ProtocolCompiler(runtimeRecords, proofSigner),
    meshwareFabric = new MeshwareFabric(db, runtimeRecords, proofSigner, runtimeId),
    peerSync = new PeerSyncScheduler(runtimeRecords, meshwareFabric, tacticCommons, () => {
      const seen = new Set<string>()
      const discovered: Array<{ id: string; name: string; address: string; token?: string }> = []
      const candidates = [
        ...(services?.retrievalPeers.list(true) ?? []),
        ...(services ? studioPeers(services).list() : []),
      ]
      for (const peer of candidates) {
        if (peer.connection.runtimeId === runtimeId) continue
        const addr = peer.connection.address?.trim()
        if (!addr || seen.has(addr)) continue
        seen.add(addr)
        discovered.push({
          id: peer.connection.runtimeId ?? peer.id,
          name: peer.name,
          address: addr,
          token: peer.connection.token,
        })
      }
      return discovered
    }),
    approvals = new Approvals(
      activity,
      store,
      preferences,
      (taskId, requestId) => {
        const task = store.get().tasks.find((item) => item.id === taskId)
        if (task) {
          services.studioExtensions.dispatchEvent('approval.requested', taskId)
          activity.remoteMcpEvents.needsInput(task, requestId, 'approval')
          fleetDelta.record({
            kind: 'approval_added',
            entityId: requestId,
            taskId,
            summary: task.title,
          })
        }
        scheduleInputNotificationCheck?.()
      },
      (taskId, requestId) => {
        const task = store.get().tasks.find((item) => item.id === taskId)
        fleetDelta.record({
          kind: 'approval_removed',
          entityId: requestId,
          taskId,
          summary: task?.title,
        })
      },
    ),
    questions = new Questions(activity, store, (taskId, requestId) => {
      const task = store.get().tasks.find((item) => item.id === taskId)
      if (task) {
        activity.remoteMcpEvents.needsInput(task, requestId, 'question')
        fleetDelta.record({
          kind: 'question_added',
          entityId: requestId,
          taskId,
          summary: task.title,
        })
      }
      scheduleInputNotificationCheck?.()
    }),
    tickets = new SocketTickets()
  store.setTaskSettlingGuard((ids) => {
    const pending = questions.list().find((question) => ids.has(question.taskId))
    if (pending)
      throw new HttpError(
        409,
        `Answer or dismiss “${pending.prompt.title}” before settling this thread.`,
      )
  })
  // Task and message activity is recorded as the store changes. Replaying the stored
  // workspace here would resurrect pruned rows and duplicate task events on every start.
  const attachments = new Attachments(db, store, activity)
  const serverUploads = new ServerUploads(db, store, activity)
  questions.setAttachments(attachments)
  questions.setSecretReferences(agents.secretReferences)
  const reviewMarks = new ReviewMarks(db)
  const pullCache = new PullCache(
    telemetryDb,
    pulls,
    store,
    (cwd, refresh) => pulls.identity(cwd, refresh),
    (detail) => {
      if (!detail.warnings.some((warning) => warning.startsWith('Files:')))
        reviewMarks.reconcile(
          pullReviewScope(detail),
          pullReviewFiles(detail),
          pullReviewRevision(detail),
        )
    },
  )
  const scratch = new ScratchWorkspaces(
    db.name === ':memory:'
      ? join(tmpdir(), `dovo-scratch-${randomUUID()}`)
      : join(dirname(resolve(db.name)), 'scratch'),
    store,
    git,
  )
  const repoConfigs = new RepoConfigAndWorkspaceStore(db)
  const checkouts = new TaskCheckout(
    store,
    git,
    () => preferences.get().branchPrefix,
    scratch,
    () => preferences.worktreesRoot(),
    () => preferences.get().enableStandbyWorktrees,
    repoConfigs,
  )
  const memoryReaddGuard = new BotMemoryReaddGuard(db)
  let sessionDesktops!: SessionDesktopManager
  const terminals = new Terminals(
    () => commands.get(),
    activity,
    (id) => threadServers.environment(id, 'terminal'),
    db.name === ':memory:' ? undefined : new TerminalRecovery(db),
    {
      whenActive,
      hostEnvironment: ({ taskId, checkoutId, repositoryId }) => ({
        ...clientVaults.shellEnvForRepository(
          store.get().tasks.some((task) => task.id === taskId)
            ? (checkouts.findExecutionRepository(taskId, checkoutId)?.id ?? repositoryId)
            : repositoryId,
        ),
        ...sessionDesktops?.launchEnvForTask(taskId),
      }),
    },
  )
  const providerAccounts = new ProviderAccountStore(
    db,
    db.name === ':memory:'
      ? join(tmpdir(), 'dovo-provider-accounts')
      : join(dirname(resolve(db.name)), 'provider-accounts'),
  )
  agents.setAccountEnvResolver((provider) => {
    const active = providerAccounts.list(provider).find((a) => a.active)
    return active && !active.isSystemDefault ? providerAccounts.launchEnvForAccount(active.id) : {}
  })
  const fileReviews = new FileReviews({ store, git, checkouts, pullCache, reviewMarks })
  const memory = new Memory(db, store, preferences, checkouts, memoryReaddGuard)
  const titles = new TitleGeneration(db, store, agents, checkouts, policy)
  const modelSelection = new ModelSelection(db, store, agents, titles, () =>
    acpInstallations.list(),
  )
  const mcpApps = new McpApps(db, store, activity, approvals, runtimeId, mcpActionReceipts)
  const tasks = new Tasks(
      store,
      git,
      agents,
      approvals,
      checkouts,
      commands,
      questions,
      attachments,
      activity,
      () => preferences.get().enableArtifacts,
      db.name === ':memory:'
        ? join(tmpdir(), 'dovo-catalog-skills')
        : join(dirname(resolve(db.name)), 'skills'),
      () => preferences.get().enablePullRequestWatching,
      () => preferences.get().enablePipelineWatching,
      (taskId) => memory.availableScopes(taskId),
      () => preferences.get().maxActiveChildAgents,
      () => deviceHosts.settings.get().enabled ?? false,
      (id, text, signal) => modelSelection.resolveEffect(id, text, signal),
      () => enabledStudioTools(preferences.get()),
      () => preferences.get().enableLinkedProjectsTool,
      () => preferences.get().enablePullRequestBabysitting,
      () => preferences.get().compactAgentTools,
    ),
    jobs = new Jobs(
      db,
      store,
      tasks,
      activity,
      (text) => titles.generate({ text }),
      git,
      policy,
      {
        defaults,
        memory,
        mcpApps,
        checkouts,
        attachments,
      },
      runtimeId,
      (repositoryId, url) => forgeWork.githubAttempt(repositoryId, url),
    )
  const sandboxes = new Sandboxes({
    runtimeId,
    root:
      db.name === ':memory:'
        ? join(tmpdir(), `dovo-sandboxes-${randomUUID()}`)
        : join(dirname(resolve(db.name)), 'sandboxes'),
    taskTools: () => tasks.taskToolsAddress(),
    ...sandboxThreadRetention(store),
    acpDistribution: (id) => acpInstallations.sandboxDistribution(id),
  })
  tasks.setSandboxes(sandboxes)
  terminals.setLaunchGuard((taskId, cwd) => tasks.requireTerminalLaunch(taskId, cwd))
  // Dovo's own Git calls in a checkout that a sandbox can write use its recorded layout.
  git.setSandboxedCheckouts((path) => sandboxes.gitLayout(path))
  agents.setHostCommandGuard((command, env) => sandboxes.hostCommandWritable(command, env))
  terminals.setSandbox({
    required: (taskId) =>
      store.get().tasks.some((task) => task.id === taskId) &&
      containerSandboxEnabled(threadContainerSandbox(store, taskId)),
    current: (taskId) => sandboxes.current(taskId),
  })
  const automaticWorkerLimit = tasks.workerLimit
  tasks.workerLimit = () =>
    Math.max(2, preferences.get().maxConcurrentWorkers || automaticWorkerLimit())
  const botMemoryReview = new BotMemoryReview(db, { store, memory, titles, tasks, activity })
  const botItems = new BotItemStore(db)
  const botSuggestions = new BotSuggestionStore(db)
  const mcpGateway = new McpGatewayStore(db)
  const hostResources = new HostResourceMonitor(
    !db.name || db.name === ':memory:' ? tmpdir() : dirname(resolve(db.name)),
  )
  const threadGroups = new ThreadGroupStore(db)
  const agentWidgets = new AgentWidgetStore(db)
  const mdxSignals = new MdxSignalStore(db, () => store.bumpRevision())
  mcpApps.setOnMcpEvents((taskId, subscriptionId, events) => {
    mdxSignals.applyMcpEvents(taskId, subscriptionId, events)
  })
  const backgroundCompaction = new BackgroundCompactionCoordinator()
  tasks.setBackgroundCompaction(backgroundCompaction)
  const terminalBrowserOpen = new TerminalBrowserOpenService(
    join(!db.name || db.name === ':memory:' ? tmpdir() : dirname(resolve(db.name)), 'browser-open'),
    () => store.bumpRevision(),
  )
  terminals.setBrowserOpen(terminalBrowserOpen)
  const sessionGrants = new SessionGrantStore()
  const guestShares = new GuestShareStore(db)
  const agentFeedback = new AgentFeedbackStore(db)
  const workflowEnhancements = new WorkflowEnhancementStore(db)
  jobs.setWorkflowEnhancements(workflowEnhancements)
  const tabSnapshotDiffs = new TabSnapshotDiffStore()
  const round34 = new Round34RuntimeStore(db)
  const competitive = new CompetitiveRuntimeStore(db)
  tasks.setCompetitive(competitive)
  approvals.setLeaseCheck((taskId, repositoryId, command) => {
    if (
      !/^(?:pnpm|npm|vitest|vp|pytest|cargo|go) (?:test|typecheck|check|lint|build)(?: [a-zA-Z0-9_./-]+)*$/.test(
        command,
      )
    )
      return false
    return capabilityLeases.evaluate({ kind: 'command', taskId, repositoryId, command }, true)
      .allowed
  })
  approvals.setWebFetchSkipChecker((url) => round34.checkWebFetchSkip(url))
  approvals.setTimeoutPolicy(() => {
    const cfg = competitive.getSmartApprovalTimeout()
    return {
      defaultTimeoutMs: cfg.enabled ? cfg.timeoutSeconds * 1000 : 10 * 60 * 1000,
    }
  })
  const encryptedBrowserLinks = new BrowserTransfers(db)
  const encryptedClipboard = new EncryptedClipboard(db)
  const dailyErgonomics = new DailyErgonomicsStore(db)
  const terminalFailover = new TerminalAccountFailoverCoordinator()
  const secretScrubber = new OutputSecretScrubber()
  agents.setSecretScrubber(secretScrubber)
  tasks.setSecretScrubber(secretScrubber, () => preferences.get().enableSecretScrubbing !== false)
  const browserTakeover = new BrowserTakeoverRegistry(db, () => store.bumpRevision())
  const observationGuard = new ObservationGuard()
  const mcpSessionStates = new McpSessionStates()
  const runtimeCommit = new RuntimeCommit(db)
  const runtimeScope = new RuntimeScope()
  const durableWaits = new DurableWaitStore(db, runtimeCommit, runtimeScope)
  runtimeScope.onDispose('durable-waits', () => durableWaits.close())
  const attempts = new AttemptStore(db, runtimeCommit)
  const providerDrivers = new ProviderDriverRegistry()
  const contextLedger = new ContextLedger(db, runtimeCommit)
  const checkoutCoordinator = new CheckoutCoordinator(db, runtimeCommit, () => store.bumpRevision())
  const sourceInbox = new SourceInbox(db, runtimeCommit)
  const surfaceControl = new SurfaceControl(db, runtimeCommit, observationGuard, () =>
    store.bumpRevision(),
  )
  const peerDirectory = new PeerDirectory(db, runtimeCommit)
  const operationJournal = new OperationJournal(db, runtimeCommit, () => store.bumpRevision())
  const toolGateway = new ToolGateway(operationJournal)
  toolGateway.register<
    { id: string; turnId: string; expectedRevision: number; viewed: boolean },
    { id: string; turnId: string; expectedRevision: number; viewed: boolean },
    { ok: true }
  >({
    key: 'tasks.viewed',
    tool: 'tasks',
    action: 'viewed',
    description: 'Mark a thread turn as viewed at an expected revision.',
    readOnly: false,
    risk: 'low',
    journal: false,
    allowedOrigins: ['app'],
    prepare: (_ctx, input) => ({
      target: { taskId: input.id, turnId: input.turnId },
      payload: { expectedRevision: input.expectedRevision, viewed: input.viewed },
      prepared: input,
    }),
    execute: (_ctx, prepared) => {
      store.markTaskViewed(prepared.id, prepared.turnId, prepared.expectedRevision, prepared.viewed)
      return { ok: true as const }
    },
  })
  const snapshotProjector = new SnapshotProjector()
  snapshotProjector.defineSection({
    key: 'browserTakeovers',
    revision: () => browserTakeover.revision,
    read: () => browserTakeover.list(),
    omitWhenEmpty: true,
  })
  snapshotProjector.defineSection({
    key: 'agentWidgets',
    revision: () => agentWidgets.revision,
    read: () => agentWidgets.list(),
    omitWhenEmpty: true,
  })
  snapshotProjector.defineSection({
    key: 'mdxSignals',
    revision: () => mdxSignals.revision,
    read: () => mdxSignals.listAll(),
    omitWhenEmpty: true,
  })
  snapshotProjector.defineSection({
    key: 'terminalBrowserOpens',
    revision: () => terminalBrowserOpen.revision,
    read: () => terminalBrowserOpen.list(),
    omitWhenEmpty: true,
  })
  snapshotProjector.defineCapability('browserTakeoverExplicitHandbackSupported', () => true)
  snapshotProjector.defineCapability('operationDecisionsSupported', () => true)
  snapshotProjector.defineCapability('durableWaitsSupported', () => true)
  snapshotProjector.defineCapability('contextDeliverySupported', () => true)
  snapshotProjector.defineCapability('scopedCredentialCheckSupported', () => true)
  snapshotProjector.defineCapability('checkpointManifestSupported', () => true)
  snapshotProjector.defineCapability('externalDeliveryStatusSupported', () => true)
  snapshotProjector.defineCapability('surfaceLeaseSupported', () => true)
  snapshotProjector.defineCapability('peerOperationReceiptsSupported', () => true)
  snapshotProjector.defineCapability('projectTransferResumeSupported', () => true)
  snapshotProjector.defineCapability('filteredSandboxNetworkSupported', () => true)
  snapshotProjector.defineCapability('terminalOutputCursorSupported', () => true)
  store.onCommitted(() => {
    runtimeCommit.recordExternalCommit('workspace')
    durableWaits.notifyTopic('workspace')
  })
  const warmCacheCompaction = new WarmCacheCompactionCoordinator()
  const applyTerminalAccountSwitch = (
    terminalId: string,
    toAccountId: string,
    toAccountLabel: string,
    provider: string,
    deferred: boolean,
  ) => {
    try {
      providerAccounts.setActiveAccount(toAccountId)
      store.bumpRevision()
      const info = terminals.getInfo(terminalId)
      activity.add(
        'terminal',
        info?.taskId ?? 'global',
        `Switched ${provider} account to "${toAccountLabel}" after usage limit`,
        { terminalId, provider, toAccountId, deferred },
      )
    } catch {
      // Ignore if the target account was removed before failover applied.
    }
  }
  terminals.setOutputObserver({
    onData: (id, chunk) => {
      round34.ptyReplay.append(id, chunk)
      dailyErgonomics.recordTerminalOutput(
        id,
        chunk,
        preferences.get().terminalShellIntegrationBlocks !== false,
      )
      if (preferences.get().enableTerminalAccountFailover) {
        const info = terminals.getInfo(id)
        const program = info?.foregroundProcess?.name ?? info?.title
        const signal = detectTerminalUsageLimit(chunk, program) ?? detectTerminalUsageLimit(chunk)
        if (signal) {
          const accounts = providerAccounts.list(signal.provider).map((account) => ({
            id: account.id,
            label: account.label,
            active: account.active,
            env: providerAccounts.launchEnvForAccount(account.id),
          }))
          const decision = terminalFailover.evaluate({
            terminalId: id,
            program: signal.provider,
            output: chunk,
            busy: info?.activity?.state === 'working',
            enabled: preferences.get().enableTerminalAccountFailover,
            accounts,
          })
          if (decision.action === 'switch-now' && decision.nextAccount && decision.state) {
            applyTerminalAccountSwitch(
              id,
              decision.nextAccount.id,
              decision.nextAccount.label,
              decision.state.provider,
              false,
            )
          }
        }
      }
    },
    onActivity: (id, info) => {
      if (info.activity?.state === 'working') return
      const deferred = terminalFailover.consumeDeferred(id)
      if (deferred) {
        applyTerminalAccountSwitch(
          id,
          deferred.toAccountId,
          deferred.toAccountLabel,
          deferred.provider,
          true,
        )
      }
    },
    onClose: (id) => {
      round34.ptyReplay.remove(id)
      dailyErgonomics.clearTerminalOutput(id)
      terminalFailover.clear(id)
    },
  })
  const leapfrog = new LeapfrogStore(db)
  const botIntelligence = new BotIntelligenceStore(db)
  const threadBarriers = new ThreadWaitBarrierStore(db)
  tasks.setAgentThread(agentThread)
  const { catalogs: modelCatalogs } = agentDiscoveryCache(db, agents)
  modelCatalogs.setOnChanged(() => store.bumpRevision())
  tasks.setTurnObserver((event) => {
    competitive.otlp.recordSpan({
      name: 'agent.turn',
      canonicalModel: event.model,
      durationMs: event.durationMs,
      costUsd: event.costUsd,
      contextWindowSize: event.contextWindowSize,
      error: event.error,
    })
    const eventId = competitive.appendStreamEvent(event.taskId, {
      status: event.status,
      durationMs: event.durationMs,
    })
    competitive.recordCarriedTurn({
      taskId: event.taskId,
      runId: event.runId,
      status: event.status,
      lastEventId: eventId,
      ...(event.storedAnswer ? { storedAnswer: event.storedAnswer } : {}),
    })
    if (event.parentTaskId) {
      competitive.recordChildWakeup({
        childTaskId: event.taskId,
        parentTaskId: event.parentTaskId,
        outcome: event.status === 'failed' ? 'failed' : 'completed',
        summary: event.error ?? `Child turn ${event.status} in ${event.durationMs}ms`,
        wokeParent: true,
      })
    }
    const stopTask = store.get().tasks.find((t) => t.id === event.taskId)
    const resolvedStopAgent = stopTask
      ? resolveTaskAgent(stopTask, store.agentsFor(stopTask.repositoryId))
      : undefined
    if (stopTask && event.model && event.model !== 'Multiple models' && resolvedStopAgent) {
      try {
        const catalogKey = configuredModelCatalogKey(
          resolvedStopAgent,
          agents,
          acpInstallations.list(),
        )
        modelCatalogs.observeExecutedModel(catalogKey, event.model)
      } catch {
        // Ignore unlaunchable or removed ACP installations.
      }
    }
    if (event.status === 'completed' && !event.compacted && stopTask && resolvedStopAgent) {
      const nowMs = Date.now()
      const candidateDueTimes: number[] = []
      if (stopTask.origin) {
        const flow = store.get().automations.find((a) => a.id === stopTask.origin && a.enabled)
        if (flow) {
          for (const node of flow.nodes) {
            if (node.data.kind === 'trigger' && node.data.trigger === 'schedule') {
              try {
                candidateDueTimes.push(
                  nextScheduleTime(node.data.schedule, node.data.timezone, new Date(nowMs)),
                )
              } catch {
                // Ignore invalid schedules.
              }
            }
          }
        }
      }
      if (stopTask.bot) {
        for (const wakeup of botWakeups.list(stopTask.id)) {
          if (!wakeup.enabled) continue
          const wakeMs = wakeup.wakeAt ? Date.parse(wakeup.wakeAt) : Number.NaN
          if (Number.isFinite(wakeMs) && wakeMs > nowMs) {
            candidateDueTimes.push(wakeMs)
          } else if (wakeup.kind === 'recurring' && wakeup.schedule && wakeup.timezone) {
            try {
              candidateDueTimes.push(
                nextScheduleTime(wakeup.schedule, wakeup.timezone, new Date(nowMs)),
              )
            } catch {
              // Ignore invalid recurring schedules.
            }
          }
        }
      }
      const nextDueMs = candidateDueTimes.length ? Math.min(...candidateDueTimes) : undefined
      const summary = store.taskSummary(stopTask.id)
      const warmDecision = shouldCompactWhileCacheWarm({
        enabled: preferences.get().enableWarmCacheCompaction,
        provider: resolvedStopAgent.provider,
        task: {
          ...summary,
          messageCount: summary.history.messages,
        },
        nextDueMs,
        nowMs,
      })
      if (warmDecision.shouldCompact && warmCacheCompaction.claim(stopTask.id, event.runId)) {
        activity.add(
          'agent',
          stopTask.id,
          'Running quiet warm-cache compaction before prompt cache expires',
          { runId: event.runId, nextDueMs },
        )
        void tasks
          .send(stopTask.id, `warm-compact:${event.runId}`, '/compact', [], {
            kind: 'system',
            label: 'Warm-cache compaction',
          })
          .catch(() => {
            warmCacheCompaction.clear(stopTask.id)
          })
      }
    }
    const stopCwd = stopTask?.repositoryId
      ? store.get().repositories.find((r) => r.id === stopTask.repositoryId)?.path
      : undefined
    void competitive
      .runManagedHooks('Stop', {
        taskId: event.taskId,
        cwd: stopCwd,
        status: event.status,
      })
      .then((results) => {
        for (const r of results) {
          if (r.notifyUser && r.message) {
            activity.add(
              'agent',
              event.taskId,
              `Managed Stop hook "${r.hookId}" exited ${r.exitCode}`,
              {
                message: r.message,
                sendToAgent: r.sendToAgent,
              },
            )
          }
        }
      })
      .catch(() => {})
  })
  if (preferences.get().oomProtectRuntime) {
    applyRuntimeOomProtection()
  }
  const browserCookieImports = new BrowserCookieImportStore(db)
  const lineAttributions = new LineAttributionStore(db)
  const botRooms = new BotRoomStore(db)
  const externalTrust = new ExternalTrustAndConnectorStore(db)
  const localConnectors = new LocalConnectorManager(db)
  const botWakeups = new BotWakeups({
    store,
    tasks,
    activity,
    botIntelligence,
    botItems,
    resolveContext: (botId) => {
      const botTask = store.get().tasks.find((item) => item.id === botId)
      if (!botTask?.bot || botTask.archivedAt) return undefined
      return resolveBotAutoWakeContext(
        {
          store,
          mcpGateway,
          localConnectors,
          botSuggestions,
          hostResources,
          botIntelligence,
          preferences,
        },
        botTask,
      )
    },
  })
  const externalSecrets = new ExternalSecretResolver()
  agents.setExternalSecretResolver(externalSecrets)
  const credentialResolver = new ScopedCredentialResolver(
    agents.secretReferences,
    externalSecrets,
    secretScrubber,
  )
  const mcpSkillsDiscovery = new McpSkillsDiscoveryStore(db)
  const sessionLifecycle = new SessionLifecycleStore(db)
  const botAvatars = new BotAvatars({
    store,
    agents,
    defaults,
    approvals,
    mutations,
    tasks,
    acpInstallations,
  })
  const secureInputs = new SecureInputs(
    () => {
      activity.add('integration', 'secure-input', 'Secure input state changed', {})
      scheduleInputNotificationCheck?.()
    },
    (taskId, runId, id, status, cancelledBy) =>
      tasks.reportSecureInput(taskId, runId, id, status, cancelledBy),
  )
  tasks.setSecureInputs(secureInputs)
  const pullCodeReviews = new PullCodeReviews(db, { store, pulls, titles, activity, git })
  const taskReviews = new TaskReviews(db, {
    store,
    tasks,
    git,
    checkouts,
    activity,
    revisionChecks,
    counterfactualSovereignty,
  })
  tasks.setMcpApps(mcpApps)
  tasks.setMcpGateway(mcpGateway, () => preferences.get().enableMcpGateway)
  mcpApps.setConnectionPooling(mcpGateway, () => preferences.get().enableMcpConnectionPooling)
  tasks.setServerEnvironment(
    (id, sandboxed) => ({
      ...threadServers.environment(id, 'agent'),
      ...(!sandboxed &&
        clientVaults.shellEnvForRepository(checkouts.findExecutionRepository(id)?.id)),
    }),
    (id, child) => {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
      const unregister = threadServers.registerProcess(id, child.pid, 'agent')
      child.once('exit', unregister)
      child.once('close', unregister)
    },
  )
  mcpApps.setSendMessage((taskId, messageId, text) =>
    tasks.send(taskId, messageId, text, [], { kind: 'system', label: 'MCP app' }),
  )
  const liveActivities = new LiveActivities(
    db,
    store,
    devices,
    (id) =>
      approvals.list().some((item) => item.taskId === id) ||
      secureInputs.list().some((item) => item.taskId === id) ||
      questions.list().some((item) => item.taskId === id),
  )
  pushNotifications = new PushNotifications(db, store, devices, () => {
    const tasks = store.get().tasks
    const owner = indexTaskInputOwners(tasks)
    const titles = new Map(tasks.map((task) => [task.id, task.title]))
    function byOwner<T extends { taskId: string }>(items: readonly T[]) {
      const grouped = new Map<string, T[]>()
      for (const item of items) {
        const id = owner(item.taskId)
        const list = grouped.get(id)
        if (list) list.push(item)
        else grouped.set(id, [item])
      }
      return grouped
    }
    const secure = byOwner(secureInputs.list())
    const questionsByOwner = byOwner(questions.list().filter((item) => item.routing !== 'parent'))
    const approvalsByOwner = byOwner(approvals.list())
    return (task) => {
      const id = task.id
      return [
        ...(secure.get(id) ?? []).map((item) => ({
          id: item.id,
          type: 'question' as const,
          preview: 'Secure input requested. Open Studio to review the destination.',
        })),
        ...taskRemoteHumanInputs(task).map((input) => ({
          id: `${input.runtimeIdentity}:${input.id}`,
          type: input.kind,
          preview: `For child thread ${input.threadTitle}: ${input.title}`,
        })),
        ...(questionsByOwner.get(id) ?? []).map((question) => ({
          id: question.id,
          type: 'question' as const,
          prompt: question.prompt,
          preview: [
            ...(question.taskId === id
              ? []
              : [`For child thread ${titles.get(question.taskId) ?? 'Child thread'}`]),
            question.prompt.title,
            ...question.prompt.questions.filter((q) => !q.secret).map((q) => q.question),
          ].join(' · '),
        })),
        ...(approvalsByOwner.get(id) ?? []).map((approval) => ({
          id: approval.id,
          type: 'approval' as const,
          preview:
            approval.taskId === id
              ? approval.title
              : `For child thread ${titles.get(approval.taskId) ?? 'Child thread'}: ${approval.title}`,
        })),
      ]
    }
  })
  let inputCheckQueued = false
  let pushDisposed = false
  let liveDisposed = false
  let actionableInputs = new Set<string>()
  let lastApprovalRevision = approvals.revision
  let lastQuestionRevision = questions.revision
  let lastSecureInputRevision = secureInputs.revision
  scheduleInputNotificationCheck = () => {
    if (inputCheckQueued || (pushDisposed && liveDisposed)) return
    inputCheckQueued = true
    queueMicrotask(() => {
      inputCheckQueued = false
      if (pushDisposed && liveDisposed) return
      const approvalRevision = approvals.revision
      const questionRevision = questions.revision
      const secureInputRevision = secureInputs.revision
      if (
        approvalRevision === lastApprovalRevision &&
        questionRevision === lastQuestionRevision &&
        secureInputRevision === lastSecureInputRevision
      ) {
        return
      }
      lastApprovalRevision = approvalRevision
      lastQuestionRevision = questionRevision
      lastSecureInputRevision = secureInputRevision
      const currentTasks = store.get().tasks
      if (currentTasks.some((t) => isDirector(t) && !t.archived && !t.archivedAt && !t.replica)) {
        const inputs = [
          ...questions.list().filter((q) => q.routing !== 'parent'),
          ...approvals.list(),
          ...secureInputs.list(),
        ]
        const previous = actionableInputs
        actionableInputs = new Set(inputs.map((input) => input.id))
        for (const input of inputs) {
          if (previous.has(input.id)) continue
          const task = currentTasks.find((t) => t.id === input.taskId)
          if (task) notifyDirectors(services, task, input.id, 'needs-input')
        }
      } else if (actionableInputs.size > 0) {
        actionableInputs = new Set()
      }
      pushNotifications.notifyInputChange()
      liveActivities.notifyInputChange()
    })
  }
  const unsubscribeInputActivity = activity.onRecorded((kind) => {
    if (kind === 'approval' || kind === 'question') scheduleInputNotificationCheck?.()
  })
  const releaseInputActivity = () => {
    if (pushDisposed && liveDisposed) unsubscribeInputActivity()
  }
  pushNotifications.onDispose(() => {
    pushDisposed = true
    releaseInputActivity()
  })
  liveActivities.onDispose(() => {
    liveDisposed = true
    releaseInputActivity()
  })
  const retrievalPeers = new RetrievalPeers(
    db,
    devices,
    () => preferences.get().enableStudioPeerRegistration,
  )
  const retrieval = new SharedRetrieval(
    telemetryDb,
    () => ({
      id: runtimeId,
      role: preferences.get().runtimeIcon,
      enabled: preferences.get().enableSharedRetrieval !== false,
      preferredHost: preferences.get().preferredRetrievalHost,
    }),
    () => retrievalPeers.list(),
  )
  git.retrieval = retrieval
  pulls.communication = retrieval
  const forgeWork = new ForgeWork(db, store, git, forges, pulls, () => commands.get())
  const linearSettings = new LinearSettings(db)
  const briefStore = new BriefStore(db)
  const briefs = new BriefService(
    briefStore,
    new BriefGitReader(() => commands.get().git),
    {
      listTasks: () => store.get().tasks.map((task) => store.taskSummary(task.id)),
      listRepositories: () => store.get().repositories,
      getTask: (taskId) => {
        try {
          return store.taskSummary(taskId)
        } catch {
          return undefined
        }
      },
      bindTaskToBrief: (taskId, briefId) => {
        try {
          store.updateTask(taskId, (current) => ({ ...current, briefId }))
        } catch {
          // Ignore if task no longer exists.
        }
      },
      enqueueUpdate: async ({ taskId, messageId, text, wakeIdle }) => {
        try {
          const current = store.taskSummary(taskId)
          await runClientEffect(
            tasks.sendEffect(
              taskId,
              messageId,
              text,
              [],
              false,
              false,
              undefined,
              { kind: 'user' },
              false,
              !wakeIdle && current.status !== 'running',
              true,
            ),
          )
          return true
        } catch {
          return false
        }
      },
      spawnWorkItemThread: async ({ brief, workItem, prompt, execution }) => {
        const defaultAgentId = store.get().agents[0]?.id ?? ''
        const created = tasks.create({
          title: workItem.title,
          briefId: brief.id,
          agentId: defaultAgentId,
          repositoryId: brief.repositoryId ?? SCRATCH_PROJECT_ID,
          execution,
          objective: '',
        })
        await runClientEffect(
          tasks.sendEffect(created.id, randomUUID(), prompt, [], false, false, undefined, {
            kind: 'user',
          }),
        )
        return { taskId: created.id }
      },
    },
    artifacts,
    {
      createIssue: async ({ repositoryId, provider, title, body, issueType, linearTeamId }) => {
        if (provider === 'linear') {
          return await linearSettings.createIssue({
            title,
            description: body,
            teamId: linearTeamId,
          })
        }
        const rawOptions = await forgeWork.request(repositoryId, 'options', {})
        const options = decode(forgeWorkOptionsSchema, rawOptions)
        if (!options.issues) {
          throw new HttpError(
            400,
            options.issueNotice ??
              'This project forge does not support native issue creation. Link an external issue or choose Linear.',
          )
        }
        const rawCreated = await forgeWork.request(repositoryId, 'issues/create', {
          title,
          body,
          ...(issueType ? { issueType } : {}),
        })
        const created = decode(forgeWorkResultSchema, rawCreated)
        return {
          provider: options.provider,
          issueId: created.id ?? randomUUID(),
          title,
          url: created.url ?? '',
        }
      },
    },
  )
  tasks.setBriefs(briefs)
  const directors = new DirectorStore(db)
  const captainReceipts = new CaptainReceiptStore(db, {
    targetedCrew: (child) => directors.targetedCrew(child, services.runtimeId, store.get().tasks),
    brief: (id) => briefs.getDetail(id),
    program: (id) => missions.read(id).program,
  })
  tasks.setCaptainReceipts(captainReceipts)
  const captainWake = new CaptainWakeCoordinator(
    db,
    () => {
      if (!db.open || services.acpController.signal.aborted) return
      tasks.resumeSubagentInbox()
    },
    {},
    (id) => {
      const task = store.get().tasks.find((t) => t.id === id)
      const managed = task?.captain?.attached?.filter((ref) => ref.mode === 'managed')
      if (!task?.captain?.enabled || task.archived || task.archivedAt || !managed?.length) return
      if ((task.subagentInbox?.length ?? 0) >= 100) return
      tasks.queue.addSubagentResult(
        id,
        'director-claim:' + randomUUID(),
        'Managed threads updated. Review director_crew_status before steering workers.',
        'director-claim',
      )
      tasks.resumeSubagentInbox()
    },
  )
  tasks.setCaptainWake(captainWake, (task, runId) =>
    notifyDirectors(services, task, runId, task.status),
  )
  tasks.setCaptainMissionGate((task) => {
    const programId = task.captain?.missionProgramId
    if (!programId) return { allow: true }
    try {
      const outcome = missions.run(
        services,
        {
          action: 'check_gate',
          programId,
          gateAction: 'autonomous_step',
          estimatedSpendUsd: 0,
        },
        task.repositoryId,
        { reserve: true },
      )
      if ('decision' in outcome && outcome.decision !== 'allow') {
        return { allow: false, reason: outcome.reason ?? outcome.decision }
      }
      return { allow: true }
    } catch (error) {
      return { allow: false, reason: errorMessage(error) }
    }
  })
  let knownRepoIds = new Set(store.get().repositories.map((repo) => repo.id))
  store.onCommitted(() => {
    const currentIds = new Set(store.get().repositories.map((repo) => repo.id))
    for (const prevId of knownRepoIds) {
      if (!currentIds.has(prevId)) briefStore.detachRepository(prevId)
    }
    knownRepoIds = currentIds
  })
  const pullRequestWatch = new PullRequestWatch(db, {
    pulls,
    store,
    preferences,
    pullCache,
    tasks,
    activity,
    providerAccounts,
  })
  forgeWork.retrieval = retrieval
  retrieval.onInvalidate = (scope) => {
    forgeWork.invalidateShared()
    if (!scope?.provider || scope.provider === 'github') {
      const repos = store.get().repositories
      const matched = scope?.instance
        ? repos.filter(
            (repo) =>
              repo.pullIdentity?.includes(scope.instance!) ||
              repo.gitIdentity?.includes(scope.instance!) ||
              repo.path.includes(scope.instance!),
          )
        : []
      if (matched.length > 0 && matched.length < repos.length) {
        for (const repo of matched) pullCache.invalidate(repo.path)
      } else {
        // Include bound URLs and worktrees which may no longer have a workspace row.
        pullCache.invalidateAll()
      }
    }
  }
  const pipelineWatch = new PipelineWatch(db, {
    pulls,
    store,
    preferences,
    forgeWork,
    tasks,
    activity,
  })
  const threadWatch = new ThreadWatch(
    db,
    { store, preferences, tasks },
    (parentId, runtimeId, threadId, policy) =>
      routedStudioTool(
        services,
        parentId,
        'threads',
        { action: 'snapshot', id: threadId },
        runtimeId,
        () => {},
        policy,
        undefined,
        true,
      ),
    (parentId, runtimeId, threadId, policy) =>
      routedStudioTool(
        services,
        parentId,
        'threads',
        { action: 'stop', id: threadId },
        runtimeId,
        () => {},
        policy,
      ),
    (moveId, result) =>
      services.projectTransfers.deliverWatchResult(moveId, {
        ...result,
        sourceRuntimeId: services.runtimeId,
      }),
  )
  tasks.onStopChildren = (parentId) => threadWatch.requestChildStop(parentId)
  // Older runtimes retained watches on settled threads; do not resume those after an upgrade.
  pullRequestWatch.reconcile(store.get().tasks)
  pipelineWatch.reconcile(store.get().tasks)
  mdxSignals.reconcile(new Set(store.get().tasks.map((task) => task.id)), { notify: false })
  store.setTaskWatchLifecycle((entries, agents) => {
    const pulls = pullRequestWatch.reconcile(entries)
    const pipelines = pipelineWatch.reconcile(entries)
    mdxSignals.reconcile(new Set(entries.map((task) => task.id)), { notify: false })
    const settings = preferences.get()
    const remote = threadWatch.reconcile(entries, agents)
    const pipelineCounts = pipelineWatch.countsByTask(),
      pullCounts = pullRequestWatch.countsByTask()
    const counts = new Map(
      entries.map((task) => {
        const pipelines = pipelineCounts.get(task.id) ?? { active: 0, failures: 0 }
        const pulls = pullCounts.get(task.id) ?? { active: 0, failures: 0 }
        const result = {
          pipelines: permissionPolicyReadOnly(resolveTaskAgent(task, agents))
            ? 0
            : pipelines.active,
          pullRequests: permissionPolicyReadOnly(resolveTaskAgent(task, agents)) ? 0 : pulls.active,
          failures: pipelines.failures + pulls.failures,
        }
        return [
          task.id,
          {
            runtimeId,
            threadId: task.id,
            attention: [],
            watches: result,
            phase: 'completed',
            revision: '',
          } satisfies ThreadWatchEntry,
        ] as const
      }),
    )
    const rolled = familyWatchCounts(
      entries,
      counts,
      settings.enableStudioThreads ? remote : new Map(),
      runtimeId,
    )
    const familyWorking = indexTaskFamilyWorking(
      entries.map((task) => ({ ...task, threadWatches: remote.get(task.id) })),
    )
    const waitingBarrierTasks = threadBarriers.waitingDestinationTaskIds()
    return entries.map((task) => {
      const threadWatches = remote.get(task.id)
      const rolledCounts = rolled.get(task.id)
      const watchCounts =
        rolledCounts &&
        (rolledCounts.pipelines || rolledCounts.pullRequests || rolledCounts.failures)
          ? rolledCounts
          : undefined
      const remoteWaiting = threadWatches?.some(
        (watch) =>
          watch.status === 'watching' &&
          !watch.paused &&
          (watch.offline || watch.snapshot?.phase !== 'completed'),
      )

      const waitingOnBarrier = waitingBarrierTasks.has(task.id)
      const waiting =
        !task.archived &&
        !task.archivedAt &&
        !task.runPhase &&
        !task.activeRunId &&
        !taskIsWorking({ ...task, threadWatches }) &&
        (waitingOnBarrier ||
          ((task.status === 'review' || task.status === 'done') &&
            !task.queue?.length &&
            !task.draft.trim() &&
            !task.draftAttachments?.length &&
            !task.error &&
            (familyWorking(task.id) ||
              (!permissionPolicyReadOnly(resolveTaskAgent(task, agents)) &&
                ((settings.enablePullRequestWatching && pulls.has(task.id)) ||
                  (settings.enablePipelineWatching && pipelines.has(task.id)) ||
                  (settings.enableStudioThreads && remoteWaiting) ||
                  !!(watchCounts?.pipelines || watchCounts?.pullRequests))))))
      if (
        !!task.waitingForFeedback === waiting &&
        isDeepStrictEqual(task.threadWatches, threadWatches) &&
        isDeepStrictEqual(task.watchCounts, watchCounts)
      )
        return task
      return { ...task, waitingForFeedback: waiting || undefined, threadWatches, watchCounts }
    })
  })

  const browserTransfers = new BrowserTransferStorage(
    db.name === ':memory:' ? undefined : join(dirname(resolve(db.name)), 'browser-transfers'),
  )
  whenActive(() => {
    // Recover staging and transcripts only after the selected database can no longer roll back.
    void browserTransfers.recover().catch((error: unknown) => {
      console.error('Could not remove stale browser transfers', error)
      try {
        activity.add(
          'integration',
          'browser-transfers',
          'Could not remove stale browser transfers',
          {
            error: errorMessage(error),
          },
        )
      } catch {
        // The database may already be closed by a short-lived runtime; the log above remains.
      }
    })
    void recoverPiSessionCopies(piSessionStorage(db), store, Date.now()).catch((error: unknown) => {
      console.error('Could not remove private Pi transcripts of deleted threads', error)
    })
  })
  const runAutoWaitReconcile = () => {
    const out = reconcileBotItemAutoWaits(botItems, store.get().tasks, jobs.list())
    if (out.updatedCount > 0) store.bumpRevision()
  }
  tasks.onTurnFailed = async (id, turnId) => {
    try {
      const failed = store.taskSummary(id)
      const paused = decisionDeck.record(
        id,
        failed.history.latestTurn?.error ?? failed.error ?? 'Turn failed',
        failed.history.latestTurn?.estimatedCostUsd,
        'turn',
      )
      if (!paused) await applyBotBackup(services, id, turnId)
    } finally {
      completeBotRoomDispatchOnTurnEnd(services, id)
      runAutoWaitReconcile()
    }
  }
  const indexCompletedTurn = async (task: TaskSummary, turnId: string) => {
    if (task.example || task.replica) return
    const repo = store.get().repositories.find((item) => item.id === task.repositoryId)
    if (!repo || repo.kind || repo.archived) return
    const scope = clientVaults.scope(task.repositoryId)
    if (task.delegation) {
      const checkout = checkouts.findExecutionRepository(task.id)
      if (!checkout || clientVaults.scope(checkout.id).vaultId !== scope.vaultId) return
    }
    const turn = store.taskTurn(task.id, turnId)
    if (turn && turn.status !== 'completed') return
    const reply = turn
      ? store.taskMessage(task.id, turn.assistantId)
      : store
          .historyPage(task.id, undefined, false)
          ?.messages.slice()
          .reverse()
          .find((m) => m.turnId === turnId && m.role === 'assistant')
    await knowledgeBrain.indexTurn(
      scope,
      {
        taskId: task.id,
        turnId,
        title: task.title,
        text: reply?.role === 'assistant' ? reply.text : '',
        paths: (turn?.checkpoint?.files ?? task.files).slice(0, 12).map((file) => file.path),
      },
      (value) => secretScrubber.scrub(value, true),
    )
  }
  tasks.onTurnCompleted = async (id, turnId) => {
    try {
      const completedTask = store.taskWithFiles(id)
      setImmediate(() => {
        if (db.open)
          void indexCompletedTurn(completedTask, turnId).catch(() =>
            console.warn('Could not index completed turn', id, turnId),
          )
      })
      decisionDeck.record(id, undefined, completedTask.history.latestTurn?.estimatedCostUsd, 'turn')
      const model = completedTask.harness?.model
      for (const f of completedTask.files) {
        if (typeof f.after === 'string' && !f.after.includes('\0') && f.after.length <= 512_000) {
          lineAttributions.recordEdit({
            checkoutId: id,
            filePath: f.path,
            nextText: f.after,
            author: 'ai',
            taskId: id,
            turnId,
            model,
          })
        }
      }
      await maybeAutoVerifyTask(services, id, turnId)
    } finally {
      completeBotRoomDispatchOnTurnEnd(services, id)
      runAutoWaitReconcile()
    }
  }
  tasks.onTurnCancelled = async (id) => {
    completeBotRoomDispatchOnTurnEnd(services, id)
    runAutoWaitReconcile()
  }
  tasks.onSettleAfterTurn = (id) => {
    settleThread(services, id)
  }
  tasks.spendLimit = new UnattendedSpend(db, store, () => {
    const prefs = preferences.get()
    return {
      globalLimitUsd: prefs.unattendedSpendLimitUsd,
      overrides: prefs.unattendedSpendLimitOverrides,
      exemptLocalModels: prefs.exemptLocalModelsFromSpendLimit,
    }
  })
  tasks.spendLimit.prune()
  tasks.spendLimit.limitUsd()
  const pendingChanges = new Map<string, Promise<void>>()
  tasks.onBeforeStart = (id) => {
    if (decisionDeck.paused(id)) throw new HttpError(409, DECISION_DECK_PAUSE_ERROR)
    if (!sessionLifecycle.canSendStructuredMessage(id)) {
      throw new HttpError(
        409,
        'This thread is currently active in an interactive terminal. Return to chat before sending structured messages.',
      )
    }
    // Transparently wake any hibernated session before the turn starts.
    if (sessionLifecycle.resumeHibernated(id)) {
      activity.add('task', id, 'Resumed hibernated session')
    }
    const startTask = store.get().tasks.find((t) => t.id === id)
    const startCwd = startTask?.repositoryId
      ? store.get().repositories.find((r) => r.id === startTask.repositoryId)?.path
      : undefined
    void competitive
      .runManagedHooks('SessionStart', { taskId: id, cwd: startCwd })
      .then((results) => {
        for (const r of results) {
          if (r.notifyUser && r.message) {
            activity.add(
              'agent',
              id,
              `Managed SessionStart hook "${r.hookId}" exited ${r.exitCode}`,
              { message: r.message, sendToAgent: r.sendToAgent },
            )
          }
        }
      })
      .catch(() => {})
    if (!startTask?.pendingHarness) return Promise.resolve()
    const existing = pendingChanges.get(id)
    if (existing) return existing
    const work = applyPendingHarness(services, id).finally(() => pendingChanges.delete(id))
    pendingChanges.set(id, work)
    return work
  }
  const backups = new RuntimeBackups(db.name, () => {
    const prefs = preferences.get()
    return { maxCount: prefs.backupMaxCount, maxBytes: prefs.backupMaxBytes }
  })
  const dataDirectory = studioDataDirectory(store)
  const harnessPlugins = new HarnessPlugins(
    db,
    db.name === ':memory:'
      ? join(tmpdir(), `dovo-harness-plugins-${randomUUID()}`)
      : join(dirname(resolve(db.name)), 'harness-plugins'),
  )
  harnessPlugins.setSourcePolicyChecker((spec) => competitive.verifyPluginSource(spec))
  tasks.setClaudePlugins((resources) => services.harnessPlugins.claudePluginPaths(resources))
  const loadLockedUseDevices = (): LockedUseEnrolledDevice[] => {
    const raw = db
      .prepare("SELECT value FROM documents WHERE id = 'cua_locked_use_devices'")
      .pluck()
      .get()
    if (typeof raw !== 'string') return []
    try {
      return decode(mutableArray(lockedUseEnrolledDeviceSchema), JSON.parse(raw))
    } catch {
      return []
    }
  }
  const saveLockedUseDevices = (next: LockedUseEnrolledDevice[]) => {
    if (!db.open) return
    db.prepare(
      'INSERT INTO documents VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value=excluded.value',
    ).run('cua_locked_use_devices', JSON.stringify(next))
  }
  let localHttpOrigin = 'http://127.0.0.1:8787'
  const notifyComputerUseChanged = () => {
    if (db.open) store.bumpRevision()
  }
  const initialCommands = commands.get()
  const displaySleepGuard = new DisplaySleepGuard({
    enabled: initialCommands.cuaEnabled && initialCommands.cuaPreventDisplaySleep,
    onChange: notifyComputerUseChanged,
  })
  const privateDesktop = new PrivateDesktopManager({
    enabled: initialCommands.cuaEnabled && initialCommands.cuaPrivateDesktop,
    onChange: () => {
      if (!db.open) return
      const { running, detail } = privateDesktop.status()
      activity.add(
        'integration',
        'locked-use',
        running ? 'private-desktop-start' : 'private-desktop-stop',
        {
          actor: 'runtime',
          detail: detail ?? (running ? 'Private desktop started' : 'Private desktop stopped'),
        },
      )
      notifyComputerUseChanged()
    },
  })
  const lockedUseProvider = new LockedUseProvider({
    runtimeId,
    enabled: initialCommands.cuaEnabled && initialCommands.cuaLockedUseEnabled,
    audit: (action, actor, detail) =>
      activity.add('integration', 'locked-use', action, { actor, detail }),
    loadDevices: loadLockedUseDevices,
    saveDevices: saveLockedUseDevices,
    onChange: notifyComputerUseChanged,
  })
  sessionDesktops = new SessionDesktopManager({
    runtimeId,
    baseDir:
      db.name === ':memory:'
        ? join(tmpdir(), `dovo-session-desktops-${runtimeId}`)
        : join(dirname(resolve(db.name)), 'session-desktops'),
    persistence: {
      loadAll: () => {
        if (!db.open) return []
        const rows = db
          .prepare("SELECT value FROM documents WHERE id LIKE 'session-desktop:%'")
          .all() as { value: string }[]
        const records: PersistedSessionDesktopRecord[] = []
        for (const row of rows) {
          try {
            records.push(JSON.parse(row.value) as PersistedSessionDesktopRecord)
          } catch {
            // Skip corrupted persistence records; recoverOnStartup handles orphan dirs.
          }
        }
        return records
      },
      save: (record) => {
        if (!db.open) return
        db.prepare(
          'INSERT INTO documents VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value=excluded.value',
        ).run(`session-desktop:${record.taskId}`, JSON.stringify(record))
      },
      remove: (taskId) => {
        if (!db.open) return
        db.prepare('DELETE FROM documents WHERE id = ?').run(`session-desktop:${taskId}`)
      },
    },
    macosProbe:
      process.platform === 'darwin'
        ? createDefaultMacOsSystemProbe({
            readPermissions: async () => {
              try {
                const report = await checkCua(commands.get().cua)
                const embedded = report.embeddedHost
                if (embedded?.permissionsSupported) {
                  return {
                    accessibilityGranted: embedded.accessibility,
                    screenRecordingGranted: embedded.screenRecording,
                  }
                }
              } catch {
                // Fall back to unknown permission state when Cua check fails.
              }
              return { accessibilityGranted: null, screenRecordingGranted: null }
            },
          })
        : undefined,
    onChange: notifyComputerUseChanged,
    onActivity: (taskId, event, detail) => {
      if (!db.open) return
      activity.add('integration', 'session-desktop', event, {
        actor: 'runtime',
        detail: `${taskId}: ${JSON.stringify(detail)}`,
      })
    },
  })
  let remoteDesktop!: RemoteDesktop
  const botDesktopApps = (botId: string) => {
    const bot = store
      .get()
      .tasks.find((task) => task.id === botId && !task.replica && !task.archivedAt)?.bot
    return bot?.desktop ? (bot.desktopApps ?? {}) : undefined
  }
  const computerUseBroker = new ComputerUseBroker({
    botDesktopApps,
    botResolution: (id) => store.get().tasks.find((t) => t.id === id)?.bot?.desktopResolution,
    rememberImage: (id, image) => {
      db.prepare('INSERT OR REPLACE INTO documents(id,value) VALUES(?,?)').run(
        'bot-image:' + id,
        JSON.stringify(image),
      )
      const enabled = new Set(
        store
          .get()
          .tasks.filter((t) => t.bot?.desktop)
          .map((t) => 'bot-image:' + t.id),
      )
      const rows = db
        .prepare("SELECT id,value FROM documents WHERE id >= 'bot-image:' AND id < 'bot-image;'")
        .all() as { id: string; value: string }[]
      return new Set([
        image,
        ...rows.filter((row) => enabled.has(row.id)).map((row) => JSON.parse(row.value) as string),
      ])
    },
    settings: () => commands.get(),
    readiness: (target) =>
      desktopReadiness({
        target,
        privateDesktopRunning: privateDesktop.status().running,
      }),
    displaySleep: displaySleepGuard,
    privateDesktop,
    sessionDesktops,
    lockedUseProvider,
    recovery: () => ({
      remoteDesktopEnabled: preferences.get().enableRemoteDesktop,
      remoteUnlockSupported: process.platform === 'darwin' && preferences.get().enableRemoteDesktop,
    }),
    onReleaseAgentViewer: (taskId) => remoteDesktop.releaseAgentSession(taskId),
    changed: notifyComputerUseChanged,
    humanViewerActive: () => {
      const session = remoteDesktop.status()
      return session?.controlOwner === 'human' && !session.botId && !session.taskId
    },
    proxyUrl: () => `${localHttpOrigin}/api/commands/cua/broker`,
  })
  bindTurnBroker(commands, computerUseBroker)
  remoteDesktop = new RemoteDesktop(
    () => preferences.get().enableRemoteDesktop,
    () => commands.get().cua,
    () => {
      activity.add('integration', 'remote-desktop', 'Remote desktop session changed', {})
      notifyComputerUseChanged()
    },
    (error) => console.error('Remote desktop cleanup failed:', error),
    undefined,
    () => computerUseBroker.isLockedForRemoteDesktop(),
    () => computerUseBroker.isLockedUseActive(),
    () =>
      computerUseBroker
        .listTaskStatuses()
        .some(
          (status) =>
            status.state === 'waiting_for_unlock' || status.state === 'waiting_for_approval',
        ),
    {
      enabled: (botId) => botDesktopApps(botId) !== undefined,
      connect: (botId) => computerUseBroker.botDesktops.takeOver({ botId, runtimeId }),
    },
    {
      available: () => sessionDesktops.capabilities().available,
      isolation: (taskId) => sessionDesktops.status(taskId).isolation,
      connect: (taskId) =>
        sessionDesktops.connectViewer(taskId, async (env) => {
          const launch = await resolveCuaMcpLaunch(commands.get().cua, Boolean(env.DISPLAY))
          if (!launch) {
            throw new HttpError(
              409,
              'Set up Cua Driver in Computer use settings on this computer first.',
            )
          }
          return openDesktopDriver({
            command: launch.command,
            args: launch.args,
            env: { ...launch.env, ...env },
          })
        }),
    },
  )
  const services: Services = {
    dictation: new RuntimeDictation(db.name === ':memory:' ? tmpdir() : dirname(resolve(db.name))),
    policy,
    projectTransfers: new ProjectTransfers(() => services, db),
    scheduledMoves: new ScheduledMoves(() => services, db),
    threadWatch,
    displaySleepGuard,
    privateDesktop,
    sessionDesktops,
    lockedUseProvider,
    computerUseBroker,
    setLocalHttpOrigin: (origin: string) => {
      try {
        const parsed = new URL(origin)
        if (parsed.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(parsed.hostname))
          localHttpOrigin = parsed.origin
      } catch {
        // Ignore invalid local origin strings.
      }
    },
    remoteDesktop,
    runCredentials: runCredentials(store),
    secureInputs,
    fileReviews,
    pullCodeReviews,
    taskReviews,
    reviewMarks,
    pipelineWatch,
    pullRequestWatch,
    backups,
    databaseSpace: new DatabaseSpaceRecovery(db, backups),
    mutations,
    runtimeRecords,
    proofSigner,
    egressProxy,
    capabilityLeases,
    knowledgeBrain,
    sovereignApps,
    clientVaults,
    missions,
    bugCapsules,
    decisionDeck,
    frontierWorkflows,
    tacticCommons,
    counterfactualSovereignty,
    protocolCompiler,
    meshwareFabric,
    peerSync,
    instanceId: randomUUID(),
    runtimeId,
    deviceSyncKey,
    runtimeAddresses: () => [],
    peers: (peerConnections = new PeerConnections(db, devices, policy)),
    mcpApps,
    dashboards: new Dashboards(db, mcpApps, store, dataDirectory),
    briefs,
    directors,
    captainReceipts,
    captainWake,
    queueTemplates: new QueueTemplates(db),
    harnessPlugins,
    studioExtensions: new StudioExtensions(
      db,
      mcpApps,
      (taskId) => {
        const task = store.taskSummary(taskId)
        if (task.archived || task.archivedAt)
          throw new HttpError(409, 'Restore the extension source thread.')
      },
      dataDirectory,
    ),
    artifacts,
    artifactFeeds: new ArtifactFeeds(
      db,
      artifacts,
      mcpApps,
      devices,
      store,
      () => preferences.get().enableArtifacts,
      () => {
        if (!peerConnections) throw new Error('Runtime connections are not initialized')
        return peerConnections.internet.origin
      },
      policy,
    ),
    sharedThreads: new SharedThreads(
      db,
      store,
      devices,
      artifacts,
      () => services.artifactFeeds,
      mcpApps,
      () => preferences.get().enableArtifacts,
      policy,
    ),
    memory,
    scratch,
    pushNotifications,
    acpInstallations,
    acpController: new AbortController(),
    preferences,
    defaults,
    liveActivities,
    forges,
    forgeCli,
    forgeWork,
    linearSettings,
    retrieval,
    retrievalPeers,
    stateReplication: new SharedStateReplication(
      db,
      defaults,
      runtimeId,
      retrievalPeers,
      preferences,
    ),
    threadArchive: new LegacyThreadArchive(
      new ThreadReplicationJournal(db, runtimeId, telemetryDb),
    ),
    db,
    telemetryDb,
    titles,
    modelSelection,
    botAvatars,
    botMemoryReview,
    botWakeups,
    botItems,
    botSuggestions,
    mcpGateway,
    hostResources,
    threadGroups,
    agentWidgets,
    mdxSignals,
    backgroundCompaction,
    terminalBrowserOpen,
    sessionGrants,
    guestShares,
    agentFeedback,
    workflowEnhancements,
    tabSnapshotDiffs,
    round34,
    competitive,
    encryptedBrowserLinks,
    encryptedClipboard,
    dailyErgonomics,
    leapfrog,
    botIntelligence,
    threadBarriers,
    terminalFailover,
    secretScrubber,
    browserTakeover,
    observationGuard,
    mcpSessionStates,
    runtimeCommit,
    runtimeScope,
    snapshotProjector,
    operationJournal,
    toolGateway,
    durableWaits,
    attempts,
    providerDrivers,
    contextLedger,
    credentialResolver,
    checkoutCoordinator,
    sourceInbox,
    surfaceControl,
    peerDirectory,
    warmCacheCompaction,
    browserCookieImports,
    lineAttributions,
    botRooms,
    externalTrust,
    localConnectors,
    repoConfigs,
    externalSecrets,
    memoryReaddGuard,
    providerAccounts,
    mcpSkillsDiscovery,
    sessionLifecycle,
    activity,
    agentThread,
    commands,
    pulls,
    pullCache,
    store,
    taskListUndo,
    devices,
    pairing,
    git,
    terminals,
    threadServers,
    checkpointApps: new CheckpointApps(),
    agents,
    approvals,
    questions,
    attachments,
    serverUploads,
    tasks,
    jobs,
    tickets,
    simulators,
    deviceHosts,
    hostSimulators: simulators,
    deviceHostTickets: new SocketTickets(),
    deviceHostUploads,
    simulatorTickets: new SocketTickets(),
    browsers: new RemoteBrowsers(
      db.name === ':memory:' ? undefined : join(dirname(resolve(db.name)), 'browser-profiles'),
      () => preferences.get().browserProfiles,
      browserTransfers,
      {
        read: () => {
          const saved = db
            .prepare("SELECT value FROM documents WHERE id='browser-session-ends'")
            .pluck()
            .get()
          return typeof saved === 'string'
            ? decode(mutableArray(browserSessionEndSchema), JSON.parse(saved))
            : []
        },
        save: (history) => {
          db.prepare(
            'INSERT INTO documents VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value=excluded.value',
          ).run('browser-session-ends', JSON.stringify(history))
        },
      },
      (profileId) => browserCookieImports.listCookies(profileId),
      browserLiveTools,
      (taskId) => sessionDesktops.browserProfileForTask(taskId),
    ),
    browserTickets: new SocketTickets(),
    desktopBrowsers: new DesktopBrowserStream(browserLiveTools),
    checkouts,
    projectFiles: new ProjectFiles(git),
    sandboxes,
    browserLiveTools,
    deviceReservations,
    fleetDelta,
    mcpActionReceipts,
    moonshots,
    revisionChecks,
  }
  // Transition any pending MCP write receipts from a crashed run to outcome_unknown.
  mcpActionReceipts.reconcilePendingOnStartup()
  // Transition any dispatched external operations from a crashed run to unknown (never auto-replay).
  operationJournal.reconcileOnStartup()
  // Recover interrupted interactive thread attempts and retryable pre-acceptance job attempts.
  attempts.recoverOnStartup()
  // Before any thread can run, apply the latest move decisions, including after a backup restore.
  reconcileTransferOwnership(db, store)
  let lifecycleTimer: ReturnType<typeof setInterval> | undefined
  whenActive(() => {
    if (services.acpController.signal.aborted) return
    void runtimeScope.activate().catch(() => {})
    durableWaits.recoverOnStartup()
    mcpApps.oauth.startBackgroundRefresh()
    threadBarriers.sweepScheduledQueueReleases()
    void threadBarriers.recoverInterruptedDispatches()
    // Clean up orphaned session desktop processes/dirs from crashed runs and probe capabilities.
    void sessionDesktops.recoverOnStartup().catch(() => {})
    if (!process.env.VITEST) void sessionDesktops.refreshCapabilities().catch(() => {})
    // Periodic background reconciliation for Bot Item auto-waits, scheduled Look Around, enabled local connectors & idle session hibernation.
    lifecycleTimer = setInterval(() => {
      try {
        runAutoWaitReconcile()
        encryptedBrowserLinks.expire(Date.now())
        encryptedClipboard.expire(Date.now())
        void tickScheduledBotLookArounds(services).catch(() => {})
        localConnectors.tickEnabledConnectors(services)
        const otlpCfg = competitive.otlp.getConfig()
        if (otlpCfg.enabled && otlpCfg.endpointUrl && competitive.otlp.peekSpans().length > 0) {
          void competitive.otlp.flush().catch(() => {})
        }
        if (round34.hasLarkOutboxPending()) {
          void round34.deliverLarkOutbox().catch(() => {})
        }
        const hibSettings = sessionLifecycle.getHibernationSettings()
        if (hibSettings.enabled) {
          const now = Date.now()
          const workspace = store.get()
          const allTasks = workspace.tasks
          const openApprovals = approvals.list()
          const openQuestions = questions.list()
          const openTerminals = terminals.list()
          const hibernatedIds = new Set(sessionLifecycle.listHibernated().map((h) => h.taskId))
          const pendingInputTasks = new Set<string>()
          for (const approval of openApprovals) pendingInputTasks.add(approval.taskId)
          for (const question of openQuestions) pendingInputTasks.add(question.taskId)
          const activeParentTasks = new Set<string>()
          for (const child of allTasks) {
            if (child.archivedAt || (child.status !== 'running' && !child.activeRunId)) continue
            if (child.delegation?.parentTaskId) activeParentTasks.add(child.delegation.parentTaskId)
            if (child.botJob?.botId) activeParentTasks.add(child.botJob.botId)
          }
          const terminalTasks = new Set<string>()
          for (const term of openTerminals) if (term.taskId) terminalTasks.add(term.taskId)
          for (const t of allTasks) {
            if (t.archivedAt || t.replica || !t.sessionId || hibernatedIds.has(t.id)) continue
            const lastActivityMs = Date.parse(t.updatedAt ?? t.createdAt)
            const idleMs = Number.isFinite(lastActivityMs) ? Math.max(0, now - lastActivityMs) : 0
            const hasPending = pendingInputTasks.has(t.id)
            const hasChildren = activeParentTasks.has(t.id) || terminalTasks.has(t.id)
            const provider = t.harness?.provider ?? ''
            const supportsResume = ['claude', 'codex', 'opencode', 'pi'].includes(provider)
            sessionLifecycle.tryHibernate(t.id, t.sessionId, {
              turnDone: t.status === 'done' && !t.activeRunId && !t.queue?.length,
              hasPendingHumanInput: hasPending,
              hasActiveChildrenOrTerminals: hasChildren,
              hasActiveViewer: pushNotifications.hasActiveViewer(t.id, now),
              providerSupportsResume: supportsResume,
              idleMs,
            })
          }
        }
      } catch {
        // Non-fatal periodic maintenance; database may have closed during teardown.
      }
    }, 15_000)
    lifecycleTimer.unref()
  })
  computerUseBroker.botDesktops.recorder = frontierWorkflows.recorder
  computerUseBroker.botDesktops.egressProxy = egressProxy
  let larkFlush: Promise<void> | undefined
  let peerSyncClose: Promise<void> | undefined
  services.acpController.signal.addEventListener(
    'abort',
    () => {
      peerSyncClose = peerSync.close().catch(() => {})
      void knowledgeBrain.dispose().catch(() => {})
      void frontierWorkflows.unload().catch(() => {})
      void meshwareFabric.close().catch(() => {})
      egressProxy.close()
      runtimeRecords.close()
      if (lifecycleTimer) {
        clearInterval(lifecycleTimer)
        lifecycleTimer = undefined
      }
      unsubscribeInputActivity()
      localConnectors.stopAll()
      const otlpCfg = competitive.otlp.getConfig()
      if (otlpCfg.enabled && otlpCfg.endpointUrl && competitive.otlp.peekSpans().length > 0) {
        void competitive.otlp.flush().catch(() => {})
      }
      larkFlush = round34.flushLarkOutboxForShutdown()
    },
    { once: true },
  )
  // The host waits for this disposer before it closes SQLite, so it also waits for the last replies.
  const disposePushNotifications = pushNotifications.dispose.bind(pushNotifications)
  pushNotifications.dispose = async () => {
    await Promise.all([disposePushNotifications(), larkFlush, peerSyncClose])
  }
  services.peers.internet.registerRemoteMcp(
    (claim, authorize) => remoteMcpTool(services, claim, authorize),
    () => enabledStudioTools(preferences.get()).automations,
  )
  pushNotifications.setMuteWhenDesktopFocused(
    () => preferences.get().mutePhonePushWhenDesktopFocused,
  )
  threadBarriers.attachHooks(
    {
      lookupTask: (taskId) => {
        const found = store.get().tasks.find((t) => t.id === taskId)
        if (!found) return undefined
        const hasPendingHumanInput =
          approvals.list().some((a) => a.taskId === taskId) ||
          questions.list().some((q) => q.taskId === taskId) ||
          secureInputs.list().some((si) => si.taskId === taskId)
        const effectiveStatus =
          found.status !== 'running' && tasks.hasWorkingFamily(found.id) ? 'running' : found.status
        return {
          taskId: found.id,
          status: effectiveStatus,
          hasPendingHumanInput,
          pullState: found.pullStatus?.state,
          pullChecks: found.pullStatus?.checks,
        }
      },
      resolveTaskTitle: (taskId) => store.get().tasks.find((t) => t.id === taskId)?.title,
      sendPromptToTask: async (taskId, messageId, prompt) => {
        await tasks.send(taskId, messageId, prompt, [], { kind: 'system', label: 'Wait barrier' })
        return { taskId, messageId }
      },
      createThreadAndSend: async ({ barrierId, repositoryId, title, prompt, messageId }) => {
        const now = new Date().toISOString()
        const taskId = `barrier-thread:${barrierId}`
        const workspace = store.get()
        if (!workspace.tasks.some((t) => t.id === taskId)) {
          const repo = repositoryId
            ? workspace.repositories.find((r) => r.id === repositoryId)
            : workspace.repositories[0]
          const defaults = store.taskDefaults(repo?.id)
          store.update((current) =>
            current.tasks.some((t) => t.id === taskId)
              ? current
              : {
                  ...current,
                  tasks: [
                    {
                      id: taskId,
                      title: title?.trim() || prompt.slice(0, 72),
                      repositoryId: repo?.id ?? '',
                      ...defaults,
                      agentId: '',
                      status: 'draft',
                      draft: '',
                      example: false,
                      messages: [],
                      files: [],
                      createdAt: now,
                      updatedAt: now,
                    },
                    ...current.tasks,
                  ],
                },
          )
        }
        await tasks.send(taskId, messageId, prompt)
        return { taskId, messageId }
      },
      releaseScheduledQueueEntry: (taskId, messageId) => {
        const current = store.get().tasks.find((item) => item.id === taskId)
        if (!current?.queue?.some((item) => item.id === messageId && item.paused)) return
        store.updateTask(taskId, (task) => ({
          ...task,
          queue: (task.queue ?? []).map((item) =>
            item.id === messageId ? { ...item, paused: false } : item,
          ),
        }))
        if (current.status !== 'running' && !current.queuePaused) {
          tasks.wakeIdleQueuedTask(taskId)
        }
      },
      onChanged: () => {
        store.update((workspace) => workspace)
      },
    },
    { deferStartupSweep: true },
  )
  // Auto-deliver opt-in cross-thread completion watches & evaluate Thread Wait Barriers.
  const deliverCompletionWatch = (
    watch: { id: string; callerTaskId: string; targetTaskId: string },
    summary: string,
    message: string,
  ) => {
    if (!db.open || services.acpController.signal.aborted) return
    void tasks
      .send(watch.callerTaskId, `completion-watch:${watch.id}`, message, [], {
        kind: 'system',
        label: 'Thread completion',
      })
      .then(() => {
        if (!db.open || services.acpController.signal.aborted) return
        tasks.clearWakeRetry(`completion-watch:${watch.id}`)
        dailyErgonomics.completeCompletionWatchDelivery(watch.id, summary)
      })
      .catch((error: unknown) => {
        if (!db.open || services.acpController.signal.aborted) return
        const callerExists = store
          .get()
          .tasks.some(
            (item) => item.id === watch.callerTaskId && !item.archived && !item.archivedAt,
          )
        if (!callerExists) {
          tasks.clearWakeRetry(`completion-watch:${watch.id}`)
          dailyErgonomics.cancelCompletionWatch(watch.id)
          return
        }
        if (
          tasks.scheduleWakeRetry(`completion-watch:${watch.id}`, error, () =>
            deliverCompletionWatch(watch, summary, message),
          )
        ) {
          return
        }
        // Keep the watch in `watching` state in SQLite (never mark `notified` when delivery failed)
        // and apply a short backoff so future commits or a host restart can still wake the caller.
        dailyErgonomics.releaseCompletionWatchDelivery(watch.id, 60_000)
        activity.add('task', watch.callerTaskId, 'Could not deliver thread completion notice', {
          watchId: watch.id,
          targetTaskId: watch.targetTaskId,
          error: error instanceof Error ? error.message : String(error),
        })
      })
  }
  const evaluateCompletionWatches = () => {
    if (!db.open || services.acpController.signal.aborted) return
    if (!dailyErgonomics.hasActiveCompletionWatches()) return
    for (const task of store.get().tasks) {
      if (task.status === 'running' || task.status === 'draft') continue
      if (tasks.hasWorkingFamily(task.id)) continue
      if (!dailyErgonomics.hasActiveCompletionWatchFor(task.id)) continue
      const summary =
        store.latestAssistantText(task.id) || `Thread "${task.title}" finished (${task.status}).`
      const ready = dailyErgonomics.beginCompletionWatchDelivery(task.id)
      for (const watch of ready) {
        const message = `[Completion Notice] Thread "${task.title}" (${task.id}) finished (${task.status}).\n\n${summary.slice(0, 600)}`
        deliverCompletionWatch(watch, summary, message)
      }
    }
  }
  store.onCommitted((before, after) => {
    const previous = new Map(before.tasks.map((task) => [task.id, task]))
    for (const task of after.tasks) {
      const prior = previous.get(task.id)
      if (!prior || prior === task) continue
      // Archive can originate in the human lifecycle route or automatic housekeeping.
      if (!prior.archivedAt && task.archivedAt && task.captain && !task.replica)
        store.transaction(() => releaseManagement(services, task))
      const turn = task.history.latestTurn,
        old = prior.history.latestTurn
      if (turn?.status === 'completed' && (old?.id !== turn.id || old.status !== turn.status))
        services.studioExtensions.dispatchEvent('turn.completed', task.id)
      if (task.pullStatus?.state === 'open' && prior.pullStatus?.url !== task.pullStatus.url)
        services.studioExtensions.dispatchEvent('pr.opened', task.id)
      if (task.pullStatus?.checks === 'failed' && prior.pullStatus?.checks !== 'failed')
        services.studioExtensions.dispatchEvent('ci.failed', task.id)
      if (task.bot && task.status === 'running' && prior.status !== 'running')
        services.studioExtensions.dispatchEvent('bot.wakeup', task.id)
    }
    void threadBarriers.evaluateAll()
    for (const task of store.get().tasks) {
      if (task.status !== 'running' && task.status !== 'draft') {
        dailyErgonomics.clearCallerWatchBackoff(task.id)
      }
    }
    evaluateCompletionWatches()
  })
  // Deliver any completion watches that remained `watching` across a host restart.
  queueMicrotask(evaluateCompletionWatches)
  queueMicrotask(() => captainWake.restorePendingTimers())
  services.acpController.signal.addEventListener('abort', () => captainWake.stop(), { once: true })
  return services
}
export interface Services {
  runtimeRecords: RuntimeRecordStore
  proofSigner: RuntimeSigner
  egressProxy: EgressProxy
  capabilityLeases: CapabilityLeases
  knowledgeBrain: KnowledgeBrain
  sovereignApps: SovereignApps
  clientVaults: ClientVaults
  missions: Missions
  bugCapsules: BugCapsules
  decisionDeck: DecisionDeck
  frontierWorkflows: Frontier
  tacticCommons: TacticCommons
  counterfactualSovereignty: CounterfactualSovereignty
  protocolCompiler: ProtocolCompiler
  meshwareFabric: MeshwareFabric
  peerSync: PeerSyncScheduler
  taskListUndo: TaskListUndo
  dictation: RuntimeDictation
  stateReplication: SharedStateReplication
  threadArchive: LegacyThreadArchive
  policy: ManagedPolicy
  projectTransfers: ProjectTransfers
  scheduledMoves: ScheduledMoves
  displaySleepGuard: DisplaySleepGuard
  privateDesktop: PrivateDesktopManager
  sessionDesktops: SessionDesktopManager
  lockedUseProvider: LockedUseProvider
  computerUseBroker: ComputerUseBroker
  setLocalHttpOrigin: (origin: string) => void
  remoteDesktop: RemoteDesktop
  threadWatch: ThreadWatch
  runCredentials: RunCredentials
  memory: Memory
  backups: RuntimeBackups
  databaseSpace: DatabaseSpaceRecovery
  pipelineWatch: PipelineWatch
  pullRequestWatch: PullRequestWatch
  artifacts: Artifacts
  artifactFeeds: ArtifactFeeds
  sharedThreads: SharedThreads
  mutations: MutationReceipts
  browserLiveTools: BrowserLiveTools
  deviceReservations: DeviceReservationStore
  fleetDelta: FleetDeltaLog
  mcpActionReceipts: McpActionReceiptStore
  moonshots: MoonshotStore
  revisionChecks: RevisionCheckStore
  mcpApps: McpApps
  dashboards: Dashboards
  briefs: BriefService
  directors: DirectorStore
  captainReceipts: CaptainReceiptStore
  captainWake: CaptainWakeCoordinator
  studioExtensions: StudioExtensions
  harnessPlugins: HarnessPlugins
  instanceId: string
  runtimeId: string
  deviceSyncKey: string
  runtimeAddresses: () => string[]
  peers: PeerConnections
  scratch: ScratchWorkspaces
  network?: ExternalListener
  acpInstallations: AcpInstallations
  acpController: AbortController
  preferences: RuntimePreferences
  pushNotifications: PushNotifications
  liveActivities: LiveActivities
  forgeCli: ForgeCliAccounts
  retrieval: SharedRetrieval
  retrievalPeers: RetrievalPeers
  forgeWork: ForgeWork
  linearSettings: LinearSettings
  forges: ForgeConnections
  defaults: RuntimeDefaults
  titles: TitleGeneration
  modelSelection: ModelSelection
  botMemoryReview: BotMemoryReview
  botWakeups: BotWakeups
  botItems: BotItemStore
  botSuggestions: BotSuggestionStore
  mcpGateway: McpGatewayStore
  hostResources: HostResourceMonitor
  threadGroups: ThreadGroupStore
  agentWidgets: AgentWidgetStore
  mdxSignals: MdxSignalStore
  backgroundCompaction: BackgroundCompactionCoordinator
  terminalBrowserOpen: TerminalBrowserOpenService
  sessionGrants: SessionGrantStore
  guestShares: GuestShareStore
  agentFeedback: AgentFeedbackStore
  workflowEnhancements: WorkflowEnhancementStore
  tabSnapshotDiffs: TabSnapshotDiffStore
  round34: Round34RuntimeStore
  competitive: CompetitiveRuntimeStore
  encryptedBrowserLinks: BrowserTransfers
  encryptedClipboard: EncryptedClipboard
  dailyErgonomics: DailyErgonomicsStore
  leapfrog: LeapfrogStore
  botIntelligence: BotIntelligenceStore
  threadBarriers: ThreadWaitBarrierStore
  terminalFailover: TerminalAccountFailoverCoordinator
  secretScrubber: OutputSecretScrubber
  browserTakeover: BrowserTakeoverRegistry
  observationGuard: ObservationGuard
  mcpSessionStates: McpSessionStates
  runtimeCommit: RuntimeCommit
  runtimeScope: RuntimeScope
  snapshotProjector: SnapshotProjector
  operationJournal: OperationJournal
  toolGateway: ToolGateway
  durableWaits: DurableWaitStore
  attempts: AttemptStore
  providerDrivers: ProviderDriverRegistry
  contextLedger: ContextLedger
  credentialResolver: ScopedCredentialResolver
  checkoutCoordinator: CheckoutCoordinator
  sourceInbox: SourceInbox
  surfaceControl: SurfaceControl
  peerDirectory: PeerDirectory
  warmCacheCompaction: WarmCacheCompactionCoordinator
  browserCookieImports: BrowserCookieImportStore
  lineAttributions: LineAttributionStore
  botRooms: BotRoomStore
  externalTrust: ExternalTrustAndConnectorStore
  localConnectors: LocalConnectorManager
  repoConfigs: RepoConfigAndWorkspaceStore
  externalSecrets: ExternalSecretResolver
  memoryReaddGuard: BotMemoryReaddGuard
  providerAccounts: ProviderAccountStore
  mcpSkillsDiscovery: McpSkillsDiscoveryStore
  sessionLifecycle: SessionLifecycleStore
  botAvatars: BotAvatars
  activity: Activity
  agentThread: AgentThreadStore
  taskReviews: TaskReviews
  fileReviews: FileReviews
  pullCodeReviews: PullCodeReviews
  reviewMarks: ReviewMarks
  pullCache: PullCache
  pulls: ForgePullRequests
  commands: Commands
  checkouts: TaskCheckout
  db: Database.Database
  telemetryDb: Database.Database
  store: WorkspaceStore
  devices: Devices
  pairing: Pairing
  git: GitService
  terminals: Terminals
  threadServers: ThreadServers
  checkpointApps: CheckpointApps
  agents: AgentRegistry
  approvals: Approvals
  attachments: Attachments
  serverUploads: ServerUploads
  questions: Questions
  secureInputs: SecureInputs
  tasks: Tasks
  queueTemplates: QueueTemplates
  jobs: Jobs
  tickets: SocketTickets
  deviceHosts: DeviceHosts
  hostSimulators: SimulatorPreviews
  deviceHostTickets: SocketTickets
  deviceHostUploads: DeviceHostUploads
  simulators: SimulatorPreviews
  simulatorTickets: SocketTickets
  browsers: RemoteBrowsers
  desktopBrowsers: DesktopBrowserStream
  browserTickets: SocketTickets
  projectFiles: ProjectFiles
  sandboxes: Sandboxes
}
