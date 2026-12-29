import {
  attentionDetail,
  sortDecisionDeckItems,
  type AttentionEntry,
  type CapabilityLease,
  type DecisionDeckItem,
  type DecisionDeckItemKind,
  type DecisionDeckResolution,
} from '@dovo/protocol'

export type DecisionSwipeAction = 'approve' | 'deny' | 'snooze'

function mapAttentionKindToDeckKind(kind: AttentionEntry['kind']): DecisionDeckItemKind | null {
  switch (kind) {
    case 'approval':
    case 'access-request':
      return 'approval'
    case 'question':
    case 'waiting-feedback':
      return 'question'
    case 'bot-item-decision':
    case 'bot-wakeup':
      return 'bot_takeover'
    case 'spend-limit-hold':
      return 'budget_pause'
    case 'routine-review':
    case 'reviewed-action-card':
    case 'plan':
      return 'promotion'
    default:
      return null
  }
}

/** Project fleet Attention Inbox entries into a deterministically ordered Decision Deck. */
export function projectDecisionDeckFromAttention(
  entries: readonly AttentionEntry[],
): DecisionDeckItem[] {
  const items: DecisionDeckItem[] = []
  for (const entry of entries) {
    const kind = mapAttentionKindToDeckKind(entry.kind)
    if (!kind) continue
    const urgency: DecisionDeckItem['urgency'] =
      entry.kind === 'spend-limit-hold' || entry.kind === 'access-request'
        ? 'critical'
        : entry.kind === 'approval' || entry.kind === 'question'
          ? 'high'
          : 'normal'
    items.push({
      id: entry.key,
      kind,
      runtimeId: entry.runtimeId,
      runtimeName: entry.runtimeName,
      ...(entry.taskId ? { taskId: entry.taskId } : {}),
      title: entry.title,
      summary: attentionDetail(entry) || entry.subtitle,
      urgency,
      createdAt: entry.updatedAt,
      actionChoices:
        kind === 'question'
          ? [
              { id: 'answer', label: 'Open to answer', style: 'primary' },
              { id: 'snooze', label: 'Snooze', style: 'secondary' },
            ]
          : kind === 'bot_takeover'
            ? [
                { id: 'takeover', label: 'Takeover', style: 'primary' },
                { id: 'snooze', label: 'Snooze', style: 'secondary' },
                { id: 'pause_all', label: 'Pause all', style: 'destructive' },
              ]
            : [
                { id: 'approve', label: 'Approve', style: 'primary' },
                { id: 'snooze', label: 'Snooze', style: 'secondary' },
                { id: 'deny', label: 'Deny', style: 'destructive' },
              ],
    })
  }
  return sortDecisionDeckItems(items)
}

/** Map horizontal and upward card swipes to reversible Decision Deck triage actions. */
export function resolveDecisionSwipeDirection(
  dx: number,
  dy: number,
  thresholdPx = 72,
): DecisionSwipeAction | null {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null
  if (Math.abs(dx) >= Math.abs(dy)) {
    if (dx >= thresholdPx) return 'approve'
    if (dx <= -thresholdPx) return 'deny'
    return null
  }
  if (dy <= -thresholdPx) return 'snooze'
  return null
}

export function buildMobileDecisionResolution(
  item: DecisionDeckItem,
  decision: DecisionDeckResolution['decision'],
  requestId: string,
  resolvedAtIso: string,
  opts?: { note?: string; deviceId?: string },
): DecisionDeckResolution {
  return {
    itemId: item.id,
    requestId,
    decision,
    ...(opts?.note ? { note: opts.note } : {}),
    resolvedAt: resolvedAtIso,
    ...(opts?.deviceId ? { deviceId: opts.deviceId } : {}),
  }
}

export function filterActiveCapabilityLeases(
  leases: readonly CapabilityLease[],
  nowMs: number,
): CapabilityLease[] {
  return leases
    .filter((lease) => {
      if (lease.revokedAt) return false
      const expiresMs = Date.parse(lease.expiresAt)
      return Number.isFinite(expiresMs) && expiresMs > nowMs
    })
    .sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt))
}

export function formatLeaseTimeRemaining(expiresAt: string, nowMs: number): string {
  const remainingMs = Date.parse(expiresAt) - nowMs
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return 'Expired'
  const minutes = Math.ceil(remainingMs / 60_000)
  if (minutes < 60) return `${minutes}m left`
  const hours = Math.floor(minutes / 60)
  const remMin = minutes % 60
  return remMin > 0 ? `${hours}h ${remMin}m left` : `${hours}h left`
}
