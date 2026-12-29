import type {
  AgentQuestion,
  QuestionAttachmentIds,
  QuestionDraft,
  QuestionSecretReferences,
} from '@dovo/protocol'

/** Compute responsive scroll heights so a long prompt never hides the first choice or Submit. */
export function computeQuestionFormHeights({
  windowHeight,
  keyboardHeight = 0,
  fontScale = 1,
}: {
  windowHeight: number
  keyboardHeight?: number
  fontScale?: number
}) {
  const safeHeight = Number.isFinite(windowHeight) && windowHeight > 0 ? windowHeight : 844
  const safeKeyboard = Math.max(0, Number.isFinite(keyboardHeight) ? keyboardHeight : 0)
  const safeScale = Math.max(1, Number.isFinite(fontScale) ? fontScale : 1)
  const availableHeight = Math.max(220, safeHeight - safeKeyboard - 140)
  const promptRatio = safeScale > 1.2 ? 0.24 : 0.28
  const promptMaxHeight = Math.max(64, Math.min(136, Math.round(availableHeight * promptRatio)))
  const optionsMaxHeight = Math.max(112, Math.min(260, Math.round(availableHeight * 0.44)))
  const bodyMaxHeight = Math.max(
    promptMaxHeight + 96,
    Math.min(420, Math.round(availableHeight * 0.68)),
  )
  return { promptMaxHeight, optionsMaxHeight, bodyMaxHeight }
}

export function countAnsweredQuestions(
  questions: readonly AgentQuestion[],
  drafts: Record<string, QuestionDraft>,
  attachments: QuestionAttachmentIds,
  references: QuestionSecretReferences,
) {
  let answered = 0
  for (const question of questions) {
    const draft = drafts[question.id]
    const hasSelected = (draft?.selected.length ?? 0) > 0
    const hasText = Boolean(draft?.text.trim())
    const hasAttachments = (attachments[question.id]?.length ?? 0) > 0
    const hasReference = Object.hasOwn(references, question.id)
    if (hasSelected || hasText || hasAttachments || hasReference) answered++
  }
  return answered
}
