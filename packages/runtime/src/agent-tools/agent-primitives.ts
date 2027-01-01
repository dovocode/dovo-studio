import { computerUseBroker } from '../computer-use/computer-use-broker.js'
import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { Schema } from 'effect'
import {
  botAskToolInputSchema,
  createRuntimeClient,
  decode,
  desktopCuaToolInputSchema,
  operationToolInputSchema,
  prepareProposalToolInputSchema,
  roomToolInputSchema,
  RuntimeRequestError,
  uiFlowToolInputSchema,
  watchToolInputSchema,
  workspaceBundleReceiveSchema,
  workspaceBundleToolInputSchema,
  type RemoteDesktopInput,
  type RuntimeSnapshot,
} from '@dovo/protocol'
import { runClientEffect } from '@dovo/client-runtime'
import type { Services } from '../services.js'
import { HttpError } from '../errors.js'
import { resolveContainedPath, resolveToolCheckoutDir } from './code-intel-tools.js'
import { parseGitPorcelainZ } from './git-porcelain.js'
import { compareImages } from './png-diff.js'
import {
  agentPrimitiveStore,
  type WatchCondition,
  type WatchSubscription,
  type WorkspaceBundleRecord,
} from './operation-store.js'
import { desktopReadiness } from '../computer-use/desktop-lock.js'
import { studioComputer } from '../studio/peers.js'

const runExecFile = promisify(execFile)

const MAX_BUNDLE_FILE_BYTES = 2 * 1024 * 1024
const MAX_BUNDLE_UNTRACKED_TOTAL_BYTES = 12 * 1024 * 1024
const MAX_BUNDLE_WALK_FILES = 250
const WALK_SKIP_DIRS = new Set(['.git', 'node_modules', '.next', '.turbo', 'dist', 'build'])

function unwrapCommand(raw: unknown): unknown {
  if (raw && typeof raw === 'object' && 'command' in raw) {
    return (raw as { command: unknown }).command
  }
  return raw
}

const SENSITIVE_BUNDLE_PATTERNS = [
  /(^|\/)\.env($|\.)/i,
  /\.(pem|key|p12|pfx|jks|keystore)$/i,
  /(^|\/)(id_rsa|id_ed25519|credentials\.json|secrets?\.(json|ya?ml|toml))$/i,
  /(^|\/)\.git(\/|$)/i,
]

export function isSensitiveBundlePath(relPath: string): boolean {
  return SENSITIVE_BUNDLE_PATTERNS.some((pattern) => pattern.test(relPath))
}

export function supportsWorkspaceBundlePeerTransfer(
  snapshot?: Pick<RuntimeSnapshot, 'workspaceBundlePeerTransferSupported'>,
): boolean {
  return snapshot?.workspaceBundlePeerTransferSupported === true
}

function normalizeRelPath(relPath: string): string {
  return relPath.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '')
}

function matchesRequestedPath(rel: string, requestedPaths: readonly string[]): boolean {
  const normRel = normalizeRelPath(rel)
  return requestedPaths.some((req) => {
    const normReq = normalizeRelPath(req)
    return normRel === normReq || normRel.startsWith(`${normReq}/`)
  })
}

function isBinaryBuffer(buf: Buffer): boolean {
  const sample = buf.subarray(0, Math.min(buf.byteLength, 8000))
  return sample.includes(0)
}

function parentTaskOf(task?: {
  delegation?: { parentTaskId?: string }
  sideThread?: { parentTaskId?: string }
  botJob?: { botId?: string }
  groupedParent?: { threadId?: string }
}): string | undefined {
  return (
    task?.delegation?.parentTaskId ??
    task?.sideThread?.parentTaskId ??
    task?.botJob?.botId ??
    task?.groupedParent?.threadId
  )
}

function isTaskAncestor(s: Services, ancestorTaskId: string, descendantTaskId: string): boolean {
  if (ancestorTaskId === descendantTaskId) return true
  const tasks = s.store.get().tasks
  let currentId: string | undefined = descendantTaskId
  for (let depth = 0; depth < 12 && currentId; depth++) {
    const task = tasks.find((entry) => entry.id === currentId)
    const parentId = parentTaskOf(task)
    if (!parentId) return false
    if (parentId === ancestorTaskId) return true
    currentId = parentId
  }
  return false
}

function canAccessBundle(s: Services, taskId: string, bundle: WorkspaceBundleRecord): boolean {
  if (bundle.taskId === taskId) return true
  if (bundle.receivedFromRuntimeId) {
    const targetRepo = bundle.targetRepositoryId ?? bundle.repositoryId
    if (!targetRepo) return false
    const task = s.store.get().tasks.find((entry) => entry.id === taskId)
    if (!task) return false
    if (task.repositoryId === targetRepo) return true
    return Boolean(task.linkedCheckouts?.some((link) => link.repositoryId === targetRepo))
  }
  return isTaskAncestor(s, bundle.taskId, taskId)
}

async function walkDirectoryFiles(root: string, absDir: string, out: string[]): Promise<void> {
  if (out.length >= MAX_BUNDLE_WALK_FILES) return
  let entries
  try {
    entries = await readdir(absDir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (out.length >= MAX_BUNDLE_WALK_FILES) return
    const child = join(absDir, entry.name)
    if (entry.isDirectory()) {
      if (WALK_SKIP_DIRS.has(entry.name)) continue
      await walkDirectoryFiles(root, child, out)
    } else if (entry.isFile()) {
      const rel = relative(root, child).split(sep).join('/')
      if (rel) out.push(rel)
    }
  }
}

async function cleanupBundleMaterialization(bundle: WorkspaceBundleRecord): Promise<void> {
  const matPath = bundle.materializedPath
  if (!matPath) return
  if (bundle.materializedWorktreeRepoRoot) {
    await runExecFile('git', ['worktree', 'remove', '--force', matPath], {
      cwd: bundle.materializedWorktreeRepoRoot,
    }).catch(() => undefined)
    const parent = dirname(matPath)
    if (basename(parent).startsWith(`dovo-bundle-${bundle.id}-`)) {
      await rm(parent, { recursive: true, force: true }).catch(() => undefined)
    }
  }
  await rm(matPath, { recursive: true, force: true }).catch(() => undefined)
  bundle.materializedPath = undefined
  bundle.materializedWorktreeRepoRoot = undefined
  bundle.materializedMode = undefined
  bundle.patchApplied = undefined
  bundle.patchError = undefined
  bundle.baseCommitMatched = undefined
}

const SYMLINK_PATCH_MODE_RE =
  /(?:^|\n)(?:(?:new file mode|old mode|new mode)\s+120\d{3}|index\s+[0-9a-f]+\.\.[0-9a-f]+\s+120\d{3})\b/i

async function writeContainedBundleFile(root: string, rel: string, data: Buffer): Promise<void> {
  const rootReal = await realpath(root)
  const targetPath = resolveContainedPath(root, rel)
  const relPath = relative(resolve(root), targetPath)
  const segments = relPath.split(sep).filter(Boolean)
  let current = resolve(root)
  for (let i = 0; i < segments.length; i++) {
    current = join(current, segments[i]!)
    const entry = await lstat(current).catch(() => undefined)
    if (entry?.isSymbolicLink()) {
      throw new HttpError(400, `Bundle path "${rel}" traverses a symbolic link.`)
    }
  }
  const parent = dirname(targetPath)
  await mkdir(parent, { recursive: true })
  const parentReal = await realpath(parent)
  if (parentReal !== rootReal && !parentReal.startsWith(`${rootReal}${sep}`)) {
    throw new HttpError(400, `Bundle path "${rel}" escapes the target directory.`)
  }
  const existingTarget = await lstat(targetPath).catch(() => undefined)
  if (existingTarget?.isSymbolicLink()) {
    throw new HttpError(400, `Bundle target "${rel}" is a symbolic link.`)
  }
  await writeFile(targetPath, data)
}

async function applyGitPatch(
  workDir: string,
  patchText: string,
): Promise<{ ok: boolean; error?: string }> {
  if (SYMLINK_PATCH_MODE_RE.test(patchText)) {
    return { ok: false, error: 'Bundle patches may not create or modify symbolic links.' }
  }
  const runApply = (args: string[]) =>
    new Promise<void>((resolvePromise, rejectPromise) => {
      const child = execFile(
        'git',
        args,
        { cwd: workDir, maxBuffer: 8 * 1024 * 1024 },
        (err, _stdout, stderr) => {
          if (err) rejectPromise(new Error((stderr || err.message).trim()))
          else resolvePromise()
        },
      )
      child.stdin?.end(patchText)
    })
  try {
    await runApply(['apply', '--3way', '--whitespace=nowarn', '-'])
    return { ok: true }
  } catch (threeWayError) {
    try {
      await runApply(['apply', '--whitespace=nowarn', '-'])
      return { ok: true }
    } catch (plainError) {
      const detail =
        plainError instanceof Error
          ? plainError.message
          : threeWayError instanceof Error
            ? threeWayError.message
            : String(plainError)
      return { ok: false, error: detail.slice(0, 1200) }
    }
  }
}

function redactSecretsRecursive(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || value === undefined) return value
  if (Array.isArray(value)) {
    return value.map((item) => redactSecretsRecursive(item, depth + 1))
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/secret|token|password|api[-_]?key|authorization|private[-_]?key|cookie/i.test(k)) {
        out[k] = '[REDACTED: deliver secrets only via secure_input]'
      } else {
        out[k] = redactSecretsRecursive(v, depth + 1)
      }
    }
    return out
  }
  return value
}

