import { MAX_ATTACHMENTS, type Attachment } from '@dovo/protocol'

export type AttachmentSlotStatus = 'preparing' | 'ready' | 'unavailable' | 'failed'

export type QueueEditBinding = {
  readonly messageId: string
  readonly session: string
  readonly version: number
}

export type AttachmentSlot = {
  readonly id: string
  readonly orderIndex: number
  readonly name: string
  readonly uri: string
  readonly mimeType?: string | null
  readonly status: AttachmentSlotStatus
  readonly attachment?: Attachment
  readonly error?: string
  readonly replaceId?: string
  readonly editBinding?: QueueEditBinding
}

export type IncomingAttachmentInput = {
  readonly id: string
  readonly uri: string
  readonly name: string
  readonly mimeType?: string | null
  readonly replaceId?: string
}

/** Reserves deterministic paste/share positions so async preparation and retries preserve order (#48). */
export function reserveAttachmentSlots(
  existing: readonly AttachmentSlot[],
  incoming: readonly IncomingAttachmentInput[],
  editBinding?: QueueEditBinding,
): AttachmentSlot[] {
  let nextOrder = existing.reduce((max, slot) => Math.max(max, slot.orderIndex + 1), 0)
  const next = [...existing]
  for (const item of incoming) {
    const existingIndex = next.findIndex((slot) => slot.id === item.id)
    if (existingIndex >= 0) {
      const current = next[existingIndex]!
      next[existingIndex] = {
        ...current,
        uri: item.uri,
        name: item.name,
        mimeType: item.mimeType,
        status: 'preparing',
        error: undefined,
        replaceId: item.replaceId ?? current.replaceId,
        editBinding: editBinding ?? current.editBinding,
      }
      continue
    }
    next.push({
      id: item.id,
      orderIndex: nextOrder++,
      name: item.name,
      uri: item.uri,
      mimeType: item.mimeType,
      status: 'preparing',
      replaceId: item.replaceId,
      editBinding,
    })
  }
  return next
}

/** Counts only usable (ready) slots against the attachment limit; unavailable placeholders consume 0 slots (#49). */
export function usableAttachmentSlotCount(slots: readonly AttachmentSlot[]): number {
  return slots.filter((slot) => slot.status === 'ready').length
}

/** Resolves a prepared slot into ready, unavailable, or failed while enforcing MAX_ATTACHMENTS on usable items only (#48/#49). */
export function resolveAttachmentSlot(
  slots: readonly AttachmentSlot[],
  id: string,
  outcome:
    | { readonly ok: true; readonly attachment: Attachment; readonly uri?: string }
    | { readonly ok: false; readonly status: 'unavailable' | 'failed'; readonly error: string },
  options: {
    readonly existingCommittedCount: number
    readonly maxAttachments?: number
  },
): { readonly slots: AttachmentSlot[]; readonly accepted: boolean; readonly error?: string } {
  const maxAttachments = options.maxAttachments ?? MAX_ATTACHMENTS
  const index = slots.findIndex((slot) => slot.id === id)
  if (index < 0) return { slots: [...slots], accepted: false }
  const current = slots[index]!
  if (!outcome.ok) {
    const updated = [...slots]
    updated[index] = {
      ...current,
      status: outcome.status,
      error: outcome.error,
    }
    return { slots: updated, accepted: false, error: outcome.error }
  }

  // The caller includes this batch's accepted items. Older slots carry order only.
  const replacingOffset = current.replaceId ? 1 : 0
  const usedSlots = Math.max(0, options.existingCommittedCount - replacingOffset)
  if (usedSlots >= maxAttachments) {
    const error = `${current.name}: attach up to ${maxAttachments} files per message.`
    const updated = [...slots]
    updated[index] = {
      ...current,
      status: 'failed',
      error,
    }
    return { slots: updated, accepted: false, error }
  }

  const updated = [...slots]
  updated[index] = {
    ...current,
    uri: outcome.uri ?? current.uri,
    status: 'ready',
    attachment: outcome.attachment,
    error: undefined,
  }
  return { slots: updated, accepted: true }
}

/** Marks a failed or unavailable slot back to preparing without changing its reserved orderIndex (#48/#49). */
export function retryAttachmentSlot(
  slots: readonly AttachmentSlot[],
  id: string,
  nextUri?: string,
): AttachmentSlot[] {
  return slots.map((slot) =>
    slot.id === id
      ? {
          ...slot,
          uri: nextUri ?? slot.uri,
          status: 'preparing',
          error: undefined,
        }
      : slot,
  )
}

