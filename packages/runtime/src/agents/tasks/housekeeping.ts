import { spawn, type ChildProcess } from 'node:child_process'
import { startPolling } from '@dovo/client-runtime'
import { Effect } from 'effect'
import {
  DIAGNOSTIC_RETENTION_DAYS,
  delegatedResultId,
  taskFamilyIds,
  taskIsWorking,
  type TaskSummary,
} from '@dovo/protocol'
import type { Services } from '../../services.js'
import { compactRuntimeDatabase } from '../../storage/database-compaction.js'
import { storageMaintenance } from '../../storage/storage-cleanup.js'
import { getTelemetryDatabase } from '../../storage/telemetry-db.js'
import { removeThreadSandboxes } from './thread-deletion.js'
import { listWorktreesEffect, removeWorktreeEffect } from '../../scm/git/worktrees.js'

const day = 86_400_000

function hasPendingWork(task: TaskSummary, now: number) {
  return (
    (!!task.snoozedUntil && Date.parse(task.snoozedUntil) > now) ||
    !!task.draft.trim() ||
    !!task.draftAttachments?.length ||
    !!task.queue?.length ||
    !!task.scheduledMessages?.length ||
    !!task.quotaContinuation ||
    !!task.startAfter
  )
}

/** When a task last saw activity: its latest turn, update, creation or return from snooze. */
function lastTaskActivity(task: TaskSummary) {
  const turn = task.history.latestTurn
  return Math.max(
    ...[task.updatedAt, task.createdAt, turn?.finishedAt, turn?.startedAt, task.snoozedUntil]
      .map((value) => (value ? Date.parse(value) : NaN))
      .filter(Number.isFinite),
    0,
  )
}

function parentHoldsChildResult(task: TaskSummary, tasks: readonly TaskSummary[]) {
  const child = task.delegation
  if (task.status === 'draft' || !child) return false
  if (child.completion === 'read') return true
  if (child.completion !== 'queued') return false
  const parent = tasks.find(({ id }) => id === child.parentTaskId)
  const receipt = delegatedResultId(task.id, child.resultVersion)
  return (parent?.subagentInbox ?? []).some(
    (message) => message.id === receipt && message.subagentResultId === task.id,
  )
}

/** Tasks to archive under "Auto-archive inactive tasks". Anything that could still need the
 * user (running, waiting for input, pinned, busy elsewhere) is never selected.
 * Pass `candidates` to ask about a few tasks: each check reads its whole family from `tasks`. */
export function inactiveTaskIds(
  tasks: readonly TaskSummary[],
  days: number,
  now: number,
  busy: (task: TaskSummary) => boolean,
  includeCompletedChildren = false,
  candidates = tasks,
) {
  if (!days) return []
  return candidates
    .filter((task) => {
      // Bots are persistent assistants; inactivity never settles or archives them.
      if (task.example || task.archivedAt || task.bot) return false
      if (task.delegation && (!includeCompletedChildren || !parentHoldsChildResult(task, tasks)))
        return false
      const ids = taskFamilyIds(tasks, task.id)
      return tasks.every(
        (member) =>
          !ids.has(member.id) ||
          (!member.pinned &&
            !taskIsWorking(member) &&
            (!task.delegation || member.delegation?.completion !== 'pending') &&
            !member.waitingForFeedback &&
            !hasPendingWork(member, now) &&
            !busy(member) &&
            now - lastTaskActivity(member) > days * day),
      )
    })
    .map((task) => task.id)
}

type ArchiveServices = Pick<
  Services,
  | 'sandboxes'
  | 'store'
  | 'tasks'
  | 'jobs'
  | 'terminals'
  | 'questions'
  | 'approvals'
  | 'browsers'
  | 'simulators'
  | 'deviceHosts'
  | 'activity'
  | 'agents'
