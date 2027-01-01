import type { Task } from '../../workspace.js'
import { supportsAccess } from '../../auth/access.js'
import { selectPermissionPreset, type PermissionPolicy } from '../../auth/permission-policy.js'

/** Added to a plan-mode turn's prompt. The runtime also runs that turn read-only. */
export const PLAN_MODE_INSTRUCTION =
  'Plan mode: this turn is read-only. Explore the code and reply with a clear, numbered plan (1. 2. 3.) for the latest request. Pair the numbered steps with Dovo MDX components by default: use <Callout> for the goal and risks, <ScopeFence> for in/out of scope, <TradeoffMatrix> or <ProsCons> for design choices, <Mermaid> for architecture/data flow, <Checklist> for verification gates, and <FileRef> for key files (Markdown and nested components work inside them). Do not edit files, commit, or run commands that change anything; the user approves the plan before implementation.'
export const IMPLEMENT_PLAN_PROMPT = 'The plan looks good. Implement it now.'

/** Plan mode relies on the provider's own read-only boundary, never on the prompt alone. */
export function planModeIssue(agent: Pick<PermissionPolicy, 'provider'> | undefined) {
  return agent && supportsAccess(agent.provider, 'read-only')
    ? undefined
    : 'This harness has no read-only mode, so it cannot plan without changing files.'
}

/** One plan turn narrows the thread's policy; the saved thread permissions stay unchanged. */
export function planModeAgent<T extends PermissionPolicy>(agent: T): T {
  return selectPermissionPreset(agent, 'read-only')
}

/** Review comments, file shares and delegated results do not answer or end a plan request. */
function latestPrompt(messages: Task['messages']) {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (
      message.role === 'user' &&
      !message.diffComment &&
      !message.file &&
      !message.subagentResultId
    )
      return index
  }
  return -1
}

/** The newest prompt asked for a plan, so the turn answering it must stay read-only. */
export function planModeRequested(messages: Task['messages']) {
  return !!messages[latestPrompt(messages)]?.plan
}

/** The agent answered a plan-mode request and is waiting for approval. */
export function planAwaitingApproval(
  task: Pick<Task, 'status' | 'queue'> & {
    messages?: Task['messages']
    planAwaitingApproval?: boolean
  },
): boolean {
  if (task.status === 'running' || task.queue?.length) return false
  if (task.planAwaitingApproval) return true
  const messages = task.messages
  if (!messages?.length) return false
  const lastUser = latestPrompt(messages)
  if (lastUser < 0 || !messages[lastUser].plan) return false
  return messages
    .slice(lastUser + 1)
    .some((message) => message.role === 'assistant' && !!message.text.trim())
}

export type PlanStep = {
  index: number
  text: string
}

export type PlanStepEdit = {
  skip?: boolean
  note?: string
}

/** Return the newest assistant markdown reply for a pending plan. */
export function latestPlanMarkdown(messages: Task['messages']): string | undefined {
  const lastUser = latestPrompt(messages)
  if (lastUser < 0 || !messages[lastUser].plan) return undefined
  for (let index = messages.length - 1; index > lastUser; index--) {
    const message = messages[index]
    if (message.role === 'assistant' && message.text.trim()) return message.text
  }
  return undefined
}

/** Parse numbered steps (`1. ...`, `2) ...`) from a plan markdown reply. */
export function parsePlanSteps(markdown: string): PlanStep[] {
  const steps: PlanStep[] = []
  for (const rawLine of markdown.split(/\r?\n/)) {
    const match = rawLine.match(/^\s*(\d+)[.)]\s+(.+?)\s*$/)
    if (!match) continue
    const index = Number(match[1])
    const text = match[2].trim()
    if (Number.isFinite(index) && text) steps.push({ index, text })
  }
  return steps
}

/** Build the implementation prompt including any struck steps or inline user notes. */
export function buildPlanImplementationPrompt(
  steps: readonly PlanStep[],
  edits: Readonly<Record<number, PlanStepEdit | undefined>>,
): string {
  const adjustments: string[] = []
  for (const step of steps) {
    const edit = edits[step.index]
    if (!edit) continue
    if (edit.skip) {
      adjustments.push(`Skip step ${step.index}.`)
    } else if (edit.note?.trim()) {
      adjustments.push(`Step ${step.index}: ${edit.note.trim()}`)
    }
  }
  if (!adjustments.length) return IMPLEMENT_PLAN_PROMPT
  return `${IMPLEMENT_PLAN_PROMPT}\n\nAdjustments:\n${adjustments.map((line) => `- ${line}`).join('\n')}`
}