/** Removes a single slot without altering the relative order of other slots (#48). */
export function removeAttachmentSlot(
  slots: readonly AttachmentSlot[],
  id: string,
): AttachmentSlot[] {
  return slots.filter((slot) => slot.id !== id)
}

/** Orders committed and ready attachments according to their reserved slot positions (#48). */
export function orderedAttachmentsForSlots(
  committed: readonly Attachment[],
  slots: readonly AttachmentSlot[],
): Attachment[] {
  const byId = new Map<string, Attachment>()
  for (const file of committed) byId.set(file.id, file)
  const slotById = new Map<string, AttachmentSlot>()
  for (const slot of slots) {
    slotById.set(slot.id, slot)
  }
  const ordered: Attachment[] = []
  const emitted = new Set<string>()

  // First keep pre-existing committed attachments that have no reserved slot entry in their original order.
  for (const file of committed) {
    if (!slotById.has(file.id) && !emitted.has(file.id)) {
      ordered.push(file)
      emitted.add(file.id)
    }
  }

  // Then emit slotted attachments strictly by reserved orderIndex.
  const sortedSlots = [...slots].sort((a, b) => a.orderIndex - b.orderIndex)
  for (const slot of sortedSlots) {
    const file = byId.get(slot.id)
    if (file && !emitted.has(file.id)) {
      ordered.push(file)
      emitted.add(file.id)
    }
  }

  return ordered
}

/** Classifies whether an error during file preparation means the shared file is unavailable (#49). */
export function isUnavailableAttachmentError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /no longer available|not found|enoent|unreadable|placeholder|icloud|cannot read|missing|not stored locally|empty file/i.test(
    message,
  )
}

export type QueueEditDeliveryDecision =
  | { readonly kind: 'deliver'; readonly targetMessageId: string }
  | { readonly kind: 'recover-origin-only'; readonly originMessageId: string }
  | { readonly kind: 'ignore' }

/**
 * Verifies a late picker/upload result against the active queue edit binding (#50).
 * Never delivers a cancelled or mismatched edit's photo into another queue item or the main draft.
 */
export function resolveQueueEditAttachmentDelivery(
  capturedBinding: QueueEditBinding | undefined,
  activeEdit: QueueEditBinding | undefined,
): QueueEditDeliveryDecision {
  if (!capturedBinding) {
    return activeEdit ? { kind: 'ignore' } : { kind: 'deliver', targetMessageId: '' }
  }
  if (
    activeEdit &&
    activeEdit.messageId === capturedBinding.messageId &&
    activeEdit.session === capturedBinding.session &&
    activeEdit.version === capturedBinding.version
  ) {
    return { kind: 'deliver', targetMessageId: capturedBinding.messageId }
  }
  return { kind: 'recover-origin-only', originMessageId: capturedBinding.messageId }
}

/** Holds late results from cancelled queue edits keyed strictly by origin queue item ID (#50). */
export class LateQueueEditAttachmentStore {
  private readonly items = new Map<string, Attachment[]>()

  record(originMessageId: string, attachment: Attachment): void {
    const list = this.items.get(originMessageId) ?? []
    if (list.some((item) => item.id === attachment.id)) return
    this.items.set(originMessageId, [...list, attachment])
  }

  listForMessage(messageId: string): Attachment[] {
    return this.items.get(messageId) ?? []
  }

  takeForMessage(messageId: string, attachmentId: string): Attachment | undefined {
    const list = this.items.get(messageId)
    if (!list) return undefined
    const found = list.find((item) => item.id === attachmentId)
    if (!found) return undefined
    const remaining = list.filter((item) => item.id !== attachmentId)
    if (remaining.length) this.items.set(messageId, remaining)
    else this.items.delete(messageId)
    return found
  }

  discardForMessage(messageId: string, attachmentId?: string): void {
    if (!attachmentId) {
      this.items.delete(messageId)
      return
    }
    const list = this.items.get(messageId)
    if (!list) return
    const remaining = list.filter((item) => item.id !== attachmentId)
    if (remaining.length) this.items.set(messageId, remaining)
    else this.items.delete(messageId)
  }
}
