import { Schema } from 'effect'
import { mutableArray, mutableStruct } from './shared/schema.js'

/** Core 7 European languages supported natively by bundled Cactus Whistle / Mirage. */
export const bundledEuropeanLanguages = ['en', 'nl', 'de', 'fr', 'es', 'it', 'pl'] as const
export const bundledEuropeanLanguageSchema = Schema.Literals(bundledEuropeanLanguages)
export type BundledEuropeanLanguage = typeof bundledEuropeanLanguageSchema.Type

/**
 * Full 25 European languages supported automatically by the opt-in NVIDIA Parakeet-TDT-0.6B-v3
 * INT8 ONNX voice pack, plus `'auto'` (only recommended when Parakeet is active).
 */
export const europeanReflexLanguages = [
  'auto',
  'en',
  'nl',
  'de',
  'fr',
  'es',
  'it',
  'pl',
  'pt',
  'sv',
  'da',
  'fi',
  'cs',
  'ro',
  'hu',
  'sk',
  'bg',
  'hr',
  'el',
  'et',
  'lt',
  'lv',
  'mt',
  'sl',
  'uk',
  'ru',
] as const
export const europeanReflexLanguageSchema = Schema.Literals(europeanReflexLanguages)
export type EuropeanReflexLanguage = typeof europeanReflexLanguageSchema.Type

export const normalizedBboxSchema = Schema.Tuple([
  Schema.Number.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))),
  Schema.Number.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))),
  Schema.Number.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))),
  Schema.Number.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))),
])
export type NormalizedBbox = readonly [number, number, number, number]

export const normalizedPointSchema = Schema.Tuple([
  Schema.Number.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))),
  Schema.Number.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))),
])
export type NormalizedPoint = readonly [number, number]

export const accessibilityNodeSchema = mutableStruct({
  id: Schema.String,
  role: Schema.String,
  label: Schema.String,
  description: Schema.optional(Schema.String),
  bbox: Schema.optional(normalizedBboxSchema),
  /** True when the OS/app marks this control as destructive (e.g. Delete / Forget / Remove). */
  destructive: Schema.optional(Schema.Boolean),
})
export type AccessibilityNode = typeof accessibilityNodeSchema.Type

export const liveDesktopRiskSchema = Schema.Literals([
  'destructive',
  'financial',
  'communication',
  'security',
])
export type LiveDesktopRisk = typeof liveDesktopRiskSchema.Type

export const liveDesktopToolCallSchema = Schema.Union([
  mutableStruct({
    name: Schema.Literal('click_element'),
    arguments: mutableStruct({ target: Schema.String }),
  }),
  mutableStruct({
    name: Schema.Literal('invoke_menu'),
    arguments: mutableStruct({ path: Schema.String }),
  }),
  mutableStruct({
    name: Schema.Literal('hotkey'),
    arguments: mutableStruct({ keys: Schema.String }),
  }),
  mutableStruct({
    name: Schema.Literal('type_text'),
    arguments: mutableStruct({
      text: Schema.String,
      submit: Schema.optional(Schema.Boolean),
    }),
  }),
  mutableStruct({
    name: Schema.Literal('scroll'),
    arguments: mutableStruct({
      direction: Schema.Literals(['up', 'down', 'left', 'right']),
      amount: Schema.optional(Schema.Literals(['small', 'medium', 'page'])),
    }),
  }),
  mutableStruct({
    name: Schema.Literal('annotate_screen'),
    arguments: mutableStruct({
      target: Schema.String,
      style: Schema.Literals(['circle', 'box', 'arrow']),
      note: Schema.optional(Schema.String),
    }),
  }),
  mutableStruct({
    name: Schema.Literal('switch_app'),
    arguments: mutableStruct({ app: Schema.String }),
  }),
  mutableStruct({
    name: Schema.Literal('run_command'),
    arguments: mutableStruct({ command: Schema.String }),
  }),
  mutableStruct({
    name: Schema.Literal('confirm_action'),
    arguments: mutableStruct({
      action_summary: Schema.String,
      risk: liveDesktopRiskSchema,
    }),
  }),
  mutableStruct({
    name: Schema.Literal('stop'),
    arguments: mutableStruct({}),
  }),
])
export type LiveDesktopToolCall = typeof liveDesktopToolCallSchema.Type

export const groundingResultSchema = Schema.Union([
  mutableStruct({
    method: Schema.Literal('ax_exact'),
    nodeId: Schema.String,
    label: Schema.String,
    coord: Schema.optional(normalizedPointSchema),
    destructive: Schema.optional(Schema.Boolean),
    score: Schema.Number,
    elapsedMs: Schema.Number,
  }),
  mutableStruct({
    method: Schema.Literal('ax_semantic'),
    nodeId: Schema.String,
    label: Schema.String,
    coord: Schema.optional(normalizedPointSchema),
    destructive: Schema.optional(Schema.Boolean),
    score: Schema.Number,
    elapsedMs: Schema.Number,
  }),
  mutableStruct({
    method: Schema.Literal('ocr'),
    engine: Schema.Literals(['rapidocr', 'mirage']),
    text: Schema.String,
    coord: normalizedPointSchema,
    bbox: normalizedBboxSchema,
    score: Schema.Number,
    elapsedMs: Schema.Number,
  }),
  mutableStruct({
    method: Schema.Literal('vlm_grounding'),
    model: Schema.String,
    coord: normalizedPointSchema,
    elapsedMs: Schema.Number,
  }),
  mutableStruct({
    method: Schema.Literal('escalate_vision'),
    reason: Schema.String,
    elapsedMs: Schema.Number,
  }),
])
export type GroundingResult = typeof groundingResultSchema.Type

export const liveDesktopPackIdSchema = Schema.Literals([
  'parakeet-eu-v3',
  'potion-multilingual-int8',
  'rapidocr-latin',
  'mai-ui-2b',
  'qwen3-1.7b',
])
export type LiveDesktopPackId = typeof liveDesktopPackIdSchema.Type

export const liveDesktopPackStatusSchema = mutableStruct({
  id: liveDesktopPackIdSchema,
  name: Schema.String,
  license: Schema.String,
  totalBytes: Schema.Number,
  installed: Schema.Boolean,
  enabled: Schema.Boolean,
  downloading: Schema.Boolean,
  downloadedBytes: Schema.Number,
  languages: mutableArray(Schema.String),
})
export type LiveDesktopPackStatus = typeof liveDesktopPackStatusSchema.Type

export const liveDesktopSettingsSchema = mutableStruct({
  enabled: Schema.Boolean,
  language: europeanReflexLanguageSchema,
  routerTier: Schema.Literals(['needle3', 'qwen3-1.7b']),
  voiceTier: Schema.Literals(['whistle', 'parakeet-eu-v3']),
  vlmGroundingEnabled: Schema.Boolean,
  vlmMaxSidePx: Schema.Literals([640, 768, 1024, 1280]),
})
export type LiveDesktopSettings = typeof liveDesktopSettingsSchema.Type

export const defaultLiveDesktopSettings: LiveDesktopSettings = {
  enabled: false,
  language: 'en',
  routerTier: 'needle3',
  voiceTier: 'whistle',
  vlmGroundingEnabled: false,
  vlmMaxSidePx: 640,
}
