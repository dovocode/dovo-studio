import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import {
  customEventSourceSchema,
  decode,
  deriveAutomationRunWaitState,
  diffTabSnapshot,
  evaluateGateScriptOutcome,
  planWorkflowResume,
  type AutomationInPlaceUpdate,
  type AutomationRunWaiting,
  type CustomEventSource,
  type GateScriptResult,
  type SnapshotDiffResult,
  type WorkflowNodeExecution,
  type WorkflowResumePlan,
} from '@dovo/protocol'
import { randomUUID } from 'node:crypto'
import { HttpError } from '../errors.js'
import { processEnvironment } from '../process.js'

const MAX_GATE_OUTPUT_BYTES = 32 * 1024

/** #1: Execute a zero-token pre-flight shell gate script with persisted DOVO_GATE_STATE_FILE. */
export async function runAutomationGateScript(input: {
  automationId: string
  gateScript: string
  timeoutSeconds?: number
  stateDir: string
  cwd: string
  env?: Record<string, string>
}): Promise<GateScriptResult> {
  const startedAt = Date.now()
  const timeoutMs = Math.max(1000, Math.min(120_000, (input.timeoutSeconds ?? 15) * 1000))
  const safeId = input.automationId.replace(/[^A-Za-z0-9._-]/g, '_')
  mkdirSync(input.stateDir, { recursive: true })
  const stateFile = join(input.stateDir, `${safeId}.gate-state.json`)
  const shell = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh'
  const shellArgs =
    process.platform === 'win32' ? ['/d', '/s', '/c', input.gateScript] : ['-c', input.gateScript]

  return new Promise<GateScriptResult>((resolve) => {
    let stdout = ''
    let stderr = ''
    let settled = false
    const child = spawn(shell, shellArgs, {
      cwd: input.cwd,
      env: processEnvironment({
        ...(input.env ?? {}),
        DOVO_GATE_STATE_FILE: stateFile,
        DOVO_AUTOMATION_ID: input.automationId,
      }),
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    const finish = (exitCode: number, extraErr = '') => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(
        evaluateGateScriptOutcome({
          exitCode,
          stdout,
          stderr: extraErr ? `${stderr}\n${extraErr}`.trim() : stderr,
          durationMs: Date.now() - startedAt,
          stateFile,
        }),
      )
    }

    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      finish(124, `Gate script timed out after ${Math.round(timeoutMs / 1000)}s.`)
    }, timeoutMs)

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_GATE_OUTPUT_BYTES) {
        stdout += chunk.toString('utf8').slice(0, MAX_GATE_OUTPUT_BYTES - stdout.length)
      }
    })
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_GATE_OUTPUT_BYTES) {
        stderr += chunk.toString('utf8').slice(0, MAX_GATE_OUTPUT_BYTES - stderr.length)
      }
    })
    child.on('error', (err) => finish(1, err.message))
    child.on('close', (code) => finish(code ?? 1))
  })
}

/** #1b: Per-tab browser/preview snapshot diffing store. */
export class TabSnapshotDiffStore {
  private readonly snapshots = new Map<string, string>()

  recordAndDiff(tabId: string, current: string, forceFull = false): SnapshotDiffResult {
    const previous = this.snapshots.get(tabId)
    const result = diffTabSnapshot({ tabId, previous, current, forceFull })
    this.snapshots.set(tabId, current)
    return result
  }

  clearTab(tabId: string): void {
    this.snapshots.delete(tabId)
  }
}

/** #6 & #9: Custom event sources, in-place automation metadata, and workflow resume/wait helper. */
export class WorkflowEnhancementStore {
  constructor(private readonly db: Database.Database) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS custom_event_sources (
        id TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS automation_gate_configs (
        automation_id TEXT PRIMARY KEY,
        gate_script TEXT,
        gate_timeout_seconds INTEGER,
        timeout_seconds INTEGER,
        expires_at TEXT,
        updated_at TEXT NOT NULL
      );
    `)
  }

  listEventSources(): CustomEventSource[] {
    const rows = this.db
      .prepare('SELECT payload FROM custom_event_sources ORDER BY updated_at DESC')
      .all() as Array<{ payload: string }>
    return rows.map((row) => decode(customEventSourceSchema, JSON.parse(row.payload)))
  }

  upsertEventSource(input: {
    id?: string
    name: string
    kind: CustomEventSource['kind']
    enabled?: boolean
    targetUrl?: string
    secretHeader?: string
    filterExpression?: string
    pollIntervalSeconds?: number
  }): CustomEventSource {
    const id = input.id?.trim() || randomUUID()
    const existingRow = this.db
      .prepare('SELECT payload FROM custom_event_sources WHERE id = ?')
      .get(id) as { payload: string } | undefined
    const existing = existingRow
      ? decode(customEventSourceSchema, JSON.parse(existingRow.payload))
      : undefined
    const now = new Date().toISOString()
    const record: CustomEventSource = decode(customEventSourceSchema, {
      id,
      name: input.name.trim() || existing?.name || 'Custom source',
      kind: input.kind,
      enabled: input.enabled ?? existing?.enabled ?? true,
      ...(input.targetUrl !== undefined
        ? { targetUrl: input.targetUrl }
        : existing?.targetUrl
          ? { targetUrl: existing.targetUrl }
          : {}),
      ...(input.secretHeader !== undefined
        ? { secretHeader: input.secretHeader }
        : existing?.secretHeader
          ? { secretHeader: existing.secretHeader }
          : {}),
      ...(input.filterExpression !== undefined
        ? { filterExpression: input.filterExpression }
        : existing?.filterExpression
          ? { filterExpression: existing.filterExpression }
          : {}),
      ...(input.pollIntervalSeconds !== undefined
        ? { pollIntervalSeconds: input.pollIntervalSeconds }
        : existing?.pollIntervalSeconds !== undefined
          ? { pollIntervalSeconds: existing.pollIntervalSeconds }
          : {}),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    })
    this.db
      .prepare(
        `INSERT INTO custom_event_sources (id, payload, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
      )
      .run(id, JSON.stringify(record), now)
    return record
  }

