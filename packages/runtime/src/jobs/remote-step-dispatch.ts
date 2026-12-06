import type Database from 'better-sqlite3'

export type RemoteStepDispatch = {
  dispatchId: string
  runId: string
  nodeId: string
  attempt: number
  targetRuntimeId: string
  remoteTaskId?: string
  status: 'dispatched' | 'accepted' | 'completed' | 'failed'
  resultJson?: string
  updatedAt: string
}

/** Deterministic dispatch ID so retrying a cross-computer step after a network partition reconciles to one worker. */
export function remoteStepDispatchId(runId: string, nodeId: string, attempt: number): string {
  return `job:${runId}:${nodeId}:${attempt}`
}

export class RemoteStepDispatchStore {
  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS job_remote_dispatches (
      dispatch_id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      node_id TEXT NOT NULL,
      attempt INTEGER NOT NULL,
      target_runtime_id TEXT NOT NULL,
      remote_task_id TEXT,
      status TEXT NOT NULL,
      result_json TEXT,
      updated_at TEXT NOT NULL
    )`)
  }

  /** Idempotently register or return an existing remote step dispatch. */
  ensureDispatched(input: {
    runId: string
    nodeId: string
    attempt: number
    targetRuntimeId: string
  }): { dispatch: RemoteStepDispatch; created: boolean } {
    const dispatchId = remoteStepDispatchId(input.runId, input.nodeId, input.attempt)
    const existing = this.get(dispatchId)
    if (existing) return { dispatch: existing, created: false }
    const now = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO job_remote_dispatches
         (dispatch_id, run_id, node_id, attempt, target_runtime_id, status, updated_at)
         VALUES (?, ?, ?, ?, ?, 'dispatched', ?)`,
      )
      .run(dispatchId, input.runId, input.nodeId, input.attempt, input.targetRuntimeId, now)
    return {
      created: true,
      dispatch: {
        dispatchId,
        runId: input.runId,
        nodeId: input.nodeId,
        attempt: input.attempt,
        targetRuntimeId: input.targetRuntimeId,
        status: 'dispatched',
        updatedAt: now,
      },
    }
  }

  markAccepted(dispatchId: string, remoteTaskId: string): void {
    this.db
      .prepare(
        `UPDATE job_remote_dispatches
         SET status = 'accepted', remote_task_id = ?, updated_at = ?
         WHERE dispatch_id = ?`,
      )
      .run(remoteTaskId, new Date().toISOString(), dispatchId)
  }

  markCompleted(dispatchId: string, resultJson?: string): void {
    this.db
      .prepare(
        `UPDATE job_remote_dispatches
         SET status = 'completed', result_json = ?, updated_at = ?
         WHERE dispatch_id = ?`,
      )
      .run(resultJson ?? null, new Date().toISOString(), dispatchId)
  }

  markFailed(dispatchId: string, error?: string): void {
    this.db
      .prepare(
        `UPDATE job_remote_dispatches
         SET status = 'failed', result_json = ?, updated_at = ?
         WHERE dispatch_id = ?`,
      )
      .run(error ? JSON.stringify({ error }) : null, new Date().toISOString(), dispatchId)
  }

  get(dispatchId: string): RemoteStepDispatch | undefined {
    const row = this.db
      .prepare<
        [string],
        {
          dispatch_id: string
          run_id: string
          node_id: string
          attempt: number
          target_runtime_id: string
          remote_task_id: string | null
          status: RemoteStepDispatch['status']
          result_json: string | null
          updated_at: string
        }
      >('SELECT * FROM job_remote_dispatches WHERE dispatch_id = ?')
      .get(dispatchId)
    if (!row) return undefined
    return {
      dispatchId: row.dispatch_id,
      runId: row.run_id,
      nodeId: row.node_id,
      attempt: row.attempt,
      targetRuntimeId: row.target_runtime_id,
      ...(row.remote_task_id ? { remoteTaskId: row.remote_task_id } : {}),
      status: row.status,
      ...(row.result_json ? { resultJson: row.result_json } : {}),
      updatedAt: row.updated_at,
    }
  }
}
