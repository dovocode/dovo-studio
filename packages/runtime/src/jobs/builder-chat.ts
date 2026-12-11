import { randomUUID } from 'node:crypto'

export interface DraftAutomationNode {
  id: string
  kind: 'trigger' | 'task' | 'review'
  label: string
  position: { x: number; y: number }
  data: Record<string, unknown>
}

export interface DraftAutomationEdge {
  id: string
  source: string
  target: string
}

export interface DraftAutomationResult {
  name: string
  summary: string
  triggerKind: 'schedule' | 'webhook' | 'github' | 'manual'
  cron?: string
  nodes: DraftAutomationNode[]
  edges: DraftAutomationEdge[]
}

function inferCronFromPrompt(lower: string): string | undefined {
  if (/every\s+weekday|monday\s+to\s+friday|mon-fri/.test(lower)) {
    const hour = lower.match(/(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/)
    const parsedHour = hour ? parseHour(hour[1]!, hour[3]) : 9
    const parsedMin = hour?.[2] ? Number(hour[2]) : 0
    return `${parsedMin} ${parsedHour} * * 1-5`
  }
  if (/every\s+monday/.test(lower)) return '0 9 * * 1'
  if (/every\s+friday/.test(lower)) return '0 16 * * 5'
  if (/every\s+hour|hourly/.test(lower)) return '0 * * * *'
  const everyHours = lower.match(/every\s+(\d{1,2})\s+hours?/)
  if (everyHours) {
    const n = Math.max(1, Math.min(23, Number(everyHours[1])))
    return `0 */${n} * * *`
  }
  if (/every\s+day|daily|every\s+morning/.test(lower)) {
    const hour = lower.match(/(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/)
    const parsedHour = hour ? parseHour(hour[1]!, hour[3]) : 9
    const parsedMin = hour?.[2] ? Number(hour[2]) : 0
    return `${parsedMin} ${parsedHour} * * *`
  }
  return undefined
}

function parseHour(raw: string, meridiem?: string): number {
  let h = Number(raw)
  if (!Number.isFinite(h)) return 9
  if (meridiem === 'pm' && h < 12) h += 12
  if (meridiem === 'am' && h === 12) h = 0
  return Math.max(0, Math.min(23, h))
}

/** Deterministic natural-language automation canvas drafter.
 * Converts plain-English requests into a previewable, undoable trigger -> task -> optional review graph. */
export function draftAutomationFromPrompt(
  prompt: string,
  options?: { existingName?: string; botId?: string; repositoryId?: string },
): DraftAutomationResult {
  const cleaned = prompt.trim()
  const lower = cleaned.toLowerCase()

  const cron = inferCronFromPrompt(lower)
  const isWebhook = /\bwebhook\b|http\s+post|incoming\s+hook/.test(lower)
  const isGithub = /\bpull\s+request\b|\bpr\s+open|\bgithub\s+issue|\bci\s+fail/.test(lower)
  const needsReview =
    /\bapprove|approval|ask\s+me|human\s+review|before\s+send|before\s+merg|review\s+gate/.test(
      lower,
    )

  const triggerKind: DraftAutomationResult['triggerKind'] = cron
    ? 'schedule'
    : isGithub
      ? 'github'
      : isWebhook
        ? 'webhook'
        : 'manual'

  const triggerId = `trigger-${randomUUID().slice(0, 8)}`
  const taskId = `task-${randomUUID().slice(0, 8)}`
  const reviewId = `review-${randomUUID().slice(0, 8)}`

  const triggerLabel =
    triggerKind === 'schedule'
      ? `Schedule (${cron})`
      : triggerKind === 'github'
        ? 'GitHub event'
        : triggerKind === 'webhook'
          ? 'Signed webhook'
          : 'Manual start'

  const nodes: DraftAutomationNode[] = [
    {
      id: triggerId,
      kind: 'trigger',
      label: triggerLabel,
      position: { x: 80, y: 120 },
      data: {
        triggerKind,
        ...(cron ? { cron } : {}),
      },
    },
    {
      id: taskId,
      kind: 'task',
      label: 'Run agent step',
      position: { x: 380, y: 120 },
      data: {
        objective: cleaned,
        ...(options?.botId ? { botId: options.botId } : {}),
        ...(options?.repositoryId ? { repositoryId: options.repositoryId } : {}),
      },
    },
  ]

  const edges: DraftAutomationEdge[] = [
    { id: `edge-${triggerId}-${taskId}`, source: triggerId, target: taskId },
  ]

  if (needsReview) {
    nodes.push({
      id: reviewId,
      kind: 'review',
      label: 'Human approval',
      position: { x: 680, y: 120 },
      data: {
        prompt: `Review the result of "${cleaned.slice(0, 120)}" before proceeding.`,
      },
    })
    edges.push({ id: `edge-${taskId}-${reviewId}`, source: taskId, target: reviewId })
  }

  const name =
    options?.existingName?.trim() ||
    cleaned
      .replace(/^[^a-zA-Z0-9]+/, '')
      .split(/[.!?\n]/)[0]!
      .trim()
      .slice(0, 64) ||
    'Draft automation'

  const summary = `Drafted ${nodes.length}-step workflow (${triggerLabel} → Run agent step${needsReview ? ' → Human approval' : ''}).`
  return { name, summary, triggerKind, ...(cron ? { cron } : {}), nodes, edges }
}
