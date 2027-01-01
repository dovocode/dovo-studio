import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { copyFile, mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { promisify } from 'node:util'
import type Database from 'better-sqlite3'
import {
  buildHarnessHandoffPacket,
  buildPointAndFixPrompt,
  computeOffloadRuleSchema,
  decode,
  detectTrafficControlCollisions,
  distillThreadRequestSchema,
  distillThreadToAutomationBlueprint,
  distillThreadToSkillMarkdown,
  harnessSwitchRequestSchema,
  parseVoiceTriageCommand,
  narrowerPermissionLimits,
  permissionPolicyWithinCeiling,
  resolveDefaultPermissionPolicy,
  resolveDelegatedPermission,
  type PermissionPolicy,
  resolveSnoozePreset,
  selectComputeOffloadTarget,
  shouldBubbleBotThreadToInbox,
  studioLeapfrogToolInputSchema,
  visualFixAnnotationSchema,
  type ComputeOffloadRule,
  type HarnessSwitchRecord,
  type HarnessSwitchRequest,
  type Agent,
  type LocalEvalCase,
  type MergeTrainRecord,
  type MergeTrainStep,
  type ThreadResumeRecap,
  type Task,
  type TaskHarness,
  type TriageDeckItem,
  type TriageSnoozePreset,
} from '@dovo/protocol'
import type { Services } from './services.js'
import { HttpError } from './errors.js'
import {
  resolveContainedPath,
  resolveToolCheckoutDir,
  runCodeIntelTool,
  runVerifyRunTool,
} from './agent-tools/code-intel-tools.js'
import { refreshTaskChanges } from './scm/git/task-changes.js'
import { studioPeers } from './studio/peers.js'

function switchTarget(
  task: Task,
  agents: Agent[],
  input: HarnessSwitchRequest,
  harness?: TaskHarness,
) {
  const { targetAgentId, targetProvider, targetModel } = input
  if (targetAgentId) {
    const preset = agents.find((agent) => agent.id === targetAgentId)
    if (!preset) throw new HttpError(404, `Target agent "${targetAgentId}" not found.`)
    if (!harness) return preset
    if (harness.provider !== preset.provider)
      throw new HttpError(400, 'The selected configuration uses another harness')
    return { ...harness, id: preset.id, name: preset.name }
  }
  if (harness) return { ...harness, id: '', name: harness.provider }
  if (targetProvider) {
    const matching = agents.filter((agent) => agent.provider === targetProvider)
    const target = matching.find((agent) => agent.model === targetModel) ?? matching[0]
    if (!target)
      throw new HttpError(404, `No configured agent matches provider "${targetProvider}".`)
    return target
  }
  const alternate = agents.find((agent) =>
    task.agentId ? agent.id !== task.agentId : agent.provider !== task.harness?.provider,
  )
  if (!alternate)
    throw new HttpError(400, 'No alternate target agent/harness is configured to switch to.')
  return alternate
}

function withoutModelOverride(overrides: Task['agentOverrides']) {
  const { model: _model, ...rest } = overrides ?? {}
  return Object.keys(rest).length ? rest : undefined
}

type StoredSwitch = HarnessSwitchRecord & {
  previousHarness?: TaskHarness
  previousOverrides?: Task['agentOverrides'] | null
}

function readSwitch(payload: string) {
  const { previousHarness, previousOverrides, ...record } = JSON.parse(payload) as StoredSwitch
  return { previousHarness, previousOverrides, record }
}

type MergeBackup = { before: string | null; mergedHash: string | null }
type MergeBackups = Record<string, MergeBackup>

async function readOptionalFile(path: string) {
  try {
    return await readFile(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

function fileHash(bytes: Buffer | null) {
  return bytes === null ? null : createHash('sha256').update(bytes).digest('hex')
}

async function removeIfPresent(path: string) {
  try {
    await unlink(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

const runExec = promisify(execFile)

function unwrapCommand(raw: unknown): unknown {
  if (raw && typeof raw === 'object' && 'command' in raw) {
    const inner = (raw as { command: unknown }).command
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) return inner
  }
  return raw
}

/**
 * Durable SQLite-backed store and coordinator for the 6 Leapfrog features:
 * 1. Mid-thread reversible harness switching & failover handoff
 * 2. Point-and-fix visual bridge (Device Hub + Browser -> exact component fix)
 * 3. One-click Distill Thread -> Skill, Bot Automation, or Local Eval runner
 * 4. Multi-computer HTTP/LAN/VPN compute offload rules
 * 5. Walk-and-Ship Mobile Triage Deck + voice command parser
 * 6. Parallel worktree traffic control & checkpoint-guarded Auto-Merge Train
 */
export class LeapfrogStore {
  constructor(private readonly db: Database.Database) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS leapfrog_harness_switches (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS leapfrog_local_evals (
        id TEXT PRIMARY KEY,
        repository_id TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS leapfrog_offload_rules (
        id TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS leapfrog_merge_trains (
        id TEXT PRIMARY KEY,
        parent_task_id TEXT NOT NULL,
        payload TEXT NOT NULL,
        backups_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `)
  }

  // -------------------------------------------------------------------------
  // 1. Mid-Thread Reversible Harness Switching
  // -------------------------------------------------------------------------

  switchThreadHarness(
    s: Services,
    raw: unknown,
    explicitHarness?: TaskHarness,
    ceiling?: PermissionPolicy,
  ): { record: HarnessSwitchRecord; handoffPrompt: string } {
    const input = decode(harnessSwitchRequestSchema, unwrapCommand(raw))
    const task = s.store.task(input.taskId)
    const agents = s.store.agentsFor(task.repositoryId)
    const targetAgent = switchTarget(task, agents, input, explicitHarness)
    const targetAgentId = targetAgent.id
    const packet = buildHarnessHandoffPacket({
      taskId: task.id,
      title: task.title,
      fromAgentId: task.agentId || task.harness?.provider || 'previous harness',
      toAgentId: targetAgentId || targetAgent.provider,
      reason: input.reason,
      changedFiles: task.files.map((f) => f.path),
      recentMessages: task.messages,
      lastVerifySummary: input.lastVerifySummary,
    })

    const now = new Date().toISOString()
    const hadModelOverride = task.agentOverrides?.model !== undefined
    const applyModelOverride = Boolean(input.targetModel) && input.targetModel !== targetAgent.model
    const resetModel =
      hadModelOverride &&
      !applyModelOverride &&
      (task.agentId !== targetAgentId || input.targetModel !== undefined)
    let agentOverrides = task.agentOverrides
    if (explicitHarness) agentOverrides = undefined
    else if (applyModelOverride) agentOverrides = { ...agentOverrides, model: input.targetModel }
    else if (resetModel) agentOverrides = withoutModelOverride(agentOverrides)

    const access = resolveDefaultPermissionPolicy(targetAgent, agentOverrides)
    const restrictAccess = ceiling && !permissionPolicyWithinCeiling(ceiling, access)
    if (restrictAccess) {
      if (explicitHarness)
        throw new HttpError(403, 'Target harness exceeds this agent’s permissions')
      const resolved = resolveDelegatedPermission(
        ceiling,
        targetAgent.provider,
        narrowerPermissionLimits(ceiling, access),
        access.permission,
      )
      if (!resolved.policy) throw new HttpError(resolved.status, resolved.error)
      agentOverrides = {
        ...agentOverrides,
        permission: resolved.policy.permission,
        approvalPolicy: resolved.policy.approvalPolicy ?? null,
        sandboxMode: resolved.policy.sandboxMode ?? null,
      }
    }
    const record: HarnessSwitchRecord = {
      id: randomUUID(),
      taskId: task.id,
      fromAgentId: task.agentId,
      toAgentId: targetAgentId,
      ...(task.sessionId ? { previousSessionId: task.sessionId } : {}),
      ...(hadModelOverride ? { previousModelOverride: task.agentOverrides?.model } : {}),
      hadModelOverride,
      ...(task.providerLock ? { previousProviderLock: task.providerLock } : {}),
      ...(applyModelOverride ? { targetModel: input.targetModel } : {}),
      reason: packet.reason,
      handoffPrompt: packet.handoffPrompt,
      reverted: false,
      createdAt: now,
    }

    s.store.transaction(() => {
      s.store.updateTaskHistory(task.id, (current) => ({
        ...current,
        agentId: targetAgent.id,
        harness: explicitHarness,
        agentOverrides,
        sessionId: undefined,
        providerLock: targetAgent.provider,
        harnessHandoff: {
          id: record.id,
          provider: targetAgent.provider,
          harnessLabel: applyModelOverride
            ? `${targetAgent.name} (${input.targetModel})`
            : targetAgent.name,
          createdAt: now,
        },
        updatedAt: now,
        messages: [
          ...current.messages,
          {
            id: `handoff-${record.id}`,
            role: 'assistant' as const,
            text: packet.handoffPrompt,
            createdAt: now,
          },
        ],
      }))
      this.db
        .prepare(
          `INSERT INTO leapfrog_harness_switches (id, task_id, payload, created_at)
         VALUES (?, ?, ?, ?)`,
        )
        .run(
          record.id,
          task.id,
          JSON.stringify({
            ...record,
            previousHarness: task.harness,
            previousOverrides:
              explicitHarness || resetModel || restrictAccess
                ? (task.agentOverrides ?? null)
                : undefined,
          }),
          now,
        )
    })
    return { record, handoffPrompt: packet.handoffPrompt }
  }

  revertThreadHarnessSwitch(
    s: Services,
    switchId: string,
    expectedTaskId?: string,
  ): { ok: true; record: HarnessSwitchRecord } {
    const row = this.db
      .prepare('SELECT payload FROM leapfrog_harness_switches WHERE id = ?')
      .get(switchId) as { payload: string } | undefined
    if (!row) throw new HttpError(404, 'Harness switch record not found.')
    const { record, previousHarness, previousOverrides } = readSwitch(row.payload)
    if (expectedTaskId && record.taskId !== expectedTaskId) {
      throw new HttpError(403, '[OUTSIDE_SCOPE] Harness switch record belongs to another thread.')
    }
    if (record.reverted) {
      throw new HttpError(409, `Harness switch "${switchId}" was already reverted.`)
    }
    const now = new Date().toISOString()
    const updated: HarnessSwitchRecord = { ...record, reverted: true }

    const latest = this.db
      .prepare(
        "SELECT id FROM leapfrog_harness_switches WHERE task_id = ? AND json_extract(payload, '$.reverted') = 0 ORDER BY rowid DESC LIMIT 1",
      )
      .get(record.taskId) as { id: string } | undefined
    if (latest?.id !== switchId || s.store.task(record.taskId).agentId !== record.toAgentId)
      throw new HttpError(409, 'Only the latest active harness switch can be reverted.')
    s.store.transaction(() => {
      const preset = s.store
        .agentsFor(s.store.taskSummary(record.taskId).repositoryId)
        .find((agent) => agent.id === record.fromAgentId)
      const fromAgent = previousHarness
        ? { provider: previousHarness.provider, name: preset?.name ?? previousHarness.provider }
        : preset
      s.store.updateTaskHistory(record.taskId, (current) => {
        let nextOverrides = current.agentOverrides
        if (record.targetModel !== undefined) {
          if (record.hadModelOverride) {
            nextOverrides = { ...current.agentOverrides, model: record.previousModelOverride }
          } else nextOverrides = withoutModelOverride(current.agentOverrides)
        }
        return {
          ...current,
          agentId: record.fromAgentId,
          harness: previousHarness,
          agentOverrides:
            previousOverrides === undefined ? nextOverrides : (previousOverrides ?? undefined),
          sessionId: record.previousSessionId,
          providerLock:
            (record.previousProviderLock as typeof current.providerLock) ?? fromAgent?.provider,
          ...(fromAgent
            ? {
                harnessHandoff: {
                  id: `revert-${record.id}`,
                  provider: fromAgent.provider,
                  harnessLabel: fromAgent.name,
                  createdAt: now,
                },
              }
            : {}),
          updatedAt: now,
          messages: current.messages.filter((m) => m.id !== `handoff-${record.id}`),
        }
      })
      this.db
        .prepare('UPDATE leapfrog_harness_switches SET payload = ? WHERE id = ?')
        .run(JSON.stringify(updated), switchId)
    })
    return { ok: true, record: updated }
  }

  listHarnessSwitches(taskId: string): HarnessSwitchRecord[] {
    const rows = this.db
      .prepare(
        'SELECT payload FROM leapfrog_harness_switches WHERE task_id = ? ORDER BY rowid DESC LIMIT 20',
      )
      .all(taskId) as Array<{ payload: string }>
    return rows.map((r) => readSwitch(r.payload).record)
  }

  // -------------------------------------------------------------------------
  // 2. Point-and-Fix Visual Bridge
  // -------------------------------------------------------------------------

  async createVisualFix(
    s: Services,
    raw: unknown,
    options?: { stageIntoDraft?: boolean },
  ): Promise<{ prompt: string; candidateFiles: string[]; stagedInDraft: boolean }> {
    const annotation = decode(visualFixAnnotationSchema, unwrapCommand(raw))
    const resolvedFiles: string[] = []
    const searchToken =
      annotation.accessibilityLabel?.trim() ||
      annotation.selector
        ?.replace(/^[.#]/, '')
        .split(/[\s:>[\]]/)[0]
        ?.trim()

    if (searchToken && searchToken.length >= 3) {
      try {
        const refRes = (await runCodeIntelTool(s, annotation.taskId, {
          action: 'references',
          symbol: searchToken,
          limit: 8,
        })) as { matches?: Array<{ file: string }> }
        for (const m of refRes.matches ?? []) {
          if (m.file && !resolvedFiles.includes(m.file)) resolvedFiles.push(m.file)
        }
      } catch {
        /* checkout or symbol lookup optional */
      }
    }

    const prompt = buildPointAndFixPrompt(annotation, resolvedFiles)
    let stagedInDraft = false
    if (options?.stageIntoDraft !== false) {
      s.store.updateTask(annotation.taskId, (current) => ({
        ...current,
        draft: prompt,
        updatedAt: new Date().toISOString(),
      }))
      stagedInDraft = true
    }
    return {
      prompt,
      candidateFiles: [...new Set([...(annotation.candidateFiles ?? []), ...resolvedFiles])],
      stagedInDraft,
    }
  }

  // -------------------------------------------------------------------------
  // 3. One-Click Distill Thread -> Skill, Bot Automation, or Local Eval
  // -------------------------------------------------------------------------

  async distillThread(s: Services, raw: unknown, readOnly = false) {
    const input = decode(distillThreadRequestSchema, unwrapCommand(raw))
    if (readOnly && input.target === 'eval') {
      throw new HttpError(403, '[READ_ONLY] Saving a local eval requires write access.')
    }
    const task = s.store.task(input.taskId)
    const userPrompts = task.messages.filter((m) => m.role === 'user').map((m) => m.text)
    const assistantSummary = [...task.messages].reverse().find((m) => m.role === 'assistant')?.text
    const changedFiles = task.files.map((f) => f.path)

    if (input.target === 'skill') {
      return {
        target: 'skill' as const,
        ...distillThreadToSkillMarkdown({
          title: task.title,
          name: input.name,
          changedFiles,
          userPrompts,
          assistantSummary,
        }),
      }
    }

    if (input.target === 'automation') {
      const subthreads = s.store
        .get()
        .tasks.filter(
          (t) => t.groupedParent?.threadId === task.id || t.spawnParent?.threadId === task.id,
        )
        .map((t) => t.title)
      return {
        target: 'automation' as const,
        blueprint: distillThreadToAutomationBlueprint({
          taskId: task.id,
          title: task.title,
          name: input.name,
          repositoryId: task.repositoryId,
          userPrompts,
          subthreadTitles: subthreads,
        }),
      }
    }

    // target === 'eval'
    let baseCommit = input.baseCommit?.trim() ?? ''
    if (!baseCommit) {
      try {
        const cwd = await resolveToolCheckoutDir(s, task.id)
        const { stdout } = await runExec('git', ['rev-parse', 'HEAD'], { cwd, timeout: 3000 })
        baseCommit = stdout.trim()
      } catch {
        baseCommit = 'HEAD'
      }
    }
    const evalCase: LocalEvalCase = {
      id: randomUUID(),
      name: input.name?.trim() || `${task.title} Eval`,
      repositoryId: task.repositoryId,
      sourceTaskId: task.id,
      baseCommit,
      prompt: userPrompts[0]?.slice(0, 4000) || task.title,
      verifyCommand: input.verifyCommand?.trim() || 'pnpm test',
      expectedFiles: changedFiles.slice(0, 30),
      createdAt: new Date().toISOString(),
    }
    this.db
      .prepare(
        `INSERT INTO leapfrog_local_evals (id, repository_id, payload, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(evalCase.id, evalCase.repositoryId, JSON.stringify(evalCase), evalCase.createdAt)
    return { target: 'eval' as const, evalCase }
  }

  listLocalEvals(repositoryId?: string): LocalEvalCase[] {
    const rows = (
      repositoryId
        ? this.db
            .prepare(
              'SELECT payload FROM leapfrog_local_evals WHERE repository_id = ? ORDER BY created_at DESC',
            )
            .all(repositoryId)
        : this.db.prepare('SELECT payload FROM leapfrog_local_evals ORDER BY created_at DESC').all()
    ) as Array<{ payload: string }>
    return rows.map((r) => JSON.parse(r.payload) as LocalEvalCase)
  }

  async runLocalEval(
    s: Services,
    taskId: string,
    evalId: string,
    readOnly = false,
    options?: { terminalsDisabled?: boolean; signal?: AbortSignal },
  ) {
    const row = this.db
      .prepare('SELECT payload FROM leapfrog_local_evals WHERE id = ?')
      .get(evalId) as { payload: string } | undefined
    if (!row) throw new HttpError(404, `Local eval "${evalId}" not found.`)
    const evalCase = JSON.parse(row.payload) as LocalEvalCase
    const res = await runVerifyRunTool(
      s,
      taskId,
      { kind: 'custom', command: evalCase.verifyCommand },
      {
        readOnly,
        ...(options?.terminalsDisabled !== undefined
          ? { terminalsDisabled: options.terminalsDisabled }
          : {}),
        ...(options?.signal ? { signal: options.signal } : {}),
      },
    )
    const updated: LocalEvalCase = {
      ...evalCase,
      lastRun: {
        ok: res.ok,
        durationMs: res.durationMs,
        summary: res.ok
          ? `Passed (${res.passed} passed)`
          : `Failed (${res.failed} failed): ${res.failures[0]?.message ?? 'command exited non-zero'}`,
        ranAt: new Date().toISOString(),
      },
    }
    this.db
      .prepare('UPDATE leapfrog_local_evals SET payload = ? WHERE id = ?')
      .run(JSON.stringify(updated), evalId)
    return { evalCase: updated, result: res }
  }

  // -------------------------------------------------------------------------
  // 4. Multi-Computer Compute Offload Rules (HTTP/LAN/Tailscale/NetBird)
  // -------------------------------------------------------------------------

  upsertComputeOffloadRule(raw: unknown): ComputeOffloadRule {
    const input = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
    const rule = decode(computeOffloadRuleSchema, {
      id: typeof input.id === 'string' && input.id.trim() ? input.id : randomUUID(),
      ...input,
      enabled: input.enabled !== false,
    })
    this.db
      .prepare(
        `INSERT INTO leapfrog_offload_rules (id, payload, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
      )
      .run(rule.id, JSON.stringify(rule), new Date().toISOString())
    return rule
  }

  listComputeOffloadRules(): ComputeOffloadRule[] {
    const rows = this.db
      .prepare('SELECT payload FROM leapfrog_offload_rules ORDER BY updated_at DESC')
      .all() as Array<{ payload: string }>
    return rows.map((r) => JSON.parse(r.payload) as ComputeOffloadRule)
  }

  removeComputeOffloadRule(id: string): boolean {
    const res = this.db.prepare('DELETE FROM leapfrog_offload_rules WHERE id = ?').run(id)
    return res.changes > 0
  }

  resolveComputeOffload(
    s: Services,
    query: { repositoryId?: string; kind: ComputeOffloadRule['matchKind']; command?: string },
  ) {
    const rule = selectComputeOffloadTarget(this.listComputeOffloadRules(), query)
    if (!rule) return { offload: false as const, reason: 'No matching offload rule; run locally.' }
    const rawPeers = [...studioPeers(s).list(), ...(s.retrievalPeers?.list?.() ?? [])].filter(
      (p) => p.connection.runtimeId !== s.runtimeId,
    )
    const peer = rawPeers.find(
      (p) => p.connection.runtimeId === rule.targetRuntimeId || p.id === rule.targetRuntimeId,
    )
    return {
      offload: Boolean(peer),
      rule,
      peerOnline: Boolean(peer),
      ...(peer ? { peerAddress: peer.connection.address, peerName: peer.name } : {}),
      fallbackToLocal: !peer,
    }
  }

  // -------------------------------------------------------------------------
  // 5. Thread-Native Triage, Stale Draft Rescue, Parking Lot & Resume Recap
  // -------------------------------------------------------------------------

  buildMobileTriageDeck(
    s: Services,
    options: { limit?: number; includeSnoozed?: boolean; nowMs?: number } = {},
  ): TriageDeckItem[] {
    const items: Array<TriageDeckItem & { _sortAt: number }> = []
    const workspace = s.store.get()
    const now = options.nowMs ?? Date.now()
    const staleDraftThresholdMs = 30 * 60_000
    const repoNames = new Map(workspace.repositories.map((repo) => [repo.id, repo.name]))
    const taskById = new Map(workspace.tasks.map((task) => [task.id, task]))

    try {
      const pendingApprovals = s.approvals?.list?.() ?? []
      for (const approval of pendingApprovals) {
        const task = taskById.get(approval.taskId)
        const projectName = task ? repoNames.get(task.repositoryId) : undefined
        const branch = task?.checkoutBranch || undefined
        items.push({
          id: `approval:${approval.id}`,
          kind: 'approval',
          taskId: approval.taskId,
          title: approval.title || task?.title || 'Approval needed',
          summary: approval.detail.trim().slice(0, 280) || 'Action requires your approval.',
          severity: 'high',
          actions: ['approve', 'reject', 'defer', 'open'],
          meta: {
            approvalId: approval.id,
            detail: approval.detail.slice(0, 600),
            taskTitle: task?.title,
            ...(projectName ? { projectName } : {}),
            ...(branch ? { branch } : {}),
            updatedAt: approval.createdAt,
          },
          _sortAt: Date.parse(approval.createdAt) || now,
        })
      }
    } catch {
      /* approvals optional in minimal test harnesses */
    }

    for (const task of workspace.tasks) {
      if (task.archived || task.archivedAt) continue
      const isSnoozed = Boolean(task.snoozedUntil && Date.parse(task.snoozedUntil) > now)
      if (isSnoozed && !options.includeSnoozed) continue
      if (task.botJob && !shouldBubbleBotThreadToInbox(task)) continue
      const projectName = repoNames.get(task.repositoryId)
      const branch = task.checkoutBranch || undefined
      let additions = 0
      let deletions = 0
      for (const file of task.files) {
        const beforeLines = file.before ? file.before.split('\n').length : 0
        const afterLines = file.after ? file.after.split('\n').length : 0
        if (afterLines >= beforeLines) additions += afterLines - beforeLines
        else deletions += beforeLines - afterLines
      }
      const topFiles = task.files.slice(0, 4).map((file) => file.path)
      const sortAt = Date.parse(task.updatedAt || task.createdAt || '') || 0

      if (task.status === 'review') {
        items.push({
          id: `review:${task.id}`,
          kind: 'review-finding',
          taskId: task.id,
          title: task.botJob ? `Bot · ${task.title || task.id}` : task.title || task.id,
          summary:
            task.statusCheckpoint?.summary ||
            (task.files.length > 0
              ? `${task.files.length} changed file${task.files.length === 1 ? '' : 's'} ready for review`
              : 'Ready for your review'),
          severity: 'medium',
          actions: ['approve', 'defer', 'open'],
          meta: {
            fileCount: task.files.length,
            additions,
            deletions,
            files: topFiles,
            fromBot: Boolean(task.botJob),
            ...(task.botJob?.botId ? { botId: task.botJob.botId } : {}),
            ...(projectName ? { projectName } : {}),
            ...(branch ? { branch } : {}),
            ...(isSnoozed ? { snoozedUntil: task.snoozedUntil } : {}),
            updatedAt: task.updatedAt,
          },
          _sortAt: sortAt,
        })
      }
      if (task.status === 'failed') {
        items.push({
          id: `failed:${task.id}`,
          kind: 'approval',
          taskId: task.id,
          title: `Failed: ${task.title || task.id}`,
          summary: task.error?.slice(0, 240) || 'Thread failed and needs steering or retry.',
          severity: 'high',
          actions: ['open', 'defer', 'reject'],
          meta: {
            failed: true,
            fileCount: task.files.length,
            ...(projectName ? { projectName } : {}),
            ...(branch ? { branch } : {}),
            ...(isSnoozed ? { snoozedUntil: task.snoozedUntil } : {}),
            updatedAt: task.updatedAt,
          },
          _sortAt: sortAt,
        })
      }
      const draftText = task.draft?.trim() ?? ''
      if (
        draftText.length > 0 &&
        task.status !== 'running' &&
        sortAt > 0 &&
        now - sortAt >= staleDraftThresholdMs
      ) {
        items.push({
          id: `draft:${task.id}`,
          kind: 'stale-draft',
          taskId: task.id,
          title: `Unsent draft: ${task.title || task.id}`,
          summary: draftText.slice(0, 220),
          severity: 'medium',
          actions: ['approve', 'defer', 'open'],
          meta: {
            draftPreview: draftText.slice(0, 400),
            ...(projectName ? { projectName } : {}),
            ...(branch ? { branch } : {}),
            ...(isSnoozed ? { snoozedUntil: task.snoozedUntil } : {}),
            updatedAt: task.updatedAt,
          },
          _sortAt: sortAt,
        })
      }
    }

    try {
      const suggestions = s.botSuggestions?.list?.() ?? []
      for (const sug of suggestions.slice(0, 15)) {
        if (sug.status !== 'open') continue
        const bot = taskById.get(sug.botId)
        items.push({
          id: `suggestion:${sug.id}`,
          kind: 'bot-suggestion',
          taskId: sug.botId,
          title: sug.title,
          summary: sug.why,
          severity: 'low',
          actions: ['approve', 'reject', 'defer'],
          meta: {
            suggestionId: sug.id,
            botId: sug.botId,
            ...(bot?.title ? { botName: bot.title } : {}),
            updatedAt: sug.createdAt,
          },
          _sortAt: Date.parse(sug.createdAt || '') || 0,
        })
      }
    } catch {
      /* bot suggestions optional in minimal test harnesses */
    }

    const rank: Record<TriageDeckItem['severity'], number> = { high: 0, medium: 1, low: 2 }
    items.sort((a, b) => rank[a.severity] - rank[b.severity] || b._sortAt - a._sortAt)
    const maxItems =
      typeof options.limit === 'number' && Number.isFinite(options.limit)
        ? Math.max(1, Math.min(40, Math.floor(options.limit)))
        : 40
    return items.slice(0, maxItems).map(({ _sortAt: _ignored, ...item }) => item)
  }

  async executeTriageAction(
    s: Services,
    input: {
      taskId: string
      triageAction: 'settle' | 'unsettle' | 'snooze' | 'unsnooze' | 'start_agent'
      snoozePreset?: TriageSnoozePreset
      snoozeUntil?: string
      prompt?: string
    },
    readOnly = false,
  ) {
    if (readOnly) throw new HttpError(403, 'Executing triage actions requires write access.')
    const task = s.store.task(input.taskId)
    const now = new Date().toISOString()

    if (input.triageAction === 'settle' || input.triageAction === 'unsettle') {
      const archived = input.triageAction === 'settle'
      s.store.updateTask(task.id, (current) => ({
        ...current,
        archived,
        updatedAt: now,
      }))
      return { ok: true, taskId: task.id, action: input.triageAction, archived }
    }

    if (input.triageAction === 'snooze' || input.triageAction === 'unsnooze') {
      const snoozedUntil =
        input.triageAction === 'unsnooze'
          ? undefined
          : input.snoozeUntil?.trim() || resolveSnoozePreset(input.snoozePreset ?? '1h')
      s.store.updateTask(task.id, (current) => ({
        ...current,
        snoozedUntil,
        updatedAt: now,
      }))
      return { ok: true, taskId: task.id, action: input.triageAction, snoozedUntil }
    }

    if (input.triageAction !== 'start_agent') throw new HttpError(400, 'Unknown triage action.')
    // start_agent: send explicit follow-up prompt or rescue the thread's unsent draft.
    const text = input.prompt?.trim() || task.draft?.trim() || ''
    if (!text) {
      throw new HttpError(400, 'Provide prompt or ensure the thread has an unsent draft to send.')
    }
    const usedDraft = !input.prompt?.trim() && Boolean(task.draft?.trim())
    const messageId = `triage-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    await s.tasks.send(task.id, messageId, text)
    if (usedDraft) {
      s.store.updateTask(task.id, (current) =>
        current.draft === task.draft ? { ...current, draft: '' } : current,
      )
    }
    return {
      ok: true,
      taskId: task.id,
      action: 'start_agent',
      messageId,
      usedDraft,
    }
  }

  async parkThoughtAsThread(
    s: Services,
    input: {
      note: string
      title?: string
      repositoryId?: string
      snoozePreset?: TriageSnoozePreset
      snoozeUntil?: string
      autoStart?: boolean
    },
    readOnly = false,
  ) {
    if (readOnly) throw new HttpError(403, 'Parking a thought requires write access.')
    const note = input.note.trim()
    if (!note) throw new HttpError(400, 'Provide a note to park.')

    const workspace = s.store.get()
    const repo =
      (input.repositoryId
        ? workspace.repositories.find((r) => r.id === input.repositoryId)
        : undefined) ??
      workspace.repositories.find((r) => r.kind === 'scratch') ??
      workspace.repositories[0]
    if (!repo) throw new HttpError(400, 'No repository or scratch workspace available.')

    const defaults = s.store.taskDefaults(repo.id)
    const now = new Date().toISOString()
    const id = `park-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    const title = input.title?.trim() || note.replace(/\s+/g, ' ').slice(0, 72).trim()
    const snoozedUntil = input.autoStart
      ? undefined
      : input.snoozeUntil?.trim() ||
        (input.snoozePreset ? resolveSnoozePreset(input.snoozePreset) : undefined)

    s.store.update((current) => ({
      ...current,
      tasks: [
        {
          id,
          title,
          repositoryId: repo.id,
          ...defaults,
          agentId: '',
          status: 'draft',
          example: false,
          draft: input.autoStart ? '' : note,
          messages: [],
          turns: [],
          files: [],
          queue: [],
          createdAt: now,
          updatedAt: now,
          archived: false,
          ...(snoozedUntil ? { snoozedUntil } : {}),
        },
        ...current.tasks,
      ],
    }))

    let started = false
    if (input.autoStart) {
      const messageId = `park-start-${Date.now().toString(36)}`
      await s.tasks.send(id, messageId, note)
      started = true
    }

    return {
      ok: true,
      taskId: id,
      title,
      repositoryId: repo.id,
      started,
      ...(snoozedUntil ? { snoozedUntil } : {}),
    }
  }

  buildResumeRecap(s: Services, targetTaskId?: string): { recaps: ThreadResumeRecap[] } {
    const workspace = s.store.get()
    const repoNames = new Map(workspace.repositories.map((repo) => [repo.id, repo.name]))
    const pendingApprovals = (() => {
      try {
        return s.approvals?.list?.() ?? []
      } catch {
        return []
      }
    })()

    const candidates = targetTaskId
      ? workspace.tasks.filter((task) => task.id === targetTaskId)
      : workspace.tasks
          .filter((task) => !task.archived && !task.archivedAt && !task.bot)
          .sort(
            (a, b) =>
              (Date.parse(b.updatedAt || b.createdAt || '') || 0) -
              (Date.parse(a.updatedAt || a.createdAt || '') || 0),
          )
          .slice(0, 5)

    const recaps: ThreadResumeRecap[] = candidates.map((summaryTask) => {
      const task = s.store.task(summaryTask.id)
      const lastUserMessage = [...(task.messages ?? [])].reverse().find((m) => m.role === 'user')
      const approvalCount = pendingApprovals.filter((a) => a.taskId === task.id).length
      const draft = task.draft?.trim() ?? ''
      let nextStep = 'Open thread to continue'
      if (approvalCount > 0) {
        nextStep = `Approve or deny ${approvalCount} pending request${approvalCount === 1 ? '' : 's'}`
      } else if (task.status === 'failed') {
        nextStep = task.error
          ? `Fix failure: ${task.error.slice(0, 120)}`
          : 'Retry or steer failed run'
      } else if (draft.length > 0) {
        nextStep = 'Send or edit your saved draft'
      } else if (task.status === 'review') {
        nextStep =
          task.files.length > 0
            ? `Review ${task.files.length} changed file${task.files.length === 1 ? '' : 's'} or settle`
            : 'Review final reply and settle'
      } else if (task.status === 'running') {
        nextStep = 'Agent is currently working'
      }

      return {
        taskId: task.id,
        title: task.title || task.id,
        status: task.status,
        ...(repoNames.get(task.repositoryId)
          ? { projectName: repoNames.get(task.repositoryId) }
          : {}),
        ...(task.checkoutBranch ? { branch: task.checkoutBranch } : {}),
        ...(lastUserMessage?.text
          ? { lastUserPrompt: lastUserMessage.text.replace(/\s+/g, ' ').trim().slice(0, 180) }
          : {}),
        changedFilesCount: task.files.length,
        ...(task.statusCheckpoint?.summary
          ? { checkpointSummary: task.statusCheckpoint.summary.slice(0, 220) }
          : {}),
        hasUnsentDraft: draft.length > 0,
        ...(draft.length > 0 ? { draftPreview: draft.slice(0, 180) } : {}),
        pendingApprovalCount: approvalCount,
        ...(task.snoozedUntil ? { snoozedUntil: task.snoozedUntil } : {}),
        nextStep,
      }
    })

    return { recaps }
  }

  // -------------------------------------------------------------------------
  // 6. Worktree Traffic Control & Checkpoint-Guarded Auto-Merge Train
  // -------------------------------------------------------------------------

  checkTrafficControl(s: Services, taskId: string) {
    const tasks = s.store.get().tasks
    const collisions = detectTrafficControlCollisions(taskId, tasks)
    return {
      taskId,
      hasCollisions: collisions.length > 0,
      collisionCount: collisions.length,
      collisions,
    }
  }

  private async restoreMergeTrainBackups(
    parentDir: string,
    backups: MergeBackups,
  ): Promise<{ restoredFiles: string[]; removedFiles: string[] }> {
    const restoredFiles: string[] = []
    const removedFiles: string[] = []
    const pending = []
    for (const [rel, backup] of Object.entries(backups)) {
      if (!backup || typeof backup !== 'object' || !('mergedHash' in backup))
        throw new HttpError(409, `Cannot verify legacy merge contents for ${rel}.`)
      const dst = resolveContainedPath(parentDir, rel)
      const current = await readOptionalFile(dst)
      const before = backup.before === null ? null : Buffer.from(backup.before, 'base64')
      if (current === null ? before === null : before && current.equals(before)) continue
      if (fileHash(current) !== backup.mergedHash)
        throw new HttpError(409, `Rollback conflict: ${rel} changed after merge.`)
      pending.push({ rel, dst, before })
    }
    for (const { rel, dst, before } of pending) {
      if (before === null) {
        await removeIfPresent(dst)
        removedFiles.push(rel)
      } else {
        await mkdir(dirname(dst), { recursive: true })
        await writeFile(dst, before)
        restoredFiles.push(rel)
      }
    }
    return { restoredFiles, removedFiles }
  }

  async runMergeTrain(
    s: Services,
    input: {
      parentTaskId: string
      subthreadIds?: string[]
      verifyCommand?: string
    },
    readOnly = false,
    options?: {
      terminalsDisabled?: boolean
      enforceChildOwnership?: boolean
      signal?: AbortSignal
    },
  ): Promise<MergeTrainRecord> {
    if (readOnly) throw new HttpError(403, 'Running a merge train requires write access.')
    const parent = s.store.task(input.parentTaskId)
    const parentDir = await resolveToolCheckoutDir(s, parent.id)
    const allTasks = s.store.get().tasks
    const rawChildIds = input.subthreadIds?.length
      ? input.subthreadIds
      : allTasks
          .filter(
            (t) =>
              !t.archived &&
              (t.groupedParent?.threadId === parent.id || t.spawnParent?.threadId === parent.id),
          )
          .map((t) => t.id)
    const childIds = [...new Set(rawChildIds)]
    if (childIds.includes(parent.id)) {
      throw new HttpError(400, 'Cannot merge a thread into itself.')
    }
    if (childIds.length === 0) {
      throw new HttpError(400, 'No subthreads found to merge.')
    }

    // Resolve and validate every child (and ownership when called from an agent run) before
    // mutating any files in the parent checkout.
    const resolvedChildren: Array<{ child: ReturnType<Services['store']['task']>; dir: string }> =
      []
    for (const childId of childIds) {
      const child = s.store.task(childId)
      if (
        options?.enforceChildOwnership &&
        child.groupedParent?.threadId !== parent.id &&
        child.spawnParent?.threadId !== parent.id
      ) {
        throw new HttpError(
          403,
          `[OUTSIDE_SCOPE] Thread "${childId}" is not a child of "${parent.id}" and cannot be merged by this agent run.`,
        )
      }
      const dir = await resolveToolCheckoutDir(s, child.id)
      resolvedChildren.push({ child, dir })
    }

    const owners = new Map<string, string>()
    for (const { child } of resolvedChildren) {
      for (const { path } of child.files) {
        const dst = resolveContainedPath(parentDir, path)
        const owner = owners.get(dst)
        if (owner)
          throw new HttpError(
            409,
            `Merge conflict: ${path} is changed by ${owner} and ${child.id}.`,
          )
        owners.set(dst, child.id)
      }
    }
    const trainId = randomUUID()
    const createdAt = new Date().toISOString()
    const backups: MergeBackups = Object.create(null)
    const steps: MergeTrainStep[] = []
    let overallStatus: MergeTrainRecord['status'] = 'completed'

    const persistTrainRow = (status: MergeTrainRecord['status']): MergeTrainRecord => {
      const record: MergeTrainRecord = {
        id: trainId,
        parentTaskId: parent.id,
        ...(input.verifyCommand ? { verifyCommand: input.verifyCommand } : {}),
        status,
        steps,
        createdAt,
      }
      this.db
        .prepare(
          `INSERT INTO leapfrog_merge_trains (id, parent_task_id, payload, backups_json, created_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, backups_json = excluded.backups_json`,
        )
        .run(trainId, parent.id, JSON.stringify(record), JSON.stringify(backups), createdAt)
      return record
    }

    // Persist an initial durable row before mutating any file in the parent checkout.
    persistTrainRow('failed')

    for (let i = 0; i < resolvedChildren.length; i++) {
      const { child, dir: childDir } = resolvedChildren[i]!
      const childFiles = child.files.map((f) => f.path)
      const step: MergeTrainStep = {
        order: i + 1,
        taskId: child.id,
        title: child.title,
        files: childFiles,
        status: 'pending',
      }
      steps.push(step)

      try {
        // Snapshot every file and persist rollback backups to SQLite BEFORE overwriting disk.
        const stagedCopies: Array<{ dst: string; src: string; merged: Buffer | null }> = []
        for (const rel of childFiles) {
          const dst = resolveContainedPath(parentDir, rel)
          const before = await readOptionalFile(dst)
          const src = resolveContainedPath(childDir, rel)
          const merged = await readOptionalFile(src)
          backups[rel] = {
            before: before?.toString('base64') ?? null,
            mergedHash: fileHash(merged),
          }
          stagedCopies.push({ dst, src, merged })
        }
        persistTrainRow('failed')

        for (const { dst, src, merged } of stagedCopies) {
          if (merged === null) await removeIfPresent(dst)
          else {
            await mkdir(dirname(dst), { recursive: true })
            await copyFile(src, dst)
          }
        }
        step.status = 'applied'
        persistTrainRow('failed')

        if (input.verifyCommand) {
          const check = await runVerifyRunTool(
            s,
            parent.id,
            {
              kind: 'custom',
              command: input.verifyCommand,
            },
            {
              readOnly,
              ...(options?.terminalsDisabled !== undefined
                ? { terminalsDisabled: options.terminalsDisabled }
                : {}),
              ...(options?.signal ? { signal: options.signal } : {}),
            },
          )
          if (!check.ok) {
            step.status = 'failed'
            step.error =
              check.failures[0]?.message ?? `Verification failed (exit ${check.exitCode})`
            overallStatus = 'failed'
            break
          }
          step.status = 'verified'
        } else {
          step.status = 'verified'
        }
      } catch (err) {
        step.status = 'failed'
        step.error = err instanceof Error ? err.message : String(err)
        overallStatus = 'failed'
        break
      }
    }

    if (overallStatus === 'failed' && Object.keys(backups).length > 0) {
      try {
        await this.restoreMergeTrainBackups(parentDir, backups)
        for (const step of steps) {
          if (step.status === 'applied' || step.status === 'verified') {
            step.status = 'rolled-back'
          }
        }
      } catch (error) {
        const failed = steps.at(-1)!
        failed.error = `${failed.error}. Rollback failed: ${String(error)}`
      }
    }

    await refreshTaskChanges(s.store, s.git, parent.id, parentDir).catch(() => undefined)
    return persistTrainRow(overallStatus)
  }

  async rollbackMergeTrain(
    s: Services,
    trainId: string,
    readOnly = false,
    expectedParentTaskId?: string,
  ): Promise<{
    ok: true
    restoredFiles: string[]
    removedFiles: string[]
    record: MergeTrainRecord
  }> {
    if (readOnly) throw new HttpError(403, 'Rolling back a merge train requires write access.')
    const row = this.db
      .prepare('SELECT payload, backups_json FROM leapfrog_merge_trains WHERE id = ?')
      .get(trainId) as { payload: string; backups_json: string } | undefined
    if (!row) throw new HttpError(404, `Merge train "${trainId}" not found.`)
    const record = JSON.parse(row.payload) as MergeTrainRecord
    if (expectedParentTaskId && record.parentTaskId !== expectedParentTaskId) {
      throw new HttpError(403, '[OUTSIDE_SCOPE] Merge train belongs to another thread.')
    }
    if (record.status === 'rolled-back') {
      throw new HttpError(409, `Merge train "${trainId}" was already rolled back.`)
    }
    const backups = JSON.parse(row.backups_json) as MergeBackups
    const parentDir = await resolveToolCheckoutDir(s, record.parentTaskId)
    const { restoredFiles, removedFiles } = await this.restoreMergeTrainBackups(parentDir, backups)
    await refreshTaskChanges(s.store, s.git, record.parentTaskId, parentDir).catch(() => undefined)
    const updated: MergeTrainRecord = {
      ...record,
      status: 'rolled-back',
      steps: record.steps.map((step) =>
        step.status === 'applied' || step.status === 'verified'
          ? { ...step, status: 'rolled-back' }
          : step,
      ),
    }
    this.db
      .prepare('UPDATE leapfrog_merge_trains SET payload = ? WHERE id = ?')
      .run(JSON.stringify(updated), trainId)
    return { ok: true, restoredFiles, removedFiles, record: updated }
  }

  // -------------------------------------------------------------------------
  // Unified MCP tool entrypoint (`studio_leapfrog`)
  // -------------------------------------------------------------------------

  async runMcpTool(
    s: Services,
    callerTaskId: string,
    raw: unknown,
    readOnly = false,
    options?: { terminalsDisabled?: boolean; signal?: AbortSignal },
  ) {
    const command = decode(studioLeapfrogToolInputSchema, unwrapCommand(raw))
    const taskId = command.taskId ?? callerTaskId

    switch (command.action) {
      case 'switch_harness':
        if (readOnly) throw new HttpError(403, 'Switching harness requires write access.')
        return this.switchThreadHarness(s, {
          taskId,
          ...(command.targetAgentId ? { targetAgentId: command.targetAgentId } : {}),
          ...(command.targetProvider ? { targetProvider: command.targetProvider } : {}),
          ...(command.targetModel ? { targetModel: command.targetModel } : {}),
          ...(command.reason ? { reason: command.reason } : {}),
        })
      case 'revert_harness': {
        if (readOnly) throw new HttpError(403, 'Reverting harness requires write access.')
        const switchId =
          command.switchId ?? this.listHarnessSwitches(taskId).find((rec) => !rec.reverted)?.id
        if (!switchId) {
          throw new HttpError(404, 'No active harness switch found to revert for this thread.')
        }
        return this.revertThreadHarnessSwitch(s, switchId, taskId)
      }
      case 'visual_fix':
        if (!command.note) throw new HttpError(400, 'Provide note for visual_fix.')
        return this.createVisualFix(
          s,
          {
            taskId,
            source: command.source ?? 'browser',
            note: command.note,
            ...(command.x !== undefined ? { x: command.x } : {}),
            ...(command.y !== undefined ? { y: command.y } : {}),
            ...(command.selector ? { selector: command.selector } : {}),
            ...(command.accessibilityLabel
              ? { accessibilityLabel: command.accessibilityLabel }
              : {}),
          },
          { stageIntoDraft: !readOnly },
        )
      case 'distill_thread':
        return this.distillThread(
          s,
          {
            taskId,
            target: command.distillTarget ?? 'skill',
            ...(command.name ? { name: command.name } : {}),
            ...(command.verifyCommand ? { verifyCommand: command.verifyCommand } : {}),
          },
          readOnly,
        )
      case 'list_evals': {
        const task = s.store.taskSummary(taskId)
        return { evals: this.listLocalEvals(task.repositoryId) }
      }
      case 'run_eval':
        if (!command.evalId) throw new HttpError(400, 'Provide evalId.')
        return this.runLocalEval(s, taskId, command.evalId, readOnly, options)
      case 'offload_rules':
        return { rules: this.listComputeOffloadRules() }
      case 'triage_deck':
        return {
          items: this.buildMobileTriageDeck(s, {
            ...(command.limit !== undefined ? { limit: command.limit } : {}),
            ...(command.includeSnoozed !== undefined
              ? { includeSnoozed: command.includeSnoozed }
              : {}),
          }),
        }
      case 'triage_act':
        if (!command.triageAction) throw new HttpError(400, 'Provide triageAction.')
        return this.executeTriageAction(
          s,
          {
            taskId,
            triageAction: command.triageAction,
            ...(command.snoozePreset ? { snoozePreset: command.snoozePreset } : {}),
            ...(command.snoozeUntil ? { snoozeUntil: command.snoozeUntil } : {}),
            ...(command.prompt ? { prompt: command.prompt } : {}),
          },
          readOnly,
        )
      case 'park_thought':
        if (!command.note) throw new HttpError(400, 'Provide note for park_thought.')
        return this.parkThoughtAsThread(
          s,
          {
            note: command.note,
            ...(command.name ? { title: command.name } : {}),
            ...(command.repositoryId ? { repositoryId: command.repositoryId } : {}),
            ...(command.snoozePreset ? { snoozePreset: command.snoozePreset } : {}),
            ...(command.snoozeUntil ? { snoozeUntil: command.snoozeUntil } : {}),
            ...(command.autoStart !== undefined ? { autoStart: command.autoStart } : {}),
          },
          readOnly,
        )
      case 'resume_recap':
        return this.buildResumeRecap(s, command.taskId)
      case 'voice_triage':
        if (!command.transcript) throw new HttpError(400, 'Provide transcript.')
        return parseVoiceTriageCommand(command.transcript)
      case 'traffic_control':
        return this.checkTrafficControl(s, taskId)
      case 'merge_train':
        return this.runMergeTrain(
          s,
          {
            parentTaskId: taskId,
            ...(command.subthreadIds ? { subthreadIds: command.subthreadIds } : {}),
            ...(command.verifyCommand ? { verifyCommand: command.verifyCommand } : {}),
          },
          readOnly,
          {
            ...(options?.terminalsDisabled !== undefined
              ? { terminalsDisabled: options.terminalsDisabled }
              : {}),
            enforceChildOwnership: true,
            ...(options?.signal ? { signal: options.signal } : {}),
          },
        )
      case 'rollback_train':
        if (!command.trainId) throw new HttpError(400, 'Provide trainId.')
        return this.rollbackMergeTrain(s, command.trainId, readOnly, taskId)
    }
  }
}
