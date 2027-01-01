import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import {
  SCRATCH_PROJECT_ID,
  botIntelligenceToolInputSchema,
  classifyBotWorkerOutcome,
  computeBotCalibrationScorecard,
  decode,
  distillDismissReasonRule,
  evaluateBotSignalDelta,
  evaluateTrustPromotion,
  formatBotWorldStateHeader,
  inferBotTargetRepositoryId,
  pruneExpiredBotWorldState,
  shouldBubbleBotThreadToInbox,
  type BotAutonomyLevel,
  type BotAutonomyPolicy,
  type BotCalibrationEvent,
  type BotCalibrationScorecard,
  type BotDismissReason,
  type BotSignalDeltaResult,
  type BotSignalSnapshot,
  type BotTierConfig,
  type BotTrustPromotionCandidate,
  type BotTypedHandoff,
  type BotWorldStateEntry,
  type Task,
} from '@dovo/protocol'
import type { Services } from './services.js'
import { HttpError } from './errors.js'

function unwrapCommand(raw: unknown): unknown {
  if (raw && typeof raw === 'object' && 'command' in raw) {
    const inner = (raw as { command: unknown }).command
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) return inner
  }
  return raw
}

const MAX_TYPED_HANDOFF_HOPS = 3

/**
 * Durable SQLite-backed store powering Smart Bots & Smart Bot-Started Threads:
 * 1. Zero-token Pre-Wake Signal Delta Gate
 * 2. Two-tier Scout / Closer model routing
 * 3. Tiered Autonomy Ladder + Earned Trust Promotion
 * 4. Dismiss-reason feedback loop & Bot Calibration Scorecard
 * 5. Working World-State Memory Ledger (with TTL & auto-hygiene)
 * 6. Typed Bot-to-Bot Work Handoffs & Shared Room Blackboard
 * 7. 24h Dry-Run Simulator
 * 8. Smart Bot-started threads (dedup by subjectKey, repo routing, reversible Adopt, quiet rollup)
 */
