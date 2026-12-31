import { Schema } from 'effect'
import { dictationLanguageSchema, dictationModelIdSchema } from '../desktop-dictation.js'
import { mutableStruct, maxValue, minValue } from '../shared/schema.js'
export const runtimeDictationInputSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 100),
  taskId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  language: dictationLanguageSchema,
  modelId: Schema.optional(dictationModelIdSchema),
  format: Schema.Literals(['pcm', 'encoded', 'm4a']),
  mimeType: Schema.optional(maxValue(Schema.String, 100)),
  data: maxValue(minValue(Schema.String, 1), 12800000),
})
export const runtimeDictationResultSchema = mutableStruct({ text: maxValue(Schema.String, 100000) })

export const runtimeDictationStreamStartSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 100),
  taskId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  language: dictationLanguageSchema,
  modelId: Schema.optional(dictationModelIdSchema),
})

export const runtimeDictationStreamFeedSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 100),
  data: maxValue(minValue(Schema.String, 1), 700000),
})

export const runtimeDictationStreamFinishSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 100),
})

export const runtimeDictationStreamFeedResultSchema = mutableStruct({
  text: maxValue(Schema.String, 100000),
})
