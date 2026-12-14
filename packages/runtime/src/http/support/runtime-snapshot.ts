import { checkpointAppsEnabled } from '../../previews/checkpoint-app.js'
import { pythonChecksEnabled, regressionIsolationEnabled } from '../../jobs/isolate-regression.js'
import { enabledStudioTools } from '@dovo/protocol'
import { settledSummaryPage, settledThreadKey } from '@dovo/protocol'
import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'
import { statSync } from 'node:fs'
import { dirname } from 'node:path'
import { Effect } from 'effect'
import {
  forgePullIdentity,
  sharedProjectPresentation,
  projectOrganizationId,
  studioOrganizations,
  migrateProjectIcons,
  canonicalSharedSettings,
  RUNTIME_PROTOCOL_VERSION,
  runtimeDefaultsSchema,
  decode,
  type RuntimeSnapshot,
  type Task,
  type Workspace,
} from '@dovo/protocol'
import type { Services } from '../../services.js'
import type { RuntimeFailure } from '../../errors.js'
import { serviceResult } from './effect.js'
import { markImmutableSnapshotValue } from './body.js'
import { snapshotWorkspace, pagedSummaryTask } from './snapshot-overview.js'
import { discoverProjectIcon } from '../../scm/repositories/project-icon.js'
import { desktopAppUpdateInfo, canUpdateDesktop } from '../desktop-updates.js'
import { canUpdateServer } from '../server-updates.js'
import { readLastCrash } from '../../storage/last-crash.js'
import { modelCatalogGenerations } from '../../agents/catalogs/model-cache.js'
const projections = new WeakMap<
  Services,
  { source: WeakRef<Workspace>; workspace: WeakRef<Workspace> }
>()
function sameRepository(
  a: Workspace['repositories'][number],
  b: Workspace['repositories'][number],
) {
  const entries: [string, unknown][] = Object.entries(a).filter(([, value]) => value !== undefined)
  return (
    entries.length === Object.values(b).filter((value) => value !== undefined).length &&
    entries.every(([key, value]) => Object.hasOwn(b, key) && value === Reflect.get(b, key))
  )
}
const tasksWithArtifactCount = new WeakMap<Task, { count: number; task: Task }>()
function withArtifactCount(task: Task, count: number): Task {
  if (task.artifactCount === count) return task
  const cached = tasksWithArtifactCount.get(task)
  if (cached && cached.count === count) return cached.task
  const next = { ...task, artifactCount: count }
  tasksWithArtifactCount.set(task, { count, task: next })
  return next
}
/** Derived Git/forge/icon fields can change independently of the stored workspace.
 * Reconcile them on every refresh, but reuse the immutable projection while unchanged. */
function projectWorkspace(
  services: Services,
  source: Workspace,
  repositories: Workspace['repositories'],
): Workspace {
  const previous = projections.get(services)
  const previousSource = previous?.source.deref()
  const previousWorkspace = previous?.workspace.deref()
  const items = repositories.map((repository, index) => {
    const before = previousWorkspace?.repositories[index] ?? source.repositories[index]
    return before && sameRepository(before, repository) ? before : repository
  })
  const priorRepositories = previousWorkspace?.repositories ?? source.repositories
  const stableRepositories =
    items.length === priorRepositories.length &&
    items.every((repository, index) => repository === priorRepositories[index])
      ? priorRepositories
      : items
  const artifactCounts = services.artifacts.countsByTask()
  const priorTasks = previousWorkspace?.tasks ?? source.tasks
  const nextTasks = source.tasks.map((task) =>
    withArtifactCount(task, artifactCounts.get(task.id) ?? 0),
  )
  const stableTasks =
    nextTasks.length === priorTasks.length &&
    nextTasks.every((task, index) => task === priorTasks[index])
      ? priorTasks
      : nextTasks
  if (
    previousSource === source &&
    stableRepositories === previousWorkspace?.repositories &&
    stableTasks === previousWorkspace?.tasks
  )
    return previousWorkspace
  const workspace =
    stableRepositories === source.repositories && stableTasks === source.tasks
      ? source
      : { ...source, repositories: stableRepositories, tasks: stableTasks }
  projections.set(services, { source: new WeakRef(source), workspace: new WeakRef(workspace) })
  return workspace
}
const settledPages = new WeakMap<
  Workspace,
  Map<string, { workspace: Workspace; omitted: number; threadKeys: string[]; expires: number }>
