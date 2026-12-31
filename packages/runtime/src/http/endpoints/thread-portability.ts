import { stat } from 'node:fs/promises'
import { repositoryPath } from '../../scm/repositories/paths.js'
import { gzip, gunzip } from 'node:zlib'
import { promisify } from 'node:util'
import { z } from 'zod'
import { taskIsWorking, SCRATCH_PROJECT_ID } from '@dovo/protocol'
import type { Services } from '../../services.js'
import { redact } from '../../storage/activity.js'
import { decompressText } from '../../storage/compression.js'
import { HttpError } from '../../errors.js'
const limit = 32 * 1024 * 1024
const id = z.string().min(1).max(200)
const archiveSchema = z.object({
  version: z.literal(1),
  task: z.object({
    id,
    title: z.string(),
    messages: z.array(
      z.object({ role: z.string(), text: z.string(), createdAt: z.string().optional() }),
    ),
  }),
  tools: z.array(z.object({ time: z.string(), summary: z.string(), payload: z.unknown() })),
})

export async function threadPortability(s: Services, path: string, value: unknown) {
  if (path === '/api/scm/repositories/relink') {
    const { repositoryId, path: target } = z
      .strictObject({ repositoryId: id, path: z.string().min(1) })
      .parse(value)
    const repo = s.store.get().repositories.find((r) => r.id === repositoryId)
    if (!repo || repo.kind === 'scratch') throw new HttpError(404, 'Project not found.')
    const directory = await repositoryPath(target).catch(() => {
      throw new HttpError(400, 'Choose an existing project directory.')
    })
    if (repo.path === directory) return { ok: true, repository: repo }
    const missing = await stat(repo.path).then(
      () => false,
      (e) => e.code === 'ENOENT',
    )
    if (!missing)
      throw new HttpError(409, 'The original project directory still exists or cannot be verified.')
    const inspected = repo.kind ? { path: directory, branch: '' } : await s.git.inspect(directory)
    if (inspected.path !== directory) throw new HttpError(400, 'Choose the repository root.')
    if (repo.gitIdentity && (await s.git.repositoryIdentity(directory, true)) !== repo.gitIdentity)
      throw new HttpError(409, 'The new folder has a different Git remote.')
    const current = s.store.get()
    if (
      current.repositories.find((r) => r.id === repo.id)?.path !== repo.path ||
      current.repositories.some((r) => r.path === directory)
    )
      throw new HttpError(409, 'Project paths changed or the folder is already linked.')
    if (
      current.tasks.some(
        (t) =>
          (t.repositoryId === repo.id ||
            t.linkedCheckouts?.some((l) => l.repositoryId === repo.id)) &&
          (taskIsWorking(t) || t.activeRunId),
      )
    )
      throw new HttpError(409, 'Stop active runs before relinking the project.')
    s.store.update((w) => ({
      ...w,
      repositories: w.repositories.map((r) => (r.id === repo.id ? { ...r, ...inspected } : r)),
    }))
    return { ok: true, repository: s.store.get().repositories.find((r) => r.id === repo.id) }
  }
  if (path === '/api/share/links/list') {
    const titles = new Map(s.store.get().tasks.map((t) => [t.id, t.title]))
    return {
      links: s.guestShares
        .listShares()
        .filter((link) => !link.revokedAt && Date.parse(link.expiresAt) > Date.now())
        .map((link) => ({ ...link, title: titles.get(link.taskId) ?? '' })),
    }
  }
  if (path === '/api/share/links/revoke') {
    const input = z
      .strictObject({ id: id.optional(), token: id.optional() })
      .refine((v) => !!(v.id || v.token))
      .parse(value)
    const link = s.guestShares
      .listShares()
      .find(
        (l) =>
          (!input.id || l.id === input.id) &&
          (!input.token || l.token === input.token) &&
          !l.revokedAt,
      )
    if (link) s.guestShares.revokeShare(link.id)
    return { ok: true, revoked: !!link }
  }
  if (path === '/api/tasks/archive-inspect') {
    const { dataBase64 } = z.object({ dataBase64: z.base64() }).parse(value)
    try {
      const raw = await promisify(gunzip)(Buffer.from(dataBase64, 'base64'), {
        maxOutputLength: limit,
      })
      return { ok: true, archive: archiveSchema.parse(JSON.parse(raw.toString())) }
    } catch {
      throw new HttpError(400, 'Invalid or oversized Dovo thread archive.')
    }
  }
  if (path === '/api/tasks/archive-export') {
    const { taskId } = z.object({ taskId: id, redactSecrets: z.boolean().optional() }).parse(value)
    const { title, messages } = s.store.task(taskId)
    const tools = s.telemetryDb
      .prepare(
        "SELECT time,summary,payload FROM activity WHERE scope=? AND kind='tool' AND id NOT GLOB 'artifact:*' ORDER BY time,id",
      )
      .iterate(taskId)
    const archive = archiveSchema.parse({
      version: 1,
      task: { id: taskId, title, messages },
      tools: [],
    })
    let bytes = Buffer.byteLength(JSON.stringify(archive))
    for (const row of tools as Iterable<{
      time: string
      summary: string
      payload: string | Buffer
    }>) {
      const payloadText = decompressText(row.payload)
      bytes += Buffer.byteLength(payloadText)
      if (bytes > limit) throw new HttpError(413, 'Thread exceeds the 32 MiB archive limit.')
      archive.tools.push({ time: row.time, summary: row.summary, payload: JSON.parse(payloadText) })
    }
    const raw = Buffer.from(JSON.stringify(redact(s.store.publicValue(archive))))
    if (raw.length > limit) throw new HttpError(413, 'Thread exceeds the 32 MiB archive limit.')
    const compressed = await promisify(gzip)(raw)
    return {
      ok: true,
      filename: taskId.replace(/[^\w.-]/g, '_') + '.dovo-thread.gz',
      encoding: 'gzip-base64',
      dataBase64: compressed.toString('base64'),
      uncompressedBytes: raw.length,
      compressedBytes: compressed.length,
    }
  }
  const { taskId, targetRepositoryId } = z
    .strictObject({ taskId: id, targetRepositoryId: id })
    .parse(value)
  const task = s.store.taskSummary(taskId)
  if (targetRepositoryId === SCRATCH_PROJECT_ID) await s.scratch.ensure()
  const idle = () => {
    const t = s.store.taskSummary(taskId)
    if (
      t.repositoryId !== task.repositoryId ||
      taskIsWorking(t) ||
      s.tasks.hasWorkingFamily(taskId, true) ||
      t.activeRunId ||
      t.bot ||
      t.delegation ||
      t.replica ||
      t.importedCodexSession ||
      t.importedPiSession
    )
      throw new HttpError(409, 'Only an idle standalone thread can move projects.')
    if (!s.store.get().repositories.some((r) => r.id === targetRepositoryId))
      throw new HttpError(404, 'Project not found.')
  }
  idle()
  if (task.repositoryId !== targetRepositoryId) {
    const reservation = s.tasks.reserveDeletion([taskId])
    try {
      const cwd = await s.checkouts.reviewDirectory(taskId)
      if (
        cwd &&
        (await s.git.command(cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=normal']))
          .length
      )
        throw new HttpError(409, 'Commit or move local changes before moving this thread.')
      idle()
      s.store.updateTask(taskId, (t) => ({
        ...t,
        repositoryId: targetRepositoryId,
        execution: 'main',
        existingWorktreePath: undefined,
        checkoutBranch: undefined,
        worktreeBaseBranch: undefined,
        worktreeBase: undefined,
        pullRequest: undefined,
        pullStatus: undefined,
        sessionId: undefined,
        sessionAgentId: undefined,
        worktreeInitialSnapshot: undefined,
        worktreeFromOrigin: undefined,
        worktreeIncludeChanges: undefined,
        worktreeSetupComplete: undefined,
        worktreeSubmodulesComplete: undefined,
        forkedFrom: undefined,
        setupCommand: undefined,
        consumedMessageIds: undefined,
        contextUsage: undefined,
      }))
    } finally {
      s.tasks.releaseDeletion([taskId], reservation)
    }
  }
  return { ok: true, task: s.store.publicValue(s.store.task(taskId)) }
}
