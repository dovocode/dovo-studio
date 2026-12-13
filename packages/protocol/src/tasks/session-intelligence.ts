import { redactCredentialText } from '../shared/client-diagnostics.js'
import type { Task, TaskTurn } from '../workspace.js'

export interface DailyDigestSummary {
  windowHours: number
  activeThreads: number
  completedTurns: number
  failedTurns: number
  filesModified: number
  estimatedCostUsd: number
  failingWakeups: Array<{ botId: string; botTitle: string; label: string; error: string }>
  highlights: Array<{
    taskId: string
    title: string
    status: Task['status']
    filesCount: number
    isBot: boolean
  }>
}

/** Aggregate the last `windowHours` (default 24h) of agent & Bot activity into a concise digest. */
export function buildDailyDigest(
  tasks: readonly (Pick<
    Task,
    | 'id'
    | 'title'
    | 'status'
    | 'updatedAt'
    | 'createdAt'
    | 'files'
    | 'bot'
    | 'archivedAt'
    | 'replica'
  > & {
    turns?: readonly Pick<TaskTurn, 'status' | 'estimatedCostUsd' | 'startedAt' | 'finishedAt'>[]
  })[],
  nowMs = Date.now(),
  windowHours = 24,
): DailyDigestSummary {
  const cutoff = nowMs - windowHours * 3_600_000
  let activeThreads = 0
  let completedTurns = 0
  let failedTurns = 0
  let filesModified = 0
  let estimatedCostUsd = 0
  const failingWakeups: DailyDigestSummary['failingWakeups'] = []
  const highlights: DailyDigestSummary['highlights'] = []

  for (const task of tasks) {
    if (task.replica) continue
    if (task.bot?.wakeups) {
      for (const wakeup of task.bot.wakeups) {
        if (wakeup.lastError) {
          failingWakeups.push({
            botId: task.id,
            botTitle: task.title,
            label: wakeup.label,
            error: wakeup.lastError,
          })
        }
      }
    }
    const updatedMs = Date.parse(task.updatedAt ?? task.createdAt)
    if (!Number.isFinite(updatedMs) || updatedMs < cutoff) continue
    activeThreads++
    filesModified += task.files.length
    for (const turn of task.turns ?? []) {
      const turnMs = Date.parse(
        turn.finishedAt ?? turn.startedAt ?? task.updatedAt ?? task.createdAt,
      )
      if (!Number.isFinite(turnMs) || turnMs < cutoff) continue
      if (turn.status === 'completed') completedTurns++
      else if (turn.status === 'failed') failedTurns++
      if (typeof turn.estimatedCostUsd === 'number' && Number.isFinite(turn.estimatedCostUsd)) {
        estimatedCostUsd += Math.max(0, turn.estimatedCostUsd)
      }
    }
    highlights.push({
      taskId: task.id,
      title: task.title,
      status: task.status,
      filesCount: task.files.length,
      isBot: Boolean(task.bot),
    })
  }

  return {
    windowHours,
    activeThreads,
    completedTurns,
    failedTurns,
    filesModified,
    estimatedCostUsd: Math.round(estimatedCostUsd * 10_000) / 10_000,
    failingWakeups,
    highlights: highlights.slice(0, 15),
  }
}

/** Generate a credential-redacted Markdown session brief ready for a GitHub PR or issue update. */
export function buildSessionBriefMarkdown(
  task: Pick<Task, 'title' | 'status' | 'files' | 'turns' | 'messages'>,
): string {
  const userGoal = task.messages.find((m) => m.role === 'user')?.text.trim() ?? ''
  const bookmarked = task.messages.filter((m) => m.bookmarked && m.text.trim())
  const lastAssistant =
    [...task.messages]
      .reverse()
      .find((m) => m.role === 'assistant')
      ?.text.trim() ?? ''
  const lines: string[] = [
    `## ${redactCredentialText(task.title)}`,
    '',
    `**Status**: \`${task.status}\` · **Files changed**: ${task.files.length} · **Turns**: ${task.turns?.length ?? 0}`,
  ]
  if (userGoal) {
    lines.push('', '### Goal', redactCredentialText(userGoal.slice(0, 600)))
  }
  if (task.files.length) {
    lines.push('', '### Files changed')
    for (const file of task.files.slice(0, 30)) {
      lines.push(`- \`${file.path}\``)
    }
    if (task.files.length > 30) {
      lines.push(`- _…and ${task.files.length - 30} more_`)
    }
  }
  if (bookmarked.length) {
    lines.push('', '### Key decisions (pinned)')
    for (const note of bookmarked.slice(0, 10)) {
      lines.push(`- ${redactCredentialText(note.text.trim().slice(0, 300))}`)
    }
  }
  if (lastAssistant) {
    lines.push('', '### Latest summary', redactCredentialText(lastAssistant.slice(0, 1200)))
  }
  return lines.join('\n')
}

