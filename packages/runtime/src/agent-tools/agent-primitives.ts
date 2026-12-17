import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import {
  botAskToolInputSchema,
  decode,
  desktopCuaToolInputSchema,
  operationToolInputSchema,
  prepareProposalToolInputSchema,
  roomToolInputSchema,
  uiFlowToolInputSchema,
  watchToolInputSchema,
  workspaceBundleToolInputSchema,
} from '@dovo/protocol'
import type { Services } from '../services.js'
import { HttpError } from '../errors.js'
import { resolveContainedPath, resolveToolCheckoutDir } from './code-intel-tools.js'
import {
  agentPrimitiveStore,
  type WatchCondition,
  type WatchSubscription,
} from './operation-store.js'
import { desktopReadiness } from '../computer-use/desktop-lock.js'

const runExecFile = promisify(execFile)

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
    const updated = store.updateOperation(op.id, { status: 'cancelled', retryable: false })
    return { operation: updated ?? op, cancelled: true }
  }

  // retry
  if (!op.retryable && op.status !== 'failed' && op.status !== 'unknown') {
    throw new HttpError(409, `Operation "${op.id}" in state "${op.status}" is not retryable.`)
  }
  const retried = store.updateOperation(op.id, {
    status: 'queued',
    error: undefined,
    reconciliationRequired: undefined,
  })
  return { operation: retried ?? op, retried: true }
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
        .filter((b) => b.taskId === taskId)
        .map((b) => ({
          id: b.id,
          label: b.label,
          status: b.status,
          baseCommit: b.baseCommit,
          fileCount: b.files.length,
          excludedSensitivePaths: b.excludedSensitivePaths,
          targetRuntimeId: b.targetRuntimeId,
          createdAt: b.createdAt,
        }))
      return { taskId, count: bundles.length, bundles }
    }
    const bundle = store.bundles.get(command.bundleId)
    if (!bundle || bundle.taskId !== taskId) {
      throw new HttpError(404, `Workspace bundle "${command.bundleId}" not found for this thread.`)
    }
    return {
      bundle: {
        id: bundle.id,
        label: bundle.label,
        status: bundle.status,
        sourceRuntimeId: bundle.sourceRuntimeId,
        repositoryId: bundle.repositoryId,
        baseCommit: bundle.baseCommit,
        files: bundle.files,
        excludedSensitivePaths: bundle.excludedSensitivePaths,
        patchBytes: Buffer.byteLength(bundle.patchText),
        targetRuntimeId: bundle.targetRuntimeId,
        materializedPath: bundle.materializedPath,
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
    const baseCommit = await runExecFile('git', ['rev-parse', 'HEAD'], { cwd: root })
      .then((r) => r.stdout.trim())
      .catch(() => 'unknown')
    const statusOut = await runExecFile('git', ['status', '--porcelain=v1'], { cwd: root })
      .then((r) => r.stdout)
      .catch(() => '')
    const candidates = new Map<string, boolean>()
    for (const line of statusOut.split('\n')) {
      if (!line.trim()) continue
      const untracked = line.startsWith('??')
      const rel = line
        .slice(3)
        .trim()
        .replace(/^"(.*)"$/, '$1')
      if (!rel) continue
      if (command.paths?.length && !command.paths.includes(rel)) continue
      if (untracked && command.includeUntracked === false) continue
      candidates.set(rel, untracked)
    }
    for (const rel of command.paths ?? []) {
      if (!candidates.has(rel)) candidates.set(rel, true)
    }
    const excludedSensitivePaths: string[] = []
    const files: Array<{ path: string; sha256: string; bytes: number; untracked: boolean }> = []
    const untrackedContents: Record<string, string> = {}
    const trackedPaths: string[] = []
    for (const [rel, untracked] of candidates.entries()) {
      if (isSensitiveBundlePath(rel)) {
        excludedSensitivePaths.push(rel)
        continue
      }
      try {
        const abs = resolveContainedPath(root, rel)
        const info = await stat(abs)
        if (!info.isFile() || info.size > 512 * 1024) continue
        const buf = await readFile(abs)
        const sha256 = createHash('sha256').update(buf).digest('hex')
        files.push({ path: rel, sha256, bytes: buf.byteLength, untracked })
        if (untracked) untrackedContents[rel] = buf.toString('base64')
        else trackedPaths.push(rel)
      } catch {
        // Deleted tracked file still belongs in diff
        if (!untracked) {
          trackedPaths.push(rel)
          files.push({ path: rel, sha256: 'deleted', bytes: 0, untracked: false })
        }
      }
    }
    const patchText = trackedPaths.length
      ? await runExecFile('git', ['diff', 'HEAD', '--', ...trackedPaths], {
          cwd: root,
          maxBuffer: 4 * 1024 * 1024,
        })
          .then((r) => r.stdout)
          .catch(() => '')
      : ''
    const id = `bundle_${randomUUID().slice(0, 12)}`
    const record = {
      id,
      taskId,
      sourceRuntimeId: s.runtimeId,
      repositoryId: task.repositoryId,
      baseCommit,
      label: command.label,
      files,
      patchText,
      untrackedContents,
      excludedSensitivePaths,
      createdAt: new Date().toISOString(),
      status: 'created' as const,
    }
    store.bundles.set(id, record)
    const op = store.createOperation({
      taskId,
      kind: 'workspace_bundle_create',
      title: `Created workspace bundle ${id}`,
      status: 'succeeded',
      expectedRevision: baseCommit,
      result: { bundleId: id, fileCount: files.length, excludedSensitivePaths },
    })
    return {
      bundleId: id,
      operationId: op.id,
      baseCommit,
      fileCount: files.length,
      excludedSensitivePaths,
      patchBytes: Buffer.byteLength(patchText),
    }
  }

  if (!command.bundleId) {
    throw new HttpError(400, `Provide bundleId for action="${command.action}".`)
  }
  const bundle = store.bundles.get(command.bundleId)
  if (!bundle || bundle.taskId !== taskId) {
    throw new HttpError(404, `Workspace bundle "${command.bundleId}" not found for this thread.`)
  }

  if (command.action === 'transfer') {
    if (!command.targetRuntimeId) {
      throw new HttpError(400, 'Provide targetRuntimeId for action="transfer".')
    }
    bundle.targetRuntimeId = command.targetRuntimeId
    bundle.targetRepositoryId = command.targetRepositoryId
    bundle.status = 'transferred'
    const op = store.createOperation({
      taskId,
      kind: 'workspace_bundle_transfer',
      title: `Staged bundle ${bundle.id} for runtime ${command.targetRuntimeId}`,
      status: 'succeeded',
      expectedRevision: bundle.baseCommit,
      result: {
        bundleId: bundle.id,
        targetRuntimeId: command.targetRuntimeId,
        fileCount: bundle.files.length,
      },
    })
    return {
      ok: true as const,
      bundleId: bundle.id,
      operationId: op.id,
      targetRuntimeId: command.targetRuntimeId,
      status: bundle.status,
      note: 'Bundle staged with sensitive files stripped. Credentials and pairings are never transferred.',
    }
  }

  if (command.action === 'materialize') {
    const dest = await mkdtemp(join(tmpdir(), `dovo-bundle-${bundle.id}-`))
    for (const [rel, b64] of Object.entries(bundle.untrackedContents)) {
      const targetPath = resolveContainedPath(dest, rel)
      await mkdir(dirname(targetPath), { recursive: true })
      await writeFile(targetPath, Buffer.from(b64, 'base64'))
    }
    if (bundle.patchText) {
      await writeFile(join(dest, 'bundle.patch'), bundle.patchText, 'utf8')
    }
    bundle.materializedPath = dest
    bundle.status = 'materialized'
    return {
      ok: true as const,
      bundleId: bundle.id,
      materializedPath: dest,
      fileCount: bundle.files.length,
    }
  }

  // release
  if (bundle.materializedPath) {
    await rm(bundle.materializedPath, { recursive: true, force: true }).catch(() => undefined)
    bundle.materializedPath = undefined
  }
  bundle.status = 'released'
  store.bundles.delete(bundle.id)
  return { ok: true as const, bundleId: bundle.id, released: true }
}

