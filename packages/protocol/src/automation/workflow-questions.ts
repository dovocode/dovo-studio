import { Schema } from 'effect'
import { isoDateTime, maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'

export const workflowQuestionKindSchema = Schema.Literals(['approval', 'choice', 'review'])
export type WorkflowQuestionKind = Schema.Schema.Type<typeof workflowQuestionKindSchema>

export const workflowQuestionChoiceSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 80),
  label: maxValue(minValue(Schema.String, 1), 160),
  description: Schema.optional(maxValue(Schema.String, 400)),
  recommended: Schema.optional(Schema.Boolean),
})
export type WorkflowQuestionChoice = Schema.Schema.Type<typeof workflowQuestionChoiceSchema>

export const workflowQuestionMetadataSchema = mutableStruct({
  kind: workflowQuestionKindSchema,
  requireReason: Schema.optional(Schema.Boolean),
  choices: Schema.optional(maxValue(mutableArray(workflowQuestionChoiceSchema), 16)),
  runTags: Schema.optional(maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 40)), 12)),
  withdrawnAt: Schema.optional(isoDateTime(Schema.String)),
  withdrawnBy: Schema.optional(maxValue(Schema.String, 160)),
  answeredBy: Schema.optional(maxValue(Schema.String, 160)),
})
export type WorkflowQuestionMetadata = Schema.Schema.Type<typeof workflowQuestionMetadataSchema>

export const withdrawWorkflowQuestionRequestSchema = mutableStruct({
  runId: maxValue(minValue(Schema.String, 1), 160),
  nodeId: maxValue(minValue(Schema.String, 1), 160),
  reason: Schema.optional(maxValue(Schema.String, 400)),
})
export type WithdrawWorkflowQuestionRequest = Schema.Schema.Type<
  typeof withdrawWorkflowQuestionRequestSchema
>

export function validateWorkflowQuestionAnswer(input: {
  metadata?: WorkflowQuestionMetadata
  selectedChoiceId?: string
  reason?: string
}): { valid: true } | { valid: false; error: string } {
  if (input.metadata?.requireReason && !input.reason?.trim()) {
    return { valid: false, error: 'A brief reason is required for this workflow decision.' }
  }
  if (
    input.metadata?.kind === 'choice' &&
    input.metadata.choices?.length &&
    (!input.selectedChoiceId ||
      !input.metadata.choices.some((c) => c.id === input.selectedChoiceId))
  ) {
    return { valid: false, error: 'Choose one of the listed workflow options.' }
  }
  return { valid: true }
}
