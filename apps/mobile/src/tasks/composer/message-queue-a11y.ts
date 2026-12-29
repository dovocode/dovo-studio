export type QueueRowActionId = 'edit' | 'remove' | 'send-now'

export type QueueRowActionTarget = {
  readonly id: QueueRowActionId
  readonly messageId: string
  readonly label: string
  readonly disabled: boolean
}

export type QueueActionHitRect = {
  readonly id: QueueRowActionId
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export type QueueActionBarLayout = {
  readonly stacked: boolean
  readonly gap: number
  readonly buttonSize: number
  readonly rects: readonly QueueActionHitRect[]
}

/** Formats a short spoken item title so VoiceOver announces which queue entry an action belongs to (#54). */
export function formatQueueItemSpokenName(preview: string, index: number): string {
  const compact = preview.replace(/\s+/g, ' ').trim()
  if (!compact) return `message ${index + 1}`
  return compact.length > 48 ? `${compact.slice(0, 47).trimEnd()}…` : compact
}

/**
 * Builds separate Edit, Remove, and Send now targets bound to the item ID and naming the queue item (#54).
 * Order keeps Remove and Send now distinct and clearly named even after reordering.
 */
export function buildQueueRowAccessibilityTargets(input: {
  readonly messageId: string
  readonly index: number
  readonly preview: string
  readonly canEdit: boolean
  readonly removeDisabled: boolean
  readonly sendDisabled: boolean
  readonly sendWhenIdle: boolean
  readonly queueSendNowSupported: boolean
}): readonly QueueRowActionTarget[] {
  const position = input.index + 1
  const itemName = formatQueueItemSpokenName(input.preview, input.index)
  const sendLabel = input.queueSendNowSupported
    ? input.sendWhenIdle
      ? `Send queued message ${position} now: ${itemName}`
      : `Send queued message ${position} immediately: ${itemName}`
    : `Steer with queued message ${position}: ${itemName}`

  return [
    {
      id: 'edit',
      messageId: input.messageId,
      label: `Edit queued message ${position}: ${itemName}`,
      disabled: !input.canEdit,
    },
    {
      id: 'remove',
      messageId: input.messageId,
      label: `Remove queued message ${position}: ${itemName}`,
      disabled: input.removeDisabled,
    },
    {
      id: 'send-now',
      messageId: input.messageId,
      label: sendLabel,
      disabled: input.sendDisabled,
    },
  ]
}

/**
 * Computes non-overlapping hit regions for Edit, Remove, and Send now across standard and large text sizes (#54).
 * Stacks actions onto their own row when Dynamic Type is large or inline width is tight so hit targets never collide.
 */
export function computeQueueActionBarLayout(input: {
  readonly rowWidth: number
  readonly fontScale: number
  readonly buttonSize?: number
  readonly minGap?: number
  readonly minPreviewWidth?: number
  readonly actionIds?: readonly QueueRowActionId[]
}): QueueActionBarLayout {
  const buttonSize = input.buttonSize ?? 44
  const gap = input.minGap ?? 8
  const minPreviewWidth = input.minPreviewWidth ?? 160
  const ids = input.actionIds ?? (['edit', 'remove', 'send-now'] as const)
  const actionsWidth = ids.length * buttonSize + Math.max(0, ids.length - 1) * gap
  const stacked = input.fontScale >= 1.25 || input.rowWidth - actionsWidth < minPreviewWidth
  const startX = stacked ? 0 : Math.max(0, input.rowWidth - actionsWidth)
  const y = stacked ? Math.round(48 * Math.min(2.2, Math.max(1, input.fontScale))) : 0

  const rects: QueueActionHitRect[] = ids.map((id, idx) => ({
    id,
    x: startX + idx * (buttonSize + gap),
    y,
    width: buttonSize,
    height: buttonSize,
  }))

  return {
    stacked,
    gap,
    buttonSize,
    rects,
  }
}

/** Checks whether two hit rectangles overlap (returns false when cleanly separated). */
export function hitRectsOverlap(a: QueueActionHitRect, b: QueueActionHitRect): boolean {
  return !(
    a.x + a.width <= b.x ||
    b.x + b.width <= a.x ||
    a.y + a.height <= b.y ||
    b.y + b.height <= a.y
  )
}
