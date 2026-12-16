import { Schema } from 'effect'
import {
  maxValue,
  minValue,
  mutableArray,
  refine,
  strictStruct,
  uuidSchema,
} from './shared/schema.js'

const digest = refine(Schema.String, (value) => /^[a-f0-9]{64}$/.test(value))
const envelope = strictStruct({
  id: uuidSchema,
  expires: Schema.Int,
  ciphertext: refine(maxValue(Schema.String, 48000), (v) => /^[a-zA-Z0-9_-]{40,}$/.test(v)),
})
export type ClipboardEnvelope = typeof envelope.Type
export const clipboardExchangeSchema = strictStruct({
  vault: digest,
  cursor: Schema.optional(digest),
  add: maxValue(mutableArray(envelope), 100),
  remove: maxValue(mutableArray(uuidSchema), 200),
})
export const clipboardResultSchema = strictStruct({
  cursor: digest,
  entries: Schema.optional(maxValue(mutableArray(envelope), 100)),
})
const name = minValue(maxValue(Schema.String, 120), 1)
const binding = maxValue(Schema.String, 80)
const workflow = strictStruct({
  preferred: Schema.optional(
    strictStruct({
      runtimeId: minValue(maxValue(Schema.String, 2048), 1),
      model: minValue(maxValue(Schema.String, 2048), 1),
    }),
  ),
  followUp: Schema.optional(maxValue(Schema.String, 4000)),
  contains: Schema.optional(maxValue(Schema.String, 120)),
})
export type AiWorkflow = typeof workflow.Type
const alias = maxValue(Schema.String, 32)
const command = strictStruct({
  id: uuidSchema,
  kind: Schema.Literals(['link', 'prompt', 'ai', 'snippet']),
  name,
  value: minValue(maxValue(Schema.String, 4000), 1),
  shortcut: binding,
  alias: Schema.optional(alias),
  workflow: Schema.optional(workflow),
})
export const desktopPaletteSettingsSchema = strictStruct({
  shortcut: binding,
  historyShortcut: binding,
  learn: Schema.optional(Schema.Boolean),
  appContext: Schema.optional(Schema.Boolean),
  suggestions: Schema.optional(Schema.Boolean),
  dismissed: Schema.optional(maxValue(mutableArray(Schema.String), 100)),
  selectionShortcut: Schema.optional(binding),
  dictationShortcut: Schema.optional(binding),
  dictationAutoPaste: Schema.optional(Schema.Boolean),
  skipSensitive: Schema.optional(Schema.Boolean),
  aiTab: Schema.optional(Schema.Boolean),
  aiShortcut: Schema.optional(binding),
  pinned: Schema.optional(maxValue(mutableArray(maxValue(Schema.String, 2048)), 100)),
  selectiveSync: Schema.optional(Schema.Boolean),
  autoSyncMachine: Schema.optional(maxValue(Schema.String, 2048)),
  capture: Schema.Boolean,
  days: Schema.Literals([1, 7, 30]),
  excluded: maxValue(mutableArray(name), 100),
  hidden: maxValue(mutableArray(maxValue(Schema.String, 2048)), 500),
  commands: maxValue(mutableArray(command), 100),
  appKeys: maxValue(
    mutableArray(strictStruct({ id: maxValue(Schema.String, 2048), shortcut: binding })),
    100,
  ),
  aliases: Schema.optional(
    maxValue(mutableArray(strictStruct({ id: maxValue(Schema.String, 2048), alias })), 200),
  ),
})
export type DesktopPaletteSettings = typeof desktopPaletteSettingsSchema.Type
export type PaletteTarget = 'search' | 'settings' | 'history' | 'ai' | 'dictation'
export type LauncherTarget =
  | PaletteTarget
  | { prompt: string; runtimeId?: string; delegate?: boolean }
  | { ai: string; selection?: boolean; workflow?: AiWorkflow }
  | { link: string }
  | { template: string }
