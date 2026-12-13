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
const command = strictStruct({
  id: uuidSchema,
  kind: Schema.Literals(['link', 'prompt']),
  name,
  value: minValue(maxValue(Schema.String, 4000), 1),
  shortcut: binding,
})
export const desktopPaletteSettingsSchema = strictStruct({
  shortcut: binding,
  historyShortcut: binding,
  capture: Schema.Boolean,
  days: Schema.Literals([1, 7, 30]),
  excluded: maxValue(mutableArray(name), 100),
  hidden: maxValue(mutableArray(maxValue(Schema.String, 2048)), 500),
  commands: maxValue(mutableArray(command), 100),
  appKeys: maxValue(
    mutableArray(strictStruct({ id: maxValue(Schema.String, 2048), shortcut: binding })),
    100,
  ),
})
export type DesktopPaletteSettings = typeof desktopPaletteSettingsSchema.Type
export type PaletteTarget = 'search' | 'settings' | 'history'
export type PaletteState = {
  settings: DesktopPaletteSettings
  apps: { id: string; name: string }[]
  history: { id: string; text: string; source: string; created: number; shared: boolean }[]
  machines: { id: string; name: string }[]
  canClear: boolean
  syncId: string
  status: string
}
export const paletteRequestSchema = Schema.Union([
  strictStruct({ action: Schema.Literal('read') }),
  strictStruct({ action: Schema.Literal('save'), settings: desktopPaletteSettingsSchema }),
  strictStruct({
    action: Schema.Literal('sync'),
    machine: Schema.String,
    passphrase: maxValue(Schema.String, 512),
  }),
  strictStruct({ action: Schema.Literals(['copy', 'forget', 'run']), id: Schema.String }),
  strictStruct({ action: Schema.Literal('clear') }),
])
export type PaletteRequest = typeof paletteRequestSchema.Type