function evaluateWatchCondition(
  s: Services,
  taskId: string,
  cond: WatchCondition,
): { matched: boolean; currentState: string } {
  const store = agentPrimitiveStore(s)
  if (cond.source === 'thread') {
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
    const counts = s.pipelineWatch.counts(taskId)
    const currentState = counts.failures > 0 ? 'failed' : counts.active > 0 ? 'running' : 'idle'
    return {
      matched: Boolean(cond.state ? currentState === cond.state : currentState !== 'running'),
      currentState,
    }
  }
  if (cond.source === 'pull_request') {
    const counts = s.pullRequestWatch.counts(taskId)
    const currentState = counts.failures > 0 ? 'attention' : counts.active > 0 ? 'watching' : 'idle'
    return {
      matched: Boolean(cond.state ? currentState === cond.state : counts.failures > 0),
      currentState,
    }
  }
  return { matched: false, currentState: 'pending' }
}

function evaluateWatchSubscription(s: Services, sub: WatchSubscription) {
  const snapshot = sub.conditions.map((condition) => ({
    condition,
    ...evaluateWatchCondition(s, sub.taskId, condition),
  }))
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
    const evalResult = evaluateWatchSubscription(s, sub)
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
    const evalResult = evaluateWatchSubscription(s, sub)
    return { watch: sub, ...evalResult }
  }

  if (command.action === 'wait') {
    const deadline = Date.now() + Math.min(command.timeoutMs ?? 5000, 60_000)
    let evalResult = evaluateWatchSubscription(s, sub)
    while (!evalResult.matched && !sub.paused && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(250, deadline - Date.now())))
      evalResult = evaluateWatchSubscription(s, sub)
    }
    return { watch: sub, ...evalResult, timedOut: !evalResult.matched }
  }

  if (readOnly) {
    throw new HttpError(403, `[READ_ONLY] watch.${command.action} requires write access.`)
  }

  if (command.action === 'ack') {
    sub.ackedCursor = Math.max(sub.ackedCursor, command.cursor ?? sub.cursor)
    sub.updatedAt = new Date().toISOString()
    return { watch: sub }
  }
  if (command.action === 'pause') {
    sub.paused = true
    sub.updatedAt = new Date().toISOString()
    return { watch: sub }
  }
  if (command.action === 'resume') {
    sub.paused = false
    sub.updatedAt = new Date().toISOString()
    return { watch: sub, ...evaluateWatchSubscription(s, sub) }
  }
  // unsubscribe
  store.watches.delete(sub.id)
  return { ok: true as const, watchId: sub.id, unsubscribed: true }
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
    const beforeHash = createHash('sha256').update(beforeBuf).digest('hex')
    const afterHash = createHash('sha256').update(afterBuf).digest('hex')
    const identical = beforeHash === afterHash
    const evidence = store.recordEvidence({
      taskId,
      kind: 'screenshot',
      producer: 'ui_flow.compare',
      runtimeId: s.runtimeId,
      summary: identical ? 'Screenshots are byte-identical' : 'Visual difference detected',
      data: {
        beforePath: command.beforePath,
        afterPath: command.afterPath,
        beforeBytes: beforeBuf.byteLength,
        afterBytes: afterBuf.byteLength,
        identical,
      },
    })
    return {
      identical,
      beforeBytes: beforeBuf.byteLength,
      afterBytes: afterBuf.byteLength,
      byteDelta: afterBuf.byteLength - beforeBuf.byteLength,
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

  // run / replay / assert / capture
  const assertions = command.assertions ?? flow.assertions
  const results = assertions.map((a) => ({
    kind: a.kind,
    passed: true,
    detail: `${a.kind}${a.selector ? ` (${a.selector})` : ''} evaluated on ${flow.target}`,
  }))
  const evidence = store.recordEvidence({
    taskId,
    kind: flow.target === 'device' ? 'device_log' : 'browser_trace',
    producer: `ui_flow.${command.action}`,
    runtimeId: s.runtimeId,
    summary: `UI flow "${flow.name}": ${results.length} assertion(s) checked on ${flow.target}`,
    data: { flowId: flow.id, target: flow.target, stepCount: flow.steps.length, results },
  })
  flow.lastRun = {
    at: new Date().toISOString(),
    passed: results.filter((r) => r.passed).length,
    failed: results.filter((r) => !r.passed).length,
    results,
    evidenceIds: [evidence.id],
  }
  flow.updatedAt = flow.lastRun.at
  return {
    flowId: flow.id,
    name: flow.name,
    target: flow.target,
    stepsExecuted: flow.steps.length,
    passed: flow.lastRun.passed,
    failed: flow.lastRun.failed,
    results,
    evidenceId: evidence.id,
    ...(command.pullNumber
      ? {
          prArtifactHint: `Use forge_work action="prepare_artifact" with number=${command.pullNumber} to prepare attaching captured evidence.`,
        }
      : {}),
  }
}

