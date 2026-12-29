import type Database from 'better-sqlite3'
import { Effect, Schema } from 'effect'
import { startPolling } from '@dovo/client-runtime'
import {
  decode,
  mutableStruct,
  projectTransferStartSchema,
  type ProjectTransferStart,
  type ScheduledThreadMove,
} from '@dovo/protocol'
import type { Services } from '../../services.js'
import { threadMoveIssue, threadMoveWaitsFor } from '../../agents/tasks/thread-move-review.js'
import { errorMessage, HttpError } from '../../errors.js'

const scheduledSchema = mutableStruct({
  input: projectTransferStartSchema,
  device: Schema.String,
  targetName: Schema.String,
  createdAt: Schema.String,
  error: Schema.optional(Schema.String),
})
type Scheduled = typeof scheduledSchema.Type

/**
 * Keeps at most one requested move per thread until the thread is idle. The move itself is the
 * ordinary transfer, so its checkpoint, pairing and permission checks run at that moment.
 */
export class ScheduledMoves {
  revision = 0
  private poller?: ReturnType<typeof startPolling>
  private moving = false
  constructor(
    private services: () => Services,
    private db: Database.Database,
  ) {
    db.exec(
      'CREATE TABLE IF NOT EXISTS scheduled_thread_moves (task_id TEXT PRIMARY KEY, value TEXT NOT NULL)',
    )
  }
  private get(taskId: string): Scheduled | undefined {
    const value = this.db
      .prepare('SELECT value FROM scheduled_thread_moves WHERE task_id=?')
      .pluck()
      .get(taskId)
    return typeof value === 'string' ? decode(scheduledSchema, JSON.parse(value)) : undefined
  }
  private save(taskId: string, move: Scheduled) {
    this.db
      .prepare('INSERT OR REPLACE INTO scheduled_thread_moves VALUES (?,?)')
      .run(taskId, JSON.stringify(move))
    this.revision++
  }
  private remove(taskId: string) {
    const { changes } = this.db
      .prepare('DELETE FROM scheduled_thread_moves WHERE task_id=?')
      .run(taskId)
    if (changes) this.revision++
    return changes > 0
  }
  private taskIds() {
    return this.db
      .prepare<[], string>('SELECT task_id FROM scheduled_thread_moves ORDER BY rowid')
      .pluck()
      .all()
  }
  list(): ScheduledThreadMove[] {
    const s = this.services()
    return this.taskIds().flatMap((taskId) => {
      const move = this.get(taskId)
      const task = s.store.get().tasks.find((item) => item.id === taskId)
      if (!move || !task) return []
      return [
        {
          id: move.input.id,
          taskId,
          targetId: move.input.targetId,
          targetName: move.targetName,
          createdAt: move.createdAt,
          waitingFor: threadMoveWaitsFor(s, task),
          ...(move.error ? { error: move.error } : {}),
        },
      ]
    })
  }
  schedule(input: ProjectTransferStart, device: string) {
    const s = this.services()
    if (!input.handoff) throw new HttpError(400, 'Choose a thread to move')
    const taskId = input.handoff.taskId
    const existing = this.get(taskId)
    if (existing?.input.id === input.id) return { ok: true as const }
    if (existing)
      throw new HttpError(409, 'This thread already has a scheduled move. Cancel it first.')
    const task = s.store.taskSummary(taskId)
    if (task.machineHandoff)
      throw new HttpError(409, 'Finish or cancel this thread’s existing transfer first.')
    const issue = threadMoveIssue(task)
    if (issue) throw new HttpError(409, issue)
    if (task.repositoryId !== input.repositoryId)
      throw new HttpError(409, 'This thread belongs to another project')
    const target = s.projectTransfers.targets(device).find((peer) => peer.id === input.targetId)
    if (!target) throw new HttpError(409, 'Reconnect the destination computer and try again')
    this.save(taskId, {
      // The move waits for the turn, so it never stops one.
      input: { ...input, handoff: { taskId, stop: false } },
      device,
      targetName: target.name,
      createdAt: new Date().toISOString(),
    })
    return { ok: true as const }
  }
  cancel(taskId: string) {
    if (!this.remove(taskId) && this.services().store.taskSummary(taskId).machineHandoff)
      throw new HttpError(409, 'This move already started. Cancel it in the thread.')
    return { ok: true as const }
  }
  async tick() {
    if (this.moving) return
    this.moving = true
    try {
      for (const taskId of this.taskIds()) await this.moveWhenIdle(taskId)
    } finally {
      this.moving = false
    }
  }
  private async moveWhenIdle(taskId: string) {
    const s = this.services()
    const move = this.get(taskId)
    if (!move) return
    const task = s.store.get().tasks.find((item) => item.id === taskId)
    const started = () => s.projectTransfers.list().some((job) => job.id === move.input.id)
    if (!task || task.archived || task.archivedAt || started()) {
      this.remove(taskId)
      return
    }
    if (threadMoveWaitsFor(s, task).length) {
      if (move.error) this.save(taskId, { ...move, error: undefined })
      return
    }
    const authorize = () => {
      s.devices.requirePaired(move.device)
      if (!started() && this.get(taskId)?.input.id !== move.input.id)
        throw new HttpError(409, 'This scheduled move was cancelled.')
    }
    try {
      await s.projectTransfers.requireThreadDestination(move.input, authorize, move.device)
      await s.projectTransfers.start(move.input, move.device, authorize)
      this.remove(taskId)
    } catch (error) {
      const current = this.get(taskId)
      const message = errorMessage(error)
      if (current?.input.id === move.input.id && current.error !== message)
        this.save(taskId, { ...current, error: message })
    }
  }
  start() {
    this.poller = startPolling(
      Effect.tryPromise(() => this.tick()),
      {
        interval: 5000,
        immediate: false,
        onError: (error) => console.error('Scheduled thread move failed', error),
      },
    )
  }
  async dispose() {
    await this.poller?.stop()
  }
}