/** `operation`: Inspect, wait on, cancel, retry, or fetch evidence for durable agent operations. */
export async function runOperationTool(
  s: Services,
  taskId: string,
  raw: unknown,
  readOnly = false,
) {
  const command = decode(operationToolInputSchema, unwrapCommand(raw))
  const store = agentPrimitiveStore(s)

  if (command.action === 'list') {
    const items = [...store.operations.values()]
      .filter((op) => op.taskId === taskId && (!command.status || op.status === command.status))
      .slice(-(command.limit ?? 20))
      .reverse()
    return { taskId, count: items.length, operations: items }
  }

  if (!command.operationId) {
    throw new HttpError(400, `Provide operationId for action="${command.action}".`)
  }
  const op = store.operations.get(command.operationId)
  if (!op || op.taskId !== taskId) {
    throw new HttpError(404, `Operation "${command.operationId}" not found for this thread.`)
  }

  if (command.action === 'read') {
    return { operation: op }
  }

  if (command.action === 'evidence') {
    const evidence = op.evidenceIds
      .map((id) => store.evidence.get(id))
      .filter((entry): entry is NonNullable<typeof entry> =>
        Boolean(entry && entry.taskId === taskId),
      )
    return { operationId: op.id, count: evidence.length, evidence }
  }

  if (command.action === 'wait') {
    const waited = await store.waitForOperation(op.id, command.timeoutMs ?? 15_000)
    return {
      operation: waited ?? op,
      settled: Boolean(
        waited && ['succeeded', 'failed', 'cancelled', 'unknown'].includes(waited.status),
      ),
    }
  }

  if (readOnly) {
    throw new HttpError(403, `[READ_ONLY] operation.${command.action} requires write access.`)
  }

  if (command.action === 'cancel') {
    if (['succeeded', 'failed', 'cancelled'].includes(op.status)) {
      return { operation: op, alreadySettled: true }
    }
    const handlers = store.getOperationHandlers(op.id)
    if (op.status === 'running' && !handlers?.cancel) {
      throw new HttpError(
        409,
        `Operation "${op.id}" is still running and has no registered live cancel handler; cancel or stop the underlying work before marking it cancelled.`,
      )
    }
    if (handlers?.cancel) {
      try {
        await handlers.cancel()
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        throw new HttpError(409, `Live cancellation failed for operation "${op.id}": ${message}`)
      }
    }
    store.clearOperationHandlers(op.id)
    // Invalidate any pending proposal linked to this operation so it cannot execute after cancellation.
    const nowIso = new Date().toISOString()
    for (const [propId, proposal] of store.proposals) {
      if (proposal.operationId === op.id && !proposal.consumedAt) {
        store.proposals.set(propId, { ...proposal, consumedAt: nowIso })
      }
    }
    const updated = store.updateOperation(op.id, {
      status: 'cancelled',
      retryable: false,
    })
    return {
      operation: updated ?? op,
      cancelled: true,
      invokedLiveCancel: Boolean(handlers?.cancel),
    }
  }

  // retry
  if (!op.retryable && op.status !== 'failed' && op.status !== 'unknown') {
    throw new HttpError(409, `Operation "${op.id}" in state "${op.status}" is not retryable.`)
  }
  const handlers = store.getOperationHandlers(op.id)
  if (!handlers?.retry) {
    throw new HttpError(
      409,
      `Operation "${op.id}" has no automated retry handler registered; re-run the originating tool directly.`,
    )
  }
  store.updateOperation(op.id, {
    status: 'running',
    error: undefined,
    reconciliationRequired: undefined,
  })
  try {
    const result = await handlers.retry()
    const succeeded = store.updateOperation(op.id, {
      status: 'succeeded',
      result,
      error: undefined,
      reconciliationRequired: undefined,
    })
    return { operation: succeeded ?? op, retried: true }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const failed = store.updateOperation(op.id, {
      status: 'failed',
      error: message,
    })
    return { operation: failed ?? op, retried: true, error: message }
  }
}

/** Filter diff sections targeting sensitive paths from an incoming git patch. */
function filterSensitivePatchSections(
  patchText: string,
  excludedSensitivePaths: Set<string>,
): string {
  if (!patchText.trim()) return patchText
  const sections = patchText.split(/(?=^diff --git )/m)
  const kept: string[] = []
  for (const section of sections) {
    if (!section.startsWith('diff --git ')) {
      kept.push(section)
      continue
    }
    const header = section.split('\n', 1)[0] ?? ''
    const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(header.trim())
    const paths = match ? [match[1]!, match[2]!] : []
    const blocked = paths.find((p) => isSensitiveBundlePath(p))
    if (blocked) {
      excludedSensitivePaths.add(blocked)
      continue
    }
    kept.push(section)
  }
  return kept.join('')
}

/** Receive a sanitized workspace bundle transferred from a paired Dovo runtime. */
export function receiveWorkspaceBundle(s: Services, raw: unknown) {
  const input = decode(workspaceBundleReceiveSchema, raw)
  const store = agentPrimitiveStore(s)
  if (store.bundles.has(input.id)) {
    throw new HttpError(409, `Workspace bundle "${input.id}" already exists on this runtime.`)
  }
  const excludedSensitivePaths = new Set(input.excludedSensitivePaths)
  const files = input.files.filter((entry) => {
    if (isSensitiveBundlePath(entry.path)) {
      excludedSensitivePaths.add(entry.path)
      return false
    }
    return true
  })
  const untrackedContents: Record<string, string> = {}
  for (const [rel, b64] of Object.entries(input.untrackedContents)) {
    if (isSensitiveBundlePath(rel)) {
      excludedSensitivePaths.add(rel)
      continue
    }
    untrackedContents[rel] = b64
  }
  const patchText = filterSensitivePatchSections(input.patchText, excludedSensitivePaths)
  const now = new Date().toISOString()
  const record: WorkspaceBundleRecord = {
    id: input.id,
    taskId: input.sourceTaskId,
    sourceRuntimeId: input.sourceRuntimeId,
    repositoryId: input.repositoryId,
    baseCommit: input.baseCommit,
    ...(input.gitRepo !== undefined ? { gitRepo: input.gitRepo } : {}),
    ...(input.label ? { label: input.label } : {}),
    files,
    patchText,
    untrackedContents,
    excludedSensitivePaths: [...excludedSensitivePaths],
    ...(input.skippedFiles?.length ? { skippedFiles: [...input.skippedFiles] } : {}),
    createdAt: input.createdAt,
    status: 'transferred',
    targetRuntimeId: s.runtimeId,
    ...(input.targetRepositoryId ? { targetRepositoryId: input.targetRepositoryId } : {}),
    receivedFromRuntimeId: input.sourceRuntimeId,
    transferredAt: now,
  }
  store.bundles.set(record.id, record)
  return {
    ok: true as const,
    bundleId: record.id,
    runtimeId: s.runtimeId,
    receivedAt: now,
    fileCount: files.length,
    excludedSensitivePaths: record.excludedSensitivePaths,
  }
}