>()
function pagedWorkspace(
  workspace: Workspace,
  runtimeId: string,
  limit: number,
  selected: readonly string[] = [],
) {
  const key = JSON.stringify([runtimeId, limit, [...selected].sort()])
  let pages = settledPages.get(workspace)
  const previous = pages?.get(key)
  const now = Date.now()
  if (previous && now < previous.expires) return previous
  const page = settledSummaryPage(workspace.tasks, limit, selected, now, runtimeId)
  const expires = workspace.tasks.reduce((expiry, task) => {
    const until = task.snoozedUntil ? Date.parse(task.snoozedUntil) : 0
    return until > now ? Math.min(expiry, until) : expiry
  }, Infinity)
  const value = {
    workspace: page.omitted ? { ...workspace, tasks: page.tasks } : workspace,
    omitted: page.omitted,
    threadKeys: page.omittedTasks.map((task) => settledThreadKey(task, runtimeId)),
    expires,
  }
  if (!pages) settledPages.set(workspace, (pages = new Map()))
  pages.set(key, value)
  if (pages.size > 16) {
    const first = pages.keys().next().value
    if (first !== undefined) pages.delete(first)
  }
  return value
}
let cowVolumeCache: { key: string; checkedAt: number; mismatchedProjects: string[] } | undefined
const publicDefaultsCache = new WeakMap<
  object,
  ReturnType<typeof decode<typeof runtimeDefaultsSchema>>
>()

function detectCrossVolumeProjects(
  worktreesRoot: string,
  repositories: readonly { name: string; path: string; archived?: boolean; kind?: string }[],
): string[] {
  const active = repositories.filter((repo) => !repo.archived && !repo.kind && repo.path)
  if (!active.length) return []
  const key = `${worktreesRoot}\0${active.map((repo) => `${repo.name}=${repo.path}`).join('\0')}`
  const now = Date.now()
  if (cowVolumeCache && cowVolumeCache.key === key && now - cowVolumeCache.checkedAt < 30_000) {
    return cowVolumeCache.mismatchedProjects
  }
  const existingDevice = (target: string): number | undefined => {
    let cursor = target
    for (let depth = 0; depth < 8; depth++) {
      try {
        return statSync(cursor).dev
      } catch {
        const parent = dirname(cursor)
        if (parent === cursor) return undefined
        cursor = parent
      }
    }
    return undefined
  }
  const rootDev = existingDevice(worktreesRoot)
  const mismatchedProjects: string[] = []
  if (rootDev !== undefined) {
    for (const repo of active) {
      const repoDev = existingDevice(repo.path)
      if (repoDev !== undefined && repoDev !== rootDev) mismatchedProjects.push(repo.name)
    }
  }
  cowVolumeCache = { key, checkedAt: now, mismatchedProjects }
  return mismatchedProjects
}

export function runtimeSnapshot(
  s: Services,
  device: { id: string; owner: boolean },
  overview = false,
  taskIds?: readonly string[],
  pagedHistory = false,
  settledLimit?: number,
  checkpointMetadata = false,
): Effect.Effect<
  RuntimeSnapshot & { catalogGenerations: NonNullable<RuntimeSnapshot['catalogGenerations']> },
  RuntimeFailure
