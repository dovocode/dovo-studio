import type { TaskMetadata as Task } from './task-summary.js'
import type { ProviderStartupStep } from '../workspace.js'

const startupLabels: Record<Exclude<ProviderStartupStep, 'sending-prompt'>, string> = {
  starting: 'Starting agent…',
  initializing: 'Initializing agent…',
  'opening-session': 'Opening agent session…',
  'resuming-session': 'Resuming agent session…',
  'connecting-tools': 'Connecting agent tools…',
}

export function providerStartupLabel(task: Pick<Task, 'status' | 'runPhase' | 'runAttempt'>) {
  if (task.status !== 'running') return undefined
  if (task.runPhase === 'preparing') return startupLabels.starting
  const attempt = task.runAttempt
  if (
    task.runPhase === 'provider' &&
    attempt?.providerStartup &&
    attempt.providerStartup !== 'sending-prompt' &&
    !attempt.promptAccepted
  )
    return startupLabels[attempt.providerStartup]
}

export type PreparationStepState = 'done' | 'active' | 'pending' | 'failed'
export type PreparationStep = {
  id: string
  label: string
  detail?: string
  state: PreparationStepState
}
export type TaskPreparation = {
  steps: PreparationStep[]
  /** 0–1: finished steps plus half of the active one, for a progress bar. */
  progress: number
  /** When the active step started, as reported by the runtime. */
  startedAt: string
  /** The run stopped on the active step; `error` says why and the task can be retried. */
  failed: boolean
  error?: string
}

const labels: Record<string, string> = {
  models: 'Discover available models',
  tune: 'Tune is choosing a model',
  maestro: 'Maestro is choosing a model',
  'scope-context': 'Scope is inspecting projects',
  scope: 'Scope is choosing projects',
  fetch: 'Fetch latest from origin',
  pull: 'Fetch the pull request',
  worktree: 'Create worktree',
  restore: 'Restore worktree',
  setup: 'Run setup command',
  agent: 'Start the agent',
}
// A newer runtime may report a step this client does not know; still show it readably.
const readable = (id: string) => {
  const words = id.replace(/[-_]+/g, ' ').trim()
  return words ? words[0].toUpperCase() + words.slice(1) : 'Prepare'
}
function detail(task: Task, id: string) {
  const preparation = task.preparation
  if ((id === 'worktree' || id === 'restore') && preparation?.branch) return preparation.branch
  if (id === 'pull' && task.pullRequest) return `#${task.pullRequest.number}`
  if (id === 'agent' && task.harness?.model) return task.harness.model
  if (id === 'setup') {
    const command = task.setupCommand?.trim().split('\n')[0]?.trim()
    if (command) return command.length > 80 ? `${command.slice(0, 79)}…` : command
  }
  return undefined
}

/** The checkout steps of a run that is preparing, or that failed while preparing. Undefined
 * when there is nothing to show beyond the plain "Preparing" line (no worktree work, or an
 * older runtime). */
export function taskPreparation(task: Task): TaskPreparation | undefined {
  const preparation = task.preparation
  if (!preparation?.steps.length) return undefined
  const failed = !!preparation.failed && task.status === 'failed'
  const selectingProjects =
    task.status === 'draft' &&
    task.autoProject &&
    (preparation.current === 'scope-context' || preparation.current === 'scope')
  if (!failed && !selectingProjects && (task.status !== 'running' || task.runPhase !== 'preparing'))
    return undefined
  const active = preparation.steps.indexOf(preparation.current)
  const state = (index: number): PreparationStepState =>
    active < 0 || index > active
      ? 'pending'
      : index < active
        ? 'done'
        : failed
          ? 'failed'
          : 'active'
  const steps = preparation.steps.map((id, index): PreparationStep => ({
    id,
    label: labels[id] ?? readable(id),
    detail: detail(task, id),
    state: state(index),
  }))
  return {
    steps,
    progress: active < 0 ? 0 : (active + 0.5) / steps.length,
    startedAt: preparation.startedAt,
    failed,
    ...(failed && task.error ? { error: task.error } : {}),
  }
}

/** Activity feedback follows the runtime's active step, including checkout preparation. */
export function preparationActivity(preparation: TaskPreparation) {
  const step = preparation.steps.find((step) => step.state === 'active' || step.state === 'failed')
  if (!step) return undefined
  switch (step.id) {
    case 'tune':
      return {
        id: 'tune',
        title: 'Tune is working',
        stopped: 'Tune stopped',
        description: 'Choosing a model for your message',
      } as const
    case 'maestro':
      return {
        id: 'maestro',
        title: 'Maestro is working',
        stopped: 'Maestro stopped',
        description: 'Choosing an agent and model for your message',
      } as const
    case 'scope-context':
      return {
        id: 'scope',
        title: 'Scope is working',
        stopped: 'Scope stopped',
        description: 'Reviewing available projects',
      } as const
    case 'scope':
      return {
        id: 'scope',
        title: 'Scope is working',
        stopped: 'Scope stopped',
        description: 'Choosing projects for your message',
      } as const
    case 'worktree':
      return {
        id: 'worktree',
        title: 'Creating worktree',
        stopped: 'Worktree creation stopped',
        description: 'Preparing a separate checkout for this thread',
      } as const
    case 'restore':
      return {
        id: 'restore',
        title: 'Restoring worktree',
        stopped: 'Worktree restore stopped',
        description: 'Restoring the checkout for this thread',
      } as const
    case 'fetch':
      return {
        id: 'fetch',
        title: 'Fetching latest changes',
        stopped: 'Fetch stopped',
        description: 'Checking origin before the checkout starts',
      } as const
    case 'pull':
      return {
        id: 'pull',
        title: 'Fetching pull request',
        stopped: 'Pull request fetch stopped',
        description: 'Preparing the pull request branch',
      } as const
    case 'setup':
      return {
        id: 'setup',
        title: 'Setting up the project',
        stopped: 'Project setup stopped',
        description: 'Running the configured setup command',
      } as const
    case 'models':
      return {
        id: 'models',
        title: 'Discovering models',
        stopped: 'Model discovery stopped',
        description: 'Checking models available to this agent',
      } as const
    case 'agent':
      return {
        id: 'agent',
        title: 'Starting the agent',
        stopped: 'Agent startup stopped',
        description: 'Passing your message to the selected agent',
      } as const
    default:
      return {
        id: 'other',
        title: step.label,
        stopped: `${step.label} stopped`,
        description: 'Preparing this thread',
      } as const
  }
}

/** Seconds spent on the active step, e.g. "12s" or "2m 05s"; empty for the first few
 * seconds or an unreadable time. Clock skew between devices never shows a negative time. */
export function preparationElapsed(startedAt: string, now = Date.now()) {
  const started = Date.parse(startedAt)
  if (!Number.isFinite(started)) return ''
  const seconds = Math.max(0, Math.floor((now - started) / 1000))
  if (seconds < 3) return ''
  if (seconds < 60) return `${seconds}s`
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`
}