/** `workspace_bundle`: Package content-addressed diffs/files (excluding secrets) for cross-machine verification. */
export async function runWorkspaceBundleTool(
  s: Services,
  taskId: string,
  raw: unknown,
  readOnly = false,
) {
  const command = decode(workspaceBundleToolInputSchema, unwrapCommand(raw))
  const store = agentPrimitiveStore(s)

  if (command.action === 'inspect' || command.action === 'status') {
    if (!command.bundleId) {
      const bundles = [...store.bundles.values()]
        .filter((b) => canAccessBundle(s, taskId, b))
        .map((b) => ({
          id: b.id,
          label: b.label,
          status: b.status,
          baseCommit: b.baseCommit,
          gitRepo: b.gitRepo ?? true,
          fileCount: b.files.length,
          skippedCount: b.skippedFiles?.length ?? 0,
          excludedSensitivePaths: b.excludedSensitivePaths,
          sourceRuntimeId: b.sourceRuntimeId,
          targetRuntimeId: b.targetRuntimeId,
          receivedFromRuntimeId: b.receivedFromRuntimeId,
          materializedPath: b.materializedPath,
          materializedMode: b.materializedMode,
          createdAt: b.createdAt,
        }))
      return { taskId, count: bundles.length, bundles }
    }
    const bundle = store.bundles.get(command.bundleId)
    if (!bundle || !canAccessBundle(s, taskId, bundle)) {
      throw new HttpError(404, `Workspace bundle "${command.bundleId}" not found for this thread.`)
    }
    return {
      bundle: {
        id: bundle.id,
        label: bundle.label,
        status: bundle.status,
        sourceRuntimeId: bundle.sourceRuntimeId,
        receivedFromRuntimeId: bundle.receivedFromRuntimeId,
        repositoryId: bundle.repositoryId,
        targetRepositoryId: bundle.targetRepositoryId,
        baseCommit: bundle.baseCommit,
        gitRepo: bundle.gitRepo ?? true,
        files: bundle.files,
        skippedFiles: bundle.skippedFiles ?? [],
        excludedSensitivePaths: bundle.excludedSensitivePaths,
        patchBytes: Buffer.byteLength(bundle.patchText),
        ...(command.action === 'inspect' && bundle.patchText
          ? { patchPreview: bundle.patchText.slice(0, 4000) }
          : {}),
        targetRuntimeId: bundle.targetRuntimeId,
        transferredAt: bundle.transferredAt,
        materializedPath: bundle.materializedPath,
        materializedMode: bundle.materializedMode,
        baseCommitMatched: bundle.baseCommitMatched,
        patchApplied: bundle.patchApplied,
        ...(bundle.patchError ? { patchError: bundle.patchError } : {}),
        createdAt: bundle.createdAt,
      },
    }
  }

  if (readOnly) {
    throw new HttpError(
      403,
      `[READ_ONLY] workspace_bundle.${command.action} requires write access.`,
    )
  }

  if (command.action === 'create') {
    const task = s.store.task(taskId)
    const root = await resolveToolCheckoutDir(s, taskId, command.checkoutId)
    const isGitRepo = await runExecFile('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd: root,
    })
      .then((r) => r.stdout.trim() === 'true')
      .catch(() => false)
    const headCommit = isGitRepo
      ? await runExecFile('git', ['rev-parse', 'HEAD'], { cwd: root })
          .then((r) => r.stdout.trim())
          .catch(() => '')
      : ''
    const baseCommit = isGitRepo ? headCommit || 'unborn' : 'non-git'
    const requestedPaths = command.paths?.map(normalizeRelPath).filter(Boolean)

    const candidates = new Map<
      string,
      { untracked: boolean; deleted: boolean; originalPath?: string; explicit?: boolean }
    >()

    if (isGitRepo) {
      let statusOut: string
      try {
        const res = await runExecFile('git', ['status', '--porcelain=v1', '-z', '-uall'], {
          cwd: root,
          maxBuffer: 8 * 1024 * 1024,
        })
        statusOut = res.stdout
      } catch (err) {
        throw new HttpError(
          500,
          `Failed to inspect git status for workspace bundle: ${err instanceof Error ? err.message : String(err)}`,
        )
      }
      for (const entry of parseGitPorcelainZ(statusOut)) {
        const rel = normalizeRelPath(entry.path)
        if (!rel) continue
        if (requestedPaths?.length && !matchesRequestedPath(rel, requestedPaths)) continue
        if (entry.untracked && command.includeUntracked === false) continue
        // In an unborn repository (no HEAD commit yet), package staged files as full contents
        // so materialization can recreate them cleanly without a base commit.
        const packageAsContent = entry.untracked || !headCommit
        candidates.set(rel, {
          untracked: packageAsContent,
          deleted: entry.deleted,
          ...(entry.originalPath ? { originalPath: normalizeRelPath(entry.originalPath) } : {}),
        })
      }
    }

    const excludedSensitiveSet = new Set<string>()
    const skippedFiles: Array<{ path: string; reason: string; bytes?: number }> = []

    if (requestedPaths?.length) {
      for (const req of requestedPaths) {
        if (isSensitiveBundlePath(req)) {
          excludedSensitiveSet.add(req)
          continue
        }
        const abs = resolveContainedPath(root, req)
        try {
          const info = await stat(abs)
          if (info.isDirectory()) {
            const walked: string[] = []
            await walkDirectoryFiles(root, abs, walked)
            for (const rel of walked) {
              if (!candidates.has(rel)) {
                candidates.set(rel, { untracked: true, deleted: false, explicit: true })
              }
            }
          } else if (info.isFile()) {
            if (!candidates.has(req)) {
              candidates.set(req, { untracked: true, deleted: false, explicit: true })
            }
          } else {
            skippedFiles.push({ path: req, reason: 'not_a_regular_file' })
          }
        } catch {
          if (!candidates.has(req)) {
            skippedFiles.push({ path: req, reason: 'not_found' })
          }
        }
      }
    }

    const files: WorkspaceBundleRecord['files'] = []
    const untrackedContents: Record<string, string> = {}
    const trackedPaths = new Set<string>()
    let untrackedTotalBytes = 0

    for (const [rel, meta] of candidates.entries()) {
      if (
        isSensitiveBundlePath(rel) ||
        (meta.originalPath && isSensitiveBundlePath(meta.originalPath))
      ) {
        excludedSensitiveSet.add(rel)
        continue
      }
      if (meta.deleted) {
        if (headCommit) {
          trackedPaths.add(rel)
          if (meta.originalPath) trackedPaths.add(meta.originalPath)
        }
        files.push({ path: rel, sha256: 'deleted', bytes: 0, untracked: false })
        continue
      }
      try {
        const abs = resolveContainedPath(root, rel)
        const info = await stat(abs)
        if (!info.isFile()) {
          skippedFiles.push({ path: rel, reason: 'not_a_regular_file' })
          continue
        }
        if (info.size > MAX_BUNDLE_FILE_BYTES) {
          skippedFiles.push({
            path: rel,
            reason: `exceeds_${Math.round(MAX_BUNDLE_FILE_BYTES / (1024 * 1024))}mb_file_limit`,
            bytes: info.size,
          })
          continue
        }
        const buf = await readFile(abs)
        const binary = isBinaryBuffer(buf)
        const sha256 = createHash('sha256').update(buf).digest('hex')
        if (meta.untracked) {
          if (untrackedTotalBytes + buf.byteLength > MAX_BUNDLE_UNTRACKED_TOTAL_BYTES) {
            skippedFiles.push({
              path: rel,
              reason: 'exceeds_bundle_total_size_limit',
              bytes: buf.byteLength,
            })
            continue
          }
          untrackedTotalBytes += buf.byteLength
          untrackedContents[rel] = buf.toString('base64')
        } else {
          trackedPaths.add(rel)
          if (meta.originalPath) trackedPaths.add(meta.originalPath)
        }
        files.push({
          path: rel,
          sha256,
          bytes: buf.byteLength,
          untracked: meta.untracked,
          ...(binary ? { binary: true } : {}),
        })
      } catch {
        if (!meta.untracked && headCommit) {
          trackedPaths.add(rel)
          if (meta.originalPath) trackedPaths.add(meta.originalPath)
          files.push({ path: rel, sha256: 'deleted', bytes: 0, untracked: false })
        } else {
          skippedFiles.push({ path: rel, reason: 'unreadable' })
        }
      }
    }

    const patchText =
      isGitRepo && headCommit && trackedPaths.size > 0
        ? await runExecFile('git', ['diff', '--binary', 'HEAD', '--', ...trackedPaths], {
            cwd: root,
            maxBuffer: 16 * 1024 * 1024,
          })
            .then((r) => r.stdout)
            .catch((err) => {
              throw new HttpError(
                500,
                `Failed to build git diff for workspace bundle: ${err instanceof Error ? err.message : String(err)}`,
              )
            })
        : ''

    const excludedSensitivePaths = [...excludedSensitiveSet]
    const id = `bundle_${randomUUID().slice(0, 12)}`
    const record: WorkspaceBundleRecord = {
      id,
      taskId,
      sourceRuntimeId: s.runtimeId,
      repositoryId: task.repositoryId,
      baseCommit,
      gitRepo: isGitRepo,
      ...(command.label ? { label: command.label } : {}),
      files,
      patchText,
      untrackedContents,
      excludedSensitivePaths,
      ...(skippedFiles.length ? { skippedFiles } : {}),
      createdAt: new Date().toISOString(),
      status: 'created',
    }
    store.bundles.set(id, record)
    const op = store.createOperation({
      taskId,
      kind: 'workspace_bundle_create',
      title: `Created workspace bundle ${id}`,
      status: 'succeeded',
      expectedRevision: baseCommit,
      result: {
        bundleId: id,
        fileCount: files.length,
        skippedCount: skippedFiles.length,
        excludedSensitivePaths,
      },
    })
    return {
      bundleId: id,
      operationId: op.id,
      baseCommit,
      gitRepo: isGitRepo,
      fileCount: files.length,
      excludedSensitivePaths,
      skippedFiles,
      patchBytes: Buffer.byteLength(patchText),
    }
  }

  if (!command.bundleId) {
    throw new HttpError(400, `Provide bundleId for action="${command.action}".`)
  }
  const bundle = store.bundles.get(command.bundleId)
  if (!bundle || !canAccessBundle(s, taskId, bundle)) {
    throw new HttpError(404, `Workspace bundle "${command.bundleId}" not found for this thread.`)
  }

  if (command.action === 'transfer') {
    if (!command.targetRuntimeId) {
      throw new HttpError(400, 'Provide targetRuntimeId for action="transfer".')
    }
    const computer = studioComputer(s, command.targetRuntimeId, taskId)
    if (!computer) {
      throw new HttpError(
        404,
        `Paired computer "${command.targetRuntimeId}" is unavailable. Open Studio and refresh paired connections, or inspect studio_discover.`,
      )
    }

    if (computer.id === 'local') {
      const now = new Date().toISOString()
      bundle.targetRuntimeId = s.runtimeId
      bundle.targetRepositoryId = command.targetRepositoryId
      bundle.status = 'transferred'
      bundle.transferredAt = now
      const op = store.createOperation({
        taskId,
        kind: 'workspace_bundle_transfer',
        title: `Prepared bundle ${bundle.id} on local runtime`,
        status: 'succeeded',
        expectedRevision: bundle.baseCommit,
        result: {
          bundleId: bundle.id,
          targetRuntimeId: s.runtimeId,
          fileCount: bundle.files.length,
          local: true,
        },
      })
      return {
        ok: true as const,
        bundleId: bundle.id,
        operationId: op.id,
        targetRuntimeId: s.runtimeId,
        targetComputerName: 'This computer',
        status: bundle.status,
        transferredAt: now,
        local: true as const,
        note: 'Bundle is ready on this computer with sensitive files stripped.',
      }
    }

    const peer = computer.peer
    if (!peer) {
      throw new HttpError(
        404,
        `Paired computer "${command.targetRuntimeId}" has no active peer connection.`,
      )
    }

    // Defensively ensure no sensitive paths cross the wire.
    const sanitizedFiles = bundle.files.filter((entry) => !isSensitiveBundlePath(entry.path))
    const sanitizedUntracked: Record<string, string> = {}
    for (const [rel, b64] of Object.entries(bundle.untrackedContents)) {
      if (!isSensitiveBundlePath(rel)) sanitizedUntracked[rel] = b64
    }
    const payload = {
      id: bundle.id,
      sourceTaskId: bundle.taskId,
      sourceRuntimeId: bundle.sourceRuntimeId,
      repositoryId: bundle.repositoryId,
      baseCommit: bundle.baseCommit,
      ...(bundle.gitRepo !== undefined ? { gitRepo: bundle.gitRepo } : {}),
      ...(bundle.label ? { label: bundle.label } : {}),
      ...(command.targetRepositoryId ? { targetRepositoryId: command.targetRepositoryId } : {}),
      files: sanitizedFiles,
      patchText: bundle.patchText,
      untrackedContents: sanitizedUntracked,
      excludedSensitivePaths: bundle.excludedSensitivePaths,
      ...(bundle.skippedFiles?.length ? { skippedFiles: bundle.skippedFiles } : {}),
      createdAt: bundle.createdAt,
    }

    const client = createRuntimeClient(peer.connection)
    const responseSchema = Schema.Struct({
      ok: Schema.Boolean,
      bundleId: Schema.String,
      runtimeId: Schema.String,
      receivedAt: Schema.String,
      fileCount: Schema.Number,
    })
    let receipt: typeof responseSchema.Type
    try {
      receipt = await runClientEffect(
        client.requestEffect('/api/studio/workspace-bundle/receive', payload, responseSchema, {
          method: 'POST',
          timeoutMs: 60_000,
        }),
      )
    } catch (error) {
      if (error instanceof RuntimeRequestError) {
        if (error.status === 404 && error.message === 'Endpoint not found') {
          throw new HttpError(
            501,
            `Paired computer ${peer.name} does not advertise workspaceBundlePeerTransferSupported yet. Update that computer's Dovo runtime to receive workspace bundles.`,
          )
        }
        throw new HttpError(error.status ?? 502, `Paired computer ${peer.name}: ${error.message}`)
      }
      throw new HttpError(
        502,
        `Failed to transfer workspace bundle to ${peer.name}: ${error instanceof Error ? error.message : String(error)}`,
      )
    }

    bundle.targetRuntimeId = receipt.runtimeId
    bundle.targetRepositoryId = command.targetRepositoryId
    bundle.status = 'transferred'
    bundle.transferredAt = receipt.receivedAt
    const op = store.createOperation({
      taskId,
      kind: 'workspace_bundle_transfer',
      title: `Transferred bundle ${bundle.id} to ${peer.name}`,
      status: 'succeeded',
      expectedRevision: bundle.baseCommit,
      result: {
        bundleId: bundle.id,
        targetRuntimeId: receipt.runtimeId,
        targetComputerName: peer.name,
        fileCount: receipt.fileCount,
        receivedAt: receipt.receivedAt,
      },
    })
    return {
      ok: true as const,
      bundleId: bundle.id,
      operationId: op.id,
      targetRuntimeId: receipt.runtimeId,
      targetComputerName: peer.name,
      receivedAt: receipt.receivedAt,
      status: bundle.status,
      note: `Bundle transferred to ${peer.name} with sensitive files stripped. Credentials and pairings are never transferred.`,
    }
  }

  if (command.action === 'materialize') {
    if (bundle.materializedPath && !command.force) {
      const stillPresent = await stat(bundle.materializedPath)
        .then((st) => st.isDirectory())
        .catch(() => false)
      if (stillPresent) {
        return {
          ok: true as const,
          bundleId: bundle.id,
          materializedPath: bundle.materializedPath,
          mode: bundle.materializedMode ?? 'patch-only',
          alreadyMaterialized: true as const,
          baseCommitMatched: bundle.baseCommitMatched,
          patchApplied: bundle.patchApplied,
          ...(bundle.patchError ? { patchError: bundle.patchError } : {}),
          fileCount: bundle.files.length,
        }
      }
    }
    if (bundle.materializedPath) {
      await cleanupBundleMaterialization(bundle)
    }

    let candidateRepoDir: string | undefined
    if (command.checkoutId) {
      candidateRepoDir = await resolveToolCheckoutDir(s, taskId, command.checkoutId)
    } else {
      const targetRepoId = command.targetRepositoryId ?? bundle.targetRepositoryId
      if (targetRepoId) {
        const repo = s.store.get().repositories.find((r) => r.id === targetRepoId)
        if (!repo?.path) {
          throw new HttpError(404, `Target repository "${targetRepoId}" not found on this runtime.`)
        }
        candidateRepoDir = resolve(repo.path)
      } else {
        candidateRepoDir =
          (await s.checkouts.reviewDirectory(taskId).catch(() => undefined)) ??
          s.store.get().repositories.find((r) => r.id === bundle.repositoryId)?.path
      }
    }

    const repoTopLevel = candidateRepoDir
      ? await runExecFile('git', ['rev-parse', '--show-toplevel'], { cwd: candidateRepoDir })
          .then((r) => r.stdout.trim())
          .catch(() => undefined)
      : undefined

    const parentTemp = await mkdtemp(join(tmpdir(), `dovo-bundle-${bundle.id}-`))

    if (repoTopLevel && bundle.gitRepo !== false) {
      const workDir = join(parentTemp, 'workspace')
      let checkoutRef: string | undefined
      let baseCommitMatched = false
      if (bundle.baseCommit && bundle.baseCommit !== 'unborn' && bundle.baseCommit !== 'non-git') {
        const hasBase = await runExecFile(
          'git',
          ['cat-file', '-e', `${bundle.baseCommit}^{commit}`],
          {
            cwd: repoTopLevel,
          },
        )
          .then(() => true)
          .catch(() => false)
        if (hasBase) {
          checkoutRef = bundle.baseCommit
          baseCommitMatched = true
        }
      }
      if (!checkoutRef) {
        const hasHead = await runExecFile('git', ['rev-parse', '--verify', 'HEAD'], {
          cwd: repoTopLevel,
        })
          .then(() => true)
          .catch(() => false)
        if (hasHead) checkoutRef = 'HEAD'
      }

      if (checkoutRef) {
        try {
          await runExecFile('git', ['worktree', 'add', '--detach', workDir, checkoutRef], {
            cwd: repoTopLevel,
          })
          let patchApplied = true
          let patchError: string | undefined
          if (bundle.patchText.trim()) {
            const applied = await applyGitPatch(workDir, bundle.patchText)
            patchApplied = applied.ok
            if (!applied.ok) {
              patchError = applied.error
              await writeFile(join(workDir, '.dovo-bundle.patch'), bundle.patchText, 'utf8')
            }
          }
          for (const [rel, b64] of Object.entries(bundle.untrackedContents)) {
            if (isSensitiveBundlePath(rel)) continue
            await writeContainedBundleFile(workDir, rel, Buffer.from(b64, 'base64'))
          }
          bundle.materializedPath = workDir
          bundle.materializedMode = 'worktree'
          bundle.materializedWorktreeRepoRoot = repoTopLevel
          bundle.baseCommitMatched = baseCommitMatched
          bundle.patchApplied = patchApplied
          bundle.patchError = patchError
          bundle.status = 'materialized'
          store.bundles.set(bundle.id, { ...bundle })
          return {
            ok: true as const,
            bundleId: bundle.id,
            materializedPath: workDir,
            mode: 'worktree' as const,
            baseCommitMatched,
            patchApplied,
            ...(patchError ? { patchError } : {}),
            fileCount: bundle.files.length,
          }
        } catch (err) {
          await runExecFile('git', ['worktree', 'remove', '--force', workDir], {
            cwd: repoTopLevel,
          }).catch(() => undefined)
          await rm(parentTemp, { recursive: true, force: true }).catch(() => undefined)
          throw new HttpError(
            500,
            `Failed to materialize workspace bundle worktree: ${err instanceof Error ? err.message : String(err)}`,
          )
        }
      }
    }

    // Fallback when no git repository or HEAD commit is available: write untracked files + patch file.
    for (const [rel, b64] of Object.entries(bundle.untrackedContents)) {
      if (isSensitiveBundlePath(rel)) continue
      await writeContainedBundleFile(parentTemp, rel, Buffer.from(b64, 'base64'))
    }
    if (bundle.patchText) {
      await writeFile(join(parentTemp, 'bundle.patch'), bundle.patchText, 'utf8')
    }
    bundle.materializedPath = parentTemp
    bundle.materializedMode = 'patch-only'
    bundle.baseCommitMatched = false
    bundle.patchApplied = !bundle.patchText
    bundle.status = 'materialized'
    store.bundles.set(bundle.id, { ...bundle })
    return {
      ok: true as const,
      bundleId: bundle.id,
      materializedPath: parentTemp,
      mode: 'patch-only' as const,
      baseCommitMatched: false,
      patchApplied: !bundle.patchText,
      fileCount: bundle.files.length,
    }
  }

  // release
  await cleanupBundleMaterialization(bundle)
  bundle.status = 'released'
  store.bundles.delete(bundle.id)
  return { ok: true as const, bundleId: bundle.id, released: true }
}