> {
  return Effect.gen(function* () {
    const defaults = s.defaults.get()
    const scoped = defaults.scopedSettings
    if (scoped) {
      const shared = canonicalSharedSettings(scoped.shared, (identity) =>
        s.git.canonicalRepositoryIdentity(identity),
      )
      if (shared !== scoped.shared)
        s.defaults.save({ ...defaults, scopedSettings: { ...scoped, shared } }, false)
    }
    const revision = s.store.version()
    const preferences = s.preferences.get()
    const acpInstallations = s.acpInstallations.list()
    const catalogGenerations = modelCatalogGenerations(s.agents, acpInstallations)
    // Capture the wire view before asynchronous repository enrichment, at this revision.
    const localWorkspace = snapshotWorkspace(
      s.store.publicWorkspace(),
      {
        publicTask: (id) => s.store.publicTask(id),
        publicCompleteTasks: (reuse) => s.store.publicCompleteTasks(reuse),
        publicPagedTask: (summary) =>
          pagedSummaryTask(s.db, s.store.hydrateTaskFiles(summary), () => {
            const page = s.store.historyPage(summary.id)
            if (!page) throw new Error(`History for ${summary.id} could not be read.`)
            return page
          }),
      },
      {
        overview,
        taskIds,
        pagedHistory,
        checkpointMetadata,
      },
    )
    const page =
      settledLimit === undefined
        ? undefined
        : pagedWorkspace(localWorkspace, s.runtimeId, settledLimit, [
            ...(taskIds ?? []),
            ...s.approvals.list().map((request) => request.taskId),
            ...s.questions.list().map((request) => request.taskId),
            ...s.secureInputs.list().map((request) => request.taskId),
          ])
    const linearKeySource = s.linearSettings.source()
    const linearConnections = s.linearSettings.connections(
      new Set(localWorkspace.repositories.map((project) => project.id)),
    )
    const storedWorkspace = page?.workspace ?? localWorkspace
    const forgesList = storedWorkspace.repositories.some((repository) => repository.forge)
      ? s.forges.list()
      : []
    const forgeConnections = new Map(
      forgesList.map((connection) => [connection.id, connection] as const),
    )
    const scratch = yield* serviceResult(s.scratch.available())
    const workspace =
      scratch && !storedWorkspace.repositories.some((repo) => repo.id === scratch.id)
        ? { ...storedWorkspace, repositories: [...storedWorkspace.repositories, scratch] }
        : storedWorkspace
    const repositories = yield* Effect.forEach(
      workspace.repositories,
      (storedRepository) =>
        Effect.gen(function* () {
          const binding = storedRepository.forge
          const connection = binding && forgeConnections.get(binding.connectionId)
          const repo = {
            ...storedRepository,
            presentationIdentity:
              storedRepository.presentationIdentity ?? storedRepository.gitIdentity,
            pullIdentity:
              connection && binding ? forgePullIdentity(connection, binding.repository) : undefined,
          }
          if (repo.kind === 'scratch')
            return { ...repo, gitIdentity: undefined, gitIdentityError: undefined }
          const discoveredIcon = yield* serviceResult(discoverProjectIcon(repo.path))
          // Never block the snapshot on spawning git: use the last known identity and
          // refresh it in the background. Unknown identity is not an error, it is pending.
          if (repo.kind === 'folder')
            return {
              ...repo,
              discoveredIcon,
              gitIdentity: undefined,
              gitIdentityError: undefined,
            }
          const cached = s.git.cachedRepositoryIdentity(repo.path)
          if (!cached)
            return {
              ...repo,
              discoveredIcon,
              gitIdentity: undefined,
              gitIdentityError: undefined,
            }
          return yield* serviceResult(cached).pipe(
            Effect.map((gitIdentity) => {
              // Migrate legacy overrides only after resolving the remote, never across a retarget.
              const canonicalPrevious =
                repo.presentationIdentity &&
                s.git.canonicalRepositoryIdentity(repo.presentationIdentity)
              const retargeted = !!canonicalPrevious && canonicalPrevious !== gitIdentity
              const confirmed = {
                ...repo,
                gitIdentity,
                presentationIdentity: gitIdentity,
                iconOverride: retargeted ? undefined : repo.iconOverride,
                gitIdentityError: undefined,
              }
              const projectDefaults = s.defaults.get()
              const migrated = migrateProjectIcons(projectDefaults, [confirmed], {
                updatedAt: Date.now(),
                changeId: randomUUID(),
              })
              if (migrated) s.defaults.save(migrated, false)
              const sharedIcon =
                gitIdentity &&
                (migrated ?? projectDefaults).scopedSettings?.shared.find(
                  (entry) => entry.key === `project:${gitIdentity}`,
                )?.value.projectIcon !== undefined
              const iconOverride = retargeted || sharedIcon ? undefined : repo.iconOverride
              if (
                repo.gitIdentity !== gitIdentity ||
                repo.presentationIdentity !== gitIdentity ||
                repo.iconOverride !== iconOverride
              )
                s.store.update((workspace) => ({
                  ...workspace,
                  repositories: workspace.repositories.map((item) =>
                    item.id === repo.id
                      ? {
                          ...item,
                          gitIdentity,
                          presentationIdentity: gitIdentity,
                          iconOverride,
                        }
                      : item,
                  ),
                }))
              return {
                ...confirmed,
                discoveredIcon,
                iconOverride,
              }
            }),
            Effect.catch(() =>
              Effect.sync(() => {
                if (repo.gitIdentity)
                  s.store.update((workspace) => ({
                    ...workspace,
                    repositories: workspace.repositories.map((item) =>
                      item.id === repo.id
                        ? {
                            ...item,
                            gitIdentity: undefined,
                            presentationIdentity: repo.presentationIdentity,
                          }
                        : item,
                    ),
                  }))
                return {
                  ...repo,
                  discoveredIcon,
                  gitIdentity: undefined,
                  gitIdentityError: 'Checkout unavailable: could not inspect its Git remote',
                }
              }),
            ),
          )
        }),
      { concurrency: 4 },
    )
    const currentDefaults = s.defaults.get()
    const organizations = studioOrganizations(currentDefaults, repositories)
    const enrichedWorkspace = projectWorkspace(
      s,
      storedWorkspace,
      repositories.map((repository) => {
        const projected = sharedProjectPresentation(currentDefaults, repository)
        const organizationId = projectOrganizationId(repository, currentDefaults)
        return organizationId
          ? {
              ...projected,
              organizationId: organizations.has(organizationId) ? organizationId : undefined,
              organization: organizations.get(organizationId)?.name,
            }
          : projected
      }),
    )
    const botSuggestions = markImmutableSnapshotValue(s.botSuggestions.list())
    const botRooms = markImmutableSnapshotValue(s.botRooms.list())
    const botAccessRequests = s.externalTrust.listAccessRequests()
    const botItems = markImmutableSnapshotValue(s.botItems.list())
    const threadExecutionOwners = s.sessionLifecycle.listActivePtyOwners()
    let publicDefaults = publicDefaultsCache.get(currentDefaults)
    if (!publicDefaults) {
      publicDefaults = markImmutableSnapshotValue(
        decode(runtimeDefaultsSchema, s.store.publicValue(currentDefaults)),
      )
      publicDefaultsCache.set(currentDefaults, publicDefaults)
    }
    const snapshot: RuntimeSnapshot & {
      catalogGenerations: NonNullable<RuntimeSnapshot['catalogGenerations']>
    } = {
      ...(taskIds ? { detailTaskIds: [...taskIds] } : {}),
      protocolVersion: RUNTIME_PROTOCOL_VERSION,
      runtimeInstanceId: s.instanceId,
      runtimeId: s.runtimeId,
      managedPolicy: s.policy.summary,
      catalogGenerations,
      runtimeAddresses: s.runtimeAddresses(),
      lastCrash: readLastCrash(s.db.name),
      runtimeHost: hostname(),
      runtimeIcon: preferences.runtimeIcon,
      sshAddress: preferences.sshAddress,
      releaseVersion: process.env.DOVO_RELEASE_VERSION || undefined,
      desktopApp: desktopAppUpdateInfo(),
      releaseDistribution:
        process.env.DOVO_RELEASE_DISTRIBUTION === 'desktop'
          ? 'desktop'
          : process.env.DOVO_SERVER_DISTRIBUTION === 'archive'
            ? 'archive'
            : 'source',
      releaseCanUpdate:
        process.env.DOVO_RELEASE_DISTRIBUTION === 'desktop'
          ? canUpdateDesktop()
          : canUpdateServer(),
      defaults: publicDefaults,
      scopedAgentsSupported: true,
      harnessInstructionsSupported: true,
      permissionPolicySupported: true,
      secretReferencesSupported: true,
      secretReferenceCheckSupported: true,
      databaseSpaceRecoverySupported: true,
      selectedWorkingChangeSupported: true,
      selectedCheckoutDiffSupported: true,
      savedCheckpointPreviewSupported: true,
      fastPatchPreviewSupported: true,
      checkoutChangesRevisionSupported: true,
      workspaceReconciliationSupported: true,
      taskListUndoSupported: true,
      checkedDraftMoveSupported: true,
      attachmentPreparationSupported: true,
      queueRestoreReceiptsSupported: true,
      queueRestorePlanSupported: true,
      queueSendNowSupported: true,
      queueTemplatesSupported: true,
      threadServersSupported: process.platform === 'linux' || process.platform === 'darwin',
      workspaceRoutingSelectionsSupported: true,
      terminalRecoverySupported: s.terminals.supportsRecovery(),
      terminalScreenSupported: true,
      terminalTurnsSupported: true,
      terminalTurnIdsSupported: true,
      terminalChildrenSupported: true,
      terminalActivityWaitSupported: true,
      ...(s.terminals.supportsLiveRecovery()
        ? { terminalLiveRecoverySupported: true as const }
        : {}),
      workspaceTerminalLaunchOptionsSupported: true,
      workspaceTerminalRequestIdSupported: true,
      retryUsesCurrentFiles: true,
      terminalWorkspaceToolsSupported: true,
      settingsScopesSupported: true,
      ...(s.stateReplication.available() ? { stateReplicationVersion: 1 as const } : {}),
      taskBehaviorSupported: true,
      threadBehaviorSupported: true,
      queuedTurnSettingsSupported: true,
      promptQueueStagingSupported: true,
      queuePausePreservationSupported: true,
      stoppedChildResumeSupported: true,
      directMessageSupported: true,
      messageSetupSupported: true,
      messageObservationsSupported: true,
      draftTextSyncSupported: true,
      draftSyncSendSupported: true,
      messageDraftIdentitySupported: true,
      threadStartSupported: true,
      taskSearchScopeSupported: true,
      botsSupported: true,
      botWakeupsSupported: true,
      botIntegrationWakeupsSupported: true,
      attentionInboxSupported: true,
      botItemsSupported: true,
      botTemplatesV2Supported: true,
      botImportSupported: true,
      botLookAroundSupported: true,
      ...(botSuggestions.length ? { botSuggestions } : {}),
      botMentionHandoffSupported: true,
      botRoomsSupported: true,
      ...(botRooms.length ? { botRooms } : {}),
      localConnectorsSupported: true,
      connectorDeliveryReportSupported: true,
      connectorReviewSupported: true,
      botExternalTrustSupported: true,
      ...(botAccessRequests.length ? { botAccessRequests } : {}),
      taskCheckpointsSupported: true,
      ...(botItems.length ? { botItems } : {}),
      modelRaceSupported: true,
      ...(regressionIsolationEnabled() ? { modelRaceComparisonSupported: true as const } : {}),
      ...(regressionIsolationEnabled() ? { modelRaceAutoComparisonSupported: true as const } : {}),
      ...(pythonChecksEnabled() ? { checkpointPythonSupported: true as const } : {}),
      ...(regressionIsolationEnabled() ? { checkpointDiagnosisSupported: true as const } : {}),
      ...(regressionIsolationEnabled() ? { pairedCheckpointCheckSupported: true as const } : {}),
      ...(regressionIsolationEnabled() ? { engineeringTeamSupported: true as const } : {}),
      ...(checkpointAppsEnabled() ? { checkpointAuditSupported: true as const } : {}),
      ...(checkpointAppsEnabled() ? { checkpointAppSupported: true as const } : {}),
      checkpointReviewSupported: true as const,
      modelScorecardEvidenceSupported: true as const,
      modelRaceWorktreeCleanupSupported: true,
      compactAgentToolsSupported: true,
      compactAgentToolsEnabled: preferences.compactAgentTools,
      localRepoDiscoverySupported: true,
      manualSubagentSpawnSupported: true,
      localSubagentWorktreeSupported: true,
      inProcessAgentToolsMcp: true,
      botMentionAutoRunSupported: true,
      projectFilePagingSupported: true,
      projectRtfPreviewSupported: true,
      studioDataSourcesSupported: true,
      studioSourcePoliciesSupported: true,
      dashboardsSupported: true,
      dashboardSaveReceiptsSupported: true,
      githubPipelineComparisonSupported: true,
      githubPullRevisionComparisonSupported: true,
      studioExtensionCustomPropsSupported: true,
      studioExtensionAppViewsSupported: true,
      studioExtensionComponentVersion: 1,
      studioExtensionPinnedPages: s.studioExtensions.pinnedPages(),
      studioExtensionMarketplaceSupported: true,
      studioExtensionsSupported: true,
      harnessPluginsSupported: true,
      mcpOAuthSupported: true,
      threadMcpOAuthSupported: true,
      linkedThreadReadSupported: true,
      studioExtensionsRevision: s.studioExtensions.revision,
      botBackupSupported: true,
      localMessagingConnectorsSupported: true,
      previewTunnelSupported: true,
      previewTunnelLocalhostSupported: true,
      mcpGatewaySupported: true,
      warmCacheCompactionSupported: true,
      botDigestSupported: true,
      messageCitationsSupported: true,
      terminalAccountFailoverSupported: true,
      hostResourcesSupported: true,
      hostResources: s.hostResources.sample(),
      threadPendingHarnessSupported: true,
      browserTakeoverSupported: true,
      browserHistoryImportSupported: true,
      browserTransferSupported: true,
      browserBookmarkSyncSupported: true,
      browserPinnedTabsSyncSupported: true,
      threadGroupsSupported: true,
      threadGroups: s.threadGroups.list(),
      secretScrubbingSupported: true,
      automationBuilderChatSupported: true,
      actionApprovalsSupported: true,
      activeSessionGrants: s.sessionGrants.list(),
      inPlaceSessionClearSupported: true,
      mcpSchemaGuardSupported: true,
      oomProtectSupported: true,
      autoStopServersOnSettleSupported: true,
      contextCategoriesSupported: true,
      gitGraphSupported: true,
      prStackAutoMergeSupported: true,
      dictationVocabularySupported: true,
      workflowQuestionPolishSupported: true,
      scratchToProjectPromotionSupported: true,
      telegramConnectorSupported: true,
      apiKeyAccountsSupported: true,
      threadTagsSupported: true,
      botMoveConversationSupported: true,
      guestShareSupported: true,
      wireIdTableSupported: true,
      ghqCloneLayoutSupported: true,
      customHttpQuotaSupported: true,
      agentFeedbackSupported: true,
      prReferencesSupported: true,
      routineMoveTargetSupported: true,
      gateScriptsSupported: true,
      previewProxyHardeningSupported: true,
      deferredToolSearchSupported: true,
      verifiedElicitationRequesterSupported: true,
      workflowResumeAndWaitStateSupported: true,
      codeModeDiagnosticsSupported: true,
      inPlaceAutomationUpdateSupported: true,
      inChatPluginConnectSupported: true,
      multiRepoMarketplaceSupported: true,
      ptyReplayRingBufferSupported: true,
      gatewayHeaderPlaceholdersSupported: true,
      conversationForkSupported: true,
      localModelDiscoverySupported: true,
      guardianTranscriptAuditSupported: true,
      redactedDiagnosticsExportSupported: true,
      customHeadersHelperSupported: true,
      proxyBridgeSupported: true,
      larkConnectorSupported: true,
      webFetchPolicyAndLayoutSupported: true,
      stagedAttachmentUploadsSupported: true,
      encryptedClipboardSupported: true,
      deviceSyncKeySupported: true,
      quickAiStreamSupported: true,
      launcherOcrSupported: true,
      quickAiSupported: true,
      launcherEvidenceSupported: true,
      editableApprovalArgsSupported: true,
      selectiveCompactionSupported: true,
      questionRichMetadataSupported: true,
      terminalScrollbackExportSupported: true,
      browserWebMcpSupported: true,
      dualModelOrchestratorSupported: true,
      dynamicWorkflowsSupported: true,
      swarmsSupported: true,
      subagentRecoveryAndSandboxReuseSupported: true,
      botAsksLedgerSupported: true,
      sidecarsSupported: true,
      hostProfileAndAuditExportSupported: true,
      mcpConnectionPoolingSupported: true,
      lazySubdirInstructionsSupported: true,
      acpForkAndModelCatalogSupported: true,
      managedHooksSupported: true,
      strictPluginSourcePolicySupported: true,
      carriedTurnRecoverySupported: true,
      otlpExportSupported: true,
      hunkStagingSupported: true,
      prQuickApproveSupported: true,
      activeViewerPresenceSupported: true,
      threadLaunchNotifySupported: true,
      acpMidTurnSteerSupported: true,
      terminalCommandBlocksSupported: true,
      acpRewindAndLifecycleSupported: true,
      browserSmartClipsSupported: true,
      chunkedDictationSupported: true,
      threadMediaIndexSupported: true,
      liveSwarmExecutionSupported: true,
      worktreeCherryPickSupported: true,
      sharedWorktreeThreadSupported: true,
      threadBarriersSupported: true,
      threadParentLinkingSupported: true,
      mcpEfficiencyToolsSupported: true,
      mcpGatewaySchemaPruningSupported: true,
      leapfrogFeaturesSupported: true,
      syncProgressSupported: true,
      smartBotsSupported: true,
      trustLedgerSupported: true,
      projectCreationSupported: true,
      fleetOverviewDeltaSupported: true,
      fleetCursorSupported: true,
      revisionProofSupported: true,
      claimEvidenceSupported: true,
      precedentsSupported: true,
      treatiesSupported: true,
      browserRewindSupported: true,
      browserRegionTilesSupported: true,
      browserResponseForkSupported: true,
      browserThreadSpacesSupported: true,
      browserDesignModeSupported: true,
      browserCookieImportSupported: true,
      diffAttributionSupported: true,
      batchedReviewAnnotationsSupported: true,
      richDataViewersSupported: true,
      repoConfigSupported: true,
      multiRepoWorkspacesSupported: true,
      automationPrecheckSupported: true,
      automationRruleSupported: true,
      externalSecretsSupported: true,
      providerAccountsSupported: true,
      agentHibernationSupported: true,
      mcpSkillsDiscoverySupported: true,
      chatTerminalHandoffSupported: true,
      ...(Object.keys(threadExecutionOwners).length ? { threadExecutionOwners } : {}),
      usageRosterSupported: true,
      workspaceMigrationSupported: true,
      unattendedSpendLimitSupported: true,
      unattendedSpendLimitUsd: preferences.unattendedSpendLimitUsd,
      problemReportsSupported: true,
      containerSandboxSupported: true,
      containerSandbox: s.sandboxes.status(),
      pendingBotHarnessSupported: true,
      routineJsonMonitoringSupported: true,
      routineMcpMonitoringSupported: true,
      mcpEventTriggersSupported: true,
      freezeProfilesSupported: true,
      runtimeTimingsSupported: true,
      taskEvidenceSupported: true,
      mcpActionReceiptsSupported: true,
      runAuditSupported: true,
      automationRunLookupSupported: true,
      automationRunSubjectSupported: true,
      automationExplainSupported: true,
      routineSuggestionsSupported: true,
      automationDryRunScenariosSupported: true,
      automationPipelineWaitSupported: true,
      automationRestoreSupported: true,
      automationStepInputsSupported: true,
      automationStepResultsSupported: true,
      automationStartupRetrySupported: true,
      automationConcurrencySupported: true,
      automationStepPoolsSupported: true,
      automationPauseSupported: true,
      automationReviewPromptSupported: true,
      linkedCheckoutTemplatesSupported: true,
      browserTimezoneSupported: true,
      browserFindSupported: true,
      browserCertificatesSupported: true,
      browserIdleCloseSupported: true,
      recentHistorySupported: true,
      localBrowserPreviewSupported: true,
      linearKeySource,
      linearConnections,
      linearIssuesSupported:
        linearKeySource !== 'none' || linearConnections.connections.length > 0 ? true : undefined,
      linearIssueActionsSupported: true,
      worktreeCowSupported: true,
      worktreeCowStatus: {
        mismatchedProjects: detectCrossVolumeProjects(
          s.preferences.worktreesRoot(),
          workspace.repositories,
        ),
      },
      orderedBackupChainSupported: true,
      sparseWorktreesSupported: true,
      githubEventStreamsSupported: true,
      pullFileLoadingSupported: true,
      usageRetentionSupported: true,
      attachmentDraftCompareSupported: true,
      automationDryRunSupported: true,
      ...(regressionIsolationEnabled() ? { offlineNodeTriageSupported: true as const } : {}),
      automationFailureForkSupported: true,
      automationReplaySupported: true,
      routineProvenanceSupported: true,
      routineRunProvenanceSupported: true,
      questionDraftReuseSupported: true,
      pullCommentReceiptsSupported: true,
      problemReportTimelineSupported: true,
      routineFindingGroupsSupported: true,
      botResourcesSupported: true,
      botInvocationResourcesSupported: true,
      botAvatarsSupported: true,
      botAvatarHarnessSelectionSupported: true,
      botConversationArchiveSupported: true,
      quotaResumeSupported: true,
      botContextResetSupported: true,
      botMemoryReviewSupported: true,
      botMemoryVersionsSupported: true,
      threadActionsSupported: true,
      responseActionsSupported: true,
      fullTurnSettingsSupported: true,
      promptSuggestionsEnabled: s.preferences.get().suggestNextPrompt,
      runtimeDictationSupported: true,
      textGeneratorsSupported: true,
      modelMentionsSupported: true,
      progressiveModelMentionsSupported: true,
      nativeSkillMentionsSupported: true,
      antigravitySkillMentionsSupported: true,
      documentAttachmentPreviewSupported: true,
      planModeSupported: true,
      persistentTurnModelsSupported: true,
      projectTransfersSupported: true,
      projectOrganizationSupported: true,
      organizationSettingsSupported: true,
      sharedOrganizationsSupported: true,
      projectWorktreeTransfersSupported: true,
      threadHandoffsSupported: true,
      messageForkSupported: true,
      projectTransfers: s.projectTransfers.list(),
      worktreeDeletionOverrideSupported: true,
      studioTools: enabledStudioTools(preferences),
      studioPeerRegistrationEnabled: preferences.enableStudioPeerRegistration,
      remoteDesktopEnabled: preferences.enableRemoteDesktop,
      remoteDesktopSession: s.remoteDesktop.status(),
      remoteDesktopStreamSupported: true,
      artifactsEnabled: preferences.enableArtifacts,
      codeReviewsEnabled: preferences.enableCodeReviews,
      autoProjectModelSelection: preferences.autoProjectModelSelection,
      smartModelSelectionEnabled: preferences.enableSmartModelSelection,
      autoProjectSelectionEnabled: preferences.enableAutoProjectSelection,
      allowWebRequests: preferences.allowWebRequests,
      acpInstallations,
      revision,
      ...(page && settledLimit !== undefined
        ? {
            olderSettled: {
              limit: settledLimit,
              omitted: page.omitted,
              threadKeys: page.threadKeys,
            },
          }
        : {}),
      workspace: enrichedWorkspace,
      approvals: s.approvals.list(),
      questions: s.questions.list().filter((question) => question.routing !== 'parent'),
      secureInputs: s.secureInputs.list(),
      terminals: s.terminals.list(),
      runs: s.jobs.list(),
      devices: device.owner ? s.devices.list() : s.devices.list().filter((d) => d.id === device.id),
      peerUpgradeSupported: true,
      internet: s.peers.internet.status(),
      internetSetupSupported: !s.peers.internet.contains(device.id),
      relaySettings: s.peers.relay.status(),
      relaySetupSupported: !s.peers.internet.contains(device.id),
      pendingPeerUpgrades: device.owner ? s.peers.upgrades.pending() : [],
      pendingDevices: device.owner ? s.pairing.pending() : [],
      owner: device.owner,
    }
    return yield* serviceResult(snapshot)
  })
}

