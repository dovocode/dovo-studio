import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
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
  selectComputeOffloadTarget,
  shouldBubbleBotThreadToInbox,
  studioLeapfrogToolInputSchema,
  visualFixAnnotationSchema,
  type ComputeOffloadRule,
  type HarnessSwitchRecord,
  type LocalEvalCase,
  type MergeTrainRecord,
  type MergeTrainStep,
  type TriageDeckItem,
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
  ): { record: HarnessSwitchRecord; handoffPrompt: string } {
    const input = decode(harnessSwitchRequestSchema, unwrapCommand(raw))
    const task = s.store.task(input.taskId)
    const workspace = s.store.get()

    let targetAgentId = input.targetAgentId
    if (!targetAgentId && input.targetProvider) {
      const match = workspace.agents.find(
        (agent) =>
          agent.provider === input.targetProvider &&
          (!input.targetModel || agent.model === input.targetModel),
      )
      targetAgentId = match?.id
    }
    if (!targetAgentId) {
      const fallback = workspace.agents.find((agent) => agent.id !== task.agentId)
      targetAgentId = fallback?.id
    }
    if (!targetAgentId) {
      throw new HttpError(400, 'No alternate target agent/harness is configured to switch to.')
    }

    const packet = buildHarnessHandoffPacket({
      taskId: task.id,
      title: task.title,
      fromAgentId: task.agentId,
      toAgentId: targetAgentId,
      reason: input.reason,
      changedFiles: task.files.map((f) => f.path),
      recentMessages: task.messages,
      lastVerifySummary: input.lastVerifySummary,
    })

    const now = new Date().toISOString()
    const record: HarnessSwitchRecord = {
      id: randomUUID(),
      taskId: task.id,
      fromAgentId: task.agentId,
      toAgentId: targetAgentId,
      ...(task.sessionId ? { previousSessionId: task.sessionId } : {}),
      reason: packet.reason,
      handoffPrompt: packet.handoffPrompt,
      reverted: false,
      createdAt: now,
    }

    this.db
      .prepare(
        `INSERT INTO leapfrog_harness_switches (id, task_id, payload, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(record.id, task.id, JSON.stringify(record), now)

    const targetAgent = workspace.agents.find((agent) => agent.id === targetAgentId)
    if (!targetAgent) {
      throw new HttpError(404, `Target agent "${targetAgentId}" not found.`)
    }

    s.store.updateTaskHistory(task.id, (current) => ({
      ...current,
      agentId: targetAgent.id,
      sessionId: undefined,
      providerLock: targetAgent.provider,
      harnessHandoff: {
        id: record.id,
        provider: targetAgent.provider,
        harnessLabel: targetAgent.name,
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
    return { record, handoffPrompt: packet.handoffPrompt }
  }

  revertThreadHarnessSwitch(
    s: Services,
    switchId: string,
  ): { ok: true; record: HarnessSwitchRecord } {
    const row = this.db
      .prepare('SELECT payload FROM leapfrog_harness_switches WHERE id = ?')
      .get(switchId) as { payload: string } | undefined
    if (!row) throw new HttpError(404, 'Harness switch record not found.')
    const record = JSON.parse(row.payload) as HarnessSwitchRecord
    const now = new Date().toISOString()
    const updated: HarnessSwitchRecord = { ...record, reverted: true }

    this.db
      .prepare('UPDATE leapfrog_harness_switches SET payload = ? WHERE id = ?')
      .run(JSON.stringify(updated), switchId)

    const fromAgent = s.store.get().agents.find((agent) => agent.id === record.fromAgentId)
    s.store.updateTaskHistory(record.taskId, (current) => ({
      ...current,
      agentId: record.fromAgentId,
      sessionId: record.previousSessionId,
      ...(fromAgent
        ? {
            providerLock: fromAgent.provider,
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
    }))
    return { ok: true, record: updated }
  }

  listHarnessSwitches(taskId: string): HarnessSwitchRecord[] {
    const rows = this.db
      .prepare(
        'SELECT payload FROM leapfrog_harness_switches WHERE task_id = ? ORDER BY created_at DESC LIMIT 20',
      )
      .all(taskId) as Array<{ payload: string }>
    return rows.map((r) => JSON.parse(r.payload) as HarnessSwitchRecord)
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

  async distillThread(s: Services, raw: unknown) {
    const input = decode(distillThreadRequestSchema, unwrapCommand(raw))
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

  async runLocalEval(s: Services, taskId: string, evalId: string, readOnly = false) {
    const row = this.db
      .prepare('SELECT payload FROM leapfrog_local_evals WHERE id = ?')
      .get(evalId) as { payload: string } | undefined
    if (!row) throw new HttpError(404, `Local eval "${evalId}" not found.`)
    const evalCase = JSON.parse(row.payload) as LocalEvalCase
    const res = await runVerifyRunTool(
      s,
      taskId,
      { kind: 'custom', command: evalCase.verifyCommand },
      { readOnly },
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
    const peers = s.retrievalPeers?.list?.() ?? []
    const peer = peers.find(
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
  // 5. Walk-and-Ship Mobile Triage Deck
  // -------------------------------------------------------------------------

  buildMobileTriageDeck(s: Services): TriageDeckItem[] {
    const items: TriageDeckItem[] = []
    const workspace = s.store.get()

    for (const task of workspace.tasks) {
      if (task.archived) continue
      if (task.botJob && !shouldBubbleBotThreadToInbox(task)) continue
      if (task.status === 'review') {
        items.push({
          id: `review:${task.id}`,
          kind: 'review-finding',
          taskId: task.id,
          title: task.botJob ? `Bot · ${task.title || task.id}` : task.title || task.id,
          summary:
            task.statusCheckpoint?.summary ||
            `${task.files.length} changed file(s) ready for review`,
          severity: 'medium',
          actions: ['approve', 'defer', 'open'],
          meta: { fileCount: task.files.length, fromBot: Boolean(task.botJob) },
        })
      }
      if (task.status === 'failed') {
        items.push({
          id: `failed:${task.id}`,
          kind: 'approval',
          taskId: task.id,
          title: `Failed: ${task.title || task.id}`,
          summary: task.error?.slice(0, 200) || 'Thread failed and needs steering or retry.',
          severity: 'high',
          actions: ['open', 'defer', 'reject'],
        })
      }
    }

    try {
      const suggestions = s.botSuggestions?.list?.() ?? []
      for (const sug of suggestions.slice(0, 15)) {
        if (sug.status !== 'open') continue
        items.push({
          id: `suggestion:${sug.id}`,
          kind: 'bot-suggestion',
          taskId: sug.botId,
          title: sug.title,
          summary: sug.why,
          severity: 'low',
          actions: ['approve', 'reject', 'defer'],
        })
      }
    } catch {
      /* bot suggestions optional in minimal test harnesses */
    }

    return items.slice(0, 40)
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

  async runMergeTrain(
    s: Services,
    input: {
      parentTaskId: string
      subthreadIds?: string[]
      verifyCommand?: string
    },
    readOnly = false,
  ): Promise<MergeTrainRecord> {
    if (readOnly) throw new HttpError(403, 'Running a merge train requires write access.')
    const parent = s.store.task(input.parentTaskId)
    const parentDir = await resolveToolCheckoutDir(s, parent.id)
    const allTasks = s.store.get().tasks
    const childIds = input.subthreadIds?.length
      ? input.subthreadIds
      : allTasks
          .filter(
            (t) =>
              !t.archived &&
              (t.groupedParent?.threadId === parent.id || t.spawnParent?.threadId === parent.id),
          )
          .map((t) => t.id)

    const trainId = randomUUID()
    const backups: Record<string, string | null> = {}
    const steps: MergeTrainStep[] = []
    let overallStatus: MergeTrainRecord['status'] = 'completed'

    for (let i = 0; i < childIds.length; i++) {
      const childId = childIds[i]!
      const child = s.store.task(childId)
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
        const childDir = await resolveToolCheckoutDir(s, child.id)
        for (const rel of childFiles) {
          const dst = resolveContainedPath(parentDir, rel)
          if (!(rel in backups)) {
            try {
              backups[rel] = await readFile(dst, 'utf8')
            } catch {
              backups[rel] = null
            }
          }
          const src = resolveContainedPath(childDir, rel)
          await mkdir(dirname(dst), { recursive: true })
          await copyFile(src, dst)
        }
        step.status = 'applied'

        if (input.verifyCommand) {
          const check = await runVerifyRunTool(s, parent.id, {
            kind: 'custom',
            command: input.verifyCommand,
          })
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

    await refreshTaskChanges(s.store, s.git, parent.id, parentDir).catch(() => undefined)
    const record: MergeTrainRecord = {
      id: trainId,
      parentTaskId: parent.id,
      ...(input.verifyCommand ? { verifyCommand: input.verifyCommand } : {}),
      status: overallStatus,
      steps,
      createdAt: new Date().toISOString(),
    }
    this.db
      .prepare(
        `INSERT INTO leapfrog_merge_trains (id, parent_task_id, payload, backups_json, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(trainId, parent.id, JSON.stringify(record), JSON.stringify(backups), record.createdAt)
    return record
  }

  async rollbackMergeTrain(
    s: Services,
    trainId: string,
    readOnly = false,
  ): Promise<{ ok: true; restoredFiles: string[]; record: MergeTrainRecord }> {
    if (readOnly) throw new HttpError(403, 'Rolling back a merge train requires write access.')
    const row = this.db
      .prepare('SELECT payload, backups_json FROM leapfrog_merge_trains WHERE id = ?')
      .get(trainId) as { payload: string; backups_json: string } | undefined
    if (!row) throw new HttpError(404, `Merge train "${trainId}" not found.`)
    const record = JSON.parse(row.payload) as MergeTrainRecord
    const backups = JSON.parse(row.backups_json) as Record<string, string | null>
    const parentDir = await resolveToolCheckoutDir(s, record.parentTaskId)
    const restoredFiles: string[] = []
    for (const [rel, previous] of Object.entries(backups)) {
      if (previous === null) continue
      const dst = resolveContainedPath(parentDir, rel)
      await mkdir(dirname(dst), { recursive: true })
      await writeFile(dst, previous, 'utf8')
      restoredFiles.push(rel)
    }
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
    return { ok: true, restoredFiles, record: updated }
  }

  // -------------------------------------------------------------------------
  // Unified MCP tool entrypoint (`studio_leapfrog`)
  // -------------------------------------------------------------------------

  async runMcpTool(s: Services, callerTaskId: string, raw: unknown, readOnly = false) {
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
      case 'revert_harness':
        if (readOnly) throw new HttpError(403, 'Reverting harness requires write access.')
        if (!command.switchId) throw new HttpError(400, 'Provide switchId.')
        return this.revertThreadHarnessSwitch(s, command.switchId)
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
        return this.distillThread(s, {
          taskId,
          target: command.distillTarget ?? 'skill',
          ...(command.name ? { name: command.name } : {}),
          ...(command.verifyCommand ? { verifyCommand: command.verifyCommand } : {}),
        })
      case 'list_evals': {
        const task = s.store.taskSummary(taskId)
        return { evals: this.listLocalEvals(task.repositoryId) }
      }
      case 'run_eval':
        if (!command.evalId) throw new HttpError(400, 'Provide evalId.')
        return this.runLocalEval(s, taskId, command.evalId, readOnly)
      case 'offload_rules':
        return { rules: this.listComputeOffloadRules() }
      case 'triage_deck':
        return { items: this.buildMobileTriageDeck(s) }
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
        )
      case 'rollback_train':
        if (!command.trainId) throw new HttpError(400, 'Provide trainId.')
        return this.rollbackMergeTrain(s, command.trainId, readOnly)
    }
  }
}
