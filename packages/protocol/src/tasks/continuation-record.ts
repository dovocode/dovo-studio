import type { Task } from '../workspace.js'

export type ContinuationRecord = {
  taskId: string
  objective: string
  branch?: string
  revision?: string
  openChecklist: string[]
  pullRequest?: { number: number; state: string; checks?: string }
  latestTurnStatus?: string
  latestTurnError?: string
  filesChanged: number
}

export function buildContinuationRecord(
  task: Pick<
    Task,
    | 'id'
    | 'title'
    | 'checkoutBranch'
    | 'messages'
    | 'turns'
    | 'nativeTodos'
    | 'pullStatus'
    | 'files'
  >,
): ContinuationRecord {
  const firstUser = task.messages.find((message) => message.role === 'user')?.text.trim()
  const latestTurn = task.turns?.at(-1)
  const openChecklist = (task.nativeTodos ?? [])
    .filter((item) => item.status !== 'completed')
    .map((item) => item.text.trim())
    .filter(Boolean)
  const pull = task.pullStatus
  return {
    taskId: task.id,
    objective: firstUser ? `${task.title}: ${firstUser.slice(0, 280)}` : task.title,
    branch: task.checkoutBranch || latestTurn?.branch,
    revision: latestTurn?.checkpoint?.after,
    openChecklist,
    pullRequest: pull ? { number: pull.number, state: pull.state, checks: pull.checks } : undefined,
    latestTurnStatus: latestTurn?.status,
    latestTurnError: latestTurn?.error,
    filesChanged: task.files?.length ?? latestTurn?.checkpoint?.files?.length ?? 0,
  }
}

export function formatContinuationPrompt(record: ContinuationRecord): string {
  const lines = [
    `Continuation context for thread ${record.taskId}:`,
    `- Objective: ${record.objective}`,
  ]
  if (record.branch || record.revision) {
    lines.push(
      `- Checkout: ${[record.branch, record.revision?.slice(0, 12)].filter(Boolean).join(' @ ')}`,
    )
  }
  if (record.filesChanged > 0) lines.push(`- Working tree changes: ${record.filesChanged} file(s)`)
  if (record.pullRequest) {
    lines.push(
      `- Pull request: #${record.pullRequest.number} (${record.pullRequest.state}${record.pullRequest.checks ? `, checks: ${record.pullRequest.checks}` : ''})`,
    )
  }
  if (record.latestTurnStatus) {
    lines.push(
      `- Last turn: ${record.latestTurnStatus}${record.latestTurnError ? ` (${record.latestTurnError})` : ''}`,
    )
  }
  if (record.openChecklist.length) {
    lines.push('- Remaining checklist:')
    for (const item of record.openChecklist.slice(0, 8)) lines.push(`  - [ ] ${item}`)
  }
  return lines.join('\n')
}
