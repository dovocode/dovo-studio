import { randomUUID } from 'node:crypto'
import {
  botPaused,
  buildBotAutoWakePrompt,
  evaluateLookAroundCommand,
  LOOK_AROUND_REFUSAL_MESSAGE,
  nextScheduleTime,
  permissionPolicyCapabilities,
  routineQuietNow,
  SCRATCH_PROJECT_ID,
  type Agent,
  type BotSignalSnapshot,
  type Task,
  type TaskHarness,
  type TaskSummary,
} from '@dovo/protocol'
import type { Services } from '../../services.js'
import { HttpError } from '../../errors.js'
import { resolveBotAutoWakeContext } from './bot-auto-wake-context.js'

/** Enforce Look Around read-only command allowlist at the runtime terminal boundary. */
export function enforceLookAroundCommandBoundary(
  s: Pick<Services, 'store'>,
  taskId: string,
  command: string,
): void {
  const task = s.store.get().tasks.find((t) => t.id === taskId)
  if (!task) return
  const isLookAround =
    task.botJob?.runId?.startsWith('look-around:') || task.title.startsWith('Look around · ')
  if (!isLookAround) return
  const check = evaluateLookAroundCommand(command)
  if (!check.allowed) {
    throw new HttpError(403, check.refusal || LOOK_AROUND_REFUSAL_MESSAGE)
  }
}

function agentHarness(agent: Agent): TaskHarness {
  const {
    id: _id,
    name: _name,
    icon: _icon,
    globalPreset: _preset,
    serverOverride: _override,
    ...harness
  } = agent
  return harness
}

/** Turns off Look Around for a Bot whose owner rated enough suggestions Not useful. The Bot's
 * own setting changes, so its owner sees the pause and can turn Look Around on again. */
function applyRequestedPause(s: Services, botTask: TaskSummary) {
  if (!s.botSuggestions?.getSavedConfig(botTask.id)?.autoPausedReason) return
  s.store.transaction(() => {
    const reason = s.botSuggestions.takePauseRequest(botTask.id)
    if (!reason || !botTask.bot?.lookAround?.enabled) return
    s.store.updateTask(botTask.id, (task) =>
      task.bot?.lookAround
        ? {
            ...task,
            bot: {
              ...task.bot,
              lookAround: { ...task.bot.lookAround, enabled: false },
              revision: randomUUID(),
              updatedAt: new Date().toISOString(),
            },
          }
        : task,
    )
    s.activity.add('task', botTask.id, reason)
  })
}

