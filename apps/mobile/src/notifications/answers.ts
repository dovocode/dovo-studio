import { requireOptionalNativeModule } from 'expo'
import {
  decode,
  mutableStruct,
  minValue,
  maxValue,
  type RuntimeProfile,
  type PendingQuestion,
  type QuestionDraft,
} from '@dovo/protocol'
import { Schema } from 'effect'

type NativeAnswers = {
  configure: (json: string) => Promise<void>
  getDraft: (runtimeId: string, id: string) => Promise<unknown>
  clearDraftIfRevision?: (runtimeId: string, id: string, revision: string) => Promise<void>
  registerQuestionCategory?: (categoryId: string, choiceLabels: string[]) => Promise<void>
}
const native = requireOptionalNativeModule<NativeAnswers>('DovoQuestionNotifications')
export function isNativeAnswerAction(action: string) {
  return action === 'dovo-reply' || /^dovo-choice-[0-2]$/.test(action)
}
/** Register real question choice labels for iOS notification actions (#40). */
export async function registerQuestionNotificationCategory(
  categoryId: string,
  choiceLabels: readonly string[],
) {
  if (!native?.registerQuestionCategory || !choiceLabels.length) return false
  await native.registerQuestionCategory(categoryId, choiceLabels.slice(0, 3))
  return true
}
export async function configureNotificationAnswers(profiles: RuntimeProfile[]) {
  if (!native) return false
  await native.configure(
    JSON.stringify(
      Object.fromEntries(
        profiles.map((profile) => [
          profile.id,
          { address: new URL(profile.connection.address).origin, token: profile.connection.token },
        ]),
      ),
    ),
  )
  return true
}
const draftSchema = mutableStruct({
  fieldId: maxValue(minValue(Schema.String, 1), 200),
  value: maxValue(minValue(Schema.String, 1), 10000),
  revision: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
})
export async function notificationAnswerDraft(
  runtimeId: string,
  request: PendingQuestion,
): Promise<{ drafts: Record<string, QuestionDraft>; revision?: string } | undefined> {
  const saved = await native?.getDraft(runtimeId, request.id)
  if (!saved) return
  const draft = decode(draftSchema, saved)
  const q = request.prompt.questions.find((q) => q.id === draft.fieldId)
  if (!q || q.secret) return
  if (q.options.some((o) => o.value === draft.value))
    return { drafts: { [q.id]: { selected: [draft.value], text: '' } }, revision: draft.revision }
  if (q.custom)
    return { drafts: { [q.id]: { selected: [], text: draft.value } }, revision: draft.revision }
}
export async function clearNotificationAnswerDraft(
  runtimeId: string,
  id: string,
  revision?: string,
) {
  if (revision) await native?.clearDraftIfRevision?.(runtimeId, id, revision)
}
