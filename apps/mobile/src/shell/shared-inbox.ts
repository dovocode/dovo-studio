import type { SharePayload } from 'expo-sharing'
import { sharedTextForEditing, sharedTextLimit, sharedTextTooLong } from './shared-message'
import { mutableArray, mutableStruct, minValue, maxValue, uuidSchema } from '@dovo/protocol'
import { Schema } from 'effect'

export const SHARED_DRAFT_BUDGET = 50 * 1024 * 1024
export const shareIntentSchema = Schema.Literals(['draft', 'query_repo', 'start_fix'])
export type ShareIntent = typeof shareIntentSchema.Type
const identifier = minValue(Schema.String, 1)
export const shareDestinationSchema = Schema.Union([
  mutableStruct({ kind: Schema.Literal('new'), runtimeId: Schema.optional(identifier) }),
  mutableStruct({
    kind: Schema.Literal('existing'),
    threadId: identifier,
    runtimeId: Schema.optional(identifier),
  }),
])
export type ShareDestination = typeof shareDestinationSchema.Type
export const shareAttemptSchema = mutableStruct({
  intent: Schema.Literals(['send', 'queue']),
  messageId: uuidSchema,
  uploadIds: Schema.optional(maxValue(mutableArray(uuidSchema), 5)),
})
export const shortcutTextSchema = maxValue(Schema.String, sharedTextLimit)
export type ShareEdit = {
  text: string
  destination: ShareDestination
  shareAttempt?: typeof shareAttemptSchema.Type
  repositoryId?: string
}

export function editSharedDraft<
  T extends { id: string; source?: 'share'; shareOverflow?: boolean },
>(saved: T[], id: string, edit: ShareEdit) {
  if (edit.text.length > sharedTextLimit) throw new Error(sharedTextTooLong)
  const draft = saved.find((entry) => entry.id === id && entry.source === 'share')
  if (!draft) throw new Error('This share is no longer available.')
  return saved.map((entry) =>
    entry === draft
      ? {
          ...entry,
          ...edit,
          shareAttempt: edit.shareAttempt,
          targetThreadId:
            edit.destination.kind === 'existing' ? edit.destination.threadId : undefined,
          targetRuntimeId: edit.destination.runtimeId,
          ...(entry.shareOverflow ? { shareError: undefined, shareOverflow: undefined } : {}),
        }
      : entry,
  )
}

export function shareMessageId(
  saved: Pick<ShareEdit, 'shareAttempt' | 'text'> & { destination?: ShareDestination },
  target: { runtimeId: string; taskId: string },
  intent: 'send' | 'queue',
  text: string,
) {
  return saved.destination?.kind === 'existing' &&
    saved.destination.runtimeId === target.runtimeId &&
    saved.destination.threadId === target.taskId &&
    saved.text.trim() === text.trim() &&
    saved.shareAttempt?.intent === intent
    ? saved.shareAttempt.messageId
    : undefined
}
export type SharedFile = { id: string; uri: string; name: string; mimeType?: string }
export type SharedHandoff = {
  id: string
  payloads: (SharePayload & { name?: string })[]
  targetThreadId?: string
  targetRuntimeId?: string
  destination?: ShareDestination
  shareIntent?: ShareIntent
  note?: string
  error?: string
}
export type SharedDraft = {
  id: string
  text: string
  title: string
  repositoryId: string
  agentId: string
  source: 'share'
  files: SharedFile[]
  targetThreadId?: string
  targetRuntimeId?: string
  destination?: ShareDestination
  shareIntent?: ShareIntent
  shareError?: string
  shareOverflow?: boolean
  shareAttempt?: ShareEdit['shareAttempt']
  shareRetryable?: boolean
}

export function formatSharedIntentText(
  intent: ShareIntent | undefined,
  note: string | undefined,
  baseText: string,
): string {
  const cleanNote = note?.trim() ?? ''
  const combined = cleanNote ? (baseText ? `${cleanNote}\n\n${baseText}` : cleanNote) : baseText
  if (!combined) return ''
  if (intent === 'query_repo') return `Query repo:\n${combined}`
  if (intent === 'start_fix') return `Start fix:\n${combined}`
  return combined
}

export function sharedHandoffText(handoff: SharedHandoff) {
  return formatSharedIntentText(
    handoff.shareIntent,
    handoff.note,
    sharedTextForEditing(handoff.payloads),
  )
}

export class InvalidSharedHandoff extends Error {}

/** Persist the draft before acknowledging native ownership. A replay uses its original handoff ID. */
export async function ingestSharedHandoffs<
  T extends {
    id: string
    source?: 'share'
    shareError?: string
    shareRetryable?: boolean
  },
