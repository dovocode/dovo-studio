import { runtimePullIdentity } from '../../scm/forges/integration/forge-url.js'
import { checkpointAppsEnabled } from '../../previews/checkpoint-app.js'
import { pythonChecksEnabled, regressionIsolationEnabled } from '../../jobs/isolate-regression.js'
import { enabledStudioTools } from '@dovo/protocol'
import { settledSummaryPage, settledThreadKey } from '@dovo/protocol'
import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'
import { statSync, existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { Effect } from 'effect'
import {
  defaultGithubCliConnection,
  isDefaultGithubCliConnectionId,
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
  type TaskDecisionDeckPause,
  type Workspace,
} from '@dovo/protocol'
import type { Services } from '../../services.js'
import type { RuntimeFailure } from '../../errors.js'
import { serviceResult } from './effect.js'
import { markImmutableSnapshotValue } from './body.js'
import { snapshotWorkspace, pagedSummaryTask } from './snapshot-overview.js'
import { discoverProjectIcon, peekProjectIcon } from '../../scm/repositories/project-icon.js'
import { probeFilesystemCopyOnWriteSync } from '../../scm/git/cow-clone.js'
import { desktopAppUpdateInfo, canUpdateDesktop } from '../desktop-updates.js'
import { canUpdateServer } from '../server-updates.js'
import { readLastCrash } from '../../storage/last-crash.js'
import {
  executableFingerprintEpoch,
  modelCatalogGenerations,
} from '../../agents/catalogs/model-cache.js'
import { agentDiscoveryCache } from '../../agents/catalogs/discovery-cache.js'
const projections = new WeakMap<
  Services,
  { source: WeakRef<Workspace>; workspace: WeakRef<Workspace> }
>()
const snapshotStoredWorkspace = new WeakMap<
  RuntimeSnapshot,
  {
    repositories: Workspace['repositories']
    agents: Workspace['agents']
    automations: Workspace['automations']
    jiraSources: Workspace['jiraSources']
    version: Workspace['version']
    runtimeAddress: Workspace['runtimeAddress']
  }
>()
function sameRepository(
  a: Workspace['repositories'][number],
  b: Workspace['repositories'][number],
) {
  if (a === b) return true
  const recA = a as Record<string, unknown>
  const recB = b as Record<string, unknown>
  let countA = 0
  for (const key in recA) {
    if (!Object.hasOwn(recA, key)) continue
    const value = recA[key]
    if (value === undefined) continue
    countA++
    if (!Object.hasOwn(recB, key) || recB[key] !== value) return false
  }
  let countB = 0
  for (const key in recB) {
    if (Object.hasOwn(recB, key) && recB[key] !== undefined) countB++
  }
  return countA === countB
}
const tasksWithArtifactCount = new WeakMap<Task, { count: number; task: Task }>()
function sameDecisionDeckPause(
  a: TaskDecisionDeckPause | undefined,
  b: TaskDecisionDeckPause | undefined,
) {
  if (a === b) return true
  if (!a || !b) return false
  return (
    a.itemId === b.itemId &&
    a.title === b.title &&
    a.summary === b.summary &&
    a.createdAt === b.createdAt
  )
}
function withArtifactCount(
  task: Task,
  count: number,
  services?: Services,
  decisionDeckPause?: TaskDecisionDeckPause,
  priorTask?: Task,
): Task {
  const postTurn = services?.checkoutCoordinator.listPostTurnChanges(task.id) ?? []
  if (
    postTurn.length === 0 &&
    !task.postTurnChangedFiles &&
    !decisionDeckPause &&
    !task.decisionDeckPause
  ) {
    if (task.artifactCount === count) return task
    const cached = tasksWithArtifactCount.get(task)
    if (cached && cached.count === count) return cached.task
    const next = { ...task, artifactCount: count }
    tasksWithArtifactCount.set(task, { count, task: next })
    return next
  }
  const mappedPostTurn = postTurn.map((item) => ({
    path: item.path,
    writerId: item.writerId,
    ...(item.writerLabel ? { writerLabel: item.writerLabel } : {}),
    ...(item.afterTurnId ? { afterTurnId: item.afterTurnId } : {}),
    recordedAt: item.recordedAt,
  }))
  const next: Task = {
    ...task,
    artifactCount: count,
    ...(mappedPostTurn.length
      ? { postTurnChangedFiles: mappedPostTurn }
      : { postTurnChangedFiles: undefined }),
    ...(decisionDeckPause ? { decisionDeckPause } : { decisionDeckPause: undefined }),
  }
  if (
    priorTask &&
    priorTask.id === task.id &&
    priorTask.artifactCount === count &&
    !mappedPostTurn.length &&
    !priorTask.postTurnChangedFiles &&
    sameDecisionDeckPause(priorTask.decisionDeckPause, decisionDeckPause) &&
    priorTask.updatedAt === task.updatedAt &&
    priorTask.status === task.status &&
    priorTask.error === task.error &&
    priorTask.queuePaused === task.queuePaused
  ) {
    const baseKeysMatch = Object.keys(task).every((key) => {
      if (key === 'artifactCount' || key === 'postTurnChangedFiles' || key === 'decisionDeckPause')
        return true
      return (task as Record<string, unknown>)[key] === (priorTask as Record<string, unknown>)[key]
    })
    if (baseKeysMatch) return priorTask
  }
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
  const activePauses = services.decisionDeck.activeTaskPauses()
  const priorTasks = previousWorkspace?.tasks ?? source.tasks
  const nextTasks = source.tasks.map((task, index) =>
    withArtifactCount(
      task,
      artifactCounts.get(task.id) ?? 0,
      services,
      activePauses.get(task.id),
      priorTasks[index],
    ),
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
type WorktreeCowStatus = NonNullable<RuntimeSnapshot['worktreeCowStatus']>
let cowVolumeCache: { key: string; checkedAt: number; status: WorktreeCowStatus } | undefined
const publicDefaultsCache = new WeakMap<
  object,
  ReturnType<typeof decode<typeof runtimeDefaultsSchema>>
>()
const canonicalSharedSettingsCache = new WeakSet<object>()
const studioToolsCache = new WeakMap<object, ReturnType<typeof enabledStudioTools>>()
const catalogGenerationsCache = new WeakMap<
  Services,
  {
    commands: unknown
    accountsRevision: number
    acpInstallations: unknown
    secretGeneration: number
    policySummary: unknown
    path: string | undefined
    catalogVersion: number
    fingerprintEpoch: number
    checkedAt: number
    value: Record<string, string>
  }
>()
const enrichedReposCache = new WeakMap<
  Services,
  {
    storedRepos: Workspace['repositories']
    scratch: Workspace['repositories'][number] | undefined
    defaults: unknown
    forges: readonly unknown[]
    icons: (string | undefined)[]
    gitPromises: (Promise<string | undefined> | undefined)[]
    repositories: Workspace['repositories']
  }
>()
const olderSettledCache = new WeakMap<
  Services,
  { limit: number; omitted: number; threadKeys: string[] }
>()
const detailTaskIdsCache = new WeakMap<Services, { key: string; value: string[] }>()
function stableDetailTaskIds(services: Services, taskIds: readonly string[]): string[] {
  const key = taskIds.length === 1 ? taskIds[0]! : taskIds.join('\0')
  const cached = detailTaskIdsCache.get(services)
  if (cached && cached.key === key && cached.value.length === taskIds.length) return cached.value
  const value = markImmutableSnapshotValue([...taskIds])
  detailTaskIdsCache.set(services, { key, value })
  return value
}
function stableOlderSettled(
  services: Services,
  limit: number,
  omitted: number,
  threadKeys: string[],
) {
  const cached = olderSettledCache.get(services)
  if (
    cached &&
    cached.limit === limit &&
    cached.omitted === omitted &&
    cached.threadKeys.length === threadKeys.length &&
    cached.threadKeys.every((entry, idx) => entry === threadKeys[idx])
  )
    return cached
  const value = markImmutableSnapshotValue({
    limit,
    omitted,
    threadKeys: markImmutableSnapshotValue(threadKeys),
  })
  olderSettledCache.set(services, value)
  return value
}
const EMPTY_ARRAY = markImmutableSnapshotValue([] as never[])
const cachedHostname = hostname()
const buildEnvironment = markImmutableSnapshotValue({
  platform:
    process.platform === 'darwin'
      ? 'macos'
      : process.platform === 'linux'
        ? 'linux'
        : process.platform === 'win32'
          ? 'windows'
          : 'unknown',
  // /usr/bin/xcodebuild is a launcher even on Macs with no Xcode installation.
  xcodebuild:
    process.platform === 'darwin' &&
    [
      process.env.DEVELOPER_DIR,
      '/var/db/xcode_select_link',
      '/Applications/Xcode.app/Contents/Developer',
    ].some((root) => root && existsSync(`${root}/usr/bin/xcodebuild`)),
} satisfies NonNullable<RuntimeSnapshot['buildEnvironment']>)

function detectWorktreeCowStatus(
  worktreesRoot: string,
  repositories: readonly { name: string; path: string; archived?: boolean; kind?: string }[],
): WorktreeCowStatus {
  const active = repositories.filter((repo) => !repo.archived && !repo.kind && repo.path)
  const key = `${worktreesRoot}\0${active.map((repo) => `${repo.name}=${repo.path}`).join('\0')}`
  const now = Date.now()
  if (cowVolumeCache && cowVolumeCache.key === key && now - cowVolumeCache.checkedAt < 30_000) {
    return cowVolumeCache.status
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
  const capability = probeFilesystemCopyOnWriteSync(worktreesRoot)
  const status = markImmutableSnapshotValue({
    mismatchedProjects: markImmutableSnapshotValue(mismatchedProjects),
    ...(capability
      ? {
          supported: capability.supported,
          method: capability.method,
          ...(capability.reason ? { reason: capability.reason } : {}),
        }
      : {}),
  })
  cowVolumeCache = { key, checkedAt: now, status }
  return status
}

function studioSnapshot(s: Services) {
  const now = Date.now()
  return {
    pinnedSovereignApps: s.sovereignApps.pinnedLinks(),
    pendingDecisionCount: s.decisionDeck.list(s).length,
    activeCapabilityLeaseCount: s.capabilityLeases
      .list()
      .filter((lease) => !lease.revokedAt && Date.parse(lease.expiresAt) > now).length,
  }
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
    const defaults = s.defaults.peek()
    const scoped = defaults.scopedSettings
    if (scoped && !canonicalSharedSettingsCache.has(scoped.shared)) {
      const shared = canonicalSharedSettings(scoped.shared, (identity) =>
        s.git.canonicalRepositoryIdentity(identity),
      )
      if (shared !== scoped.shared)
        s.defaults.save({ ...defaults, scopedSettings: { ...scoped, shared } }, false)
      else canonicalSharedSettingsCache.add(scoped.shared)
    }
    const revision = s.store.version()
    const studio = studioSnapshot(s)
    const preferences = s.preferences.get()
    const acpInstallations = markImmutableSnapshotValue(s.acpInstallations.list())
    const commandsSnapshot = s.commands.get()
    const accountsRevision = s.providerAccounts.revision
    const secretGeneration = s.agents.secretGeneration
    const policySummary = s.policy.summary
    const currentPath = process.env.PATH
    const { catalogs } = agentDiscoveryCache(s.db, s.agents)
    const catalogVersion = catalogs.version
    const fingerprintEpoch = executableFingerprintEpoch()
    const now = Date.now()
    let cachedCatalog = catalogGenerationsCache.get(s)
    if (
      !cachedCatalog ||
      cachedCatalog.commands !== commandsSnapshot ||
      cachedCatalog.accountsRevision !== accountsRevision ||
      cachedCatalog.acpInstallations !== acpInstallations ||
      cachedCatalog.secretGeneration !== secretGeneration ||
      cachedCatalog.policySummary !== policySummary ||
      cachedCatalog.path !== currentPath ||
      cachedCatalog.catalogVersion !== catalogVersion ||
      cachedCatalog.fingerprintEpoch !== fingerprintEpoch ||
      now - cachedCatalog.checkedAt >= 15_000
    ) {
      cachedCatalog = {
        commands: commandsSnapshot,
        accountsRevision,
        acpInstallations,
        secretGeneration,
        policySummary,
        path: currentPath,
        catalogVersion,
        fingerprintEpoch,
        checkedAt: now,
        value: markImmutableSnapshotValue(
          modelCatalogGenerations(s.agents, acpInstallations, catalogs),
        ),
      }
      catalogGenerationsCache.set(s, cachedCatalog)
    }
    const catalogGenerations = cachedCatalog.value
    // Capture the wire view before asynchronous repository enrichment, at this revision.
    const localWorkspace = snapshotWorkspace(
      s.store.publicWorkspace(),
      {
        publicTask: (id) => s.store.publicTask(id),
        publicCompleteTasks: (reuse) => s.store.publicCompleteTasks(reuse),
        publicPagedTask: (summary, metadata = false) =>
          pagedSummaryTask(
            s.db,
            s.store.hydrateTaskFiles(summary),
            () => {
              const page = s.store.historyPage(summary.id, undefined, true, metadata)
              if (!page) throw new Error(`History for ${summary.id} could not be read.`)
              return page
            },
            metadata,
          ),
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
    const linearConnections = markImmutableSnapshotValue(
      s.linearSettings.connections(
        new Set(localWorkspace.repositories.map((project) => project.id)),
      ),
    )
    const storedWorkspace = page?.workspace ?? localWorkspace
    const forgesList = storedWorkspace.repositories.some((repository) => repository.forge)
      ? s.forges.list()
      : EMPTY_ARRAY
    const scratch = yield* serviceResult(s.scratch.available())
    const workspace =
      scratch && !storedWorkspace.repositories.some((repo) => repo.id === scratch.id)
        ? { ...storedWorkspace, repositories: [...storedWorkspace.repositories, scratch] }
        : storedWorkspace
    let currentDefaults = s.defaults.peek()
    const prevRepos = enrichedReposCache.get(s)
    let projectedRepositories: Workspace['repositories'] | undefined
    if (
      prevRepos &&
      prevRepos.storedRepos === storedWorkspace.repositories &&
      prevRepos.scratch === scratch &&
      prevRepos.defaults === currentDefaults &&
      prevRepos.forges.length === forgesList.length &&
      prevRepos.forges.every((entry, idx) => entry === forgesList[idx]) &&
      prevRepos.icons.length === workspace.repositories.length
    ) {
      let reusable = true
      for (let i = 0; i < workspace.repositories.length; i++) {
        const repo = workspace.repositories[i]!
        if (repo.kind === 'scratch') continue
        const iconPeek = peekProjectIcon(repo.path)
        if (!iconPeek.hit || iconPeek.icon !== prevRepos.icons[i]) {
          reusable = false
          break
        }
        if (repo.kind !== 'folder') {
          const gitPromise = s.git.cachedRepositoryIdentity(repo.path)
          if (gitPromise !== prevRepos.gitPromises[i]) {
            reusable = false
            break
          }
        }
      }
      if (reusable) projectedRepositories = prevRepos.repositories
    }
    if (!projectedRepositories) {
      const forgeConnections = new Map(
        forgesList.map((connection) => [connection.id, connection] as const),
      )
      const icons: (string | undefined)[] = new Array(workspace.repositories.length)
      const gitPromises: (Promise<string | undefined> | undefined)[] = new Array(
        workspace.repositories.length,
      )
      let mutatedStoreOrDefaults = false
      const enrichRepository = async (
        storedRepository: (typeof workspace.repositories)[number],
        index: number,
      ) => {
        const binding = storedRepository.forge
        const connection = binding
          ? isDefaultGithubCliConnectionId(binding.connectionId)
            ? defaultGithubCliConnection()
            : forgeConnections.get(binding.connectionId)
          : undefined
        const repo = {
          ...storedRepository,
          presentationIdentity:
            storedRepository.presentationIdentity ?? storedRepository.gitIdentity,
          pullIdentity:
            connection && binding ? runtimePullIdentity(connection, binding.repository) : undefined,
        }
        if (repo.kind === 'scratch')
          return { ...repo, gitIdentity: undefined, gitIdentityError: undefined }
        const discoveredIcon = await discoverProjectIcon(repo.path)
        icons[index] = discoveredIcon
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
        gitPromises[index] = cached
        if (!cached)
          return {
            ...repo,
            discoveredIcon,
            gitIdentity: undefined,
            gitIdentityError: undefined,
          }
        try {
          const gitIdentity = await cached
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
          const projectDefaults = confirmed.iconOverride ? s.defaults.peek() : undefined
          const migrated =
            confirmed.iconOverride && projectDefaults
              ? migrateProjectIcons(projectDefaults, [confirmed], {
                  updatedAt: Date.now(),
                  changeId: randomUUID(),
                })
              : undefined
          if (migrated) {
            mutatedStoreOrDefaults = true
            s.defaults.save(migrated, false)
          }
          const sharedIcon =
            confirmed.iconOverride &&
            gitIdentity &&
            (migrated ?? projectDefaults)?.scopedSettings?.shared.find(
              (entry) => entry.key === `project:${gitIdentity}`,
            )?.value.projectIcon !== undefined
          const iconOverride = retargeted || sharedIcon ? undefined : repo.iconOverride
          if (
            repo.gitIdentity !== gitIdentity ||
            repo.presentationIdentity !== gitIdentity ||
            repo.iconOverride !== iconOverride
          ) {
            mutatedStoreOrDefaults = true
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
          }
          return {
            ...confirmed,
            discoveredIcon,
            iconOverride,
          }
        } catch {
          if (repo.gitIdentity) {
            mutatedStoreOrDefaults = true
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
          }
          return {
            ...repo,
            discoveredIcon,
            gitIdentity: undefined,
            gitIdentityError: 'Checkout unavailable: could not inspect its Git remote',
          }
        }
      }
      const repositories: Array<Awaited<ReturnType<typeof enrichRepository>>> = new Array(
        workspace.repositories.length,
      )
      yield* serviceResult(
        (async () => {
          let nextIndex = 0
          const worker = async () => {
            while (nextIndex < workspace.repositories.length) {
              const index = nextIndex++
              repositories[index] = await enrichRepository(workspace.repositories[index]!, index)
            }
          }
          const concurrency = Math.min(4, workspace.repositories.length)
          if (concurrency > 0) {
            await Promise.all(Array.from({ length: concurrency }, worker))
          }
        })(),
      )
      currentDefaults = s.defaults.peek()
      const organizations = studioOrganizations(currentDefaults, repositories)
      projectedRepositories = repositories.map((repository) => {
        const projected = sharedProjectPresentation(currentDefaults, repository)
        const organizationId = projectOrganizationId(repository, currentDefaults)
        return organizationId
          ? {
              ...projected,
              organizationId: organizations.has(organizationId) ? organizationId : undefined,
              organization: organizations.get(organizationId)?.name,
            }
          : projected
      })
      if (!mutatedStoreOrDefaults) {
        enrichedReposCache.set(s, {
          storedRepos: storedWorkspace.repositories,
          scratch,
          defaults: currentDefaults,
          forges: forgesList,
          icons,
          gitPromises,
          repositories: projectedRepositories,
        })
      }
    }
    const enrichedWorkspace = projectWorkspace(s, storedWorkspace, projectedRepositories)
    const botSuggestions = markImmutableSnapshotValue(s.botSuggestions.list())
    const botRooms = markImmutableSnapshotValue(s.botRooms.list())
    const botAccessRequests = markImmutableSnapshotValue(s.externalTrust.listAccessRequests())
    const botItems = markImmutableSnapshotValue(s.botItems.list())
    const threadExecutionOwners = markImmutableSnapshotValue(
      s.sessionLifecycle.listActivePtyOwners(),
    )
    const runtimeAddresses = markImmutableSnapshotValue(s.runtimeAddresses())
    const pinnedPages = markImmutableSnapshotValue(s.studioExtensions.pinnedPages())
    const hostResources = markImmutableSnapshotValue(s.hostResources.sample())
    const threadGroups = markImmutableSnapshotValue(s.threadGroups.list())
    const agentWidgets = markImmutableSnapshotValue(s.agentWidgets.list())
    const mdxSignals = markImmutableSnapshotValue(s.mdxSignals.listAll())
    const terminalBrowserOpens = markImmutableSnapshotValue(s.terminalBrowserOpen.list())
    s.computerUseBroker.refreshSummaryIfStale()
    const computerUseTasks = markImmutableSnapshotValue(s.computerUseBroker.listTaskStatuses())
    const lockedUseChallenges = markImmutableSnapshotValue(
      s.computerUseBroker.listPendingChallenges(),
    )
    const desktopLockSummary = markImmutableSnapshotValue(s.computerUseBroker.lockSummary())
    const sessionDesktopCapabilities = markImmutableSnapshotValue(s.sessionDesktops.capabilities())
    const sessionDesktops = markImmutableSnapshotValue(s.sessionDesktops.list())
    const activeSessionGrants = markImmutableSnapshotValue(s.sessionGrants.list())
    let publicDefaults = publicDefaultsCache.get(currentDefaults)
    if (!publicDefaults) {
      publicDefaults = markImmutableSnapshotValue(
        decode(runtimeDefaultsSchema, s.store.publicValue(currentDefaults)),
      )
      publicDefaultsCache.set(currentDefaults, publicDefaults)
    }
    let studioTools = studioToolsCache.get(preferences)
    if (!studioTools) {
      studioTools = markImmutableSnapshotValue(enabledStudioTools(preferences))
      studioToolsCache.set(preferences, studioTools)
    }
    const rawApprovals = s.approvals.list()
    const approvals = rawApprovals.length ? rawApprovals : EMPTY_ARRAY
    const rawQuestions = s.questions.list()
    const questions = rawQuestions.length
      ? rawQuestions.filter(
          (question) => question.routing !== 'parent' || question.directorAnswering,
        )
      : EMPTY_ARRAY
    const rawSecureInputs = s.secureInputs.list()
    const secureInputs = rawSecureInputs.length ? rawSecureInputs : EMPTY_ARRAY
    const terminals = markImmutableSnapshotValue(s.terminals.list())
    const runs = markImmutableSnapshotValue(s.jobs.list())
    const allDevices = markImmutableSnapshotValue(s.devices.list())
    const devices = device.owner ? allDevices : allDevices.filter((d) => d.id === device.id)
    const rawProjectTransfers = s.projectTransfers.list()
    const projectTransfers = rawProjectTransfers.length ? rawProjectTransfers : EMPTY_ARRAY
    const rawPendingPeerUpgrades = device.owner ? s.peers.upgrades.pending() : EMPTY_ARRAY
    const pendingPeerUpgrades = rawPendingPeerUpgrades.length ? rawPendingPeerUpgrades : EMPTY_ARRAY
    const rawPendingDevices = device.owner ? s.pairing.pending() : EMPTY_ARRAY
    const pendingDevices = rawPendingDevices.length ? rawPendingDevices : EMPTY_ARRAY
    const relaySettings = markImmutableSnapshotValue(s.peers.relay.status())
    const rawDesktopApp = desktopAppUpdateInfo()
    const desktopApp = rawDesktopApp ? markImmutableSnapshotValue(rawDesktopApp) : undefined
    const containerSandbox = markImmutableSnapshotValue(s.sandboxes.status())
    const internet = markImmutableSnapshotValue(s.peers.internet.status())
    const deviceInInternet = s.peers.internet.contains(device.id)
    const detailIds = taskIds ? stableDetailTaskIds(s, taskIds) : undefined
    const olderSettled =
      page && settledLimit !== undefined
        ? stableOlderSettled(s, settledLimit, page.omitted, page.threadKeys)
        : undefined
    const snapshot: RuntimeSnapshot & {
      catalogGenerations: NonNullable<RuntimeSnapshot['catalogGenerations']>
    } = {
      ...(detailIds ? { detailTaskIds: detailIds } : {}),
      protocolVersion: RUNTIME_PROTOCOL_VERSION,
      runtimeInstanceId: s.instanceId,
      runtimeId: s.runtimeId,
      managedPolicy: s.policy.summary,
      catalogGenerations,
      runtimeAddresses,
      lastCrash: readLastCrash(s.db.name),
      runtimeHost: cachedHostname,
      buildEnvironment,
      runtimeIcon: preferences.runtimeIcon,
      sshAddress: preferences.sshAddress,
      releaseVersion: process.env.DOVO_RELEASE_VERSION || undefined,
      desktopApp,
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
      serverFileUploadsSupported: true,
      queueRestoreReceiptsSupported: true,
      queueRestorePlanSupported: true,
      queueSendNowSupported: true,
      queueAccessReviewSupported: true,
      queueTemplatesSupported: true,
      threadServersSupported: process.platform === 'linux' || process.platform === 'darwin',
      workspaceRoutingSelectionsSupported: true,
      terminalRecoverySupported: s.terminals.supportsRecovery(),
      terminalScreenSupported: true,
      terminalTurnsSupported: true,
      terminalTurnIdsSupported: true,
      parentChildResumeSupported: true,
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
      preferenceCompareSupported: true,
      resetCreditPreviewSupported: true,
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
      botWakeupControlsSupported: true,
      botIntegrationWakeupsSupported: true,
      attentionInboxSupported: true,
      botItemsSupported: true,
      botTemplatesV2Supported: true,
      botCreateResourcesSupported: true,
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
      workerProgressSupported: true,
      localSubagentWorktreeSupported: true,
      inProcessAgentToolsMcp: true,
      botMentionAutoRunSupported: true,
      botDesktopSupported: true,
      botOrchestratorSupported: true,
      captainsSupported: true,
      captainAttachSupported: true,
      directorV2Supported: true,
      directorTakeoverSupported: true,
      browserViewerControlSupported: true,
      launchInstalledSupported: true,
      webhookHistorySupported: true,
      gitUpstreamStatusSupported: true,
      botDesktopAppsSupported: true,
      projectFilePagingSupported: true,
      projectRtfPreviewSupported: true,
      studioDataSourcesSupported: true,
      studioSourcePoliciesSupported: true,
      dashboardsSupported: true,
      dashboardSaveReceiptsSupported: true,
      githubPipelineComparisonSupported: true,
      githubPullRevisionComparisonSupported: true,
      githubPullArtifactsSupported: true,
      defaultGithubCliBindingSupported: true,
      studioExtensionCustomPropsSupported: true,
      studioExtensionAppViewsSupported: true,
      studioExtensionComponentVersion: 1,
      studioExtensionPinnedPages: pinnedPages,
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
      hostResources,
      threadPendingHarnessSupported: true,
      browserTakeoverSupported: true,
      browserTakeoverExplicitHandbackSupported: true,
      ...(s.browserTakeover.list().length ? { browserTakeovers: s.browserTakeover.list() } : {}),
      browserHistoryImportSupported: true,
      browserTransferSupported: true,
      browserBookmarkSyncSupported: true,
      browserPinnedTabsSyncSupported: true,
      threadGroupsSupported: true,
      threadGroups,
      secretScrubbingSupported: true,
      automationBuilderChatSupported: true,
      actionApprovalsSupported: true,
      activeSessionGrants,
      inPlaceSessionClearSupported: true,
      mcpSchemaGuardSupported: true,
      oomProtectSupported: true,
      autoStopServersOnSettleSupported: true,
      contextCategoriesSupported: true,
      lspSymbolsSupported: true,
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
      atomicEditApproveSupported: true,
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
      terminalLivelinessSupported: true,
      browserLivelinessSupported: true,
      acpRewindAndLifecycleSupported: true,
      browserSmartClipsSupported: true,
      chunkedDictationSupported: true,
      threadMediaIndexSupported: true,
      liveSwarmExecutionSupported: true,
      worktreeCherryPickSupported: true,
      sharedWorktreeThreadSupported: true,
      threadBarriersSupported: true,
      botDesktopLifecycleSupported: true,
      orchestratorPreflightSupported: true,
      threadBarrierSnapshotsSupported: true,
      lockedUseSelfTestSupported: true,
      panicRelockPauseAllAgentsSupported: true,
      dictationUnloadSupported: true,
      dictationM4aSupported: true,
      runtimeDictationLivePreviewSupported: true,
      storageCleanupSupported: true,
      bitbucketDataCenterSupported: true,
      threadProjectMoveSupported: true,
      compressedThreadArchiveSupported: true,
      sharedLinksManagerSupported: true,
      usageWrappedSupported: true,
      readAloudVoicesSupported: true,
      activeBarriers: s.threadBarriers.list({ status: 'waiting' }),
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
      extendedExternalSecretsSupported: true,
      scopedSpendLimitsSupported: true,
      sandboxTelemetryAndRebuildSupported: true,
      storageRecoveryAndScheduleSupported: true,
      deadLetterReplaySupported: true,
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
      containerSandbox,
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
      studioBrowserStreamSupported: true,
      recentHistorySupported: true,
      localBrowserPreviewSupported: true,
      linearKeySource,
      linearConnections,
      linearIssuesSupported:
        linearKeySource !== 'none' || linearConnections.connections.length > 0 ? true : undefined,
      linearIssueActionsSupported: true,
      worktreeCowSupported: true,
      worktreeCopyOnWriteSupported: true,
      worktreeCowStatus: detectWorktreeCowStatus(
        s.preferences.worktreesRoot(),
        workspace.repositories,
      ),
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
      promptSuggestionsEnabled: preferences.suggestNextPrompt,
      runtimeDictationSupported: true,
      textGeneratorsSupported: true,
      titleCustomInstructionsSupported: true,
      modelMentionsSupported: true,
      progressiveModelMentionsSupported: true,
      modelMentionReasoningSupported: true,
      nativeSkillMentionsSupported: true,
      antigravitySkillMentionsSupported: true,
      documentAttachmentPreviewSupported: true,
      planModeSupported: true,
      persistentTurnModelsSupported: true,
      projectTransfersSupported: true,
      scheduledThreadMovesSupported: true,
      knowledgeBrainSupported: true,
      knowledgeBrainGlobalSearchSupported: true,
      ...studio,
      capabilityLeasesSupported: true,
      egressProxySupported: true,
      decisionDeckSupported: true,
      operationDecisionsSupported: true,
      durableWaitsSupported: true,
      contextDeliverySupported: true,
      scopedCredentialCheckSupported: true,
      checkpointManifestSupported: true,
      externalDeliveryStatusSupported: true,
      surfaceLeaseSupported: true,
      peerOperationReceiptsSupported: true,
      projectTransferResumeSupported: true,
      filteredSandboxNetworkSupported: true,
      terminalOutputCursorSupported: true,
      bugCapsuleSupported: true,
      signedProofLedgerSupported: true,
      proofIdentityResolutionSupported: true,
      worktreeGitInsightsSupported: true,
      batchedPullReviewSupported: true,
      pipelineJobLogsSupported: true,
      mcpHealthProbeSupported: true,
      lanDiscoverySupported: true,
      commitAmendSupported: true,
      sovereignAppsSupported: true,
      missionProgramsSupported: true,
      clientVaultsSupported: true,
      frontierWorkflowsSupported: true,
      tacticCommonsSupported: true,
      counterfactualSovereigntySupported: true,
      protocolCompilerSupported: true,
      meshwareProtocolSupported: true,
      proofCarryingProtocolsSupported: true,
      sovereignAppRunnerSupported: true,
      peerSyncSupported: true,
      extensionsV2Supported: true,
      projectOrganizationSupported: true,
      organizationSettingsSupported: true,
      sharedOrganizationsSupported: true,
      stateReferencesSupported: true,
      sharedPinnedTabsSupported: true,
      sharedBrowserProfilesSupported: true,
      sharedOverviewSectionsSupported: true,
      terminalBrowserOpenSupported: true,
      pushFilterSupported: true,
      mcpOAuthBackgroundRefreshSupported: true,
      backgroundCompactionSupported: true,
      agentWidgetsSupported: true,
      prStackMergeSupported: true,
      subthreadPromotionSupported: true,
      dictationModelSelectionSupported: true,
      tinyAsrSupported: true,
      crossRuntimeDictationSupported: true,
      agentOperationCapabilitiesSupported: true,
      agentGitMutationsSupported: true,
      agentForgeMutationsSupported: true,
      agentReviewMutationsSupported: true,
      agentOperationsSupported: true,
      agentThreadControlSupported: true,
      agentWorkspaceBundlesSupported: true,
      workspaceBundlePeerTransferSupported: true,
      agentExperimentsSupported: true,
      agentUiFlowsSupported: true,
      agentEventConditionsSupported: true,
      agentRoomParticipationSupported: true,
      agentDesktopCuaSupported: true,
      bundledCuaSupported: true,
      cuaPerceptionSupported: true,
      cuaLockAwarenessSupported: true,
      cuaDisplaySleepGuardSupported: true,
      cuaUnlockRecoverySupported: true,
      ...(process.platform === 'linux' ? { cuaPrivateDesktopSupported: true as const } : {}),
      ...(process.platform === 'darwin' ? { cuaLockedUseSupported: true as const } : {}),
      ...(process.platform === 'darwin' ? { cuaLockedUseSetupSupported: true as const } : {}),
      crossMachineUnlockSupported: true,
      sessionDesktopsSupported: true,
      sessionDesktopCapabilities,
      ...(sessionDesktops.length ? { sessionDesktops } : {}),
      desktopLockSummary,
      directDeviceHostsSupported: true,
      sshConfigImportSupported: true,
      linearIssueCreateSupported: true,
      deviceHubControlsV2Supported: true,
      ...(computerUseTasks.length ? { computerUseTasks } : {}),
      ...(lockedUseChallenges.length ? { lockedUseChallenges } : {}),
      mdxArtifactsSupported: true,
      artifactCommentsSupported: true,
      mdxSignalsSupported: true,
      agentPrepareProposalsSupported: true,
      briefsSupported: true,
      browserNativeFeaturesSupported: true,
      desktopBrowserConsoleDeltaSupported: true,
      desktopBrowserFocusOriginSupported: true,
      browserSyncV2Supported: true,
      pastedSecretsSupported: true,
      gitPushCancelSupported: true,
      iosDeployConfigSupported: true,
      ...(agentWidgets.length ? { agentWidgets } : {}),
      ...(mdxSignals.length ? { mdxSignals } : {}),
      ...(terminalBrowserOpens.length ? { terminalBrowserOpens } : {}),
      projectWorktreeTransfersSupported: true,
      threadHandoffsSupported: true,
      harnessSwitchKeepsQueueSupported: true,
      messageForkSupported: true,
      projectTransfers,
      scheduledThreadMoves: s.scheduledMoves.list(),
      worktreeDeletionOverrideSupported: true,
      studioTools,
      studioPeerRegistrationEnabled: preferences.enableStudioPeerRegistration,
      remoteDesktopEnabled: preferences.enableRemoteDesktop,
      remoteDesktopSession: s.remoteDesktop.status(),
      remoteDesktopStreamSupported: true,
      remoteDesktopMultiDisplaySupported: true,
      desktopPhoneLayoutSupported: true,
      terminalExportBufferSupported: true,
      terminalExportRangeSupported: true,
      terminalSearchOptionsSupported: true,
      projectContentSearchOptionsSupported: true,
      inboxStateSyncSupported: true,
      subagentPermissionMetadataSupported: true,
      threadHandoffSupported: true,
      appearanceSyncSupported: true,
      artifactsEnabled: preferences.enableArtifacts,
      codeReviewsEnabled: preferences.enableCodeReviews,
      autoProjectModelSelection: preferences.autoProjectModelSelection,
      smartModelSelectionEnabled: preferences.enableSmartModelSelection,
      autoProjectSelectionEnabled: preferences.enableAutoProjectSelection,
      allowWebRequests: preferences.allowWebRequests,
      acpInstallations,
      revision,
      ...(olderSettled ? { olderSettled } : {}),
      workspace: enrichedWorkspace,
      approvals,
      questions,
      secureInputs,
      terminals,
      runs,
      devices,
      peerUpgradeSupported: true,
      peerLocalNetworkSupported: true,
      internet,
      internetSetupSupported: !deviceInInternet,
      relaySettings,
      relaySetupSupported: !deviceInInternet,
      pendingPeerUpgrades,
      pendingDevices,
      owner: device.owner,
    }
    const projectedSnapshot = s.snapshotProjector.applyTo(
      snapshot as unknown as Record<string, unknown>,
      (value) => (value && typeof value === 'object' ? markImmutableSnapshotValue(value) : value),
    ) as unknown as typeof snapshot
    snapshotStoredWorkspace.set(projectedSnapshot, {
      repositories: localWorkspace.repositories,
      agents: localWorkspace.agents,
      automations: localWorkspace.automations,
      jiraSources: localWorkspace.jiraSources,
      version: localWorkspace.version,
      runtimeAddress: localWorkspace.runtimeAddress,
    })
    return yield* serviceResult(projectedSnapshot)
  })
}

/**
 * Reproject an existing owner snapshot for a different `taskIds` selection (even after
 * task-only `store.version()` streaming updates) without redoing repository icon/git enrichment,
 * defaults decoding, or device/job lists. Falls back to a full snapshot if any non-task
 * workspace collection changed.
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
    const revision = s.store.version()
    const rawWorkspace = s.store.publicWorkspace()
    const baseStored = snapshotStoredWorkspace.get(base)
    const canReuseBase =
      revision === base.revision ||
      (!!baseStored &&
        baseStored.repositories === rawWorkspace.repositories &&
        baseStored.agents === rawWorkspace.agents &&
        baseStored.automations === rawWorkspace.automations &&
        baseStored.jiraSources === rawWorkspace.jiraSources &&
        baseStored.version === rawWorkspace.version &&
        baseStored.runtimeAddress === rawWorkspace.runtimeAddress)
    if (!canReuseBase) {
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
      rawWorkspace,
      {
        publicTask: (id) => s.store.publicTask(id),
        publicCompleteTasks: (reuse) => s.store.publicCompleteTasks(reuse),
        publicPagedTask: (summary, metadata = false) =>
          pagedSummaryTask(
            s.db,
            s.store.hydrateTaskFiles(summary),
            () => {
              const page = s.store.historyPage(summary.id, undefined, true, metadata)
              if (!page) throw new Error(`History for ${summary.id} could not be read.`)
              return page
            },
            metadata,
          ),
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
      withArtifactCount(task, artifactCounts.get(task.id) ?? 0, s),
    )
    const {
      olderSettled: _olderSettled,
      detailTaskIds: _detailTaskIds,
      computerUseTasks: _computerUseTasks,
      lockedUseChallenges: _lockedUseChallenges,
      desktopLockSummary: _desktopLockSummary,
      sessionDesktopCapabilities: _sessionDesktopCapabilities,
      sessionDesktops: _sessionDesktops,
      browserTakeovers: _browserTakeovers,
      agentWidgets: _agentWidgets,
      mdxSignals: _mdxSignals,
      terminalBrowserOpens: _terminalBrowserOpens,
      ...rest
    } = base
    s.computerUseBroker.refreshSummaryIfStale()
    const computerUseTasks = markImmutableSnapshotValue(s.computerUseBroker.listTaskStatuses())
    const lockedUseChallenges = markImmutableSnapshotValue(
      s.computerUseBroker.listPendingChallenges(),
    )
    const desktopLockSummary = markImmutableSnapshotValue(s.computerUseBroker.lockSummary())
    const sessionDesktopCapabilities = markImmutableSnapshotValue(s.sessionDesktops.capabilities())
    const sessionDesktops = markImmutableSnapshotValue(s.sessionDesktops.list())
    const browserTakeovers = markImmutableSnapshotValue(s.browserTakeover.list())
    const agentWidgets = markImmutableSnapshotValue(s.agentWidgets.list())
    const mdxSignals = markImmutableSnapshotValue(s.mdxSignals.listAll())
    const terminalBrowserOpens = markImmutableSnapshotValue(s.terminalBrowserOpen.list())
    const reprojected: RuntimeSnapshot = {
      ...rest,
      ...studioSnapshot(s),
      activeBarriers: s.threadBarriers.list({ status: 'waiting' }),
      revision,
      remoteDesktopSession: s.remoteDesktop.status(),
      sessionDesktopsSupported: true,
      sessionDesktopCapabilities,
      ...(sessionDesktops.length ? { sessionDesktops } : {}),
      desktopLockSummary,
      ...(browserTakeovers.length ? { browserTakeovers } : {}),
      ...(computerUseTasks.length ? { computerUseTasks } : {}),
      ...(lockedUseChallenges.length ? { lockedUseChallenges } : {}),
      ...(agentWidgets.length ? { agentWidgets } : {}),
      ...(mdxSignals.length ? { mdxSignals } : {}),
      ...(terminalBrowserOpens.length ? { terminalBrowserOpens } : {}),
      detailTaskIds: stableDetailTaskIds(s, taskIds),
      ...(page && settledLimit !== undefined
        ? {
            olderSettled: stableOlderSettled(s, settledLimit, page.omitted, page.threadKeys),
          }
        : {}),
      workspace: {
        ...base.workspace,
        tasks: nextTasks,
      },
    }
    const projectedReprojected = s.snapshotProjector.applyTo(
      reprojected as unknown as Record<string, unknown>,
      (value) => (value && typeof value === 'object' ? markImmutableSnapshotValue(value) : value),
    ) as unknown as RuntimeSnapshot
    if (baseStored) snapshotStoredWorkspace.set(projectedReprojected, baseStored)
    return projectedReprojected
  })
}