export function launcherVariables(value: string) {
  return [
    ...new Set(
      [
        ...value.matchAll(
          /\{(input|selection|clipboard|app|title|project|file|branch|url|thread|screenshot)\}/g,
        ),
      ].map((m) => m[1]!),
    ),
  ]
}
export type LauncherContext = { app: string; title?: string; url?: string; file?: string }
export type LauncherRate = { rate: number; date: string; source: string; stale: boolean }
export type PaletteState = {
  predictions?: { id: string; reason: string; score?: number; queries?: Record<string, number> }[]

  settings: DesktopPaletteSettings
  apps: { id: string; name: string; aliases?: string[]; icon?: string }[]
  history: { id: string; text: string; source: string; created: number; shared: boolean }[]
  machines: { id: string; name: string; autoSync?: boolean }[]
  canClear: boolean
  syncSession?: string
  syncId: string
  status: string
  pasteResult?: import('./launcher-safety.js').PasteDeliveryResult
}
export const paletteRequestSchema = Schema.Union([
  strictStruct({ action: Schema.Literal('read') }),
  strictStruct({
    action: Schema.Literal('choose'),
    id: maxValue(Schema.String, 2048),
    query: Schema.optional(maxValue(Schema.String, 64)),
  }),
  strictStruct({ action: Schema.Literal('save'), settings: desktopPaletteSettingsSchema }),
  strictStruct({
    action: Schema.Literal('sync'),
    machine: Schema.String,
    passphrase: maxValue(Schema.String, 512),
  }),
  strictStruct({ action: Schema.Literals(['copy', 'paste', 'forget', 'run']), id: Schema.String }),
  strictStruct({
    action: Schema.Literal('search'),
    id: uuidSchema,
    query: refine(maxValue(Schema.String, 1000), (v) => !!v.trim()),
  }),
  strictStruct({
    action: Schema.Literal('share'),
    session: uuidSchema,
    ids: maxValue(minValue(mutableArray(uuidSchema), 1), 100),
  }),
  strictStruct({ action: Schema.Literal('clear') }),
])
export type PaletteRequest = typeof paletteRequestSchema.Type

export const quickAiCommands = [
  ['Summarize', 'Summarize the key points in a few bullets.'],
  ['Improve writing', 'Rewrite clearly and concisely. Keep my meaning and tone.'],
  ['Explain code', 'Explain how this code works and call out surprising behavior.'],
  ['Find a bug', 'Find the most likely bug, explain the evidence and suggest a minimal fix.'],
  ['Draft a reply', 'Draft a short, natural reply. Do not invent commitments.'],
  [
    'Extract tasks',
    'Extract actionable tasks as a checklist. Include owners and dates only when stated.',
  ],
  ['Translate', 'Translate into English, preserving formatting.'],
] as const

export const quickAiTextLimit = 16000
export const quickAiHistoryLimit = 6
export const quickAiContextLimit = 48000
const quickAiText = minValue(
  maxValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), quickAiTextLimit),
  1,
)
export const quickAiAnswerSchema = strictStruct({ answer: quickAiText })
export const quickAiOptionsSchema = strictStruct({
  models: mutableArray(strictStruct({ id: Schema.String, name: Schema.String })),
})
export type QuickAiModel = (typeof quickAiOptionsSchema.Type.models)[number]
export const quickAiRequestSchema = strictStruct({
  model: minValue(maxValue(Schema.String, 2048), 1),
  question: quickAiText,
  context: Schema.optional(quickAiText),
  history: refine(
    maxValue(
      mutableArray(
        strictStruct({
          question: quickAiText,
          answer: quickAiText,
          context: Schema.optional(quickAiText),
        }),
      ),
      quickAiHistoryLimit,
    ),
    (pairs) =>
      pairs.reduce(
        (n, p) => n + p.question.length + p.answer.length + (p.context?.length ?? 0),
        0,
      ) <= quickAiContextLimit,
  ),
})
export type QuickAiRequest = typeof quickAiRequestSchema.Type

export const launcherEvidenceRequestSchema = strictStruct({
  taskId: minValue(maxValue(Schema.String, 200), 1),
  query: minValue(maxValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 500), 1),
})
export const launcherEvidenceSchema = strictStruct({
  hits: maxValue(
    mutableArray(
      strictStruct({
        title: maxValue(Schema.String, 256),
        kind: Schema.Literals(['thread', 'diff', 'code', 'memory', 'activity', 'integration']),
        snippet: maxValue(Schema.String, 600),
      }),
    ),
    20,
  ),
})
export type LauncherEvidence = typeof launcherEvidenceSchema.Type

export const launcherClipContentSchema = strictStruct({
  name,
  text: maxValue(Schema.String, 16000),
  png: Schema.optional(maxValue(Schema.String, 2800000)),
})
export const launcherClipRequestSchema = Schema.Union([
  strictStruct({ action: Schema.Literal('list') }),
  strictStruct({ action: Schema.Literal('save'), content: launcherClipContentSchema }),
  strictStruct({ action: Schema.Literals(['get', 'delete']), id: uuidSchema }),
])
export type LauncherClipContent = typeof launcherClipContentSchema.Type
export type LauncherClipRequest = typeof launcherClipRequestSchema.Type
export type LauncherClips = {
  items: { id: string; name: string; text: string; image: boolean; expires: number }[]
  content?: LauncherClipContent
  temporary: boolean
}