export class BotIntelligenceStore {
  constructor(private readonly db: Database.Database) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS bot_signal_gates (
        bot_id TEXT PRIMARY KEY,
        snapshot_json TEXT NOT NULL,
        quiet_skips INTEGER NOT NULL DEFAULT 0,
        wakes_allowed INTEGER NOT NULL DEFAULT 0,
        last_checked_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS bot_tier_configs (
        bot_id TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS bot_autonomy_policies (
        bot_id TEXT NOT NULL,
        action_kind TEXT NOT NULL,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (bot_id, action_kind)
      );
      CREATE TABLE IF NOT EXISTS bot_calibration_events (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS bot_world_state (
        bot_id TEXT NOT NULL,
        key TEXT NOT NULL,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (bot_id, key)
      );
      CREATE TABLE IF NOT EXISTS bot_typed_handoffs (
        id TEXT PRIMARY KEY,
        from_bot_id TEXT NOT NULL,
        to_bot_id TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS bot_room_blackboards (
        room_id TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS bot_subject_threads (
        bot_id TEXT NOT NULL,
        subject_key TEXT NOT NULL,
        task_id TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (bot_id, subject_key)
      );
      CREATE TABLE IF NOT EXISTS bot_adopted_threads (
        task_id TEXT PRIMARY KEY,
        previous_bot_job_json TEXT NOT NULL,
        adopted_at TEXT NOT NULL
      );
    `)
  }

  // -------------------------------------------------------------------------
  // 1. Zero-Token Pre-Wake Signal Gate
  // -------------------------------------------------------------------------

  /** Evaluate signal changes without mutating the acknowledged snapshot.
   * Call `ackSignalGate` only after the corresponding slot/dispatch commits so failed
   * sends or duplicate slots never silently swallow actionable changes. */
  peekSignalGate(
    scopeKey: string,
    current: BotSignalSnapshot,
  ): BotSignalDeltaResult & { quietSkips: number; wakesAllowed: number } {
    const row = this.db
      .prepare(
        'SELECT snapshot_json, quiet_skips, wakes_allowed FROM bot_signal_gates WHERE bot_id = ?',
      )
      .get(scopeKey) as
      | { snapshot_json: string; quiet_skips: number; wakes_allowed: number }
      | undefined
    const previous = row
      ? ((JSON.parse(row.snapshot_json) as BotSignalSnapshot | null) ?? undefined)
      : undefined
    const delta = evaluateBotSignalDelta(previous, current)
    return {
      ...delta,
      quietSkips: row?.quiet_skips ?? 0,
      wakesAllowed: row?.wakes_allowed ?? 0,
    }
  }

  /** Durably acknowledge a signal gate evaluation and update counters.
   * Also mirrors aggregate counters onto `aggregateBotId` when `scopeKey` is per-wakeup.
   * Look Around keeps its own snapshot in that row, so a wake-up never sets it. */
  ackSignalGate(
    scopeKey: string,
    current: BotSignalSnapshot,
    changed: boolean,
    aggregateBotId?: string,
  ): { quietSkips: number; wakesAllowed: number } {
    const now = new Date().toISOString()
    const upsertRow = (key: string, snapshot: BotSignalSnapshot | null) => {
      const row = this.db
        .prepare('SELECT quiet_skips, wakes_allowed FROM bot_signal_gates WHERE bot_id = ?')
        .get(key) as { quiet_skips: number; wakes_allowed: number } | undefined
      const quietSkips = (row?.quiet_skips ?? 0) + (changed ? 0 : 1)
      const wakesAllowed = (row?.wakes_allowed ?? 0) + (changed ? 1 : 0)
      this.db
        .prepare(
          `INSERT INTO bot_signal_gates (bot_id, snapshot_json, quiet_skips, wakes_allowed, last_checked_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(bot_id) DO UPDATE SET
             snapshot_json = excluded.snapshot_json,
             quiet_skips = excluded.quiet_skips,
             wakes_allowed = excluded.wakes_allowed,
             last_checked_at = excluded.last_checked_at`,
        )
        .run(key, JSON.stringify(snapshot), quietSkips, wakesAllowed, now)
      return { quietSkips, wakesAllowed }
    }
    const result = upsertRow(scopeKey, current)
    if (aggregateBotId && aggregateBotId !== scopeKey) {
      const aggRow = this.db
        .prepare(
          'SELECT snapshot_json, quiet_skips, wakes_allowed FROM bot_signal_gates WHERE bot_id = ?',
        )
        .get(aggregateBotId) as
        | { snapshot_json: string; quiet_skips: number; wakes_allowed: number }
        | undefined
      const preservedSnapshot = aggRow
        ? (JSON.parse(aggRow.snapshot_json) as BotSignalSnapshot | null)
        : null
      upsertRow(aggregateBotId, preservedSnapshot)
    }
    return result
  }

  checkSignalGate(
    botId: string,
    current: BotSignalSnapshot,
  ): BotSignalDeltaResult & { quietSkips: number; wakesAllowed: number } {
    const delta = this.peekSignalGate(botId, current)
    const counts = this.ackSignalGate(botId, current, delta.changed)
    return { ...delta, ...counts }
  }

  getSignalGateStats(botId: string): {
    quietSkips: number
    wakesAllowed: number
    lastCheckedAt?: string
  } {
    const row = this.db
      .prepare(
        'SELECT quiet_skips, wakes_allowed, last_checked_at FROM bot_signal_gates WHERE bot_id = ?',
      )
      .get(botId) as
      | { quiet_skips: number; wakes_allowed: number; last_checked_at: string }
      | undefined
    return {
      quietSkips: row?.quiet_skips ?? 0,
      wakesAllowed: row?.wakes_allowed ?? 0,
      ...(row?.last_checked_at ? { lastCheckedAt: row.last_checked_at } : {}),
    }
  }

  // -------------------------------------------------------------------------
  // 2. Two-Tier Scout / Closer Routing
  // -------------------------------------------------------------------------

  getTierConfig(botId: string): BotTierConfig {
    const row = this.db
      .prepare('SELECT payload FROM bot_tier_configs WHERE bot_id = ?')
      .get(botId) as { payload: string } | undefined
    if (row) return JSON.parse(row.payload) as BotTierConfig
    return {
      botId,
      escalateOnFileChanges: true,
      escalateOnFailures: true,
    }
  }

  setTierConfig(botId: string, patch: Partial<Omit<BotTierConfig, 'botId'>>): BotTierConfig {
    const next: BotTierConfig = { ...this.getTierConfig(botId), ...patch, botId }
    this.db
      .prepare(
        `INSERT INTO bot_tier_configs (bot_id, payload, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(bot_id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
      )
      .run(botId, JSON.stringify(next), new Date().toISOString())
    return next
  }

  escalateBotThreadToCloser(s: Services, taskId: string, reason?: string) {
    const task = s.store.task(taskId)
    const botId = task.botJob?.botId ?? task.id
    const tier = this.getTierConfig(botId)
    const targetAgentId =
      tier.closerAgentId ??
      s.store
        .agentsFor(task.repositoryId)
        .find((agent) =>
          task.agentId ? agent.id !== task.agentId : agent.provider !== task.harness?.provider,
        )?.id
    if (!targetAgentId) {
      throw new HttpError(400, 'Configure a Closer agent/model on this Bot before escalating.')
    }
    return s.leapfrog.switchThreadHarness(s, {
      taskId,
      targetAgentId,
      reason: reason?.trim() || 'Escalated from Bot Scout tier to Closer model',
    })
  }

  // -------------------------------------------------------------------------
  // 3. Tiered Autonomy Ladder + Earned Trust Promotion
  // -------------------------------------------------------------------------

  listAutonomyPolicies(botId: string): {
    policies: BotAutonomyPolicy[]
    promotionCandidates: BotTrustPromotionCandidate[]
  } {
    const rows = this.db
      .prepare(
        'SELECT payload FROM bot_autonomy_policies WHERE bot_id = ? ORDER BY action_kind ASC',
      )
      .all(botId) as Array<{ payload: string }>
    const policies = rows.map((r) => JSON.parse(r.payload) as BotAutonomyPolicy)
    const promotionCandidates = policies
      .map((p) => evaluateTrustPromotion(p))
      .filter((item): item is BotTrustPromotionCandidate => Boolean(item))
    return { policies, promotionCandidates }
  }

  setAutonomyPolicy(botId: string, actionKind: string, level: BotAutonomyLevel): BotAutonomyPolicy {
    const existing = this.db
      .prepare('SELECT payload FROM bot_autonomy_policies WHERE bot_id = ? AND action_kind = ?')
      .get(botId, actionKind) as { payload: string } | undefined
    const prev = existing ? (JSON.parse(existing.payload) as BotAutonomyPolicy) : undefined
    const now = new Date().toISOString()
    const next: BotAutonomyPolicy = {
      botId,
      actionKind,
      level,
      consecutiveApprovals: prev?.level === level ? prev.consecutiveApprovals : 0,
      totalApprovals: prev?.totalApprovals ?? 0,
      totalRejections: prev?.totalRejections ?? 0,
      updatedAt: now,
    }
    this.db
      .prepare(
        `INSERT INTO bot_autonomy_policies (bot_id, action_kind, payload, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(bot_id, action_kind) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
      )
      .run(botId, actionKind, JSON.stringify(next), now)
    return next
  }

  recordAutonomyOutcome(
    botId: string,
    actionKind: string,
    approved: boolean,
  ): { policy: BotAutonomyPolicy; promotionCandidate: BotTrustPromotionCandidate | null } {
    const existing = this.db
      .prepare('SELECT payload FROM bot_autonomy_policies WHERE bot_id = ? AND action_kind = ?')
      .get(botId, actionKind) as { payload: string } | undefined
    const prev: BotAutonomyPolicy = existing
      ? (JSON.parse(existing.payload) as BotAutonomyPolicy)
      : {
          botId,
          actionKind,
          level: 'suggest',
          consecutiveApprovals: 0,
          totalApprovals: 0,
          totalRejections: 0,
          updatedAt: new Date().toISOString(),
        }
    const next: BotAutonomyPolicy = {
      ...prev,
      consecutiveApprovals: approved ? prev.consecutiveApprovals + 1 : 0,
      totalApprovals: prev.totalApprovals + (approved ? 1 : 0),
      totalRejections: prev.totalRejections + (approved ? 0 : 1),
      updatedAt: new Date().toISOString(),
    }
    this.db
      .prepare(
        `INSERT INTO bot_autonomy_policies (bot_id, action_kind, payload, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(bot_id, action_kind) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
      )
      .run(botId, actionKind, JSON.stringify(next), next.updatedAt)
    return { policy: next, promotionCandidate: evaluateTrustPromotion(next) }
  }

  // -------------------------------------------------------------------------
  // 4. Dismiss Feedback Loop & Calibration Scorecard
  // -------------------------------------------------------------------------

  recordFeedback(
    botId: string,
    input: {
      outcome: 'accepted' | 'dismissed'
      reason?: BotDismissReason
      context?: string
      costUsd?: number
    },
  ): { scorecard: BotCalibrationScorecard; learnedRule?: string } {
    const now = new Date().toISOString()
    const event: BotCalibrationEvent = {
      outcome: input.outcome,
      ...(input.reason ? { reason: input.reason } : {}),
      ...(input.costUsd !== undefined ? { costUsd: input.costUsd } : {}),
      createdAt: now,
    }
    this.db
      .prepare(
        'INSERT INTO bot_calibration_events (id, bot_id, payload, created_at) VALUES (?, ?, ?, ?)',
      )
      .run(randomUUID(), botId, JSON.stringify(event), now)

    let learnedRule: string | undefined
    if (input.outcome === 'dismissed' && input.reason) {
      learnedRule = distillDismissReasonRule(input.reason, input.context)
      this.upsertWorldState(botId, {
        key: `feedback:${input.reason}`,
        value: learnedRule,
        category: 'policy',
      })
    }

    return {
      scorecard: this.getScorecard(botId),
      ...(learnedRule ? { learnedRule } : {}),
    }
  }

  getScorecard(botId: string): BotCalibrationScorecard {
    const rows = this.db
      .prepare(
        'SELECT payload FROM bot_calibration_events WHERE bot_id = ? ORDER BY created_at DESC LIMIT 200',
      )
      .all(botId) as Array<{ payload: string }>
    const events = rows.map((r) => JSON.parse(r.payload) as BotCalibrationEvent)
    return computeBotCalibrationScorecard(botId, events)
  }

  // -------------------------------------------------------------------------
  // 5. Working World-State Memory Ledger
  // -------------------------------------------------------------------------

  listWorldState(botId: string): BotWorldStateEntry[] {
    const rows = this.db
      .prepare('SELECT payload FROM bot_world_state WHERE bot_id = ? ORDER BY updated_at DESC')
      .all(botId) as Array<{ payload: string }>
    const parsed = rows.map((r) => JSON.parse(r.payload) as BotWorldStateEntry)
    return pruneExpiredBotWorldState(parsed).active
  }

  upsertWorldState(
    botId: string,
    input: {
      key: string
      value: string
      category?: BotWorldStateEntry['category']
      expiresAt?: string
    },
  ): BotWorldStateEntry {
    const now = new Date().toISOString()
    const entry: BotWorldStateEntry = {
      key: input.key.trim(),
      value: input.value.trim(),
      category: input.category ?? 'world-state',
      ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
      updatedAt: now,
    }
    this.db
      .prepare(
        `INSERT INTO bot_world_state (bot_id, key, payload, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(bot_id, key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
      )
      .run(botId, entry.key, JSON.stringify(entry), now)
    return entry
  }

  deleteWorldState(botId: string, key: string): boolean {
    const res = this.db
      .prepare('DELETE FROM bot_world_state WHERE bot_id = ? AND key = ?')
      .run(botId, key)
    return res.changes > 0
  }

  sweepExpiredWorldState(botId: string): { removedKeys: string[]; remainingCount: number } {
    const rows = this.db
      .prepare('SELECT payload FROM bot_world_state WHERE bot_id = ?')
      .all(botId) as Array<{ payload: string }>
    const parsed = rows.map((r) => JSON.parse(r.payload) as BotWorldStateEntry)
    const { active, expiredKeys } = pruneExpiredBotWorldState(parsed)
    for (const key of expiredKeys) {
      this.deleteWorldState(botId, key)
    }
    return { removedKeys: expiredKeys, remainingCount: active.length }
  }

  worldStateHeader(botId: string): string {
    return formatBotWorldStateHeader(this.listWorldState(botId))
  }

  // -------------------------------------------------------------------------
  // 6. Typed Bot-to-Bot Work Handoffs & Room Blackboard
  // -------------------------------------------------------------------------

  createTypedHandoff(input: {
    fromBotId: string
    toBotId: string
    subjectKey?: string
    worktreeTaskId?: string
    failingVerifyCommand?: string
    blastRadius?: BotTypedHandoff['blastRadius']
    summary: string
    hopCount?: number
  }): BotTypedHandoff {
    if (input.fromBotId === input.toBotId) {
      throw new HttpError(400, 'A Bot cannot hand off work to itself.')
    }
    const hopCount = (input.hopCount ?? 0) + 1
    if (hopCount > MAX_TYPED_HANDOFF_HOPS) {
      throw new HttpError(
        409,
        `Bot handoff hop limit (${MAX_TYPED_HANDOFF_HOPS}) exceeded. Escalate to human review.`,
      )
    }
    const handoff: BotTypedHandoff = {
      id: randomUUID(),
      fromBotId: input.fromBotId,
      toBotId: input.toBotId,
      ...(input.subjectKey ? { subjectKey: input.subjectKey } : {}),
      ...(input.worktreeTaskId ? { worktreeTaskId: input.worktreeTaskId } : {}),
      ...(input.failingVerifyCommand ? { failingVerifyCommand: input.failingVerifyCommand } : {}),
      blastRadius: input.blastRadius ?? 'low',
      summary: input.summary.trim().slice(0, 2000),
      hopCount,
      status: 'queued',
      createdAt: new Date().toISOString(),
    }
    this.db
      .prepare(
        `INSERT INTO bot_typed_handoffs (id, from_bot_id, to_bot_id, payload, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        handoff.id,
        handoff.fromBotId,
        handoff.toBotId,
        JSON.stringify(handoff),
        handoff.createdAt,
      )
    return handoff
  }

  listHandoffs(botId: string): BotTypedHandoff[] {
    const rows = this.db
      .prepare(
        `SELECT payload FROM bot_typed_handoffs
         WHERE from_bot_id = ? OR to_bot_id = ?
         ORDER BY created_at DESC, rowid DESC LIMIT 30`,
      )
      .all(botId, botId) as Array<{ payload: string }>
    return rows.map((r) => JSON.parse(r.payload) as BotTypedHandoff)
  }

  getRoomBlackboard(roomId: string): Record<string, string> {
    const row = this.db
      .prepare('SELECT payload FROM bot_room_blackboards WHERE room_id = ?')
      .get(roomId) as { payload: string } | undefined
    return row ? (JSON.parse(row.payload) as Record<string, string>) : {}
  }

  setRoomBlackboard(roomId: string, key: string, value: string | null): Record<string, string> {
    const cleanKey = key.trim()
    if (!cleanKey) throw new HttpError(400, 'Provide a non-empty blackboard key.')
    const current = this.getRoomBlackboard(roomId)
    if (value === null) delete current[cleanKey]
    else current[cleanKey] = value.slice(0, 2000)
    this.db
      .prepare(
        `INSERT INTO bot_room_blackboards (room_id, payload, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(room_id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
      )
      .run(roomId, JSON.stringify(current), new Date().toISOString())
    return current
  }

  // -------------------------------------------------------------------------
  // 7. 24h Dry-Run Simulator
  // -------------------------------------------------------------------------

  simulateBotLast24h(s: Services, botId: string) {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000
    const workspace = s.store.get()
    const recentTasks = workspace.tasks.filter(
      (t) => Date.parse(t.updatedAt ?? '') >= cutoff && !t.archived,
    )
    const actionableSignals = recentTasks.filter(
      (t) => t.status === 'failed' || (t.status === 'review' && t.files.length > 0),
    )
    const totalPollSlots = 24
    const wouldWake = Math.min(totalPollSlots, Math.max(actionableSignals.length, 0))
    const quietPollsSkipped = Math.max(0, totalPollSlots - wouldWake)
    const tier = this.getTierConfig(botId)
    const estCostPerWake = tier.scoutAgentId ? 0.015 : 0.08
    const estimatedCostUsd = Math.round(wouldWake * estCostPerWake * 1000) / 1000
    const scorecard = this.getScorecard(botId)

    return {
      botId,
      windowHours: 24,
      wouldWake,
      quietPollsSkipped,
      estimatedSuggestions: Math.min(wouldWake, 6),
      estimatedCostUsd,
      usingScoutTier: Boolean(tier.scoutAgentId),
      currentDismissRate: scorecard.dismissRate,
      sampleSignals: actionableSignals.slice(0, 5).map((t) => ({
        taskId: t.id,
        title: t.title,
        status: t.status,
        changedFiles: t.files.length,
      })),
    }
  }

  // -------------------------------------------------------------------------
  // 8. Smart Bot-Started Threads (Dedup, Repo Routing, Adopt, Quiet Rollup)
  // -------------------------------------------------------------------------

  startOrReuseBotThread(
    s: Services,
    input: {
      botId: string
      subjectKey?: string
      title: string
      prompt: string
      repositoryId?: string
    },
  ): { taskId: string; reused: boolean; repositoryId: string } {
    const workspace = s.store.get()
    const bot = workspace.tasks.find((t) => t.id === input.botId)
    if (!bot) throw new HttpError(404, `Bot "${input.botId}" not found.`)

    // 1. Reuse open thread for same (botId, subjectKey)
    if (input.subjectKey) {
      const mapping = this.db
        .prepare('SELECT task_id FROM bot_subject_threads WHERE bot_id = ? AND subject_key = ?')
        .get(input.botId, input.subjectKey) as { task_id: string } | undefined
      if (mapping) {
        const existing = workspace.tasks.find(
          (t) =>
            t.id === mapping.task_id && !t.archived && !t.archivedAt && t.status !== 'cancelled',
        )
        if (existing) {
          const now = new Date().toISOString()
          s.store.updateTaskHistory(existing.id, (current) => ({
            ...current,
            updatedAt: now,
            messages: [
              ...current.messages,
              { id: randomUUID(), role: 'user' as const, text: input.prompt, createdAt: now },
            ],
          }))
          return { taskId: existing.id, reused: true, repositoryId: existing.repositoryId }
        }
      }
    }

    // 2. Smart repo routing (avoid dumping repo-specific work into SCRATCH_PROJECT_ID)
    const repositoryId =
      input.repositoryId ||
      inferBotTargetRepositoryId(
        `${input.title} ${input.subjectKey ?? ''} ${input.prompt}`,
        workspace.repositories,
        bot.repositoryId || SCRATCH_PROJECT_ID,
      )
    const tier = this.getTierConfig(input.botId)
    const now = new Date().toISOString()
    const taskId = randomUUID()
    const newTask: Task = {
      id: taskId,
      title: input.title.slice(0, 120),
      repositoryId,
      agentId: tier.scoutAgentId ?? bot.agentId,
      execution: repositoryId === SCRATCH_PROJECT_ID ? 'main' : 'worktree',
      status: 'draft',
      draft: '',
      example: false,
      messages: [{ id: randomUUID(), role: 'user', text: input.prompt, createdAt: now }],
      files: [],
      createdAt: now,
      updatedAt: now,
      botJob: { botId: input.botId, runId: input.subjectKey ?? taskId },
    }
    s.store.update((w) => ({ ...w, tasks: [newTask, ...w.tasks] }))
    if (input.subjectKey) {
      this.db
        .prepare(
          `INSERT INTO bot_subject_threads (bot_id, subject_key, task_id, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(bot_id, subject_key) DO UPDATE SET task_id = excluded.task_id, updated_at = excluded.updated_at`,
        )
        .run(input.botId, input.subjectKey, taskId, now)
    }
    return { taskId, reused: false, repositoryId }
  }

  /** Promote a Bot-started `botJob` thread into a first-class project coding thread (reversible). */
  adoptBotThread(
    s: Services,
    taskId: string,
    options?: { repositoryId?: string; parentTaskId?: string },
  ) {
    const task = s.store.task(taskId)
    if (!task.botJob) {
      return { ok: true as const, alreadyAdopted: true, taskId }
    }
    const now = new Date().toISOString()
    this.db
      .prepare(
        `INSERT OR REPLACE INTO bot_adopted_threads (task_id, previous_bot_job_json, adopted_at)
         VALUES (?, ?, ?)`,
      )
      .run(
        taskId,
        JSON.stringify({
          botJob: task.botJob,
          repositoryId: task.repositoryId,
          groupedParent: task.groupedParent,
        }),
        now,
      )

    s.store.updateTask(taskId, (current) => ({
      ...current,
      botJob: undefined,
      ...(options?.repositoryId ? { repositoryId: options.repositoryId } : {}),
      ...(options?.parentTaskId
        ? { groupedParent: { threadId: options.parentTaskId, label: 'Adopted from Bot' } }
        : {}),
      updatedAt: now,
    }))
    return { ok: true as const, adopted: true, taskId, reversible: true as const }
  }

  revertAdoptBotThread(s: Services, taskId: string) {
    const row = this.db
      .prepare('SELECT previous_bot_job_json FROM bot_adopted_threads WHERE task_id = ?')
      .get(taskId) as { previous_bot_job_json: string } | undefined
    if (!row) throw new HttpError(404, 'No adoption record found for this thread.')
    const parsed = JSON.parse(row.previous_bot_job_json) as
      | { botId: string; runId: string }
      | {
          botJob: { botId: string; runId: string }
          repositoryId?: string
          groupedParent?: { threadId: string; label?: string }
        }
    const hasEnvelope = 'botJob' in parsed
    const botJob = hasEnvelope ? parsed.botJob : parsed
    // A failed workspace write must keep the record, or the adoption can never be reverted.
    s.store.transaction(() => {
      s.store.updateTask(taskId, (current) => ({
        ...current,
        botJob,
        ...(hasEnvelope
          ? {
              repositoryId: parsed.repositoryId,
              groupedParent: parsed.groupedParent,
            }
          : {}),
        updatedAt: new Date().toISOString(),
      }))
      this.db.prepare('DELETE FROM bot_adopted_threads WHERE task_id = ?').run(taskId)
    })
    return { ok: true as const, reverted: true, taskId }
  }

  rollupQuietBotRuns(s: Services, botId: string, archiveQuiet = false) {
    const workers = s.store
      .get()
      .tasks.filter((t) => t.botJob?.botId === botId && !t.archived && !t.archivedAt)
    const actionableIds: string[] = []
    const quietIds: string[] = []
    const bubbleUpIds: string[] = []

    for (const worker of workers) {
      if (shouldBubbleBotThreadToInbox(worker)) bubbleUpIds.push(worker.id)
      const kind = classifyBotWorkerOutcome(worker)
      if (kind === 'actionable') actionableIds.push(worker.id)
      else if (worker.status === 'done' || worker.status === 'cancelled') quietIds.push(worker.id)
    }

    const archivedIds: string[] = []
    if (archiveQuiet && quietIds.length > 0) {
      const now = new Date().toISOString()
      for (const id of quietIds) {
        s.store.updateTask(id, (current) => ({ ...current, archived: true, archivedAt: now }))
        archivedIds.push(id)
      }
    }

    return {
      botId,
      totalWorkers: workers.length,
      actionableCount: actionableIds.length,
      quietCount: quietIds.length,
      bubbleUpIds,
      archivedCount: archivedIds.length,
    }
  }

  // -------------------------------------------------------------------------
  // Unified MCP entrypoint (`bot_intelligence`)
  // -------------------------------------------------------------------------

  runMcpTool(s: Services, callerTaskId: string, raw: unknown, readOnly = false) {
    const command = decode(botIntelligenceToolInputSchema, unwrapCommand(raw))
    const caller = s.store.taskSummary(callerTaskId)
    const ownBotId = caller.botJob?.botId ?? callerTaskId
    const botId = command.botId ?? ownBotId
    const assertOwnBot = () => {
      if (command.botId && command.botId !== ownBotId) {
        throw new HttpError(403, "[OUTSIDE_SCOPE] Cannot mutate another Bot's state.")
      }
    }
    const assertRoomMember = (roomId: string) => {
      const room = s.botRooms?.get?.(roomId)
      if (!room || room.archivedAt) {
        throw new HttpError(404, `Bot Room "${roomId}" not found.`)
      }
      const isMember = room.members.some(
        (member) => member.botId === callerTaskId || member.botId === ownBotId,
      )
      if (!isMember) {
        throw new HttpError(403, '[OUTSIDE_SCOPE] This thread is not a member of that Bot Room.')
      }
    }

    switch (command.action) {
      case 'signal_gate':
        return this.getSignalGateStats(botId)
      case 'scorecard':
        return this.getScorecard(botId)
      case 'record_feedback':
        if (readOnly) throw new HttpError(403, 'Recording feedback requires write access.')
        assertOwnBot()
        if (!command.outcome) throw new HttpError(400, 'Provide outcome.')
        return this.recordFeedback(ownBotId, {
          outcome: command.outcome,
          reason: command.reason,
          context: command.summary,
        })
      case 'autonomy_list':
        return this.listAutonomyPolicies(botId)
      case 'autonomy_set':
        if (readOnly) throw new HttpError(403, 'Updating autonomy requires write access.')
        assertOwnBot()
        if (!command.actionKind || !command.level) {
          throw new HttpError(400, 'Provide actionKind and level.')
        }
        return this.setAutonomyPolicy(ownBotId, command.actionKind, command.level)
      case 'world_state_list':
        return { entries: this.listWorldState(botId), header: this.worldStateHeader(botId) }
      case 'world_state_set': {
        if (readOnly) throw new HttpError(403, 'Writing world state requires write access.')
        assertOwnBot()
        const cleanKey = command.key?.trim() ?? ''
        const entryValue = (command.value ?? command.summary ?? '').trim()
        if (!cleanKey || !entryValue) {
          throw new HttpError(400, 'Provide key and value (or summary).')
        }
        if (command.expiresAt && !Number.isFinite(Date.parse(command.expiresAt))) {
          throw new HttpError(400, `Invalid ISO timestamp for expiresAt: "${command.expiresAt}".`)
        }
        return this.upsertWorldState(ownBotId, {
          key: cleanKey,
          value: entryValue,
          category: command.category,
          expiresAt: command.expiresAt,
        })
      }
      case 'world_state_sweep':
        if (readOnly) throw new HttpError(403, 'Sweeping world state requires write access.')
        assertOwnBot()
        return this.sweepExpiredWorldState(ownBotId)
      case 'typed_handoff': {
        if (readOnly) throw new HttpError(403, 'Creating a typed handoff requires write access.')
        assertOwnBot()
        if (!command.toBotId || !command.summary?.trim()) {
          throw new HttpError(400, 'Provide toBotId and summary.')
        }
        const targetBot = s.store
          .get()
          .tasks.find((t) => t.id === command.toBotId && t.bot && !t.archived && !t.archivedAt)
        if (!targetBot) {
          throw new HttpError(404, `Target Bot "${command.toBotId}" not found.`)
        }
        if (targetBot.bot?.state === 'paused') {
          throw new HttpError(409, `Target Bot "${targetBot.title || targetBot.id}" is paused.`)
        }
        const worktreeTaskId = command.taskId ?? callerTaskId
        const priorHopCount = this.listHandoffs(ownBotId)
          .filter((item) => item.toBotId === ownBotId && item.worktreeTaskId === worktreeTaskId)
          .reduce((max, item) => Math.max(max, item.hopCount), 0)
        const handoff = this.createTypedHandoff({
          fromBotId: ownBotId,
          toBotId: targetBot.id,
          worktreeTaskId,
          failingVerifyCommand: command.failingVerifyCommand,
          blastRadius: command.blastRadius,
          summary: command.summary,
          hopCount: priorHopCount,
        })
        s.activity?.add?.(
          'task',
          targetBot.id,
          `Typed handoff from ${ownBotId}: ${handoff.summary.slice(0, 140)}`,
          { handoffId: handoff.id, fromBotId: ownBotId },
        )
        return handoff
      }
      case 'room_blackboard_get':
        if (!command.roomId) throw new HttpError(400, 'Provide roomId.')
        assertRoomMember(command.roomId)
        return { roomId: command.roomId, entries: this.getRoomBlackboard(command.roomId) }
      case 'room_blackboard_set': {
        if (readOnly) throw new HttpError(403, 'Updating room blackboard requires write access.')
        if (!command.roomId || !command.key?.trim()) {
          throw new HttpError(400, 'Provide roomId and key.')
        }
        assertRoomMember(command.roomId)
        const nextValue = command.value !== undefined ? command.value : (command.summary ?? null)
        return {
          roomId: command.roomId,
          entries: this.setRoomBlackboard(command.roomId, command.key.trim(), nextValue),
        }
      }
      case 'simulate_24h':
        return this.simulateBotLast24h(s, botId)
      case 'adopt_thread': {
        if (readOnly) throw new HttpError(403, 'Adopting a Bot thread requires write access.')
        assertOwnBot()
        const targetTaskId = command.taskId ?? callerTaskId
        if (targetTaskId !== callerTaskId) {
          const targetTask = s.store.taskSummary(targetTaskId)
          if (targetTask.botJob?.botId !== ownBotId) {
            throw new HttpError(403, '[OUTSIDE_SCOPE] A Bot can only adopt its own worker threads.')
          }
        }
        if (
          command.repositoryId &&
          !s.store.get().repositories.some((repo) => repo.id === command.repositoryId)
        ) {
          throw new HttpError(404, `Repository "${command.repositoryId}" not found.`)
        }
        if (command.parentTaskId) {
          s.store.taskSummary(command.parentTaskId)
        }
        return this.adoptBotThread(s, targetTaskId, {
          repositoryId: command.repositoryId,
          parentTaskId: command.parentTaskId,
        })
      }
      case 'rollup_quiet_runs':
        if (!readOnly) assertOwnBot()
        return this.rollupQuietBotRuns(s, readOnly ? botId : ownBotId, !readOnly)
    }
  }
}