>
/** Whether a task is doing or waiting for something, so automatic archiving must skip it. */
export function taskIsBusy(s: ArchiveServices, id: string) {
  const tasks = s.store.get().tasks
  const ids = taskFamilyIds(tasks, id)
  if (
    tasks.some((task) => ids.has(task.id) && taskIsWorking(task)) ||
    [...s.questions.list(), ...s.approvals.list()].some((item) => ids.has(item.taskId)) ||
    s.terminals.list().some((terminal) => ids.has(terminal.taskId) && !terminal.exited)
  )
    return true
  try {
    for (const member of ids) {
      s.tasks.requireIdle(member)
      s.jobs.requireTaskIdle(member)
    }
    return false
  } catch {
    return true
  }
}
/** Recheck automatic archive eligibility after retiring the providers. */
export async function archiveTask(
  s: ArchiveServices,
  id: string,
  reason: string,
  now = Date.now(),
  eligible: (task: TaskSummary) => boolean = () => true,
) {
  try {
    const current = s.store.get().tasks.find((task) => task.id === id)
    if (
      !current ||
      current.delegation ||
      current.bot ||
      current.archivedAt ||
      taskIsBusy(s, id) ||
      !eligible(current)
    )
      return false
    const ids = taskFamilyIds(s.store.get().tasks, id)
    for (const member of ids) await s.agents.releaseTask(member)
    const latest = s.store.get().tasks.find((task) => task.id === id)
    const latestIds = taskFamilyIds(s.store.get().tasks, id)
    if (
      !latest ||
      latest.archivedAt ||
      latestIds.size !== ids.size ||
      [...latestIds].some((member) => !ids.has(member)) ||
      taskIsBusy(s, id) ||
      !eligible(latest)
    )
      return false
    // Keep restore and new work out until post-archive cleanup finishes.
    const reservation = s.tasks.reserveDeletion([...ids])
    try {
      s.store.transaction(() => {
        s.store.update((workspace) => ({
          ...workspace,
          tasks: workspace.tasks.map((task) =>
            ids.has(task.id)
              ? {
                  ...task,
                  archived: true,
                  archivedAt: task.archivedAt ?? new Date(now).toISOString(),
                  snoozedUntil: null,
                }
              : task,
          ),
        }))
        s.activity.add('task', id, reason)
      })
      for (const member of ids) {
        const cleanup = await Promise.allSettled([
          s.browsers.closeTask(member),
          s.simulators.closeTask(member),
          s.deviceHosts.closeTask(member),
        ])
        for (const result of cleanup)
          if (result.status === 'rejected')
            console.error(`Could not close previews for archived thread ${member}`, result.reason)
      }
      await Effect.runPromise(removeThreadSandboxes(s, ids)).catch((error: unknown) => {
        console.error(`Could not finish sandbox cleanup for archived thread family ${id}`, error)
      })
    } finally {
      s.tasks.releaseDeletion([...ids], reservation)
    }
    return true
  } catch {
    return false
  }
}

