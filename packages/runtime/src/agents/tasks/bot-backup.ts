import { providerFailureKind } from '../execution/provider-failure.js'
import { isDeepStrictEqual } from 'node:util'
import { createHash, randomUUID } from 'node:crypto'
import {
  decode,
  taskHarnessSchema,
  botPaused,
  nativeAgentWorking,
  type TaskHarness,
} from '@dovo/protocol'
import type { Services } from '../../services.js'
import { HttpError, errorMessage } from '../../errors.js'
import { continueHarness } from './thread-handoff.js'

/** Compare provider/account choices without permission defaults or inherited resources. */
function target(agent: TaskHarness) {
  return {
    provider: agent.provider,
    model: agent.model,
    reasoning: agent.reasoning ?? '',
    endpoint: agent.executablePath || agent.endpoint,
    configDirectory: agent.configDirectory,
    acpInstallationId: agent.acpInstallationId,
    acpMode: agent.acpMode,
    acpConfig: agent.acpConfig ?? {},
    args: agent.args ?? [],
    env: agent.env ?? {},
    envSecrets: agent.envSecrets ?? {},
  }
}

/** Ordered deduped backup agent IDs from Bot override (if configured) or project task behavior. */
function configuredBackupChain(s: Services, task: ReturnType<Services['store']['task']>): string[] {
  const botChain = [
    ...(task.bot?.backupAgentIds ?? []),
    ...(task.bot?.backupAgentId ? [task.bot.backupAgentId] : []),
  ]
  if (botChain.length) return [...new Set(botChain)]
  const behavior = s.store.projectSettings(task.repositoryId).taskBehavior
  const projectChain = [
    ...(behavior?.backupAgentIds ?? []),
    ...(behavior?.backupAgentId ? [behavior.backupAgentId] : []),
  ]
  return [...new Set(projectChain)]
}

function hashJson(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function readAttemptedFingerprints(raw: unknown, inputHash: string): Set<string> {
  if (typeof raw !== 'string' || !raw) return new Set()
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { inputHash?: unknown; attempted?: unknown }
      if (parsed.inputHash === inputHash && Array.isArray(parsed.attempted)) {
        return new Set(
          parsed.attempted.filter((entry): entry is string => typeof entry === 'string'),
        )
      }
      return new Set()
    } catch {
      return new Set()
    }
  }
  // Preserve compatibility with legacy single-fingerprint rows from earlier runtimes.
  return new Set([raw])
}

