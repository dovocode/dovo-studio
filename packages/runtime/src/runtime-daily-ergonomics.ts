import { randomUUID } from 'node:crypto'
import {
  listQuarantinedKv,
  readQuarantinedJson,
  type QuarantinedKvRecord,
} from './storage/kv-quarantine.js'
import type Database from 'better-sqlite3'
import {
  computeCursorGlideWaypoints,
  detectReasoningBudgetExhaustion,
  extractOsc133CommandBlocks,
  extractSwarmMentions,
  filterUiResourcesForModel,
  parseMcpServerJson,
  searchTerminalScrollback,
  shouldHoldBotWakeup,
  trimDeadTimeSegments,
  type AcpQuotaPool,
  type BrowserClipFrame,
  type ParsedMcpServerJsonEntry,
  type ReasoningBudgetWarning,
  type TerminalCommandBlock,
  type ThreadCompletionWatch,
  type ThreadMediaItem,
  type ThreadMediaListResponse,
  type WorktreeCompareFile,
} from '@dovo/protocol'

export interface LiveSwarmDispatchResult {
  swarmId: string
  postId: string
  wokenMembers: Array<{
    name: string
    taskId?: string
    delivered: boolean
    reason?: string
  }>
}

export interface LiveSelectiveCompactionResult {
  compactionId: string
  taskId: string
  direction: 'up_to_here' | 'from_here'
  replacedCount: number
  summaryText: string
  stoppedRunningProcesses: string[]
  restorable: boolean
}

/**
 * Durable SQLite-backed store and execution coordinator for Daily Ergonomics features:
 * - Cross-thread `notifyOnCompletion` wake-ups
 * - Terminal OSC 133 command blocks & scrollback search
 * - ACP quota pools & rewind/delete/logout records
 * - Full-session media filmstrip indexing & smart browser clip planning
 * - Live Swarm @mention wakeups, reversible Selective Compaction & MCP server.json import
 */
export class DailyErgonomicsStore {
  private readonly terminalRawStreams = new Map<string, string>()
  private readonly terminalBlocks = new Map<string, TerminalCommandBlock[]>()
  private activeWatchTargets?: Set<string>

  private loadActiveWatchTargets(): Set<string> {
    if (!this.activeWatchTargets) {
      const rows = this.db
        .prepare<[], { target_task_id: string }>(
          `SELECT DISTINCT target_task_id FROM thread_completion_watches WHERE status = 'watching'`,
        )
        .all()
      this.activeWatchTargets = new Set(rows.map((r) => r.target_task_id))
    }
    return this.activeWatchTargets
  }

  hasActiveCompletionWatches(): boolean {
    return this.loadActiveWatchTargets().size > 0
  }

  hasActiveCompletionWatchFor(targetTaskId: string): boolean {
    return this.loadActiveWatchTargets().has(targetTaskId)
  }

