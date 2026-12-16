import { Schema } from 'effect'
import { maxValue, minValue, mutableStruct } from './shared/schema.js'

export const settingsWindowTargetSchema = mutableStruct({
  viewId: Schema.optional(maxValue(minValue(Schema.String, 1), 100)),
  entityId: Schema.optional(maxValue(Schema.String, 500)),
  environmentId: Schema.optional(maxValue(Schema.String, 200)),
  projectId: Schema.optional(maxValue(Schema.String, 200)),
})
export type SettingsWindowTarget = Schema.Schema.Type<typeof settingsWindowTargetSchema>
export type SettingsWindowBridge = {
  open: (target?: SettingsWindowTarget) => Promise<void>
  onNavigate: (listener: (target: SettingsWindowTarget) => void) => () => void
}