/** Switch along the configured backup chain before acceptance. Never replay accepted work or loop. */
export async function applyBotBackup(s: Services, id: string, turnId: string) {
  const task = s.store.task(id)
  const backupIds = configuredBackupChain(s, task)
  const agents = s.store.agentsFor(task.repositoryId)
  const current = s.store.taskAgent(task)
  const turn = task.turns?.at(-1)
  if (
    (task.bot && botPaused(task)) ||
    task.pendingHarness ||
    !current ||
    task.replica ||
    task.machineHandoff ||
    task.status !== 'failed' ||
    task.activeRunId ||
    turn?.id !== turnId ||
    turn.status !== 'failed' ||
    !task.runAttempt ||
    task.runAttempt.promptAccepted ||
    task.runPhase ||
    task.queue?.length ||
    // Workers still belong to the current session, so its provider cannot be replaced yet.
    task.subagents?.some((child) => child.source !== 'dovo' && nativeAgentWorking(child)) ||
    task.subagentInbox?.length ||
    turn.checkpoint?.error ||
    task.draftTurnSettings ||
    !['capacity', 'quota', 'unavailable'].includes(providerFailureKind(task.error ?? ''))
  )
    return
  const attemptKey = `bot-backup-attempt:${id}`
  // Handover clears consumedMessageIds for the fresh session, which expands
  // runAttempt.inputMessageIds to earlier history. Anchor the failover ledger to the
  // latest user message ID so every hop in a failover chain shares one attempt set.
  const latestUserMessageId =
    [...task.messages].reverse().find((m) => m.role === 'user')?.id ??
    task.runAttempt.inputMessageIds.at(-1) ??
    ''
  const chainInputIds = latestUserMessageId
    ? [latestUserMessageId]
    : task.runAttempt.inputMessageIds
  const inputHash = hashJson(chainInputIds)
  const existingRaw = s.db.prepare('SELECT value FROM documents WHERE id=?').pluck().get(attemptKey)
  const attempted = readAttemptedFingerprints(existingRaw, inputHash)
  const currentTargetHash = hashJson({
    inputIds: chainInputIds,
    target: target(current),
  })
  attempted.add(currentTargetHash)

  let chosen:
    | {
        backup: (typeof agents)[number]
        harness: TaskHarness
        fingerprint: string
        targetFingerprint: string
        step: number
      }
    | undefined

  for (let idx = 0; idx < backupIds.length; idx++) {
    const candidate = agents.find((agent) => agent.id === backupIds[idx])
    if (!candidate) continue
    const candidateHarness = decode(taskHarnessSchema, {
      ...candidate,
      permission: current.permission,
      approvalPolicy: current.approvalPolicy,
      sandboxMode: current.sandboxMode,
      resources: current.resources,
      instructions: current.instructions,
      cloudIntegrations: current.cloudIntegrations,
    })
    if (isDeepStrictEqual(target(current), target(candidateHarness))) continue
    const fingerprint = hashJson({
      inputIds: chainInputIds,
      backupId: candidate.id,
      target: target(candidateHarness),
    })
    const targetFingerprint = hashJson({
      inputIds: chainInputIds,
      target: target(candidateHarness),
    })
    if (attempted.has(fingerprint) || attempted.has(targetFingerprint)) continue
    chosen = {
      backup: candidate,
      harness: candidateHarness,
      fingerprint,
      targetFingerprint,
      step: idx + 1,
    }
    break
  }

  if (!chosen) {
    // Secondary path: same-provider isolated account hot-swap failover before acceptance.
    const providerAccounts = s.providerAccounts.list(current.provider)
    const activeAccount = providerAccounts.find((a) => a.active) ?? providerAccounts[0]
    if (!activeAccount) return
    const exhausted = new Set<string>([activeAccount.id])
    for (const acc of providerAccounts) {
      const accEnv = s.providerAccounts.launchEnvForAccount(acc.id)
      const accFp = hashJson({ inputIds: chainInputIds, accountId: acc.id, accEnv })
      if (attempted.has(accFp)) exhausted.add(acc.id)
    }
    const nextAccount = s.providerAccounts.failoverAccount(activeAccount.id, exhausted)
    if (!nextAccount) return
    const nextEnv = s.providerAccounts.launchEnvForAccount(nextAccount.id)
    const nextFp = hashJson({ inputIds: chainInputIds, accountId: nextAccount.id, accEnv: nextEnv })
    attempted.add(nextFp)
    s.db
      .prepare('INSERT OR REPLACE INTO documents (id,value) VALUES (?,?)')
      .run(attemptKey, JSON.stringify({ inputHash, attempted: [...attempted] }))
    s.providerAccounts.setActiveAccount(nextAccount.id)
    const nextHarness = decode(taskHarnessSchema, {
      ...current,
      configDirectory: nextAccount.isolatedHomeDir,
      env: { ...(current.env ?? {}), ...nextEnv },
    })
    const accountReqId = randomUUID()
    try {
      await continueHarness(s, { id, requestId: accountReqId, stop: false, harness: nextHarness })
      s.activity.add(
        'task',
        id,
        `Automatic account failover: ${current.provider} (${activeAccount.label} → ${nextAccount.label}). Access settings were retained.`,
        { turnId },
      )
      await s.tasks.start(id)
    } catch (error) {
      try {
        s.providerAccounts.setActiveAccount(activeAccount.id)
      } catch {
        // Ignore rollback failure if account was removed concurrently.
      }
      s.activity.add(
        'task',
        id,
        `Automatic account failover could not start: ${errorMessage(error)}`,
        { turnId },
      )
      throw error
    }
    return
  }
  const { backup, harness, fingerprint, targetFingerprint, step } = chosen
  const revision = task.bot?.revision
  attempted.add(fingerprint)
  attempted.add(targetFingerprint)
  // Consume before async handover. Failure, restart or changed defaults cannot loop this input.
  s.db
    .prepare('INSERT OR REPLACE INTO documents (id,value) VALUES (?,?)')
    .run(attemptKey, JSON.stringify({ inputHash, attempted: [...attempted] }))
  const requestId = randomUUID()
  try {
    await continueHarness(s, { id, requestId, stop: false, harness }, () => {
      const latest = s.store.task(id)
      const latestAgents = s.store.agentsFor(latest.repositoryId)
      if (
        (revision !== undefined && latest.bot?.revision !== revision) ||
        latest.status !== 'failed' ||
        latest.turns?.at(-1)?.id !== turnId ||
        latest.activeRunId ||
        !isDeepStrictEqual(s.store.taskAgent(latest), current) ||
        !isDeepStrictEqual(
          latestAgents.find((agent) => agent.id === backup.id),
          backup,
        )
      )
        throw new HttpError(
          409,
          'Bot changed while preparing its backup. The conversation is kept.',
        )
    })
    const chainNote = backupIds.length > 1 ? ` (${step}/${backupIds.length})` : ''
    s.activity.add(
      'task',
      id,
      `Automatic backup${chainNote}: ${current.provider}/${current.model} → ${backup.provider}/${backup.model}. The original provider failed before accepting the request. Access settings were retained.`,
      { turnId },
    )
    // The failed request was not accepted. The normal bounded handover replays it.
    await s.tasks.start(id)
  } catch (error) {
    s.activity.add('task', id, `Automatic backup could not start: ${errorMessage(error)}`, {
      turnId,
    })
    const latest = s.store.taskSummary(id)
    if (
      latest.harnessHandoff?.id === requestId &&
      !latest.activeRunId &&
      latest.history.latestTurn?.id === turnId
    )
      s.store.updateTask(id, (currentTask) => ({
        ...currentTask,
        status: 'failed',
        queuePaused: true,
        error: `Automatic backup could not start. ${errorMessage(error)}`,
      }))
    throw error
  }
}