async function evaluateWatchCondition(
  s: Services,
  taskId: string,
  cond: WatchCondition,
): Promise<{ matched: boolean; currentState: string }> {
  const store = agentPrimitiveStore(s)
  if (cond.source === 'thread') {
    if (cond.runtimeId && cond.runtimeId !== 'local' && cond.runtimeId !== s.runtimeId) {
      const watched = s.threadWatch
        .list(taskId)
        .find((entry) => entry.threadId === cond.targetId && entry.runtimeId === cond.runtimeId)
      const currentState = watched?.snapshot?.status ?? watched?.status ?? 'missing'
      const wanted = cond.state ?? 'done'
      return { matched: currentState === wanted, currentState }
    }
    const target = s.store.get().tasks.find((t) => t.id === cond.targetId)
    const currentState = target?.status ?? 'missing'
    const wanted = cond.state ?? 'done'
    return { matched: currentState === wanted, currentState }
  }
  if (cond.source === 'operation') {
    const op = store.operations.get(cond.targetId)
    const currentState = op && op.taskId === taskId ? op.status : 'missing'
    const wanted = cond.state ?? 'succeeded'
    return {
      matched:
        cond.state !== undefined
          ? currentState === wanted
          : ['succeeded', 'failed', 'cancelled'].includes(currentState),
      currentState,
    }
  }
  if (cond.source === 'device') {
    const res = s.deviceReservations.get(cond.targetId)
    const currentState = res ? `reserved:${res.ownerTaskId}` : 'available'
    const wanted = cond.state ?? 'available'
    return { matched: currentState === wanted, currentState }
  }
  if (cond.source === 'pipeline') {
    if (cond.targetId === '*' || cond.targetId === 'any') {
      const counts = s.pipelineWatch.counts(taskId)
      const currentState = counts.failures > 0 ? 'failed' : counts.active > 0 ? 'running' : 'idle'
      return {
        matched: Boolean(cond.state ? currentState === cond.state : currentState !== 'running'),
        currentState,
      }
    }
    try {
      const { watches } = await s.pipelineWatch.manage({ taskId, action: 'status' })
      const match = watches.find(
        (w) =>
          w.runId === cond.targetId ||
          w.url === cond.targetId ||
          Boolean(w.url && w.url.endsWith(`/${cond.targetId}`)),
      )
      if (!match) {
        return { matched: cond.state === 'missing', currentState: 'missing' }
      }
      const currentState = match.status
      return {
        matched: Boolean(cond.state ? currentState === cond.state : currentState !== 'watching'),
        currentState,
      }
    } catch {
      const counts = s.pipelineWatch.counts(taskId)
      const currentState = counts.failures > 0 ? 'failed' : counts.active > 0 ? 'running' : 'idle'
      return {
        matched: Boolean(cond.state ? currentState === cond.state : currentState !== 'running'),
        currentState,
      }
    }
  }
  if (cond.source === 'pull_request') {
    if (cond.targetId === '*' || cond.targetId === 'any') {
      const counts = s.pullRequestWatch.counts(taskId)
      const currentState =
        counts.failures > 0 ? 'attention' : counts.active > 0 ? 'watching' : 'idle'
      return {
        matched: Boolean(cond.state ? currentState === cond.state : counts.failures > 0),
        currentState,
      }
    }
    try {
      const { watches } = await s.pullRequestWatch.manage({ taskId, action: 'status' })
      const normalizedTarget = cond.targetId.replace(/^#/, '')
      const match = watches.find(
        (w) => String(w.number) === normalizedTarget || w.url === cond.targetId,
      )
      if (!match) {
        return { matched: cond.state === 'missing', currentState: 'missing' }
      }
      const currentState = match.status
      return {
        matched: Boolean(cond.state ? currentState === cond.state : currentState !== 'watching'),
        currentState,
      }
    } catch {
      const counts = s.pullRequestWatch.counts(taskId)
      const currentState =
        counts.failures > 0 ? 'attention' : counts.active > 0 ? 'watching' : 'idle'
      return {
        matched: Boolean(cond.state ? currentState === cond.state : counts.failures > 0),
        currentState,
      }
    }
  }
  // mcp_event
  try {
    const row = s.db
      .prepare('SELECT value FROM mcp_event_subscriptions WHERE task_id = ? AND id = ?')
      .get(taskId, cond.targetId) as { value: string } | undefined
    if (!row) {
      return { matched: cond.state === 'missing', currentState: 'missing' }
    }
    const sub = JSON.parse(row.value) as { terminated?: boolean; inbox?: unknown[] }
    const currentState = sub.terminated
      ? 'terminated'
      : (sub.inbox?.length ?? 0) > 0
        ? 'event_available'
        : 'pending'
    return {
      matched: Boolean(
        cond.state
          ? currentState === cond.state
          : currentState === 'event_available' || currentState === 'terminated',
      ),
      currentState,
    }
  } catch {
    return { matched: false, currentState: 'missing' }
  }
}

async function evaluateWatchSubscription(s: Services, sub: WatchSubscription) {
  const snapshot = await Promise.all(
    sub.conditions.map(async (condition) => ({
      condition,
      ...(await evaluateWatchCondition(s, sub.taskId, condition)),
    })),
  )
  const matched =
    sub.conditions.length > 0 &&
    (sub.mode === 'all'
      ? snapshot.every((item) => item.matched)
      : snapshot.some((item) => item.matched))
  sub.lastSnapshot = snapshot
  sub.updatedAt = new Date().toISOString()
  if (matched && !sub.matchedAt) {
    sub.matchedAt = sub.updatedAt
    sub.cursor += 1
  }
  agentPrimitiveStore(s).watches.set(sub.id, { ...sub })
  return { matched, snapshot }
}

/** `watch`: Unified multi-condition durable event waits across CI, PRs, threads, operations, and devices. */
export async function runWatchTool(s: Services, taskId: string, raw: unknown, readOnly = false) {
  const command = decode(watchToolInputSchema, unwrapCommand(raw))
  const store = agentPrimitiveStore(s)

  if (command.action === 'list') {
    const items = [...store.watches.values()].filter((w) => w.taskId === taskId)
    return { taskId, count: items.length, watches: items }
  }

  if (command.action === 'subscribe') {
    if (readOnly) throw new HttpError(403, '[READ_ONLY] watch.subscribe requires write access.')
    if (!command.conditions?.length) {
      throw new HttpError(400, 'Provide at least one condition for watch.subscribe.')
    }
    const now = new Date().toISOString()
    const sub: WatchSubscription = {
      id: `watch_${randomUUID().slice(0, 12)}`,
      taskId,
      mode: command.mode ?? 'all',
      conditions: command.conditions,
      paused: false,
      cursor: 0,
      ackedCursor: 0,
      createdAt: now,
      updatedAt: now,
    }
    const evalResult = await evaluateWatchSubscription(s, sub)
    store.watches.set(sub.id, sub)
    return { watch: sub, ...evalResult }
  }

  if (!command.watchId) {
    throw new HttpError(400, `Provide watchId for action="${command.action}".`)
  }
  const sub = store.watches.get(command.watchId)
  if (!sub || sub.taskId !== taskId) {
    throw new HttpError(404, `Watch "${command.watchId}" not found for this thread.`)
  }

  if (command.action === 'read') {
    const evalResult = await evaluateWatchSubscription(s, sub)
    return { watch: sub, ...evalResult }
  }

  if (command.action === 'wait') {
    const deadline = Date.now() + Math.min(command.timeoutMs ?? 5000, 60_000)
    let evalResult = await evaluateWatchSubscription(s, sub)
    while (!evalResult.matched && !sub.paused && Date.now() < deadline) {
      const remainingMs = Math.max(1, deadline - Date.now())
      // Event-driven wait on RuntimeCommit / ThreadWatch / DurableWait wakeups (no 250ms SQLite busy-polling).
      const wakeReason = await s.durableWaits.waitForSignal({
        topics: ['workspace', 'operation-journal', 'durable-waits', 'thread-watch', '*'],
        timeoutMs: remainingMs,
      })
      evalResult = await evaluateWatchSubscription(s, sub)
      if (wakeReason === 'timeout' || wakeReason === 'aborted') break
    }
    return { watch: sub, ...evalResult, timedOut: !evalResult.matched }
  }

  if (readOnly) {
    throw new HttpError(403, `[READ_ONLY] watch.${command.action} requires write access.`)
  }

  if (command.action === 'ack') {
    sub.ackedCursor = Math.max(sub.ackedCursor, command.cursor ?? sub.cursor)
    sub.updatedAt = new Date().toISOString()
    store.watches.set(sub.id, { ...sub })
    return { watch: sub }
  }
  if (command.action === 'pause') {
    sub.paused = true
    sub.updatedAt = new Date().toISOString()
    store.watches.set(sub.id, { ...sub })
    return { watch: sub }
  }
  if (command.action === 'resume') {
    sub.paused = false
    sub.updatedAt = new Date().toISOString()
    store.watches.set(sub.id, { ...sub })
    return { watch: sub, ...(await evaluateWatchSubscription(s, sub)) }
  }
  // unsubscribe
  store.watches.delete(sub.id)
  return { ok: true as const, watchId: sub.id, unsubscribed: true }
}

type BrowserStepCommand = Parameters<Services['browsers']['agentCommand']>[1]

function toBrowserStepCommand(step: Record<string, unknown>): BrowserStepCommand | null {
  const action = typeof step.action === 'string' ? step.action : ''
  if (action === 'navigate' && typeof step.url === 'string') {
    return { action: 'navigate', url: step.url }
  }
  if (action === 'click' && typeof step.selector === 'string') {
    return { action: 'click', selector: step.selector }
  }
  if (action === 'fill' && typeof step.selector === 'string' && typeof step.text === 'string') {
    return { action: 'fill', selector: step.selector, text: step.text }
  }
  if (action === 'hover' && typeof step.selector === 'string') {
    return { action: 'hover', selector: step.selector }
  }
  if (action === 'key' && typeof step.key === 'string') {
    return {
      action: 'key',
      key: step.key,
      ...(typeof step.selector === 'string' ? { selector: step.selector } : {}),
    }
  }
  if (action === 'scroll' && typeof step.deltaY === 'number') {
    return {
      action: 'scroll',
      deltaY: step.deltaY,
      ...(typeof step.selector === 'string' ? { selector: step.selector } : {}),
    }
  }
  if (action === 'reload' || action === 'back' || action === 'forward' || action === 'snapshot') {
    return { action }
  }
  return null
}

/** `ui_flow`: Record, run, assert, capture, compare, and export repeatable UI verification flows. */
export async function runUiFlowTool(s: Services, taskId: string, raw: unknown, readOnly = false) {
  const command = decode(uiFlowToolInputSchema, unwrapCommand(raw))
  const store = agentPrimitiveStore(s)

  if (command.action === 'list') {
    const flows = [...store.uiFlows.values()].filter((f) => f.taskId === taskId)
    return { taskId, count: flows.length, flows }
  }

  if (command.action === 'compare') {
    if (!command.beforePath || !command.afterPath) {
      throw new HttpError(400, 'Provide beforePath and afterPath for ui_flow.compare.')
    }
    const root = await resolveToolCheckoutDir(s, taskId)
    const beforeBuf = await readFile(resolveContainedPath(root, command.beforePath))
    const afterBuf = await readFile(resolveContainedPath(root, command.afterPath))
    const diff = compareImages(beforeBuf, afterBuf)
    const evidence = store.recordEvidence({
      taskId,
      kind: 'screenshot',
      producer: 'ui_flow.compare',
      runtimeId: s.runtimeId,
      summary: diff.identical
        ? diff.mode === 'pixel'
          ? `Screenshots are pixel-identical (${diff.beforeWidth}x${diff.beforeHeight})`
          : 'Screenshots are byte-identical'
        : diff.mode === 'pixel'
          ? `Visual difference detected: ${diff.differentPixels}/${diff.totalPixels} pixels changed (${Math.round(diff.diffRatio * 10000) / 100}%)`
          : `Visual difference detected (${Math.round(diff.diffRatio * 10000) / 100}% bytes changed)`,
      data: {
        beforePath: command.beforePath,
        afterPath: command.afterPath,
        ...diff,
      },
    })
    return {
      ...diff,
      evidenceId: evidence.id,
    }
  }

  if (command.action === 'record') {
    if (readOnly) throw new HttpError(403, '[READ_ONLY] ui_flow.record requires write access.')
    const now = new Date().toISOString()
    const id = command.flowId ?? `flow_${randomUUID().slice(0, 12)}`
    const record = {
      id,
      taskId,
      name: command.name ?? 'UI verification flow',
      target: command.target ?? ('browser' as const),
      targetId: command.targetId,
      steps: command.steps ?? [],
      assertions: command.assertions ?? [],
      createdAt: now,
      updatedAt: now,
    }
    store.uiFlows.set(id, record)
    return { flow: record }
  }

  if (!command.flowId) {
    throw new HttpError(400, `Provide flowId for ui_flow.${command.action}.`)
  }
  const flow = store.uiFlows.get(command.flowId)
  if (!flow || flow.taskId !== taskId) {
    throw new HttpError(404, `UI flow "${command.flowId}" not found for this thread.`)
  }

  if (command.action === 'read' || command.action === 'export') {
    return { flow, exportedAt: new Date().toISOString() }
  }

  if (readOnly) {
    throw new HttpError(403, `[READ_ONLY] ui_flow.${command.action} requires write access.`)
  }

  // run / replay / assert / capture — execute honestly; never fabricate passed:true.
  const assertions = command.assertions ?? flow.assertions
  const results: Array<{ kind: string; passed: boolean; detail: string }> = []
  let stepsExecuted = 0
  let executionError: string | undefined
  let capturedScreenshotBytes: number | undefined

  if (flow.target === 'browser' || flow.target === 'studio_browser') {
    const resourceId = flow.target === 'studio_browser' ? flow.targetId : undefined
    const authorize = () => {
      s.browserTakeover.assertAgentAllowed(taskId)
      if (resourceId) s.browserTakeover.assertAgentAllowed(resourceId)
    }
    authorize()
    try {
      if (command.action === 'run' || command.action === 'replay') {
        for (const step of flow.steps) {
          const browserCmd = toBrowserStepCommand(step)
          if (!browserCmd) {
            const actionLabel = typeof step.action === 'string' ? step.action : 'unknown'
            throw new Error(`Unsupported browser step action: ${actionLabel}`)
          }
          await s.browsers.agentCommand(taskId, browserCmd, authorize, resourceId)
          stepsExecuted += 1
        }
      }

      if (command.action === 'capture') {
        const shot = (await s.browsers.agentCommand(
          taskId,
          { action: 'screenshot' },
          authorize,
          resourceId,
        )) as { image?: string; url?: string }
        capturedScreenshotBytes = shot.image ? Buffer.from(shot.image, 'base64').byteLength : 0
      }

      for (const a of assertions) {
        if (a.kind === 'screenshot_matches') {
          const shot = (await s.browsers.agentCommand(
            taskId,
            { action: 'screenshot' },
            authorize,
            resourceId,
          )) as { image?: string }
          const actualHash = shot.image
            ? createHash('sha256').update(Buffer.from(shot.image, 'base64')).digest('hex')
            : ''
          const passed = a.expected ? actualHash === a.expected : Boolean(actualHash)
          results.push({
            kind: a.kind,
            passed,
            detail: a.expected
              ? passed
                ? `Screenshot sha256 matched ${a.expected.slice(0, 12)}`
                : `Screenshot sha256 ${actualHash.slice(0, 12)} did not match expected ${a.expected.slice(0, 12)}`
              : `Captured screenshot sha256 ${actualHash.slice(0, 12)}`,
          })
          continue
        }
        if (a.kind === 'no_console_errors') {
          const snap = (await s.browsers.agentCommand(
            taskId,
            { action: 'snapshot' },
            authorize,
            resourceId,
          )) as { events?: Array<{ kind?: string; detail?: string }> }
          const consoleErrors = (snap.events ?? []).filter(
            (e) => e.kind === 'console_error' || e.kind === 'pageerror',
          )
          results.push({
            kind: a.kind,
            passed: consoleErrors.length === 0,
            detail:
              consoleErrors.length === 0
                ? 'No console or page errors observed'
                : `${consoleErrors.length} console/page error(s): ${consoleErrors
                    .map((e) => e.detail ?? e.kind)
                    .join('; ')
                    .slice(0, 240)}`,
          })
          continue
        }
        const evalRes = (await s.browsers.agentCommand(
          taskId,
          {
            action: 'evaluate',
            script: `(() => {
              const kind = ${JSON.stringify(a.kind)};
              const selector = ${JSON.stringify(a.selector ?? '')};
              const expected = ${JSON.stringify(a.expected ?? '')};
              if (kind === 'url_matches') {
                const href = location.href;
                let matched = false;
                try { matched = new RegExp(expected).test(href); } catch { matched = href.includes(expected); }
                return { passed: matched, detail: matched ? 'URL matched ' + href : 'URL ' + href + ' did not match ' + expected };
              }
              const el = selector ? document.querySelector(selector) : null;
              if (kind === 'element_absent') {
                return { passed: !el, detail: !el ? 'Element absent: ' + selector : 'Element still present: ' + selector };
              }
              if (!el) {
                return { passed: false, detail: 'Element not found: ' + selector };
              }
              if (kind === 'element_visible') {
                const rect = el.getBoundingClientRect();
                const style = getComputedStyle(el);
                const visible = rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
                return { passed: visible, detail: visible ? 'Element visible: ' + selector : 'Element hidden: ' + selector };
              }
              if (kind === 'text_equals') {
                const actual = (el.textContent || '').trim();
                const passed = actual === expected.trim();
                return { passed, detail: passed ? 'Text matched' : 'Expected "' + expected.trim() + '", got "' + actual.slice(0, 120) + '"' };
              }
              if (kind === 'value_equals') {
                const actual = 'value' in el ? String(el.value ?? '') : '';
                const passed = actual === expected;
                return { passed, detail: passed ? 'Value matched' : 'Expected "' + expected + '", got "' + actual.slice(0, 120) + '"' };
              }
              return { passed: false, detail: 'Unsupported assertion kind: ' + kind };
            })()`,
          },
          authorize,
          resourceId,
        )) as { result?: { passed?: boolean; detail?: string } }
        results.push({
          kind: a.kind,
          passed: Boolean(evalRes.result?.passed),
          detail: evalRes.result?.detail ?? 'Browser assertion returned no result',
        })
      }
    } catch (error) {
      executionError = error instanceof Error ? error.message : String(error)
      for (const a of assertions.slice(results.length)) {
        results.push({
          kind: a.kind,
          passed: false,
          detail: `Browser execution failed: ${executionError.slice(0, 240)}`,
        })
      }
    }
  } else if (flow.target === 'device') {
    const deviceId = flow.targetId?.trim()
    if (!deviceId) {
      executionError = 'Device UI flow requires targetId set to the target device ID.'
      for (const a of assertions) {
        results.push({ kind: a.kind, passed: false, detail: executionError })
      }
    } else {
      const DEVICE_ACTIONS = new Set([
        'boot',
        'shutdown',
        'open',
        'screenshot',
        'accessibility',
        'launch',
        'relaunch',
        'portrait',
        'landscape',
        'light',
        'dark',
        'readiness',
        'ui_snapshot',
        'ui_tap',
        'ui_wait',
        'deep-link',
        'stop',
      ])
      const authorize = () => {}
      const runDeviceAction = async (
        action: string,
        extra: {
          label?: string
          byId?: boolean
          timeoutMs?: number
          url?: string
          bundleId?: string
        } = {},
      ) =>
        await s.deviceHosts.action(
          {
            taskId,
            id: deviceId,
            action: action as Parameters<typeof s.deviceHosts.action>[0]['action'],
            ...extra,
          },
          true,
          undefined,
          authorize,
        )
      try {
        if (command.action === 'run' || command.action === 'replay') {
          for (const step of flow.steps) {
            const rawAction = typeof step.action === 'string' ? step.action : ''
            const mappedAction =
              rawAction === 'tap' || rawAction === 'click'
                ? 'ui_tap'
                : rawAction === 'wait'
                  ? 'ui_wait'
                  : rawAction === 'navigate' || rawAction === 'goto'
                    ? 'deep-link'
                    : rawAction
            if (!DEVICE_ACTIONS.has(mappedAction)) {
              throw new Error(`Unsupported device step action: ${rawAction || 'unknown'}`)
            }
            const label =
              typeof step.label === 'string'
                ? step.label
                : typeof step.selector === 'string'
                  ? step.selector
                  : undefined
            const byId = typeof step.byId === 'boolean' ? step.byId : undefined
            const timeoutMs =
              typeof step.timeoutMs === 'number' && Number.isFinite(step.timeoutMs)
                ? Math.max(1, Math.min(20_000, Math.round(step.timeoutMs)))
                : undefined
            const url = typeof step.url === 'string' ? step.url : undefined
            const bundleId = typeof step.bundleId === 'string' ? step.bundleId : undefined
            await runDeviceAction(mappedAction, {
              ...(label ? { label } : {}),
              ...(byId !== undefined ? { byId } : {}),
              ...(timeoutMs !== undefined ? { timeoutMs } : {}),
              ...(url ? { url } : {}),
              ...(bundleId ? { bundleId } : {}),
            })
            stepsExecuted += 1
          }
        }

        if (command.action === 'capture') {
          const shot = await runDeviceAction('screenshot')
          capturedScreenshotBytes = shot.image ? Buffer.from(shot.image, 'base64').byteLength : 0
        }

        let cachedNodes:
          | Array<{ label?: string; identifier?: string; enabled: boolean }>
          | undefined
        const readNodes = async () => {
          if (cachedNodes) return cachedNodes
          const snap = await runDeviceAction('ui_snapshot')
          cachedNodes = snap.nodes ?? []
          return cachedNodes
        }

        for (const a of assertions) {
          if (a.kind === 'screenshot_matches') {
            const shot = await runDeviceAction('screenshot')
            const actualHash = shot.image
              ? createHash('sha256').update(Buffer.from(shot.image, 'base64')).digest('hex')
              : ''
            const passed = a.expected ? actualHash === a.expected : Boolean(actualHash)
            results.push({
              kind: a.kind,
              passed,
              detail: a.expected
                ? passed
                  ? `Device screenshot sha256 matched ${a.expected.slice(0, 12)}`
                  : `Device screenshot sha256 ${actualHash.slice(0, 12)} did not match expected ${a.expected.slice(0, 12)}`
                : `Captured device screenshot sha256 ${actualHash.slice(0, 12)}`,
            })
            continue
          }
          if (
            a.kind === 'element_visible' ||
            a.kind === 'element_absent' ||
            a.kind === 'text_equals'
          ) {
            const nodes = await readNodes()
            const target = (a.selector || a.expected || '').trim()
            const needle = target.toLowerCase()
            const matched = nodes.find((node) => {
              const label = (node.label ?? '').trim()
              const ident = (node.identifier ?? '').trim()
              if (a.kind === 'text_equals') {
                return label === (a.expected ?? target).trim()
              }
              return label.toLowerCase().includes(needle) || ident.toLowerCase().includes(needle)
            })
            if (a.kind === 'element_absent') {
              results.push({
                kind: a.kind,
                passed: !matched,
                detail: !matched
                  ? `Device UI element absent: ${target}`
                  : `Device UI element still present: ${matched.label ?? matched.identifier ?? target}`,
              })
            } else {
              results.push({
                kind: a.kind,
                passed: Boolean(matched),
                detail: matched
                  ? `Device UI matched "${matched.label ?? matched.identifier ?? target}"`
                  : `Device UI element not found: ${target}`,
              })
            }
            continue
          }
          results.push({
            kind: a.kind,
            passed: false,
            detail: `Unsupported device assertion kind: ${a.kind}`,
          })
        }
      } catch (error) {
        executionError = error instanceof Error ? error.message : String(error)
        for (const a of assertions.slice(results.length)) {
          results.push({
            kind: a.kind,
            passed: false,
            detail: `Device execution failed: ${executionError.slice(0, 240)}`,
          })
        }
      }
    }
  } else {
    executionError = `Target "${flow.target}" cannot execute automated DOM steps/assertions via ui_flow; use the dedicated studio_ui tool and ui_flow.compare for visual diffs.`
    for (const a of assertions) {
      results.push({
        kind: a.kind,
        passed: false,
        detail: executionError,
      })
    }
  }

  const passedCount = results.filter((r) => r.passed).length
  const failedCount = results.filter((r) => !r.passed).length
  const evidence = store.recordEvidence({
    taskId,
    kind: flow.target === 'device' ? 'device_log' : 'browser_trace',
    producer: `ui_flow.${command.action}`,
    runtimeId: s.runtimeId,
    summary: executionError
      ? `UI flow "${flow.name}" failed on ${flow.target}: ${executionError.slice(0, 140)}`
      : `UI flow "${flow.name}": ${passedCount} passed, ${failedCount} failed on ${flow.target}`,
    data: {
      flowId: flow.id,
      target: flow.target,
      stepsExecuted,
      stepCount: flow.steps.length,
      results,
      ...(executionError ? { executionError } : {}),
      ...(capturedScreenshotBytes !== undefined ? { capturedScreenshotBytes } : {}),
    },
  })
  flow.lastRun = {
    at: new Date().toISOString(),
    passed: passedCount,
    failed: failedCount,
    results,
    evidenceIds: [evidence.id],
  }
  flow.updatedAt = flow.lastRun.at
  store.uiFlows.set(flow.id, { ...flow })
  return {
    ok: !executionError && failedCount === 0,
    flowId: flow.id,
    name: flow.name,
    target: flow.target,
    stepsExecuted,
    passed: passedCount,
    failed: failedCount,
    results,
    evidenceId: evidence.id,
    ...(executionError ? { error: executionError } : {}),
    ...(capturedScreenshotBytes !== undefined ? { capturedScreenshotBytes } : {}),
    ...(command.pullNumber
      ? {
          prArtifactHint: `Use forge_work action="prepare_artifact" with number=${command.pullNumber} to prepare attaching captured evidence.`,
        }
      : {}),
  }
}

function resolveRoomMember(
  s: Services,
  taskId: string,
  members: ReadonlyArray<{ botId: string; runtimeId: string; displayName: string }>,
) {
  const direct = members.find((m) => m.botId === taskId)
  if (direct) return direct
  const task = s.store.get().tasks.find((t) => t.id === taskId)
  const parentId = parentTaskOf(task)
  if (parentId) {
    const parentMember = members.find((m) => m.botId === parentId && m.runtimeId === s.runtimeId)
    if (parentMember) return parentMember
  }
  return undefined
}

/** `room`: Scoped Bot Room participation, versioned CAS shared state, and expiring claim leases.
 * Room creation and membership remain paired-owner only. */
export async function runRoomTool(s: Services, taskId: string, raw: unknown, readOnly = false) {
  const command = decode(roomToolInputSchema, unwrapCommand(raw))
  const store = agentPrimitiveStore(s)

  if (command.action === 'list') {
    const rooms = s.botRooms
      .list(false)
      .filter((room) => Boolean(resolveRoomMember(s, taskId, room.members)))
    return {
      taskId,
      count: rooms.length,
      rooms: rooms.map((r) => ({
        id: r.id,
        title: r.title,
        members: r.members.map((m) => ({ botId: m.botId, displayName: m.displayName })),
        revision: r.revision,
      })),
    }
  }

  if (!command.roomId) {
    throw new HttpError(400, `Provide roomId for room.${command.action}.`)
  }
  const room = s.botRooms.get(command.roomId)
  if (!room || room.archivedAt) {
    throw new HttpError(404, `Bot Room "${command.roomId}" not found.`)
  }
  const member = resolveRoomMember(s, taskId, room.members)
  if (!member) {
    throw new HttpError(
      403,
      '[OUTSIDE_SCOPE] This thread is not a member of that Bot Room. Only the paired owner can add room members.',
    )
  }

  if (command.action === 'read') {
    const messages = s.botRooms.messages(room.id).slice(-(command.limit ?? 25))
    return { roomId: room.id, title: room.title, count: messages.length, messages }
  }

  if (command.action === 'read_state') {
    const stateMap = store.roomStates.get(room.id)
    const claimMap = store.roomClaims.get(room.id)
    const now = Date.now()
    const activeClaims = claimMap
      ? [...claimMap.values()].filter((c) => Date.parse(c.expiresAt) > now)
      : []
    if (command.key) {
      return {
        roomId: room.id,
        entry: stateMap?.get(command.key) ?? null,
        activeClaims,
      }
    }
    return {
      roomId: room.id,
      entries: stateMap ? [...stateMap.values()] : [],
      activeClaims,
    }
  }

  if (command.action === 'wait') {
    const beforeCount = s.botRooms.messages(room.id).length
    const deadline = Date.now() + Math.min(command.timeoutMs ?? 5000, 60_000)
    while (Date.now() < deadline) {
      const current = s.botRooms.messages(room.id)
      if (current.length > beforeCount) {
        return {
          roomId: room.id,
          updated: true,
          newMessages: current.slice(beforeCount),
        }
      }
      const waitMs = Math.max(10, Math.min(250, deadline - Date.now()))
      await new Promise((resolvePromise) => setTimeout(resolvePromise, waitMs))
    }
    return { roomId: room.id, updated: false, newMessages: [] }
  }

  if (readOnly) {
    throw new HttpError(403, `[READ_ONLY] room.${command.action} requires write access.`)
  }

  if (command.action === 'post') {
    if (!command.text?.trim()) throw new HttpError(400, 'Provide text for room.post.')
    const posted = s.botRooms.postMemberMessage({
      roomId: room.id,
      authorLabel: member.displayName,
      authorRuntimeId: s.runtimeId,
      authorBotId: member.botId,
      text: command.text.trim(),
    })
    return { roomId: room.id, message: posted.message }
  }

  if (command.action === 'compare_and_set') {
    if (!command.key) throw new HttpError(400, 'Provide key for room.compare_and_set.')
    const stateMap = store.roomStates.get(room.id) ?? new Map()
    store.roomStates.set(room.id, stateMap)
    const existing = stateMap.get(command.key)
    const currentVersion = existing?.version ?? 0
    if (command.expectedVersion !== undefined && command.expectedVersion !== currentVersion) {
      throw new HttpError(
        409,
        `[STALE_REVISION] Room state key "${command.key}" is at version ${currentVersion}, expected ${command.expectedVersion}. Read state and retry.`,
      )
    }
    const next = {
      key: command.key,
      version: currentVersion + 1,
      value: command.value,
      updatedByTaskId: taskId,
      updatedAt: new Date().toISOString(),
    }
    stateMap.set(command.key, next)
    return { roomId: room.id, entry: next }
  }

  if (command.action === 'claim') {
    if (!command.claimKey) throw new HttpError(400, 'Provide claimKey for room.claim.')
    const claimMap = store.roomClaims.get(room.id) ?? new Map()
    store.roomClaims.set(room.id, claimMap)
    const now = Date.now()
    const existing = claimMap.get(command.claimKey)
    if (existing && Date.parse(existing.expiresAt) > now && existing.ownerTaskId !== taskId) {
      throw new HttpError(
        409,
        `[RESOURCE_BUSY] Claim "${command.claimKey}" is held by ${existing.ownerTaskId} until ${existing.expiresAt}.`,
      )
    }
    const claim = {
      claimKey: command.claimKey,
      ownerTaskId: taskId,
      claimedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + (command.leaseSeconds ?? 300) * 1000).toISOString(),
    }
    claimMap.set(command.claimKey, claim)
    return { roomId: room.id, claim }
  }

  // release
  if (!command.claimKey) throw new HttpError(400, 'Provide claimKey for room.release.')
  const claimMap = store.roomClaims.get(room.id)
  const existing = claimMap?.get(command.claimKey)
  if (!existing) return { roomId: room.id, released: false }
  if (existing.ownerTaskId !== taskId) {
    throw new HttpError(403, '[OUTSIDE_SCOPE] Cannot release a claim owned by another member.')
  }
  claimMap?.delete(command.claimKey)
  return { roomId: room.id, released: true, claimKey: command.claimKey }
}