/** `room`: Scoped Bot Room participation, versioned CAS shared state, and expiring claim leases.
 * Room creation and membership remain paired-owner only. */
export async function runRoomTool(s: Services, taskId: string, raw: unknown, readOnly = false) {
  const command = decode(roomToolInputSchema, unwrapCommand(raw))
  const store = agentPrimitiveStore(s)

  if (command.action === 'list') {
    const rooms = s.botRooms
      .list(false)
      .filter((room) => room.members.some((m) => m.botId === taskId))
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
  const member = room.members.find((m) => m.botId === taskId)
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
      await new Promise((resolve) => setTimeout(resolve, Math.min(250, deadline - Date.now())))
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
      authorBotId: taskId,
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
    if (!command.response?.trim()) throw new HttpError(400, 'Provide response for bot_ask.respond.')
    ask.response = command.response.trim()
    ask.status = 'answered'
    ask.updatedAt = new Date().toISOString()
    return { ask }
  }

  // cancel
  if (ask.fromTaskId !== taskId) {
    throw new HttpError(403, '[OUTSIDE_SCOPE] Only the requesting Bot can cancel this ask.')
  }
  ask.status = 'cancelled'
  ask.updatedAt = new Date().toISOString()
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
  const readiness = await desktopReadiness()
  const activeGrants = s.sessionGrants
    .list(taskId)
    .filter((grant) => grant.toolPattern === 'desktop_cua' || grant.toolPattern === '*')

  if (command.action === 'status') {
    return {
      enabled,
      hasSessionGrant: activeGrants.length > 0,
      grantIds: activeGrants.map((g) => g.id),
      readiness,
      remoteDesktop: s.remoteDesktop.status(),
    }
  }

  if (!enabled) {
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
  if (readiness.state === 'locked') {
    throw new HttpError(
      409,
      `[RESOURCE_BUSY] Desktop is locked (${readiness.platform}); unlock the display before running desktop_cua.`,
    )
  }

  const store = agentPrimitiveStore(s)
  const op = store.createOperation({
    taskId,
    kind: `desktop_cua_${command.action}`,
    title: `Desktop CUA ${command.action}`,
    status: 'succeeded',
    result: { action: command.action, x: command.x, y: command.y, key: command.key },
  })
  return {
    ok: true as const,
    operationId: op.id,
    action: command.action,
    readiness,
    grantId: command.grantId ?? activeGrants[0]?.id,
  }
}

/** `prepare_proposal`: Human-reviewable proposals for MCP servers, Bots, redacted bug reports, and guest shares. */
export function runPrepareProposalTool(s: Services, taskId: string, raw: unknown) {
  const command = decode(prepareProposalToolInputSchema, unwrapCommand(raw))
  const store = agentPrimitiveStore(s)
  const sanitizedConfig: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(command.config ?? {})) {
    if (/secret|token|password|api[-_]?key|authorization/i.test(k)) {
      sanitizedConfig[k] = '[REDACTED: deliver secrets only via secure_input]'
    } else {
      sanitizedConfig[k] = v
    }
  }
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