/** Run an isolated, strictly read-only proactive Look Around worker for a Bot. */
export async function runBotLookAround(
  s: Services,
  botId: string,
  options: { manual?: boolean; slotId?: string; startWorker?: boolean } = {},
): Promise<{ started: boolean; workerTaskId?: string; skippedReason?: string }> {
  const botTask = s.store.get().tasks.find((t) => t.id === botId)
  if (!botTask?.bot || botTask.archivedAt || botTask.replica) {
    throw new HttpError(404, 'Bot not found.')
  }
  if (botPaused(botTask)) {
    return { started: false, skippedReason: 'Bot is paused.' }
  }
  const config = botTask.bot.lookAround
  if (!options.manual && !config?.enabled) {
    return { started: false, skippedReason: 'Look around is disabled.' }
  }
  if (botTask.spendPause) {
    return { started: false, skippedReason: 'Unattended spend limit reached.' }
  }
  if (!options.manual && config?.respectQuietHours !== false) {
    const tz = config?.timezone?.trim() || 'UTC'
    if (routineQuietNow({ start: '22:00', end: '07:00', timezone: tz })) {
      return { started: false, skippedReason: `Deferred during quiet hours (22:00–07:00 ${tz}).` }
    }
  }

  // Check deterministic slot deduplication BEFORE evaluating or acknowledging signals so a
  // change arriving during an already-processed slot is never silently swallowed.
  const slotKey = options.slotId ? `look-around-slot:${botId}:${options.slotId}` : undefined
  if (slotKey) {
    const existing = s.db.prepare('SELECT value FROM documents WHERE id = ?').pluck().get(slotKey)
    if (existing) {
      return { started: false, skippedReason: 'Look around slot already ran.' }
    }
  }

  // Zero-token pre-wake signal gate on scheduled polls: peek first, acknowledge only when
  // either skipping an unchanged poll or durably committing the spawned worker.
  let signalDeltaSummary = ''
  let pendingSignalAck: BotSignalSnapshot | undefined
  if (!options.manual && s.botIntelligence) {
    const workspace = s.store.get()
    const dueBotItemIds = (s.botItems?.list?.(botId) ?? [])
      .filter((item) => item.status !== 'done' && item.status !== 'canceled')
      .map((item) => item.id)
    const openPrStates: Record<string, string> = {}
    for (const t of workspace.tasks) {
      if (t.archived || !t.linkedPullRequests?.length) continue
      if (
        botTask.repositoryId &&
        botTask.repositoryId !== SCRATCH_PROJECT_ID &&
        t.repositoryId !== botTask.repositoryId
      ) {
        continue
      }
      for (const pr of t.linkedPullRequests) {
        openPrStates[`${pr.repositoryUrl}#${pr.number}`] = `${t.status}:${t.files.length}`
      }
    }
    const signalSnapshot: BotSignalSnapshot = {
      dueBotItemIds,
      openPrStates,
    }
    const gate = s.botIntelligence.peekSignalGate(botId, signalSnapshot)
    if (!gate.changed) {
      s.botIntelligence.ackSignalGate(botId, signalSnapshot, false)
      return {
        started: false,
        skippedReason: 'No signal changes since last check (0 tokens spent).',
      }
    }
    pendingSignalAck = signalSnapshot
    signalDeltaSummary = gate.summary
  }

  const now = new Date().toISOString()
  const workerId = randomUUID()
  const runId = `look-around:${options.slotId ?? workerId}`
  const wakeContext = resolveBotAutoWakeContext(s, botTask)
  const basePrompt = buildBotAutoWakePrompt(wakeContext, { mode: 'look-around' })
  const prompt = signalDeltaSummary
    ? `[Signal Delta: ${signalDeltaSummary}]\n\n${basePrompt}`
    : basePrompt
  const tierConfig = s.botIntelligence?.getTierConfig(botId)
  const scout = s.store
    .agentsFor(botTask.repositoryId)
    .find((agent) => agent.id === tierConfig?.scoutAgentId)
  const targetRepoId =
    botTask.repositoryId && botTask.repositoryId !== SCRATCH_PROJECT_ID
      ? botTask.repositoryId
      : SCRATCH_PROJECT_ID

  const baseHarness = scout ? agentHarness(scout) : botTask.harness
  const baseCaps = baseHarness ? permissionPolicyCapabilities(baseHarness.provider) : undefined
  const effectiveResources = s.store.taskResources(botTask)
  const readOnlyHarness = baseHarness
    ? {
        ...baseHarness,
        resources: effectiveResources,
        permission: 'read-only' as const,
        approvalPolicy: baseCaps?.approvalPolicies.includes('never')
          ? ('never' as const)
          : undefined,
        sandboxMode: baseCaps?.sandboxModes.includes('read-only')
          ? ('read-only' as const)
          : undefined,
      }
    : undefined

  const workerTask: Task = {
    id: workerId,
    title: `Look around · ${botTask.title}`.slice(0, 120),
    repositoryId: targetRepoId,
    agentId: scout?.id ?? botTask.agentId,
    ...(readOnlyHarness ? { harness: readOnlyHarness } : {}),
    status: 'draft',
    createdAt: now,
    updatedAt: now,
    messages: [
      {
        id: randomUUID(),
        role: 'user',
        text: prompt,
        createdAt: now,
      },
    ],
    files: [],
    draft: '',
    example: false,
    origin: `look-around:${botId}`,
    botJob: {
      botId,
      runId,
    },
  }

  s.store.transaction(() => {
    s.store.update((w) => ({
      ...w,
      tasks: [...w.tasks, workerTask],
    }))
    if (slotKey) {
      s.db
        .prepare('INSERT OR IGNORE INTO documents (id, value) VALUES (?, ?)')
        .run(slotKey, JSON.stringify({ workerId, at: now }))
    }
    if (pendingSignalAck && s.botIntelligence) {
      s.botIntelligence.ackSignalGate(botId, pendingSignalAck, true)
    }
    s.activity.add('task', botId, 'Started read-only Look around pass', { workerId, runId })
  })

  if (options.startWorker !== false) {
    void s.tasks.start(workerId).catch(() => {
      // Worker start errors are recorded on the worker thread itself.
    })
  }
  return { started: true, workerTaskId: workerId }
}

/** Evaluate all active Bots with scheduled Look Around enabled and start any due slot once. */
export async function tickScheduledBotLookArounds(
  s: Services,
  nowMs = Date.now(),
  options: { startWorker?: boolean } = {},
): Promise<{ startedBotIds: string[] }> {
  const startedBotIds: string[] = []
  for (const task of s.store.get().tasks)
    if (task.bot && !task.archivedAt && !task.replica) applyRequestedPause(s, task)
  const bots = s.store
    .get()
    .tasks.filter((t) => t.bot && !t.archivedAt && !t.replica && t.bot.lookAround?.enabled)
  for (const botTask of bots) {
    const config = botTask.bot?.lookAround
    if (!config?.enabled || botPaused(botTask) || botTask.spendPause) continue
    try {
      const dueMs = nextScheduleTime(config.schedule, config.timezone, new Date(nowMs - 60_000))
      if (dueMs === undefined || dueMs > nowMs) continue
      const slotId = new Date(dueMs).toISOString()
      const res = await runBotLookAround(s, botTask.id, {
        manual: false,
        slotId,
        startWorker: options.startWorker,
      })
      if (res.started) startedBotIds.push(botTask.id)
    } catch (error) {
      console.error(`Look around schedule failed for bot ${botTask.id}`, error)
    }
  }
  return { startedBotIds }
}