/** `bot_ask`: Tracked Bot-to-Bot questions and responses without granting new permissions. */
export function runBotAskTool(s: Services, taskId: string, raw: unknown, readOnly = false) {
  const command = decode(botAskToolInputSchema, unwrapCommand(raw))
  const store = agentPrimitiveStore(s)

  if (command.action === 'list') {
    const items = [...store.botAsks.values()]
      .filter(
        (ask) =>
          (ask.fromTaskId === taskId || ask.targetBotId === taskId) &&
          (!command.status || ask.status === command.status),
      )
      .slice(-(command.limit ?? 25))
      .reverse()
    return { taskId, count: items.length, asks: items }
  }

  if (command.action === 'read') {
    if (!command.askId) throw new HttpError(400, 'Provide askId for bot_ask.read.')
    const ask = store.botAsks.get(command.askId)
    if (!ask || (ask.fromTaskId !== taskId && ask.targetBotId !== taskId)) {
      throw new HttpError(404, `Bot ask "${command.askId}" not found.`)
    }
    return { ask }
  }

  if (readOnly) {
    throw new HttpError(403, `[READ_ONLY] bot_ask.${command.action} requires write access.`)
  }

  if (command.action === 'create') {
    if (!command.targetBotId || !command.question?.trim()) {
      throw new HttpError(400, 'Provide targetBotId and question for bot_ask.create.')
    }
    const target = s.store.get().tasks.find((t) => t.id === command.targetBotId && t.bot)
    if (!target) {
      throw new HttpError(404, `Target Bot "${command.targetBotId}" not found.`)
    }
    const now = new Date().toISOString()
    const ask = {
      id: `ask_${randomUUID().slice(0, 12)}`,
      fromTaskId: taskId,
      targetBotId: target.id,
      question: command.question.trim(),
      status: 'open' as const,
      createdAt: now,
      updatedAt: now,
    }
    store.botAsks.set(ask.id, ask)
    return {
      ask,
      note: 'Ask recorded. An ask never grants additional permissions to the receiving Bot.',
    }
  }

  if (!command.askId) throw new HttpError(400, `Provide askId for bot_ask.${command.action}.`)
  const ask = store.botAsks.get(command.askId)
  if (!ask || (ask.fromTaskId !== taskId && ask.targetBotId !== taskId)) {
    throw new HttpError(404, `Bot ask "${command.askId}" not found.`)
  }

  if (command.action === 'respond') {
    if (ask.targetBotId !== taskId) {
      throw new HttpError(403, '[OUTSIDE_SCOPE] Only the target Bot can answer this ask.')
    }
    if (ask.status !== 'open') {
      throw new HttpError(409, `Bot ask "${ask.id}" is already ${ask.status}.`)
    }
    if (!command.response?.trim()) throw new HttpError(400, 'Provide response for bot_ask.respond.')
    ask.response = command.response.trim()
    ask.status = 'answered'
    ask.updatedAt = new Date().toISOString()
    store.botAsks.set(ask.id, { ...ask })
    return { ask }
  }

  // cancel
  if (ask.fromTaskId !== taskId) {
    throw new HttpError(403, '[OUTSIDE_SCOPE] Only the requesting Bot can cancel this ask.')
  }
  if (ask.status !== 'open') {
    throw new HttpError(409, `Bot ask "${ask.id}" is already ${ask.status}.`)
  }
  ask.status = 'cancelled'
  ask.updatedAt = new Date().toISOString()
  store.botAsks.set(ask.id, { ...ask })
  return { ask }
}