export interface LinkedPrPlanEntry {
  order: number
  repositoryId: string
  label: string
  branch: string
  checklistItem: string
}

/** Build an ordered cross-repo PR merge plan when a thread edits linked checkouts. */
export function buildLinkedPrPlan(
  primary: { repositoryId: string; name: string; branch: string },
  linked: readonly { repositoryId: string; name: string; branch: string }[],
): { entries: LinkedPrPlanEntry[]; markdown: string } {
  const all = [primary, ...linked]
  const entries: LinkedPrPlanEntry[] = all.map((item, index) => ({
    order: index + 1,
    repositoryId: item.repositoryId,
    label: item.name,
    branch: item.branch,
    checklistItem: `${index + 1}. [ ] Merge **${item.name}** (\`${item.branch}\`)`,
  }))
  const markdown = [
    '### Coordinated Multi-Repo PR Merge Order',
    ...entries.map((entry) => entry.checklistItem),
  ].join('\n')
  return { entries, markdown }
}

export interface ContextBreakdown {
  bookmarkedCount: number
  userChars: number
  assistantChars: number
  toolChars: number
  estimatedTotalTokens: number
  pinnedSummary: string
}

/** Estimate where context window space is spent and extract bookmarked messages to preserve across compaction. */
export function analyzeThreadContext(
  messages: readonly { role: string; text: string; bookmarked?: boolean }[],
): ContextBreakdown {
  let userChars = 0
  let assistantChars = 0
  let toolChars = 0
  const pinned: string[] = []
  for (const m of messages) {
    const len = m.text.length
    if (m.role === 'user') userChars += len
    else if (m.role === 'assistant') assistantChars += len
    else toolChars += len
    if (m.bookmarked && m.text.trim()) {
      pinned.push(`- [${m.role}] ${redactCredentialText(m.text.trim().slice(0, 400))}`)
    }
  }
  const estimatedTotalTokens = Math.ceil((userChars + assistantChars + toolChars) / 4)
  const pinnedSummary = pinned.length
    ? `Preserve these bookmarked decisions after compaction:\n${pinned.join('\n')}`
    : ''
  return {
    bookmarkedCount: pinned.length,
    userChars,
    assistantChars,
    toolChars,
    estimatedTotalTokens,
    pinnedSummary,
  }
}

const ANSI_ESCAPE = /\u001b\[[0-9;]*[A-Za-z]/g

/** Strip ANSI escape sequences, redact credentials, and format a terminal error for the agent composer. */
export function formatTerminalErrorForAgent(output: string, command?: string): string {
  const cleaned = redactCredentialText(output.replace(ANSI_ESCAPE, '')).trim().slice(-4000)
  return command?.trim()
    ? `Fix the error from running \`${redactCredentialText(command.trim())}\`:\n\n\`\`\`\n${cleaned}\n\`\`\``
    : `Fix this terminal error:\n\n\`\`\`\n${cleaned}\n\`\`\``
}

/**
 * Trim only leading blank lines and trailing whitespace so pasted YAML, Python, or indented code
 * preserves the indentation of its first line when sent.
 */
export function trimComposerMessage(text: string): string {
  const withoutLeadingBlankLines = text.replace(/^(?:[ \t]*\r?\n)+/, '')
  const trimmedEnd = withoutLeadingBlankLines.replace(/[\s]+$/, '')
  return trimmedEnd.trim() ? trimmedEnd : ''
}

/** Resolve relative markdown file links containing `..` segments against an optional base directory. */
export function normalizeRelativeFileLink(linkPath: string, baseFile?: string): string {
  const cleaned = linkPath.replace(/\\/g, '/')
  const baseDir = baseFile ? baseFile.replace(/\\/g, '/').split('/').slice(0, -1) : []
  const parts = cleaned.startsWith('/') ? cleaned.split('/') : [...baseDir, ...cleaned.split('/')]
  const stack: string[] = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (stack.length) stack.pop()
      continue
    }
    stack.push(part)
  }
  return stack.join('/')
}

/**
 * Extract GitHub/GitLab PR or MR URLs from shell output even when the command included a heredoc
 * (`<<'EOF'`) or here-string (`<<<`) body.
 */
export function extractPullRequestUrls(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s"'`<>]+\/(?:pull|merge_requests)\/\d+/g) ?? []
  return [...new Set(matches)]
}

/** Count currently running delegated subagent threads belonging to `parentTaskId`. */
export function countRunningSubagents(
  parentTaskId: string,
  tasks: readonly Pick<Task, 'status' | 'delegation' | 'archivedAt'>[],
): number {
  let count = 0
  for (const task of tasks) {
    if (
      !task.archivedAt &&
      task.delegation?.parentTaskId === parentTaskId &&
      task.status === 'running'
    ) {
      count++
    }
  }
  return count
}
