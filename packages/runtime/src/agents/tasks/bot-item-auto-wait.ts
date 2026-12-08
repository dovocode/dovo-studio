import type { BotItem, BotItemWaitState, JobRun, TaskMetadata } from '@dovo/protocol'
import type { BotItemStore } from '../../storage/bot-items.js'

const providerLabels: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  opencode: 'OpenCode',
  vibe: 'Vibe',
  hermes: 'Hermes',
  copilot: 'Copilot',
  grok: 'Grok',
  muse: 'Muse',
  cursor: 'Cursor',
  pi: 'Pi',
  acp: 'ACP',
}

function formatResetLabel(provider: string | undefined, iso: string): string {
  const name = (provider && providerLabels[provider]) || 'Provider'
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return `${name} usage resets soon`
  const hh = String(d.getUTCHours()).padStart(2, '0')
  const mm = String(d.getUTCMinutes()).padStart(2, '0')
  return `${name} continues ${hh}:${mm} UTC`
}

function evaluateLinkedWorkerWait(
  item: BotItem,
  tasksById: ReadonlyMap<string, TaskMetadata>,
  runsById: ReadonlyMap<string, JobRun>,
  now = Date.now(),
): { allLinkedWorkersWaiting: boolean; waitState?: Omit<BotItemWaitState, 'autoManaged'> } {
  const linkedWorkers: TaskMetadata[] = []
  const linkedRuns: JobRun[] = []

  for (const link of item.links) {
    if (link.kind === 'worker' || link.kind === 'thread') {
      const task = tasksById.get(link.target)
      if (task && !task.archivedAt && task.status !== 'done' && task.status !== 'cancelled') {
        linkedWorkers.push(task)
      }
    } else if (link.kind === 'run') {
      const run = runsById.get(link.target)
      if (run && (run.status === 'running' || run.status === 'waiting')) {
        linkedRuns.push(run)
      }
    }
  }

  if (!linkedWorkers.length && !linkedRuns.length) {
    return { allLinkedWorkersWaiting: false }
  }

  let chosenWait: Omit<BotItemWaitState, 'autoManaged'> | undefined
  let latestQuotaMs = 0

  for (const worker of linkedWorkers) {
    const quotaAt = worker.quotaContinuation?.at
    const quotaMs = quotaAt ? Date.parse(quotaAt) : NaN
    if (quotaAt && Number.isFinite(quotaMs) && quotaMs > now) {
      if (quotaMs >= latestQuotaMs) {
        latestQuotaMs = quotaMs
        chosenWait = {
          reason: 'quota-reset',
          label: formatResetLabel(worker.harness?.provider, quotaAt),
          until: quotaAt,
        }
      }
      continue
    }
    if (worker.activity?.startsWith('Waiting for capacity')) {
      chosenWait ??= {
        reason: 'capacity',
        label: worker.activity.slice(0, 240),
      }
      continue
    }
    // At least one live linked worker is NOT waiting.
    return { allLinkedWorkersWaiting: false }
  }

  for (const run of linkedRuns) {
    if (run.pipelineWait) {
      chosenWait ??= {
        reason: 'pipeline',
        label: 'Waiting for CI',
      }
      continue
    }
    if (run.queuedForAdmission) {
      chosenWait ??= {
        reason: 'capacity',
        label: 'Queued for worker slot',
      }
      continue
    }
    if (run.waitingForStepPool) {
      chosenWait ??= {
        reason: 'capacity',
        label: 'Waiting for step pool',
      }
      continue
    }
    return { allLinkedWorkersWaiting: false }
  }

  return chosenWait
    ? { allLinkedWorkersWaiting: true, waitState: chosenWait }
    : { allLinkedWorkersWaiting: false }
}

/** Reconcile every open Bot Item against live worker quota, CI pipeline, and capacity waits. */
export function reconcileBotItemAutoWaits(
  botItems: BotItemStore,
  tasks: readonly TaskMetadata[],
  runs: readonly JobRun[],
  now = Date.now(),
): {
  updatedCount: number
  transitions: { itemId: string; transition: 'auto-wait' | 'auto-resume' }[]
} {
  const tasksById = new Map<string, TaskMetadata>()
  for (const task of tasks) tasksById.set(task.id, task)
  const runsById = new Map<string, JobRun>()
  for (const run of runs) runsById.set(run.id, run)

  const transitions: { itemId: string; transition: 'auto-wait' | 'auto-resume' }[] = []
  for (const item of botItems.list()) {
    if (item.status !== 'in-progress' && item.status !== 'waiting') continue
    const evaluated = evaluateLinkedWorkerWait(item, tasksById, runsById, now)
    const out = botItems.reconcileAutoWait(
      item.id,
      evaluated.allLinkedWorkersWaiting,
      evaluated.waitState,
    )
    if (out && out.transition !== 'none') {
      transitions.push({ itemId: item.id, transition: out.transition })
    }
  }
  return { updatedCount: transitions.length, transitions }
}