/**
 * Reproject an existing owner snapshot at the same store revision for a different `taskIds`
 * selection without redoing repository icon/git enrichment, defaults decoding, or device/job lists.
 */
export function reprojectRuntimeSnapshot(
  s: Services,
  base: RuntimeSnapshot,
  taskIds: readonly string[],
  pagedHistory: boolean,
  settledLimit: number | undefined,
  checkpointMetadata: boolean,
): Effect.Effect<RuntimeSnapshot, RuntimeFailure> {
  return Effect.gen(function* () {
    // Preserve scratch workspace async projection boundary (used by slow-navigation ordering tests).
    yield* serviceResult(s.scratch.available())
    if (s.store.version() !== base.revision) {
      return yield* runtimeSnapshot(
        s,
        { id: 'owner', owner: true },
        false,
        taskIds,
        pagedHistory,
        settledLimit,
        checkpointMetadata,
      )
    }
    const localWorkspace = snapshotWorkspace(
      s.store.publicWorkspace(),
      {
        publicTask: (id) => s.store.publicTask(id),
        publicCompleteTasks: (reuse) => s.store.publicCompleteTasks(reuse),
        publicPagedTask: (summary) =>
          pagedSummaryTask(s.db, s.store.hydrateTaskFiles(summary), () => {
            const page = s.store.historyPage(summary.id)
            if (!page) throw new Error(`History for ${summary.id} could not be read.`)
            return page
          }),
      },
      {
        overview: false,
        taskIds,
        pagedHistory,
        checkpointMetadata,
      },
    )
    const page =
      settledLimit === undefined
        ? undefined
        : pagedWorkspace(localWorkspace, s.runtimeId, settledLimit, [
            ...taskIds,
            ...s.approvals.list().map((request) => request.taskId),
            ...s.questions.list().map((request) => request.taskId),
            ...s.secureInputs.list().map((request) => request.taskId),
          ])
    const storedWorkspace = page?.workspace ?? localWorkspace
    const artifactCounts = s.artifacts.countsByTask()
    const nextTasks = storedWorkspace.tasks.map((task) =>
      withArtifactCount(task, artifactCounts.get(task.id) ?? 0),
    )
    const { olderSettled: _olderSettled, detailTaskIds: _detailTaskIds, ...rest } = base
    return {
      ...rest,
      detailTaskIds: [...taskIds],
      ...(page && settledLimit !== undefined
        ? {
            olderSettled: {
              limit: settledLimit,
              omitted: page.omitted,
              threadKeys: page.threadKeys,
            },
          }
        : {}),
      workspace: {
        ...base.workspace,
        tasks: nextTasks,
      },
    }
  })
}