/** Per-computer upkeep from Settings → Task defaults: auto-archive and keep-awake. */
export class Housekeeping {
  private pending = new Set<Promise<unknown>>()
  private async runStep(run: () => unknown) {
    const work = Promise.resolve(run())
    this.pending.add(work)
    try {
      await work
    } finally {
      this.pending.delete(work)
    }
  }
  private archiver?: ReturnType<typeof startPolling>
  private waker?: ReturnType<typeof startPolling>
  private caffeinate?: ChildProcess
  private lastOptimizeAt = 0
  constructor(
    private s: Pick<
      Services,
      | 'sandboxes'
      | 'store'
      | 'preferences'
      | 'tasks'
      | 'jobs'
      | 'terminals'
      | 'browsers'
      | 'simulators'
      | 'deviceHosts'
      | 'questions'
      | 'approvals'
      | 'activity'
      | 'artifacts'
      | 'attachments'
      | 'reviewMarks'
      | 'backups'
      | 'db'
      | 'git'
      | 'agents'
    > &
      Partial<
        Pick<
          Services,
          'telemetryDb' | 'databaseSpace' | 'pullRequestWatch' | 'pipelineWatch' | 'serverUploads'
        >
      >,
  ) {}
  start() {
    // Each step is independent: a failed archive pass must not skip pruning or cleanup.
    const step = (name: string, run: () => unknown) =>
      Effect.tryPromise(() => this.runStep(run)).pipe(
        Effect.catch((error) =>
          Effect.sync(() => console.error(`Housekeeping could not ${name}`, error.cause)),
        ),
      )
    this.archiver = startPolling(
      Effect.all(
        [
          step('settle inactive tasks', () => this.settleInactive()),
          step('archive inactive tasks', () => this.archiveInactive()),
          step('prune activity history', () => this.pruneActivity()),
          step('prune expired artifacts', () => this.s.artifacts.prune()),
          step('prune unreferenced attachments', () => this.s.attachments.prune()),
          step('compact storage blobs', () => this.compactStorage()),
          step('run scheduled storage cleanup', () => this.runScheduledStorageCleanup()),
          step('prune uploaded server files', () => this.s.serverUploads?.prune()),
          step('prune deleted thread review guides', () => this.s.reviewMarks.pruneGuides()),
          step('create and retain verified backups', () => this.s.backups.automatic()),
          step('prune automation runs', () => this.s.jobs.prune()),
          step('remove archived worktrees', () => this.removeArchivedWorktrees()),
          step('optimize SQLite query planner', () => this.optimizeDatabase()),
        ],
        { discard: true },
      ),
      {
        interval: 15 * 60_000,
        onError: (error) => console.error('Housekeeping failed', error),
      },
    )
    this.waker = startPolling(
      Effect.try(() => this.updateKeepAwake()),
      {
        interval: 20_000,
        onError: (error) => console.error('Could not update keep-awake', error),
      },
    )
  }
  optimizeDatabase(now = Date.now()) {
    // Run PRAGMA optimize at most once every 6 hours on long-lived runtimes.
    if (this.s.db.memory || !this.s.db.open) return
    if (this.lastOptimizeAt > 0 && now - this.lastOptimizeAt < 6 * 60 * 60_000) return
    this.s.db.pragma('optimize')
    this.lastOptimizeAt = now
  }
  runScheduledStorageCleanup(now = Date.now()) {
    const schedule = this.s.preferences.get().scheduledStorageCleanup
    if (!schedule?.enabled || !this.s.db.open) return undefined
    const key = 'scheduled-storage-cleanup-last-at'
    const row = this.s.db.prepare('SELECT value FROM documents WHERE id = ?').get(key) as
      | { value: string }
      | undefined
    const lastMs = row ? Date.parse(row.value) : Number.NaN
    const intervalMs = schedule.intervalDays * 86_400_000
    if (Number.isFinite(lastMs) && now - lastMs < intervalMs) return undefined
    const result = storageMaintenance(
      this.s.db,
      'cleanup',
      {
        dryRun: false,
        pruneToolPayloadsOlderThanDays: schedule.pruneToolPayloadsOlderThanDays,
        vacuum: schedule.vacuum,
      },
      now,
    )
    this.s.db
      .prepare('INSERT OR REPLACE INTO documents VALUES (?, ?)')
      .run(key, new Date(now).toISOString())
    return result
  }
  async archiveInactive(now = Date.now()) {
    const { autoArchiveDays } = this.s.preferences.get()
    const settledArchiveDays = (
      task: TaskSummary,
      policies = new Map<string, number | undefined>(),
    ) => {
      if (task.archiveAfterSettledDays !== undefined) return task.archiveAfterSettledDays
      if (policies.has(task.repositoryId)) return policies.get(task.repositoryId)
      const policy = this.s.store.projectSettings(task.repositoryId).taskBehavior
      const days =
        policy?.autoArchiveSettled === undefined
          ? undefined
          : policy.autoArchiveSettled
            ? (policy.archiveAfterSettledDays ?? 7)
            : 0
      policies.set(task.repositoryId, days)
      return days
    }
    // Older settled tasks have no transition timestamp. Start their clock when this policy first applies.
    const policies = new Map<string, number | undefined>()
    for (const task of this.s.store.get().tasks)
      if (
        task.archived &&
        !task.archivedAt &&
        !task.settledAt &&
        (settledArchiveDays(task, policies) ?? 0) > 0
      )
        this.s.store.updateTask(task.id, (current) => ({ ...current }))
    const eligibleIds = (candidates = this.s.store.get().tasks) => {
      const tasks = this.s.store.get().tasks
      const policies = new Map<string, number | undefined>()
      const inherited = new Set(
        inactiveTaskIds(
          tasks,
          this.s.preferences.get().autoArchiveDays,
          now,
          (task) => taskIsBusy(this.s, task.id),
          false,
          candidates,
        ),
      )
      return candidates
        .filter((task) => {
          const days = settledArchiveDays(task, policies)
          if (days === undefined) return inherited.has(task.id)
          if (
            !days ||
            !task.archived ||
            !task.settledAt ||
            task.archivedAt ||
            task.delegation ||
            task.bot ||
            task.example
          )
            return false
          const settledAt = Date.parse(task.settledAt)
          if (!Number.isFinite(settledAt) || now - settledAt < days * day) return false
          const ids = taskFamilyIds(tasks, task.id)
          return tasks.every(
            (member) =>
              !ids.has(member.id) ||
              (!member.pinned &&
                !taskIsWorking(member) &&
                !member.waitingForFeedback &&
                !hasPendingWork(member, now) &&
                !taskIsBusy(this.s, member.id)),
          )
        })
        .map((task) => task.id)
    }
    const archived: string[] = []
    for (const id of eligibleIds()) {
      const task = this.s.store.taskSummary(id)
      const days = settledArchiveDays(task)
      const reason =
        days === undefined
          ? `Archived after ${autoArchiveDays} days without activity`
          : `Archived after ${days} days in Settled`
      if (await archiveTask(this.s, id, reason, now, (task) => eligibleIds([task]).length > 0))
        archived.push(id)
    }
    return archived
  }
  async settleInactive(now = Date.now()) {
    const settled: string[] = []
    for (const task of this.s.store.get().tasks) {
      const policy = {
        ...this.s.store.projectSettings(task.repositoryId).taskBehavior,
        ...task.settleBehavior,
      }
      if (!policy?.settleInactive || task.archived) continue
      const eligible = () => {
        const current = this.s.store.get().tasks.find((member) => member.id === task.id)
        const currentPolicy = current && {
          ...this.s.store.projectSettings(current.repositoryId).taskBehavior,
          ...current.settleBehavior,
        }
        return (
          !!current &&
          !current.archived &&
          !!currentPolicy?.settleInactive &&
          inactiveTaskIds(
            this.s.store.get().tasks,
            currentPolicy.inactiveDays ?? 3,
            now,
            (member) => taskIsBusy(this.s, member.id),
            true,
            [current],
          ).length > 0
        )
      }
      if (!eligible()) continue
      const ids = taskFamilyIds(this.s.store.get().tasks, task.id)
      for (const id of ids) await this.s.agents.releaseTask(id)
      const latestIds = taskFamilyIds(this.s.store.get().tasks, task.id)
      if (!eligible() || latestIds.size !== ids.size || [...latestIds].some((id) => !ids.has(id)))
        continue
      this.s.store.transaction(() => {
        this.s.store.update((workspace) => ({
          ...workspace,
          tasks: workspace.tasks.map((member) =>
            ids.has(member.id)
              ? { ...member, archived: true, autoSettled: true, snoozedUntil: null }
              : member,
          ),
        }))
        this.s.activity.add(
          'task',
          task.id,
          `Settled after ${policy.inactiveDays ?? 3} days without activity`,
        )
      })
      settled.push(task.id)
    }
    return settled
  }
  /** Removes worktrees of archived tasks that have no uncommitted changes. Each removal re-checks
   * state and git refuses dirty checkouts; restoring a task reattaches its kept branch. */
  async removeArchivedWorktrees() {
    if (!this.s.preferences.get().removeArchivedWorktrees) return []
    const { worktrees } = await Effect.runPromise(listWorktreesEffect(this.s))
    const removed: string[] = []
    for (const entry of worktrees) {
      if (entry.state !== 'archived' || entry.dirty || !entry.taskId) continue
      const result = await Effect.runPromise(
        Effect.result(removeWorktreeEffect(this.s, entry.path)),
      )
      if (result._tag === 'Failure') continue
      removed.push(entry.path)
      this.s.activity.add(
        'task',
        entry.taskId,
        entry.branch
          ? `Removed the archived task's worktree; branch ${entry.branch} is kept`
          : "Removed the archived task's worktree; its commits are on another branch",
      )
    }
    return removed
  }
  /** Trims activity history past the retention window, compacts oversized legacy tool payloads,
   * enforces a bounded activity byte budget, and incrementally reclaims freed SQLite pages.
   * Yields between batches so requests keep flowing. Returns how many entries were removed. */
  async pruneActivity(now = Date.now(), options?: { maxActivityBytes?: number }) {
    const { activityRetentionDays } = this.s.preferences.get()
    const before = activityRetentionDays
      ? new Date(now - activityRetentionDays * day).toISOString()
      : undefined
    const diagnosticBefore = new Date(now - DIAGNOSTIC_RETENTION_DAYS * day).toISOString()
    const maxActivityBytes = options?.maxActivityBytes ?? 256 * 1024 * 1024
    let removed = 0
    for (let batch = 0; batch < 500; batch++) {
      const diagnostics = this.s.activity.pruneDiagnosticsBefore(diagnosticBefore)
      const history = before ? this.s.activity.pruneBefore(before) : 0
      removed += diagnostics + history
      if (diagnostics < 2000 && history < 2000) break
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    let compacted = 0
    let cursor: { time: string; id: string } | undefined
    for (let batch = 0; batch < 20; batch++) {
      const step = this.s.activity.compactLargeToolPayloadsBefore(diagnosticBefore, 100, cursor)
      compacted += step.compacted
      cursor = step.nextCursor
      if (!cursor) break
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    for (let batch = 0; batch < 200; batch++) {
      const overBudget = this.s.activity.pruneToByteBudget(maxActivityBytes, 2000)
      removed += overBudget
      if (overBudget < 2000) break
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    const telemetryDb =
      this.s.telemetryDb ?? (this.s.db ? getTelemetryDatabase(this.s.db) : undefined)
    if (telemetryDb && !telemetryDb.readonly) {
      try {
        telemetryDb.pragma('optimize')
        if (removed > 0 || compacted > 0) {
          telemetryDb.pragma('incremental_vacuum(512)')
          try {
            telemetryDb.pragma('wal_checkpoint(TRUNCATE)')
          } catch {
            telemetryDb.pragma('wal_checkpoint(PASSIVE)')
          }
        }
      } catch {
        // Best-effort incremental reclamation and planner maintenance.
      }
    }
    if (this.s.db && this.s.db !== telemetryDb && !this.s.db.readonly) {
      try {
        this.s.db.pragma('optimize')
      } catch {
        // Best-effort planner maintenance on core DB.
      }
    }
    return removed
  }
  /** Progressively migrates legacy uncompressed rows into compact blob storage and upgrades
   * legacy `auto_vacuum = 0` databases to `INCREMENTAL` once idle with enough disk headroom. */
  compactStorage() {
    if (!this.s.db || this.s.db.readonly || this.s.db.memory || this.s.databaseSpace?.active)
      return undefined
    const telemetryDb = this.s.telemetryDb ?? getTelemetryDatabase(this.s.db)
    const result = compactRuntimeDatabase(this.s.db, {
      telemetryDb,
      maxTurns: 100,
      maxTurnMetadataRows: 300,
      maxTaskFileRows: 25,
      maxArtifactRows: 20,
      maxActivityRows: 500,
      maxAttachmentRows: 25,
      maxBlobMigrationRows: 100,
      maxReplicationRows: 500,
      pruneBlobs: true,
      pruneBlobFiles: true,
      vacuum: false,
    })
    const didWork =
      result.migratedTelemetryTables.length > 0 ||
      result.migratedTurns > 0 ||
      result.externalizedCheckpointBlobs > 0 ||
      result.externalizedAttachmentBlobs > 0 ||
      result.externalizedArtifacts > 0 ||
      result.compressedTurnMetadata > 0 ||
      result.compressedTaskFiles > 0 ||
      result.compressedArtifacts > 0 ||
      result.compressedActivity > 0 ||
      result.deduplicatedAttachments > 0 ||
      result.compressedReplicationVersions > 0 ||
      result.compressedReplicationRegisters > 0 ||
      result.deduplicatedReplicationStateLog > 0 ||
      result.removedCheckpointRefs > 0 ||
      result.removedCheckpointBlobs > 0 ||
      result.removedAttachmentBlobs > 0 ||
      result.removedBlobFiles > 0
    const pageSize = Number(this.s.db.pragma('page_size', { simple: true }))
    const pageCount = Number(this.s.db.pragma('page_count', { simple: true }))
    const freeCount = Number(this.s.db.pragma('freelist_count', { simple: true }))
    const autoVacuum = Number(this.s.db.pragma('auto_vacuum', { simple: true }))
    const idle = !this.s.store.get().tasks.some(taskIsWorking)
    const significantFreelist =
      freeCount * pageSize >= 16 * 1024 * 1024 ||
      (pageCount > 0 && freeCount / pageCount >= 0.2 && freeCount >= 256)
    if (autoVacuum !== 2 && result.done && idle && significantFreelist) {
      return compactRuntimeDatabase(this.s.db, {
        telemetryDb,
        maxTurns: 0,
        maxTurnMetadataRows: 0,
        maxTaskFileRows: 0,
        maxArtifactRows: 0,
        maxActivityRows: 0,
        maxAttachmentRows: 0,
        maxBlobMigrationRows: 0,
        maxReplicationRows: 0,
        pruneBlobs: false,
        pruneBlobFiles: false,
        vacuum: true,
        upgradeAutoVacuum: true,
        vacuumFreeSpaceMultiplier: 1.5,
        vacuumMinExtraFreeBytes: 256 * 1024 * 1024,
      })
    }
    if (
      autoVacuum === 2 &&
      freeCount > 0 &&
      (didWork || freeCount * pageSize >= 16 * 1024 * 1024)
    ) {
      try {
        this.s.db.pragma('incremental_vacuum(2048)')
        try {
          this.s.db.pragma('wal_checkpoint(TRUNCATE)')
        } catch {
          this.s.db.pragma('wal_checkpoint(PASSIVE)')
        }
      } catch {
        // Best-effort incremental reclamation.
      }
    }
    return result
  }
  /** Keep the host awake (macOS caffeinate, Linux systemd-inhibit, Windows SetThreadExecutionState)
   * while at least one task is running or an active PR/CI pipeline watch is waiting on checks.
   * Releases immediately when idle. */
  private updateKeepAwake() {
    const wanted =
      this.s.preferences.get().preventSleepWhileRunning &&
      (this.s.store.get().tasks.some((task) => task.status === 'running') ||
        this.s.pullRequestWatch?.hasActiveWatches() ||
        this.s.pipelineWatch?.hasActiveWatches())
    if (wanted && !this.caffeinate) {
      let child: ReturnType<typeof spawn> | undefined
      if (process.platform === 'darwin') {
        child = spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' })
      } else if (process.platform === 'linux') {
        child = spawn(
          'systemd-inhibit',
          ['--what=idle', '--who=Dovo Studio', '--why=Coding agent running', 'cat'],
          { stdio: ['pipe', 'ignore', 'ignore'] },
        )
      } else if (process.platform === 'win32') {
        const script =
          'Add-Type -Namespace Dovo -Name Power -MemberDefinition "[DllImport(\'kernel32.dll\')] public static extern uint SetThreadExecutionState(uint esFlags);"; ' +
          '[Dovo.Power]::SetThreadExecutionState(2147483649) | Out-Null; while ($true) { Start-Sleep -Seconds 30 }'
        child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
          stdio: 'ignore',
          windowsHide: true,
        })
      }
      if (child) {
        child.on('error', () => {
          if (this.caffeinate === child) this.caffeinate = undefined
        })
        child.on('exit', () => {
          if (this.caffeinate === child) this.caffeinate = undefined
        })
        this.caffeinate = child
      }
    } else if (!wanted && this.caffeinate) {
      this.caffeinate.kill()
      this.caffeinate = undefined
    }
  }
  async dispose() {
    await Promise.all([this.archiver?.stop(), this.waker?.stop()])
    // Poll cancellation cannot abort filesystem/SQLite promises. Drain them before DB close.
    const results = await Promise.allSettled([...this.pending])
    for (const result of results)
      if (result.status === 'rejected')
        console.error('Housekeeping failed during shutdown', result.reason)
    await this.s.backups.settle()
    this.caffeinate?.kill()
    this.caffeinate = undefined
  }
}