  constructor(private readonly db: Database.Database) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS daily_ergonomics_kv (
        key TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS thread_completion_watches (
        id TEXT PRIMARY KEY,
        caller_task_id TEXT NOT NULL,
        target_task_id TEXT NOT NULL,
        target_runtime_id TEXT,
        status TEXT NOT NULL,
        summary TEXT,
        created_at TEXT NOT NULL,
        notified_at TEXT
      );
      CREATE TABLE IF NOT EXISTS selective_compaction_snapshots (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        direction TEXT NOT NULL,
        anchor_message_id TEXT NOT NULL,
        original_messages_json TEXT NOT NULL,
        summary_text TEXT NOT NULL,
        restored INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
    `)
  }

  private readKv<T>(key: string, fallback: T): T {
    const row = this.db
      .prepare('SELECT payload FROM daily_ergonomics_kv WHERE key = ?')
      .get(key) as { payload: string } | undefined
    if (!row) return fallback
    return readQuarantinedJson(this.db, 'daily_ergonomics_kv', key, row.payload, fallback)
  }

  listCorruptedKv(): QuarantinedKvRecord[] {
    return listQuarantinedKv(this.db, 'daily_ergonomics_kv')
  }

  private writeKv(key: string, value: unknown): void {
    this.db
      .prepare(
        `INSERT INTO daily_ergonomics_kv (key, payload, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
      )
      .run(key, JSON.stringify(value), new Date().toISOString())
  }

  // -------------------------------------------------------------------------
  // 5. Cross-Thread `notifyOnCompletion` Durable Watches
  // -------------------------------------------------------------------------
  registerCompletionWatch(input: {
    callerTaskId: string
    targetTaskId: string
    targetRuntimeId?: string
  }): ThreadCompletionWatch {
    if (input.callerTaskId === input.targetTaskId) {
      throw new Error('A thread cannot register a completion watch on itself.')
    }
    const existing = this.db
      .prepare(
        `SELECT * FROM thread_completion_watches
         WHERE caller_task_id = ? AND target_task_id = ? AND status = 'watching'`,
      )
      .get(input.callerTaskId, input.targetTaskId) as
      | {
          id: string
          caller_task_id: string
          target_task_id: string
          target_runtime_id: string | null
          status: 'watching' | 'notified' | 'cancelled'
          summary: string | null
          created_at: string
          notified_at: string | null
        }
      | undefined
    if (existing) {
      return {
        id: existing.id,
        callerTaskId: existing.caller_task_id,
        targetTaskId: existing.target_task_id,
        ...(existing.target_runtime_id ? { targetRuntimeId: existing.target_runtime_id } : {}),
        status: existing.status,
        createdAt: existing.created_at,
        ...(existing.notified_at ? { notifiedAt: existing.notified_at } : {}),
        ...(existing.summary ? { summary: existing.summary } : {}),
      }
    }
    const watch: ThreadCompletionWatch = {
      id: randomUUID(),
      callerTaskId: input.callerTaskId,
      targetTaskId: input.targetTaskId,
      ...(input.targetRuntimeId ? { targetRuntimeId: input.targetRuntimeId } : {}),
      status: 'watching',
      createdAt: new Date().toISOString(),
    }
    this.db
      .prepare(
        `INSERT INTO thread_completion_watches
         (id, caller_task_id, target_task_id, target_runtime_id, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        watch.id,
        watch.callerTaskId,
        watch.targetTaskId,
        watch.targetRuntimeId ?? null,
        watch.status,
        watch.createdAt,
      )
    this.activeWatchTargets?.add(watch.targetTaskId)
    return watch
  }

  listCompletionWatches(filter?: {
    callerTaskId?: string
    targetTaskId?: string
    onlyActive?: boolean
  }): ThreadCompletionWatch[] {
    const clauses: string[] = []
    const params: unknown[] = []
    if (filter?.callerTaskId) {
      clauses.push('caller_task_id = ?')
      params.push(filter.callerTaskId)
    }
    if (filter?.targetTaskId) {
      clauses.push('target_task_id = ?')
      params.push(filter.targetTaskId)
    }
    if (filter?.onlyActive) {
      clauses.push(`status = 'watching'`)
    }
    const where = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : ''
    const rows = this.db
      .prepare(`SELECT * FROM thread_completion_watches${where} ORDER BY created_at DESC LIMIT 200`)
      .all(...params) as Array<{
      id: string
      caller_task_id: string
      target_task_id: string
      target_runtime_id: string | null
      status: 'watching' | 'notified' | 'cancelled'
      summary: string | null
      created_at: string
      notified_at: string | null
    }>
    return rows.map((row) => ({
      id: row.id,
      callerTaskId: row.caller_task_id,
      targetTaskId: row.target_task_id,
      ...(row.target_runtime_id ? { targetRuntimeId: row.target_runtime_id } : {}),
      status: row.status,
      createdAt: row.created_at,
      ...(row.notified_at ? { notifiedAt: row.notified_at } : {}),
      ...(row.summary ? { summary: row.summary } : {}),
    }))
  }

  private readonly deliveringWatchIds = new Set<string>()
  private readonly watchBackoffUntil = new Map<string, number>()

  cancelCompletionWatch(watchId: string): boolean {
    this.deliveringWatchIds.delete(watchId)
    this.watchBackoffUntil.delete(watchId)
    const info = this.db
      .prepare(
        `UPDATE thread_completion_watches SET status = 'cancelled' WHERE id = ? AND status = 'watching'`,
      )
      .run(watchId)
    if (info.changes > 0) this.activeWatchTargets = undefined
    return info.changes > 0
  }

  /** Begin delivering active watches for `targetTaskId` without marking them notified in SQLite yet. */
  beginCompletionWatchDelivery(targetTaskId: string, nowMs = Date.now()): ThreadCompletionWatch[] {
    if (!this.hasActiveCompletionWatchFor(targetTaskId)) return []
    const active = this.listCompletionWatches({ targetTaskId, onlyActive: true })
    if (active.length === 0) {
      this.activeWatchTargets?.delete(targetTaskId)
      return []
    }
    const ready: ThreadCompletionWatch[] = []
    for (const watch of active) {
      if (this.deliveringWatchIds.has(watch.id)) continue
      const retryAfter = this.watchBackoffUntil.get(watch.id) ?? 0
      if (retryAfter > nowMs) continue
      this.deliveringWatchIds.add(watch.id)
      this.watchBackoffUntil.delete(watch.id)
      ready.push(watch)
    }
    return ready
  }

  /** Mark a watch notified in SQLite only after the completion notice was actually delivered. */
  completeCompletionWatchDelivery(watchId: string, summary: string): boolean {
    this.deliveringWatchIds.delete(watchId)
    this.watchBackoffUntil.delete(watchId)
    const now = new Date().toISOString()
    const info = this.db
      .prepare(
        `UPDATE thread_completion_watches
         SET status = 'notified', summary = ?, notified_at = ?
         WHERE id = ? AND status = 'watching'`,
      )
      .run(summary.slice(0, 1200), now, watchId)
    if (info.changes > 0) this.activeWatchTargets = undefined
    return info.changes > 0
  }

  /** Release an in-flight delivery lease while keeping the watch `watching` in SQLite for future retry/recovery. */
  releaseCompletionWatchDelivery(watchId: string, backoffMs = 0, nowMs = Date.now()): void {
    this.deliveringWatchIds.delete(watchId)
    if (backoffMs > 0) this.watchBackoffUntil.set(watchId, nowMs + backoffMs)
    else this.watchBackoffUntil.delete(watchId)
  }

  /** Clear retry backoff for watches waiting on a caller thread that is ready to receive again. */
  clearCallerWatchBackoff(callerTaskId: string): void {
    if (!this.watchBackoffUntil.size) return
    const watches = this.listCompletionWatches({ callerTaskId, onlyActive: true })
    for (const watch of watches) this.watchBackoffUntil.delete(watch.id)
  }

  /** Atomically claim any active completion watches for `targetTaskId` once its run finishes. */
  claimCompletionWatchesForTarget(targetTaskId: string, summary: string): ThreadCompletionWatch[] {
    if (!this.hasActiveCompletionWatchFor(targetTaskId)) return []
    const active = this.listCompletionWatches({ targetTaskId, onlyActive: true })
    if (active.length === 0) {
      this.activeWatchTargets?.delete(targetTaskId)
      return []
    }
    const now = new Date().toISOString()
    const stmt = this.db.prepare(
      `UPDATE thread_completion_watches
       SET status = 'notified', summary = ?, notified_at = ?
       WHERE id = ? AND status = 'watching'`,
    )
    const claimed: ThreadCompletionWatch[] = []
    for (const watch of active) {
      const res = stmt.run(summary.slice(0, 1200), now, watch.id)
      if (res.changes > 0) {
        claimed.push({
          ...watch,
          status: 'notified',
          summary: summary.slice(0, 1200),
          notifiedAt: now,
        })
      }
    }
    this.activeWatchTargets?.delete(targetTaskId)
    return claimed
  }

  /** Restore a completion watch back to `watching` when delivery failed transiently before admission. */
  requeueCompletionWatch(watchId: string, targetTaskId: string): boolean {
    const res = this.db
      .prepare(
        `UPDATE thread_completion_watches
         SET status = 'watching', notified_at = NULL
         WHERE id = ? AND status = 'notified'`,
      )
      .run(watchId)
    if (res.changes > 0) {
      this.activeWatchTargets?.add(targetTaskId)
      return true
    }
    return false
  }

  // -------------------------------------------------------------------------
  // 6. Reasoning-Budget Warning Helper
  // -------------------------------------------------------------------------
  evaluateReasoningBudget(input: {
    reasoningTokens?: number
    outputTokens?: number
    maxOutputTokens?: number
    replyText?: string
  }): ReasoningBudgetWarning | null {
    return detectReasoningBudgetExhaustion(input)
  }

  // -------------------------------------------------------------------------
  // 7. Terminal OSC 133 Command Blocks & Scrollback Search
  // -------------------------------------------------------------------------
  recordTerminalOutput(terminalId: string, chunk: string, enabled = true): TerminalCommandBlock[] {
    const prev = this.terminalRawStreams.get(terminalId) ?? ''
    // Keep bounded 256 KiB rolling window per terminal
    const combined = (prev + chunk).slice(-262_144)
    this.terminalRawStreams.set(terminalId, combined)
    if (!enabled) return this.terminalBlocks.get(terminalId) ?? []
    const blocks = extractOsc133CommandBlocks(combined, terminalId)
    this.terminalBlocks.set(terminalId, blocks.slice(-64))
    return this.terminalBlocks.get(terminalId) ?? []
  }

  listTerminalCommandBlocks(terminalId: string): TerminalCommandBlock[] {
    return this.terminalBlocks.get(terminalId) ?? []
  }

  clearTerminalOutput(terminalId: string): void {
    this.terminalRawStreams.delete(terminalId)
    this.terminalBlocks.delete(terminalId)
  }

  searchTerminalOutput(
    terminalId: string,
    query: string,
    fallbackText = '',
    caseSensitive = false,
    options?: { regex?: boolean; wholeWord?: boolean },
  ) {
    const source = this.terminalRawStreams.get(terminalId) ?? fallbackText
    return searchTerminalScrollback(source, query, {
      caseSensitive,
      regex: options?.regex,
      wholeWord: options?.wholeWord,
    })
  }

  // -------------------------------------------------------------------------
  // 8. ACP Quota Pools & Resource Filtering
  // -------------------------------------------------------------------------
  recordAcpQuotaPools(installationId: string, pools: readonly AcpQuotaPool[]): AcpQuotaPool[] {
    const list = [...pools]
    this.writeKv(`acp-quota:${installationId}`, list)
    return list
  }

  listAcpQuotaPools(installationId?: string): Record<string, AcpQuotaPool[]> {
    if (installationId) {
      return { [installationId]: this.readKv<AcpQuotaPool[]>(`acp-quota:${installationId}`, []) }
    }
    const rows = this.db
      .prepare(`SELECT key, payload FROM daily_ergonomics_kv WHERE key LIKE 'acp-quota:%'`)
      .all() as Array<{ key: string; payload: string }>
    const out: Record<string, AcpQuotaPool[]> = {}
    for (const row of rows) {
      try {
        out[row.key.slice('acp-quota:'.length)] = JSON.parse(row.payload) as AcpQuotaPool[]
      } catch {
        // skip malformed entry
      }
    }
    return out
  }

  filterModelMcpResources<T extends { uri: string }>(resources: readonly T[]): T[] {
    return filterUiResourcesForModel(resources)
  }

  // -------------------------------------------------------------------------
  // 9. Glided & Dead-Time-Trimmed Browser Smart Clips
  // -------------------------------------------------------------------------
  planBrowserSmartClip(input: {
    frames: readonly BrowserClipFrame[]
    enabled: boolean
    glideDurationMs?: number
    maxIdleMs?: number
    compressedIdleMs?: number
  }) {
    if (!input.enabled) {
      const first = input.frames[0]?.timestampMs ?? 0
      const last = input.frames.at(-1)?.timestampMs ?? first
      return {
        enabled: false,
        keptFrames: input.frames.map((frame) => ({
          ...frame,
          outputTimestampMs: Math.max(0, frame.timestampMs - first),
        })),
        glides: [],
        originalDurationMs: Math.max(0, last - first),
        trimmedDurationMs: Math.max(0, last - first),
        savedMs: 0,
      }
    }
    const trimmed = trimDeadTimeSegments(input.frames, {
      maxIdleMs: input.maxIdleMs ?? 1200,
      compressedIdleMs: input.compressedIdleMs ?? 400,
    })
    const glides: Array<{
      atOutputMs: number
      waypoints: ReturnType<typeof computeCursorGlideWaypoints>
    }> = []
    let lastPos = { x: 0, y: 0 }
    for (const frame of trimmed.keptFrames) {
      if (frame.click) {
        glides.push({
          atOutputMs: frame.outputTimestampMs,
          waypoints: computeCursorGlideWaypoints(
            lastPos,
            frame.click,
            input.glideDurationMs ?? 300,
            30,
          ),
        })
        lastPos = frame.click
      }
    }
    return { enabled: true, ...trimmed, glides }
  }

  // -------------------------------------------------------------------------
  // 11. Full-Session Paginated Thread Media Filmstrip
  // -------------------------------------------------------------------------
  indexThreadMedia(input: {
    taskId: string
    messages: ReadonlyArray<{
      id: string
      turnId?: string
      createdAt?: string
      attachments?: ReadonlyArray<{ id: string; name: string; mimeType?: string; kind?: string }>
    }>
    cursor?: string
    limit?: number
  }): ThreadMediaListResponse {
    const all: ThreadMediaItem[] = []
    for (const msg of input.messages) {
      for (const att of msg.attachments ?? []) {
        const mime = (att.mimeType ?? '').toLowerCase()
        const isImage =
          mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|avif|svg)$/i.test(att.name)
        const isVideo = mime.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(att.name)
        if (!isImage && !isVideo) continue
        all.push({
          id: `${msg.id}:${att.id}`,
          taskId: input.taskId,
          messageId: msg.id,
          ...(msg.turnId ? { turnId: msg.turnId } : {}),
          attachmentId: att.id,
          name: att.name,
          mimeType: mime || (isVideo ? 'video/webm' : 'image/png'),
          kind: isVideo ? (/clip|recording/i.test(att.name) ? 'clip' : 'video') : 'image',
          createdAt: msg.createdAt ?? new Date().toISOString(),
        })
      }
    }
    const offset = input.cursor ? Math.max(0, Number.parseInt(input.cursor, 10) || 0) : 0
    const limit = Math.max(1, Math.min(100, input.limit ?? 30))
    const slice = all.slice(offset, offset + limit)
    const nextOffset = offset + slice.length
    return {
      items: slice,
      total: all.length,
      ...(nextOffset < all.length ? { nextCursor: String(nextOffset) } : {}),
    }
  }

  // -------------------------------------------------------------------------
  // 12. Live Swarm @mention Dispatcher & Reversible Selective Compaction
  // -------------------------------------------------------------------------
  async dispatchLiveSwarmPost(input: {
    swarmId: string
    postId: string
    author: string
    body: string
    members: ReadonlyArray<{ name: string; taskId?: string; state: string }>
    sendToTask: (taskId: string, messageId: string, text: string) => Promise<void>
  }): Promise<LiveSwarmDispatchResult> {
    const roster = input.members.map((m) => m.name)
    const mentions = extractSwarmMentions(input.body, roster)
    const targets = input.members.filter(
      (m) =>
        m.name !== input.author && m.state !== 'killed' && mentions.includes(m.name.toLowerCase()),
    )
    const wokenMembers: LiveSwarmDispatchResult['wokenMembers'] = []
    for (const member of targets) {
      if (!member.taskId) {
        wokenMembers.push({ name: member.name, delivered: false, reason: 'No bound child thread' })
        continue
      }
      try {
        await input.sendToTask(
          member.taskId,
          `swarm:${input.swarmId}:${input.postId}:${member.name}`,
          `[Swarm @${input.author}]: ${input.body}`,
        )
        wokenMembers.push({ name: member.name, taskId: member.taskId, delivered: true })
      } catch (error) {
        wokenMembers.push({
          name: member.name,
          taskId: member.taskId,
          delivered: false,
          reason: error instanceof Error ? error.message : String(error),
        })
      }
    }
    return { swarmId: input.swarmId, postId: input.postId, wokenMembers }
  }

  saveSelectiveCompactionSnapshot(input: {
    taskId: string
    direction: 'up_to_here' | 'from_here'
    anchorMessageId: string
    originalMessages: readonly unknown[]
    summaryText: string
    stoppedRunningProcesses?: readonly string[]
  }): LiveSelectiveCompactionResult {
    const compactionId = randomUUID()
    const createdAt = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO selective_compaction_snapshots
         (id, task_id, direction, anchor_message_id, original_messages_json, summary_text, restored, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
      )
      .run(
        compactionId,
        input.taskId,
        input.direction,
        input.anchorMessageId,
        JSON.stringify(input.originalMessages),
        input.summaryText,
        createdAt,
      )
    return {
      compactionId,
      taskId: input.taskId,
      direction: input.direction,
      replacedCount: input.originalMessages.length,
      summaryText: input.summaryText,
      stoppedRunningProcesses: [...(input.stoppedRunningProcesses ?? [])],
      restorable: true,
    }
  }

  peekSelectiveCompactionTaskId(compactionId: string): string | null {
    const row = this.db
      .prepare('SELECT task_id FROM selective_compaction_snapshots WHERE id = ? AND restored = 0')
      .get(compactionId) as { task_id: string } | undefined
    return row?.task_id ?? null
  }

  restoreSelectiveCompactionSnapshot(
    compactionId: string,
    expectedTaskId?: string,
  ): {
    compactionId: string
    taskId: string
    originalMessages: unknown[]
  } | null {
    const row = this.db
      .prepare(
        `SELECT id, task_id, original_messages_json, restored
         FROM selective_compaction_snapshots WHERE id = ?`,
      )
      .get(compactionId) as
      | { id: string; task_id: string; original_messages_json: string; restored: number }
      | undefined
    if (!row || row.restored) return null
    if (expectedTaskId !== undefined && row.task_id !== expectedTaskId) return null
    this.db
      .prepare('UPDATE selective_compaction_snapshots SET restored = 1 WHERE id = ?')
      .run(compactionId)
    return {
      compactionId: row.id,
      taskId: row.task_id,
      originalMessages: JSON.parse(row.original_messages_json) as unknown[],
    }
  }

  // -------------------------------------------------------------------------
  // 13. Worktree Compare Pure Diff Organizer
  // -------------------------------------------------------------------------
  buildWorktreeCompareFiles(
    leftFiles: ReadonlyArray<{ path: string; patch?: string; summary?: string }>,
    rightFiles: ReadonlyArray<{ path: string; patch?: string; summary?: string }>,
    /** Content comparison for paths whose text is not inline; an empty patch cannot decide them. */
    sameContent: ReadonlyMap<string, boolean> = new Map(),
  ): WorktreeCompareFile[] {
    const leftMap = new Map(leftFiles.map((f) => [f.path, f]))
    const rightMap = new Map(rightFiles.map((f) => [f.path, f]))
    const allPaths = [...new Set([...leftMap.keys(), ...rightMap.keys()])].sort()
    return allPaths.map((path) => {
      const left = leftMap.get(path)
      const right = rightMap.get(path)
      if (left && !right) {
        return {
          path,
          status: 'only-left' as const,
          ...(left.summary ? { leftSummary: left.summary } : {}),
          ...(left.patch ? { leftPatch: left.patch } : {}),
          overlapLines: 0,
        }
      }
      if (!left && right) {
        return {
          path,
          status: 'only-right' as const,
          ...(right.summary ? { rightSummary: right.summary } : {}),
          ...(right.patch ? { rightPatch: right.patch } : {}),
          overlapLines: 0,
        }
      }
      const same = sameContent.get(path) ?? (left?.patch ?? '') === (right?.patch ?? '')
      const leftLines = new Set((left?.patch ?? '').split('\n').filter((l) => l.startsWith('+')))
      const rightLines = (right?.patch ?? '').split('\n').filter((l) => l.startsWith('+'))
      const overlap = rightLines.filter((l) => leftLines.has(l)).length
      return {
        path,
        status: same ? ('both-same' as const) : ('both-different' as const),
        ...(left?.summary ? { leftSummary: left.summary } : {}),
        ...(right?.summary ? { rightSummary: right.summary } : {}),
        ...(left?.patch ? { leftPatch: left.patch } : {}),
        ...(right?.patch ? { rightPatch: right.patch } : {}),
        overlapLines: overlap,
      }
    })
  }

  // -------------------------------------------------------------------------
  // Section 2 Upgrades: MCP server.json Importer & Bot Wake Hold Guard
  // -------------------------------------------------------------------------
  importMcpServerJson(raw: unknown): ParsedMcpServerJsonEntry[] {
    return parseMcpServerJson(raw)
  }

  shouldHoldWakeupForTask(input: {
    enabled: boolean
    pendingQuestionsCount: number
    pendingApprovalsCount: number
  }): boolean {
    return shouldHoldBotWakeup(input)
  }

  // -------------------------------------------------------------------------
  // Wave 6 Continuity: Inbox State Sync, Thread Handoffs & Appearance Sync
  // -------------------------------------------------------------------------
  syncInboxState<
    T extends {
      readKeys: string[]
      dismissedKeys: string[]
      updatedAt: string
    },
  >(
    incoming: T,
    merge: (
      local: T,
      remote: { readKeys: string[]; dismissedKeys: string[]; updatedAt: string },
    ) => { readKeys: string[]; dismissedKeys: string[]; updatedAt: string },
  ) {
    const existing = this.readKv<{
      readKeys: string[]
      dismissedKeys: string[]
      updatedAt: string
    }>('continuity:inbox-state', {
      readKeys: [],
      dismissedKeys: [],
      updatedAt: '',
    })
    const merged = merge(incoming, existing)
    this.writeKv('continuity:inbox-state', merged)
    return merged
  }

  recordThreadHandoff<T extends { id: string }>(event: T): T[] {
    const list = this.readKv<T[]>('continuity:thread-handoffs', [])
    const next = [event, ...list.filter((item) => item.id !== event.id)].slice(0, 20)
    this.writeKv('continuity:thread-handoffs', next)
    return next
  }

  listThreadHandoffs<T>(): T[] {
    return this.readKv<T[]>('continuity:thread-handoffs', [])
  }

  syncAppearance<T extends { updatedAt: string }>(incoming?: T): T | null {
    const existing = this.readKv<T | null>('continuity:appearance', null)
    if (!incoming) return existing
    if (!existing || incoming.updatedAt >= existing.updatedAt) {
      this.writeKv('continuity:appearance', incoming)
      return incoming
    }
    return existing
  }
}
