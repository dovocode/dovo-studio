import type { Task, TaskTurn } from '../workspace.js'
import { toolPresentation } from '../conversation/presentation/tool-presentation.js'
import { hasToolImages } from '../conversation/tool-images.js'
import type { recentTools } from '../automation/activity.js'

export type ProofCheckEvidence = {
  id: string
  command: string
  status: 'passed' | 'failed' | 'running'
}

export type ProofOfDoneReceipt = {
  turnId: string
  revision?: string
  filesChanged: number
  checksPassed: number
  checksFailed: number
  checks: ProofCheckEvidence[]
  visualCaptures: number
  pullNumber?: number
  pullChecks?: string
  failedChecks?: string[]
  status: 'verified' | 'failed' | 'unverified'
}

type ToolEntry = ReturnType<typeof recentTools>[number]

export function buildProofOfDoneReceipt(
  task: Pick<Task, 'pullStatus'>,
  turn: Pick<TaskTurn, 'id' | 'checkpoint' | 'status'>,
  tools: readonly ToolEntry[],
): ProofOfDoneReceipt {
  const checks: ProofCheckEvidence[] = []
  let visualCaptures = 0

  for (const tool of tools) {
    if (tool.turnId && tool.turnId !== turn.id) continue
    if (hasToolImages(tool.payload)) visualCaptures += 1
    const presentation = toolPresentation(tool.payload, tool.summary, tool.inputPayload)
    if (presentation.kind !== 'command') continue
    const status =
      tool.status === 'failed' || tool.status === 'error'
        ? 'failed'
        : tool.status === 'completed' || tool.status === 'done'
          ? 'passed'
          : 'running'
    checks.push({
      id: tool.id,
      command: presentation.input || presentation.title || tool.summary,
      status,
    })
  }

  const checksPassed = checks.filter((check) => check.status === 'passed').length
  const checksFailed = checks.filter((check) => check.status === 'failed').length
  const filesChanged = turn.checkpoint
    ? (turn.checkpoint.files?.length ?? 0) +
      (turn.checkpoint.linked?.reduce((sum, item) => sum + (item.files?.length ?? 0), 0) ?? 0)
    : 0
  const pull = task.pullStatus
  const pullFailed = pull?.state === 'open' && pull.checks === 'failed'
  const status: ProofOfDoneReceipt['status'] =
    checksFailed > 0 || pullFailed || turn.status === 'failed'
      ? 'failed'
      : checksPassed > 0 ||
          visualCaptures > 0 ||
          (pull?.state === 'open' && pull.checks === 'passed')
        ? 'verified'
        : 'unverified'

  return {
    turnId: turn.id,
    revision: turn.checkpoint?.after,
    filesChanged,
    checksPassed,
    checksFailed,
    checks: checks.slice(-6),
    visualCaptures,
    pullNumber: pull?.state === 'open' ? pull.number : undefined,
    pullChecks: pull?.state === 'open' ? pull.checks : undefined,
    failedChecks: pull?.state === 'open' ? pull.failedChecks : undefined,
    status,
  }
}
