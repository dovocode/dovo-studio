export type IssueStatusTone = 'done' | 'progress' | 'todo' | 'canceled' | 'open'

export function resolveIssueStatusTone(
  status?: string,
  statusCategory?: 'todo' | 'in-progress' | 'done',
): IssueStatusTone {
  if (statusCategory === 'done') return 'done'
  if (statusCategory === 'in-progress') return 'progress'
  if (statusCategory === 'todo') return 'todo'
  const normalized = (status ?? '').trim().toLowerCase()
  if (
    normalized === 'closed' ||
    normalized === 'done' ||
    normalized === 'completed' ||
    normalized === 'resolved' ||
    normalized === 'released' ||
    normalized === 'shipped' ||
    normalized === 'merged'
  ) {
    return 'done'
  }
  if (
    normalized === 'canceled' ||
    normalized === 'cancelled' ||
    normalized === 'duplicate' ||
    normalized === "won't fix" ||
    normalized === 'wontfix'
  ) {
    return 'canceled'
  }
  if (
    normalized.includes('progress') ||
    normalized.includes('review') ||
    normalized.includes('active') ||
    normalized.includes('started') ||
    normalized.includes('testing') ||
    normalized.includes('qa')
  ) {
    return 'progress'
  }
  if (normalized === 'open') return 'open'
  return 'todo'
}

export function issueStatusPillClass(tone: IssueStatusTone): string {
  switch (tone) {
    case 'done':
      return 'border-status-done/25 bg-status-done/10 text-status-done'
    case 'progress':
      return 'border-status-info/30 bg-status-info/10 text-status-info'
    case 'open':
      return 'border-status-success/25 bg-status-success/10 text-status-success'
    case 'canceled':
      return 'border-border-hairline bg-surface-l2 text-ink-tertiary'
    case 'todo':
      return 'border-border-default bg-surface-l2 text-ink-secondary'
  }
}

export function issueStatusDotClass(tone: IssueStatusTone): string {
  switch (tone) {
    case 'done':
      return 'bg-status-done'
    case 'progress':
      return 'bg-status-info'
    case 'open':
      return 'bg-status-success'
    case 'canceled':
      return 'bg-ink-tertiary'
    case 'todo':
      return 'bg-ink-secondary'
  }
}

export function issuePriorityPillClass(priority?: string): string {
  const normalized = (priority ?? '').trim().toLowerCase()
  if (
    normalized.includes('urgent') ||
    normalized.includes('highest') ||
    normalized.includes('critical') ||
    normalized.includes('blocker') ||
    normalized === 'p0' ||
    normalized === 'p1'
  ) {
    return 'border-status-error/30 bg-status-error/10 text-status-error'
  }
  if (normalized.includes('high') || normalized === 'p2') {
    return 'border-status-warning/30 bg-status-warning/10 text-status-warning'
  }
  if (normalized.includes('low') || normalized.includes('trivial') || normalized === 'p4') {
    return 'border-border-hairline bg-surface-l2/70 text-ink-tertiary'
  }
  return 'border-border-default bg-surface-l2 text-ink-secondary'
}

export function issueTypePillClass(type?: string): string {
  const normalized = (type ?? '').trim().toLowerCase()
  if (normalized === 'bug' || normalized === 'incident' || normalized === 'defect') {
    return 'border-status-error/25 bg-status-error/8 text-status-error'
  }
  if (normalized === 'epic' || normalized === 'initiative') {
    return 'border-status-done/25 bg-status-done/8 text-status-done'
  }
  if (normalized === 'story' || normalized === 'feature' || normalized === 'enhancement') {
    return 'border-status-success/25 bg-status-success/8 text-status-success'
  }
  return 'border-border-hairline bg-surface-l2 text-ink-secondary'
}