/** `desktop_cua`: Strictly opt-in desktop computer use gated by remoteDesktopEnabled + human session grant. */
export async function runDesktopCuaTool(
  s: Services,
  taskId: string,
  raw: unknown,
  readOnly = false,
) {
  const command = decode(desktopCuaToolInputSchema, unwrapCommand(raw))
  const enabled = s.preferences.get().enableRemoteDesktop
  const broker = computerUseBroker(s)
  const activeGrants = s.sessionGrants
    .list(taskId)
    .filter((grant) => grant.toolPattern === 'desktop_cua' || grant.toolPattern === '*')

  if (command.action === 'status') {
    const computerUse = await broker?.inspect('physical')
    const sessionDesktopCapabilities = s.sessionDesktops?.capabilities()
    const sessionDesktop = s.sessionDesktops?.status(taskId)
    return {
      ...(computerUse ? { computerUse } : {}),
      ...(sessionDesktopCapabilities ? { sessionDesktopCapabilities } : {}),
      ...(sessionDesktop ? { sessionDesktop } : {}),
      enabled,
      hasSessionGrant: activeGrants.length > 0,
      grantIds: activeGrants.map((g) => g.id),
      readiness: computerUse?.readiness ?? (await desktopReadiness()),
      remoteDesktop: s.remoteDesktop.status(),
    }
  }

  const sessionDesktopState = s.sessionDesktops?.status(taskId).state
  const hasAllocatedSessionDesktop =
    sessionDesktopState === 'running' || sessionDesktopState === 'paused'
  const useSessionDesktop = Boolean(s.sessionDesktops?.capabilities().available)
  if (!enabled && !hasAllocatedSessionDesktop) {
    throw new HttpError(
      403,
      '[FEATURE_DISABLED] Desktop computer use is off by default. Enable Remote Desktop in Settings first.',
    )
  }
  if (
    !activeGrants.length ||
    (command.grantId && !activeGrants.some((g) => g.id === command.grantId))
  ) {
    throw new HttpError(
      403,
      '[APPROVAL_REQUIRED] Desktop computer use requires an active per-session human grant for tool "desktop_cua".',
    )
  }
  if (readOnly && command.action !== 'screenshot') {
    throw new HttpError(403, `[READ_ONLY] desktop_cua.${command.action} requires write access.`)
  }
  // Validate action-specific parameters before touching the desktop driver.
  let desktopInput: RemoteDesktopInput | undefined
  if (command.action === 'click' || command.action === 'double_click') {
    if (command.x === undefined || command.y === undefined) {
      throw new HttpError(400, `Provide x and y for desktop_cua.${command.action}.`)
    }
    desktopInput = {
      type: 'click',
      x: command.x,
      y: command.y,
      button: 'left',
      count: command.action === 'double_click' ? 2 : 1,
    }
  } else if (command.action === 'type') {
    if (!command.text) throw new HttpError(400, 'Provide text for desktop_cua.type.')
    desktopInput = { type: 'text', text: command.text }
  } else if (command.action === 'key') {
    if (!command.key) throw new HttpError(400, 'Provide key for desktop_cua.key.')
    desktopInput = { type: 'key', key: command.key }
  } else if (command.action === 'scroll') {
    const deltaY = command.deltaY ?? 300
    desktopInput = {
      type: 'scroll',
      direction: deltaY >= 0 ? 'down' : 'up',
      amount: Math.max(1, Math.min(20, Math.round(Math.abs(deltaY) / 100) || 1)),
      ...(command.x !== undefined ? { x: command.x } : {}),
      ...(command.y !== undefined ? { y: command.y } : {}),
    }
  } else if (command.action === 'drag') {
    if (
      command.x === undefined ||
      command.y === undefined ||
      command.endX === undefined ||
      command.endY === undefined
    ) {
      throw new HttpError(400, 'Provide x, y, endX, and endY for desktop_cua.drag.')
    }
    desktopInput = {
      type: 'drag',
      x: command.x,
      y: command.y,
      toX: command.endX,
      toY: command.endY,
    }
  }

  const sessionId = `cua-${taskId}`
  const deviceId = `agent:${taskId}`
  const viewer = `Agent (${taskId.slice(0, 8)})`
  const operation = command.action === 'screenshot' ? ('observe' as const) : ('input' as const)
  const owner = {
    taskId,
    turnId: broker ? (s.store.taskSummary(taskId).activeRunId ?? '') : '',
    source: 'desktop_cua',
    operation,
    purpose: command.action,
  }
  const lockedError = async (result?: {
    recovery: string
    challenge?: { challengeId: string }
  }): Promise<never> => {
    await s.remoteDesktop.releaseAgentSession(taskId)
    throw new HttpError(
      409,
      '[RESOURCE_BUSY] Desktop is locked. ' +
        JSON.stringify({
          code: 'RESOURCE_BUSY',
          reason: 'DESKTOP_LOCKED',
          recovery: result?.recovery ?? 'local-unlock',
          challengeId: result?.challenge?.challengeId,
        }),
    )
  }
  let sessionLease: { release: () => void; isolated: boolean } | undefined
  if (useSessionDesktop && s.sessionDesktops) {
    const acquired = await s.sessionDesktops.acquireAgentTurn(taskId)
    sessionLease = {
      release: acquired.release,
      isolated: acquired.info.isolation === 'isolated',
    }
    const guard = await s.sessionDesktops.runGuardedAgentOperation(
      taskId,
      operation,
      async () => true,
    )
    if (!guard.ok) {
      sessionLease.release()
      throw new HttpError(
        409,
        '[RESOURCE_BUSY] ' +
          guard.reason +
          (guard.pauseReason ? ` (pauseReason=${guard.pauseReason})` : ''),
      )
    }
  }
  const access = sessionLease?.isolated ? undefined : await broker?.acquire(owner)
  if (access?.kind === 'locked') {
    sessionLease?.release()
    return lockedError(access)
  }
  if (access?.kind === 'unavailable') {
    sessionLease?.release()
    throw new HttpError(409, '[RESOURCE_BUSY] ' + access.reason)
  }
  const readiness = sessionLease?.isolated
    ? { platform: process.platform, state: 'ready' as const, target: 'private-desktop' as const }
    : broker
      ? (await broker.inspect('physical')).readiness
      : await desktopReadiness()
  const checkLock = async () => {
    const result = await broker?.handleDriverLockedError(owner)
    return lockedError(result?.kind === 'locked' ? result : undefined)
  }
  if (!sessionLease?.isolated && readiness.state === 'locked') {
    sessionLease?.release()
    return checkLock()
  }
  const grantId = command.grantId ?? activeGrants[0]?.id
  const authorize = () => {
    const currentSessionState = s.sessionDesktops?.status(taskId).state
    const sessionActive =
      useSessionDesktop && (currentSessionState === 'running' || currentSessionState === 'paused')
    if (
      (!sessionActive && !s.preferences.get().enableRemoteDesktop) ||
      (access && !access.lease.valid()) ||
      !s.sessionGrants
        .list(taskId)
        .some((g) => g.id === grantId && (g.toolPattern === 'desktop_cua' || g.toolPattern === '*'))
    )
      throw new HttpError(403, '[APPROVAL_REQUIRED] Desktop authorization ended.')
  }
  const store = agentPrimitiveStore(s)

  try {
    const existing = s.remoteDesktop.status()
    let frameResult: { frame?: { id: string; image: string; width: number; height: number } }
    if (!existing) {
      frameResult = (await s.remoteDesktop.request(
        useSessionDesktop
          ? { action: 'start-session', taskId, id: sessionId }
          : { action: 'start', id: sessionId },
        deviceId,
        viewer,
        authorize,
      )) as typeof frameResult
    } else if (existing.id === sessionId) {
      frameResult = (await s.remoteDesktop.request(
        { action: 'frame', id: sessionId },
        deviceId,
        viewer,
        authorize,
      )) as typeof frameResult
    } else {
      throw new HttpError(
        409,
        '[RESOURCE_BUSY] Another remote desktop session is currently active on this computer.',
      )
    }

    if (s.remoteDesktop.status()?.locked) return checkLock()
    if (command.action === 'screenshot') {
      if (!frameResult.frame) {
        throw new HttpError(
          409,
          'Desktop screenshot could not be captured (display locked or driver unavailable).',
        )
      }
      const evidence = store.recordEvidence({
        taskId,
        kind: 'screenshot',
        producer: 'desktop_cua.screenshot',
        runtimeId: s.runtimeId,
        summary: `Captured ${frameResult.frame.width}x${frameResult.frame.height} desktop screenshot`,
        data: {
          frameId: frameResult.frame.id,
          width: frameResult.frame.width,
          height: frameResult.frame.height,
        },
      })
      const op = store.createOperation({
        taskId,
        kind: 'desktop_cua_screenshot',
        title: 'Desktop CUA screenshot',
        status: 'succeeded',
        evidenceIds: [evidence.id],
        result: {
          frameId: frameResult.frame.id,
          width: frameResult.frame.width,
          height: frameResult.frame.height,
        },
      })
      return {
        ok: true as const,
        operationId: op.id,
        evidenceId: evidence.id,
        action: command.action,
        frame: frameResult.frame,
        readiness,
        grantId: command.grantId ?? activeGrants[0]?.id,
      }
    }

    if (!frameResult.frame) {
      throw new HttpError(409, 'Cannot send desktop input without a fresh unlocked desktop frame.')
    }
    await s.remoteDesktop.request(
      { action: 'control', id: sessionId, enabled: true },
      deviceId,
      viewer,
      authorize,
    )
    if (s.remoteDesktop.status()?.locked) return checkLock()
    const afterInput = (await s.remoteDesktop.request(
      {
        action: 'input',
        id: sessionId,
        requestId: randomUUID(),
        frameId: frameResult.frame.id,
        input: desktopInput!,
      },
      deviceId,
      viewer,
      authorize,
    )) as typeof frameResult

    if (s.remoteDesktop.status()?.locked) return checkLock()
    const op = store.createOperation({
      taskId,
      kind: `desktop_cua_${command.action}`,
      title: `Desktop CUA ${command.action}`,
      status: 'succeeded',
      result: {
        action: command.action,
        x: command.x,
        y: command.y,
        key: command.key,
        frameId: afterInput.frame?.id,
      },
    })
    return {
      ok: true as const,
      operationId: op.id,
      action: command.action,
      ...(afterInput.frame ? { frame: afterInput.frame } : {}),
      readiness,
      grantId: command.grantId ?? activeGrants[0]?.id,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/screen_locked/i.test(message)) return checkLock()
    store.createOperation({
      taskId,
      kind: `desktop_cua_${command.action}`,
      title: `Desktop CUA ${command.action} failed`,
      status: 'failed',
      error: message,
    })
    if (error instanceof HttpError) throw error
    throw new HttpError(502, `Desktop CUA driver failed: ${message}`)
  } finally {
    sessionLease?.release()
  }
}

/** `prepare_proposal`: Human-reviewable proposals for MCP servers, Bots, redacted bug reports, and guest shares. */
export function runPrepareProposalTool(s: Services, taskId: string, raw: unknown) {
  const command = decode(prepareProposalToolInputSchema, unwrapCommand(raw))
  const store = agentPrimitiveStore(s)
  const sanitizedConfig = (redactSecretsRecursive(command.config ?? {}) ?? {}) as Record<
    string,
    unknown
  >
  const proposal = store.createProposal({
    taskId,
    kind: command.action,
    title: command.title,
    runtimeId: s.runtimeId,
    payload: {
      key: command.key,
      title: command.title,
      description: command.description,
      config: sanitizedConfig,
      targetTaskId: command.taskId ?? taskId,
      expiresHours: command.expiresHours,
    },
  })
  return {
    proposalId: proposal.id,
    operationId: proposal.operationId,
    kind: proposal.kind,
    status: 'pending_approval' as const,
    title: proposal.title,
    expiresAt: proposal.expiresAt,
    sanitizedConfig,
    note: 'Proposal staged for human review. No external change or installation occurred.',
  }
}