>(
  saved: T[],
  handoffs: SharedHandoff[],
  ports: {
    ownFiles: (handoff: SharedHandoff) => Promise<SharedFile[]>
    save: (items: (T | SharedDraft)[]) => Promise<void>
    acknowledge: (id: string) => Promise<void>
  },
): Promise<(T | SharedDraft)[]> {
  let updated: (T | SharedDraft)[] = saved
  for (const handoff of handoffs) {
    let entry = updated.find((entry) => entry.id === handoff.id)
    if (
      !entry ||
      (entry.source === 'share' &&
        entry.shareError &&
        entry.shareRetryable !== false &&
        !handoff.error)
    ) {
      if (!handoff.payloads.length && !handoff.note?.trim() && !handoff.error) {
        await ports.acknowledge(handoff.id)
        continue
      }
      let text = ''
      let files: SharedFile[] = []
      let shareError = handoff.error
      let shareRetryable = false
      let shareOverflow = false
      if (!shareError) {
        const formatted = sharedHandoffText(handoff)
        const tooLong = formatted.length > sharedTextLimit
        text = tooLong ? '' : formatted
        try {
          if (
            handoff.payloads.some((item) => item.shareType !== 'text' && item.shareType !== 'url')
          )
            files = await ports.ownFiles(handoff)
          if (tooLong) {
            shareOverflow = true
            shareError = sharedTextTooLong
          }
        } catch (error) {
          shareRetryable = !(error instanceof InvalidSharedHandoff)
          shareError = error instanceof Error ? error.message : String(error)
        }
      }
      const next: SharedDraft = {
        id: handoff.id,
        text,
        title: 'Shared content',
        repositoryId: '',
        agentId: '',
        source: 'share',
        ...(handoff.targetThreadId ? { targetThreadId: handoff.targetThreadId } : {}),
        ...(handoff.targetRuntimeId ? { targetRuntimeId: handoff.targetRuntimeId } : {}),
        ...(handoff.destination ? { destination: handoff.destination } : {}),
        ...(handoff.shareIntent ? { shareIntent: handoff.shareIntent } : {}),
        ...entry,
        files,
        shareOverflow: shareOverflow || undefined,
        shareError: shareError?.slice(0, 2000),
        shareRetryable: shareError ? shareRetryable : undefined,
      }
      updated = entry
        ? updated.map((item) => (item.id === handoff.id ? next : item))
        : [...updated, next]
      entry = next
      await ports.save(updated)
    }
    // Rejected items remain native-owned until the user explicitly discards the error draft.
    if (!entry.shareError) await ports.acknowledge(handoff.id)
  }
  return updated
}

/** A failed native acknowledgment keeps the draft and its owned files available for retry. */
export async function removeInboxEntry<T extends { id: string; source?: 'share' }>(
  saved: T[],
  id: string,
  ports: {
    acknowledge: (id: string) => Promise<void>
    save: (items: T[]) => Promise<void>
    release: (id: string) => void
  },
): Promise<T[]> {
  const entry = saved.find((item) => item.id === id)
  if (entry?.source === 'share') await ports.acknowledge(id)
  const next = saved.filter((item) => item.id !== id)
  await ports.save(next)
  if (entry?.source === 'share') ports.release(id)
  return next
}

export const SHORTCUT_INBOX_STORAGE = 'dovo.shortcut.inbox'

/** Keep the original bytes and files if a damaged entry cannot be decoded. */
export async function restoreShortcutInbox<T extends { id: string }>(ports: {
  read: (key: string) => Promise<string | null>
  write: (key: string, value: string) => Promise<void>
  decode: (entry: unknown) => T | undefined
  cleanup: (ids: string[]) => void
}): Promise<T[]> {
  const value = await ports.read(SHORTCUT_INBOX_STORAGE)
  let parsed: unknown
  try {
    parsed = JSON.parse(value ?? '[]')
  } catch {
    parsed = undefined
  }
  const entries = Array.isArray(parsed) ? parsed : []
  const items = entries.flatMap((entry) => {
    const decoded = ports.decode(entry)
    return decoded ? [decoded] : []
  })
  const recoveryKey = `${SHORTCUT_INBOX_STORAGE}.recovery`
  const recovery = await ports.read(recoveryKey)
  if (!Array.isArray(parsed) || items.length !== entries.length) {
    // Write the recovery archive first. If that fails, neither the inbox nor its files change.
    let key = recoveryKey
    let saved = recovery
    for (let revision = 1; saved !== null && saved !== value; revision++) {
      key = `${recoveryKey}.${revision}`
      saved = await ports.read(key)
    }
    if (saved === null) await ports.write(key, value ?? '')
    await ports.write(SHORTCUT_INBOX_STORAGE, JSON.stringify(items))
  }
  // A recovery archive may reference any owned file, including those with an undecodable ID.
  if (recovery === null && Array.isArray(parsed) && items.length === entries.length)
    ports.cleanup(items.map((item) => item.id))
  return items
}