  deleteEventSource(id: string): boolean {
    const res = this.db.prepare('DELETE FROM custom_event_sources WHERE id = ?').run(id)
    return res.changes > 0
  }

  getGateConfig(automationId: string): {
    gateScript?: string
    gateTimeoutSeconds?: number
    timeoutSeconds?: number
    expiresAt?: string
  } {
    const row = this.db
      .prepare(
        `SELECT gate_script, gate_timeout_seconds, timeout_seconds, expires_at
         FROM automation_gate_configs WHERE automation_id = ?`,
      )
      .get(automationId) as
      | {
          gate_script: string | null
          gate_timeout_seconds: number | null
          timeout_seconds: number | null
          expires_at: string | null
        }
      | undefined
    if (!row) return {}
    return {
      ...(row.gate_script ? { gateScript: row.gate_script } : {}),
      ...(row.gate_timeout_seconds !== null
        ? { gateTimeoutSeconds: row.gate_timeout_seconds }
        : {}),
      ...(row.timeout_seconds !== null ? { timeoutSeconds: row.timeout_seconds } : {}),
      ...(row.expires_at ? { expiresAt: row.expires_at } : {}),
    }
  }

  saveInPlaceOverlay(update: AutomationInPlaceUpdate): {
    automationId: string
    gateScript?: string
    gateTimeoutSeconds?: number
    timeoutSeconds?: number
    expiresAt?: string
  } {
    const prev = this.getGateConfig(update.id)
    const gateScript =
      update.gateScript === false
        ? undefined
        : update.gateScript !== undefined
          ? update.gateScript
          : prev.gateScript
    const gateTimeoutSeconds =
      update.gateTimeoutSeconds === false
        ? undefined
        : update.gateTimeoutSeconds !== undefined
          ? update.gateTimeoutSeconds
          : prev.gateTimeoutSeconds
    const timeoutSeconds =
      update.timeoutSeconds === false
        ? undefined
        : update.timeoutSeconds !== undefined
          ? update.timeoutSeconds
          : prev.timeoutSeconds
    const expiresAt =
      update.expiresAt === false
        ? undefined
        : update.expiresAt !== undefined
          ? update.expiresAt
          : prev.expiresAt
    const now = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO automation_gate_configs (automation_id, gate_script, gate_timeout_seconds, timeout_seconds, expires_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(automation_id) DO UPDATE SET
           gate_script = excluded.gate_script,
           gate_timeout_seconds = excluded.gate_timeout_seconds,
           timeout_seconds = excluded.timeout_seconds,
           expires_at = excluded.expires_at,
           updated_at = excluded.updated_at`,
      )
      .run(
        update.id,
        gateScript ?? null,
        gateTimeoutSeconds ?? null,
        timeoutSeconds ?? null,
        expiresAt ?? null,
        now,
      )
    return {
      automationId: update.id,
      ...(gateScript ? { gateScript } : {}),
      ...(gateTimeoutSeconds !== undefined ? { gateTimeoutSeconds } : {}),
      ...(timeoutSeconds !== undefined ? { timeoutSeconds } : {}),
      ...(expiresAt ? { expiresAt } : {}),
    }
  }

  planResume(input: {
    runId: string
    runStatus: string
    nodes: readonly WorkflowNodeExecution[]
  }): WorkflowResumePlan {
    const plan = planWorkflowResume(input)
    if (!plan.canResume) {
      throw new HttpError(409, plan.reason)
    }
    return plan
  }

  deriveWaitState(input: {
    status: string
    pendingPermission?: { since: number; title?: string }
    pendingQuestion?: { since: number; title?: string }
    lastActivityAt: number
    now?: number
  }): AutomationRunWaiting | undefined {
    return deriveAutomationRunWaitState({
      ...input,
      now: input.now ?? Date.now(),
    })
  }
}
