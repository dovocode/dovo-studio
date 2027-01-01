import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { Services } from '../../services.js'
import { HttpError } from '../../errors.js'
import { storageMaintenance } from '../../storage/storage-cleanup.js'
import { exportRuntimeRecovery, rehearseRuntimeRestore } from '../../storage/recovery.js'
import { decompressText } from '../../storage/compression.js'
import { desktopControl } from './desktop-controls.js'
import { threadPortability } from './thread-portability.js'
import { PrivateDesktopManager } from '../../computer-use/private-desktop.js'
import { readAloudVoices } from '../../speech/speech-models.js'

export const computerPaths = new Set([
  '/api/bots/orchestrator/preflight',
  ...['status', 'lifecycle', 'apps', 'files', 'clipboard', 'export'].map(
    (action) => '/api/bots/desktop/' + action,
  ),
  '/api/locked-use/self-test',
  '/api/locked-use/panic-relock',
  '/api/locked-use/audit',
  '/api/scm/repositories/relink',
  '/api/storage/breakdown',
  '/api/storage/cleanup',
  '/api/storage/backups-status',
  '/api/storage/recovery-export',
  '/api/storage/restore-rehearse',
  '/api/sandbox/stats',
  '/api/sandbox/logs',
  '/api/sandbox/rebuild',
  '/api/tasks/move-project',
  '/api/tasks/archive-export',
  '/api/tasks/archive-inspect',
  '/api/share/links/list',
  '/api/share/links/revoke',
  '/api/speech/voices',
  '/api/speech/voices/select',
])
export async function computerSettings(s: Services, path: string, value: unknown, actor: string) {
  try {
    if (path.startsWith('/api/bots/')) return await desktopControl(s, path, value)
    if (path === '/api/storage/backups-status') return await s.backups.status()
    if (path === '/api/storage/recovery-export') {
      if (!s.db.name || s.db.name === ':memory:')
        throw new HttpError(400, 'An in-memory runtime cannot export a recovery bundle.')
      const recoveryRoot = join(dirname(resolve(s.db.name)), 'recovery')
      await mkdir(recoveryRoot, { recursive: true, mode: 0o700 })
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const outputDir = join(recoveryRoot, `recovery-${stamp}-${randomUUID().slice(0, 8)}`)
      const exported = await exportRuntimeRecovery(s.db.name, outputDir)
      return { ok: true, ...exported }
    }
    if (path === '/api/storage/restore-rehearse') {
      const { backupPath } = z
        .strictObject({ backupPath: z.string().min(1).max(4096).optional() })
        .parse(value ?? {})
      const backupsDir = resolve(s.backups.directory)
      const entries = await s.backups.list()
      let source = backupPath ? resolve(backupPath) : entries[0]?.path
      if (!source) {
        if (!s.db.name || s.db.name === ':memory:')
          throw new HttpError(400, 'No backup available to rehearse.')
        const created = await s.backups.create()
        source = created.path
      }
      if (!source.startsWith(`${backupsDir}/`) && source !== backupsDir) {
        throw new HttpError(400, 'Backup path must stay inside the runtime backups folder.')
      }
      const result = await rehearseRuntimeRestore(source)
      return { ok: true, backupPath: source, ...result }
    }
    if (path.startsWith('/api/storage/'))
      return storageMaintenance(s.db, path.endsWith('/cleanup') ? 'cleanup' : 'breakdown', value)
    if (path === '/api/sandbox/stats') {
      const { taskId } = z.strictObject({ taskId: z.string().min(1).max(200) }).parse(value)
      return await s.sandboxes.stats(taskId)
    }
    if (path === '/api/sandbox/logs') {
      const { taskId, maxBytes } = z
        .strictObject({
          taskId: z.string().min(1).max(200),
          maxBytes: z
            .int()
            .min(1024)
            .max(2 * 1024 * 1024)
            .optional(),
        })
        .parse(value)
      return await s.sandboxes.buildLog(taskId, maxBytes)
    }
    if (path === '/api/sandbox/rebuild') {
      const { taskId } = z.strictObject({ taskId: z.string().min(1).max(200) }).parse(value)
      return await s.sandboxes.rebuild(taskId)
    }
    if (
      path === '/api/scm/repositories/relink' ||
      path.startsWith('/api/tasks/') ||
      path.startsWith('/api/share/')
    )
      return await threadPortability(s, path, value)
    if (path === '/api/speech/voices/select') {
      const { voiceId } = z.object({ voiceId: z.string() }).parse(value)
      if (!readAloudVoices.some((v) => v.id === voiceId)) throw new HttpError(400, 'Unknown voice.')
      s.db
        .prepare("INSERT OR REPLACE INTO documents(id,value) VALUES('read-aloud-voice',?)")
        .run(JSON.stringify(voiceId))
      return { ok: true, selectedVoiceId: voiceId }
    }
    if (path === '/api/speech/voices') {
      const row = s.db.prepare("SELECT value FROM documents WHERE id='read-aloud-voice'").get() as
        | { value: string }
        | undefined
      return {
        voices: readAloudVoices,
        selectedVoiceId: row ? JSON.parse(row.value) : 'default',
        soundClipsSupported: true,
      }
    }
    if (path === '/api/locked-use/audit') {
      const { limit } = z.object({ limit: z.int().min(1).max(500).default(50) }).parse(value)
      const rows = s.telemetryDb
        .prepare(
          "SELECT id,summary AS action,time AS timestamp,payload FROM activity WHERE scope='locked-use' ORDER BY time DESC,rowid DESC LIMIT ?",
        )
        .all(limit) as Array<{
        id: string
        action: string
        timestamp: string
        payload: string | Buffer
      }>
      return {
        events: rows.map((row) => {
          let actor: unknown = null
          let detail: unknown = null
          try {
            const parsed = JSON.parse(decompressText(row.payload)) as Record<string, unknown>
            actor = parsed.actor ?? null
            detail = parsed.detail ?? null
          } catch {
            // Preserve null actor/detail for malformed payloads.
          }
          return {
            id: row.id,
            action: row.action,
            actor,
            timestamp: row.timestamp,
            detail,
          }
        }),
      }
    }
    if (path === '/api/locked-use/self-test') {
      const result = await s.lockedUseProvider.selfTest()
      const desktop = s.privateDesktop.detect()
      if (!desktop.supported) return result
      const probe = new PrivateDesktopManager()
      let started = false
      let stopped = false
      if (desktop.available) {
        try {
          started = await probe.ensureStarted().then(
            (session) => session.running,
            () => false,
          )
        } finally {
          stopped = await probe.dispose().then(
            () => !probe.status().running,
            () => false,
          )
        }
      }
      const checks = [
        {
          id: 'xvfb',
          label: 'Start a test private display',
          status: started ? 'pass' : 'fail',
          detail: started
            ? 'OK'
            : (desktop.detail ?? 'Check Xvfb, xauth and dbus-run-session on the runtime.'),
        },
        ...result.checks.filter((c) => c.id === 'signature'),
        {
          id: 'relock',
          label: 'Stop the test display',
          status: started && stopped ? 'pass' : 'fail',
          detail: !started
            ? 'Fix the private display startup check first.'
            : stopped
              ? 'OK'
              : 'Restart Studio and check the private display processes.',
        },
      ]
      return { ...result, checks, ok: checks.every((check) => check.status === 'pass') }
    }
    if (path === '/api/locked-use/panic-relock') {
      const { pauseAllAgents } = z
        .object({ pauseAllAgents: z.boolean().optional() })
        .parse(value ?? {})
      const revokedAt = new Date().toISOString()
      const turns = s.computerUseBroker.lockedTurns()
      const ids = new Set(turns.map((t) => t.taskId))
      const grant = s.lockedUseProvider.snapshot().grant
      if ('taskId' in grant) ids.add(grant.taskId)
      const revoke = s.lockedUseProvider.revoke({ reason: 'Emergency relock' })
      let cancelledRuns = 0
      for (const task of s.store.get().tasks) {
        if (!task.activeRunId || (!pauseAllAgents && !ids.has(task.id))) continue
        try {
          s.tasks.cancel(task.id, task.activeRunId)
          cancelledRuns++
        } catch (error) {
          // A run can finish while another task is being cancelled.
          if (!(error instanceof HttpError && error.status === 409)) throw error
        }
      }
      await Promise.all([
        revoke,
        ...turns.map((turn) => s.computerUseBroker.releaseTurn(turn.turnId, 'Emergency relock')),
        s.privateDesktop.stop(),
      ])
      const relocked =
        s.lockedUseProvider.snapshot().grant.state === 'none' && !s.privateDesktop.status().running
      s.activity.add('integration', 'locked-use', 'panic-relock', {
        actor,
        detail: relocked ? 'Revoked' : 'Relock unconfirmed',
      })
      return {
        ok: relocked,
        relocked,
        cancelledRuns,
        revokedAt,
        pausedAllAgents: Boolean(pauseAllAgents),
      }
    }
    throw new HttpError(404, 'Unknown operation.')
  } catch (error) {
    if (error instanceof z.ZodError) throw new HttpError(400, 'Invalid input for ' + path)
    throw error
  }
}
