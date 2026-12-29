import { describe, expect, it } from 'vite-plus/test'
import type { Attachment } from '@dovo/protocol'
import {
  isUnavailableAttachmentError,
  LateQueueEditAttachmentStore,
  orderedAttachmentsForSlots,
  removeAttachmentSlot,
  reserveAttachmentSlots,
  resolveAttachmentSlot,
  resolveQueueEditAttachmentDelivery,
  retryAttachmentSlot,
  usableAttachmentSlotCount,
} from './attachment-slots'

const makeAttachment = (id: string, name: string, mime = 'application/pdf'): Attachment => ({
  id,
  name,
  size: 1024,
  mime,
})

describe('attachment slots (#48, #49, #50)', () => {
  it('preserves paste order A, B, C when B is delayed, fails once, and succeeds on retry (#48)', () => {
    let slots = reserveAttachmentSlots(
      [],
      [
        { id: 'a', uri: 'file:///a.pdf', name: 'A.pdf', mimeType: 'application/pdf' },
        { id: 'b', uri: 'file:///b.jpg', name: 'B.jpg', mimeType: 'image/jpeg' },
        { id: 'c', uri: 'file:///c.pdf', name: 'C.pdf', mimeType: 'application/pdf' },
      ],
    )

    // A and C finish before delayed B, and B fails once.
    const committed: Attachment[] = []
    const aFile = makeAttachment('a', 'A.pdf')
    const bFile = makeAttachment('b', 'B.jpg', 'image/jpeg')
    const cFile = makeAttachment('c', 'C.pdf')

    slots = resolveAttachmentSlot(
      slots,
      'a',
      { ok: true, attachment: aFile },
      { existingCommittedCount: 0 },
    ).slots
    committed.push(aFile)

    slots = resolveAttachmentSlot(
      slots,
      'c',
      { ok: true, attachment: cFile },
      { existingCommittedCount: 1 },
    ).slots
    committed.push(cFile)

    slots = resolveAttachmentSlot(
      slots,
      'b',
      { ok: false, status: 'failed', error: 'Temporary network error' },
      { existingCommittedCount: 2 },
    ).slots

    expect(orderedAttachmentsForSlots(committed, slots).map((f) => f.name)).toEqual([
      'A.pdf',
      'C.pdf',
    ])

    // Retry B: it retains orderIndex 1, even though committed list appends B at the end.
    slots = retryAttachmentSlot(slots, 'b')
    expect(slots.find((s) => s.id === 'b')?.orderIndex).toBe(1)
    expect(slots.find((s) => s.id === 'b')?.status).toBe('preparing')

    slots = resolveAttachmentSlot(
      slots,
      'b',
      { ok: true, attachment: bFile },
      { existingCommittedCount: 2 },
    ).slots
    committed.push(bFile)

    // Both sent message and restored draft preserve paste order A, B, C.
    const sentOrder = orderedAttachmentsForSlots(committed, slots).map((f) => f.name)
    const restoredDraftOrder = orderedAttachmentsForSlots(committed, slots).map((f) => f.name)
    expect(sentOrder).toEqual(['A.pdf', 'B.jpg', 'C.pdf'])
    expect(restoredDraftOrder).toEqual(['A.pdf', 'B.jpg', 'C.pdf'])

    // Removing a slot leaves remaining items in original order.
    const afterRemoveB = removeAttachmentSlot(slots, 'b')
    expect(orderedAttachmentsForSlots([aFile, cFile], afterRemoveB).map((f) => f.name)).toEqual([
      'A.pdf',
      'C.pdf',
    ])
  })

  it('recovers readable iPhone shared PDF when an unreadable placeholder precedes it with one slot left (#49)', () => {
    const existingCommittedCount = 4 // 1 slot left out of MAX_ATTACHMENTS (5)
    let slots = reserveAttachmentSlots(
      [],
      [
        { id: 'placeholder', uri: 'file:///icloud-placeholder.pdf', name: 'CloudNotes.pdf' },
        {
          id: 'valid-pdf',
          uri: 'file:///invoice.pdf',
          name: 'Invoice.pdf',
          mimeType: 'application/pdf',
        },
      ],
    )
    expect(slots.map((s) => s.status)).toEqual(['preparing', 'preparing'])

    const placeholderErr = new Error('The shared file is no longer available.')
    expect(isUnavailableAttachmentError(placeholderErr)).toBe(true)

    const placeholderRes = resolveAttachmentSlot(
      slots,
      'placeholder',
      { ok: false, status: 'unavailable', error: placeholderErr.message },
      { existingCommittedCount, maxAttachments: 5 },
    )
    slots = placeholderRes.slots
    expect(placeholderRes.accepted).toBe(false)
    expect(usableAttachmentSlotCount(slots)).toBe(0)

    const validFile = makeAttachment('valid-pdf', 'Invoice.pdf')
    const validRes = resolveAttachmentSlot(
      slots,
      'valid-pdf',
      { ok: true, attachment: validFile },
      { existingCommittedCount, maxAttachments: 5 },
    )
    slots = validRes.slots
    expect(validRes.accepted).toBe(true)
    expect(usableAttachmentSlotCount(slots)).toBe(1)

    // The valid PDF is attached exactly once, and the unavailable placeholder stays named for retry.
    expect(orderedAttachmentsForSlots([validFile], slots).map((f) => f.name)).toEqual([
      'Invoice.pdf',
    ])
    // Removing the file from the authoritative draft must not reattach it on the next send.
    expect(orderedAttachmentsForSlots([], slots)).toEqual([])
    const unavailable = slots.find((s) => s.status === 'unavailable')
    expect(unavailable?.name).toBe('CloudNotes.pdf')
  })

  it('binds picker uploads to queue item and edit version, blocking delivery to B or main draft (#50)', () => {
    const editA = { messageId: 'queue-A', session: 'sess-A', version: 2 }
    const editB = { messageId: 'queue-B', session: 'sess-B', version: 0 }
    const lateStore = new LateQueueEditAttachmentStore()
    const photo = makeAttachment('photo-1', 'IMG_001.jpg', 'image/jpeg')

    // User cancels A and opens B before upload finishes.
    const toB = resolveQueueEditAttachmentDelivery(editA, editB)
    expect(toB).toEqual({ kind: 'recover-origin-only', originMessageId: 'queue-A' })

    // User cancels A back to main draft before upload finishes.
    const toMainDraft = resolveQueueEditAttachmentDelivery(editA, undefined)
    expect(toMainDraft).toEqual({ kind: 'recover-origin-only', originMessageId: 'queue-A' })

    // Late result is isolated to A only; neither B nor main draft receives it.
    lateStore.record('queue-A', photo)
    expect(lateStore.listForMessage('queue-B')).toEqual([])
    expect(lateStore.listForMessage('')).toEqual([])
    expect(lateStore.listForMessage('queue-A')).toEqual([photo])

    // Saving A normally (matching messageId, session, version) attaches the photo to A.
    const toA = resolveQueueEditAttachmentDelivery(editA, editA)
    expect(toA).toEqual({ kind: 'deliver', targetMessageId: 'queue-A' })
  })
})
