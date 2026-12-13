import { sameTurnSettings, type MessageDraft, type TurnSettings } from '@dovo/protocol'
import { Effect } from 'effect'
import { runClientEffect } from '@dovo/client-runtime'
import { nativeEffect } from '../../runtime/state/native-effect'
export type SendScope = { runtimeId: string; taskId: string }
type DraftContent = { text: string; attachmentIds: readonly string[] }
type SendInput = DraftContent &
  MessageDraft & {
    mode: 'queue' | 'steer' | 'stage' | 'direct'
    runId?: string
    turnSettings?: TurnSettings
    plan?: boolean
    preserveQueuePause?: boolean
    resumeStoppedChild?: string | null
  }
export type SendAttempt = SendInput & { id: string; title?: string }

const sameFiles = (first: readonly string[], second: readonly string[]) =>
  first.length === second.length && first.every((id, index) => id === second[index])
const sameDraft = (attempt: DraftContent, draft: DraftContent) =>
  attempt.text === draft.text.trim() && sameFiles(attempt.attachmentIds, draft.attachmentIds)

/** Pending delivery belongs to a thread on a computer, not to its mounted composer. */
export function createSendAttempts(createId: () => string) {
  const attempts = new Map<string, SendAttempt>()
  const confirmed = new WeakSet<SendAttempt>()
  const key = ({ runtimeId, taskId }: SendScope) => JSON.stringify([runtimeId, taskId])
  const acknowledge = (scope: SendScope, id: string) => {
    const attempt = attempts.get(key(scope))
    if (attempt?.id !== id) return false
    confirmed.add(attempt)
    attempts.delete(key(scope))
    return true
  }
  const deliverEffect = <A, E>(scope: SendScope, attempt: SendAttempt, send: Effect.Effect<A, E>) =>
    send.pipe(
      Effect.catch((error) => (confirmed.has(attempt) ? Effect.void : Effect.fail(error))),
      Effect.map(() => acknowledge(scope, attempt.id)),
    )
  return {
    peek(scope: SendScope) {
      return attempts.get(key(scope))
    },
    restore(scope: SendScope, saved: SendAttempt, accepted = false) {
      const existing = attempts.get(key(scope))
      if (existing && existing.id !== saved.id) return
      const attempt = existing ?? { ...saved, attachmentIds: [...saved.attachmentIds] }
      attempts.set(key(scope), attempt)
      if (accepted) confirmed.add(attempt)
    },
    begin(scope: SendScope, input: SendInput) {
      const previous = attempts.get(key(scope))
      if (
        previous &&
        previous.mode === input.mode &&
        sameDraft(previous, input) &&
        sameTurnSettings(previous.turnSettings, input.turnSettings) &&
        !!previous.plan === !!input.plan
      )
        return previous
      const attempt: SendAttempt = {
        id: createId(),
        text: input.text.trim(),
        attachmentIds: [...input.attachmentIds],
        mode: input.mode,
        runId: input.runId,
        draftIdentity: input.draftIdentity,
        draftSyncVersion: input.draftSyncVersion,
        turnSettings: input.turnSettings,
        ...(input.plan ? { plan: true } : {}),
        ...(input.preserveQueuePause ? { preserveQueuePause: true } : {}),
        ...(input.resumeStoppedChild !== undefined
          ? { resumeStoppedChild: input.resumeStoppedChild }
          : {}),
      }
      attempts.set(key(scope), attempt)
      return attempt
    },
    setTitle(scope: SendScope, id: string, title: string) {
      const attempt = attempts.get(key(scope))
      if (attempt?.id === id) attempt.title = title
    },
    textChanged(scope: SendScope, text: string) {
      const attempt = attempts.get(key(scope))
      if (attempt && attempt.text !== text.trim()) attempts.delete(key(scope))
    },
    acknowledge,
    discard(scope: SendScope, id: string) {
      if (attempts.get(key(scope))?.id === id) attempts.delete(key(scope))
    },
    isConfirmed: (attempt: SendAttempt) => confirmed.has(attempt),
    deliverEffect,
    deliver: (scope: SendScope, attempt: SendAttempt, send: () => Promise<unknown>) =>
      runClientEffect(deliverEffect(scope, attempt, nativeEffect(send))),
    reconcile(scope: SendScope, draft: DraftContent, deliveredIds: readonly string[]) {
      const attempt = attempts.get(key(scope))
      if (!attempt) return false
      if (deliveredIds.includes(attempt.id) || confirmed.has(attempt)) {
        acknowledge(scope, attempt.id)
        // Acceptance consumes draft attachments. Those missing files are not a user edit.
        return (
          attempt.text === draft.text.trim() &&
          draft.attachmentIds.every((id) => attempt.attachmentIds.includes(id))
        )
      }
      if (!sameDraft(attempt, draft)) attempts.delete(key(scope))
      return false
    },
  }
}
