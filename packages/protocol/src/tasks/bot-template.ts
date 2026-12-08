import { Schema } from 'effect'
import { botResponsibilitiesSchema, botRoleSchema } from './bots.js'
import {
  decode,
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
  strictStruct,
} from '../shared/schema.js'

const templateV1Schema = strictStruct({
  version: Schema.Literal(1),
  name: maxValue(Schema.String, 1024).check(Schema.isPattern(/\S/)),
  role: botRoleSchema,
  responsibilities: botResponsibilitiesSchema,
})

export const botTemplateCategorySchema = Schema.Literals([
  'engineering',
  'planning',
  'communication',
  'dovo-native',
])
export type BotTemplateCategory = Schema.Schema.Type<typeof botTemplateCategorySchema>

export const botTemplateStarterSkillSchema = mutableStruct({
  name: maxValue(minValue(Schema.String, 1), 80),
  description: maxValue(Schema.String, 400),
  content: maxValue(minValue(Schema.String, 1), 16000),
})

export const botTemplateStarterRoutineSchema = mutableStruct({
  name: maxValue(minValue(Schema.String, 1), 120),
  schedule: maxValue(minValue(Schema.String, 1), 120),
  objective: maxValue(minValue(Schema.String, 1), 4000),
  /** Starter routines always arrive paused so a new Bot never fires before owner review. */
  enabled: Schema.Literal(false),
})

export const botTemplateV2Schema = mutableStruct({
  version: Schema.Literal(2),
  id: maxValue(minValue(Schema.String, 1), 120),
  category: botTemplateCategorySchema,
  name: maxValue(Schema.String, 1024).check(Schema.isPattern(/\S/)),
  role: botRoleSchema,
  responsibilities: botResponsibilitiesSchema,
  posture: Schema.Literals(['report-first', 'interactive']),
  starterSkills: maxValue(mutableArray(botTemplateStarterSkillSchema), 10),
  starterRoutines: maxValue(mutableArray(botTemplateStarterRoutineSchema), 8),
  lookAroundPreset: Schema.optional(
    mutableStruct({
      schedule: maxValue(minValue(Schema.String, 1), 120),
      focus: maxValue(Schema.String, 1000),
    }),
  ),
  firstChatPrompt: maxValue(Schema.String, 2000),
})
export type BotTemplateV2 = Schema.Schema.Type<typeof botTemplateV2Schema>

const templateUnionSchema = Schema.Union([templateV1Schema, botTemplateV2Schema])

type BotText = {
  name: string
  role: string
  responsibilities: string
}
export const botTemplateTextLimit = 120_000

export function botTemplateText(name: string, { role, responsibilities }: Omit<BotText, 'name'>) {
  return JSON.stringify(
    decode(templateV1Schema, { version: 1, name, role, responsibilities }),
    null,
    2,
  )
}

export function parseBotTemplate(
  text: string,
): { version: 1; name: string; role: string; responsibilities: string } | BotTemplateV2 {
  try {
    if (text.length > botTemplateTextLimit) throw new Error()
    return decode(templateUnionSchema, JSON.parse(text))
  } catch {
    throw new Error('Paste a valid Dovo Bot template.')
  }
}

export function fillFromBotTemplate(text: string, draft: BotText): BotText {
  const template = parseBotTemplate(text)
  return {
    name: draft.name.trim() ? draft.name : template.name,
    role: draft.role.trim() ? draft.role : template.role,
    responsibilities: draft.responsibilities.trim()
      ? draft.responsibilities
      : template.responsibilities,
  }
}
