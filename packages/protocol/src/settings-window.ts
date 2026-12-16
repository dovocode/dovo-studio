import { Schema } from 'effect'
import { maxValue, minValue, mutableStruct } from './shared/schema.js'

export const settingsWindowTargetSchema = mutableStruct({
  viewId: Schema.optional(maxValue(minValue(Schema.String, 1), 100)),
  entityId: Schema.optional(maxValue(Schema.String, 500)),
  environmentId: Schema.optional(maxValue(Schema.String, 200)),
  projectId: Schema.optional(maxValue(Schema.String, 200)),
})
export type SettingsWindowTarget = Schema.Schema.Type<typeof settingsWindowTargetSchema>

export const settingsWindowBoundsSchema = mutableStruct({
  x: Schema.Number,
  y: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
})
export type SettingsWindowBounds = Schema.Schema.Type<typeof settingsWindowBoundsSchema>

export type SettingsWindowDisplayWorkArea = {
  x: number
  y: number
  width: number
  height: number
}

export const SETTINGS_WINDOW_DEFAULTS = {
  width: 1040,
  height: 720,
  minWidth: 740,
  minHeight: 520,
} as const

function overlapArea(a: SettingsWindowBounds, b: SettingsWindowDisplayWorkArea): number {
  const w = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  const h = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  return w * h
}

/** Clamp persisted Settings window bounds into the best visible display work area so
 * unplugging an external monitor never strands the Settings window off-screen. */
export function clampSettingsWindowBounds(
  bounds: SettingsWindowBounds,
  displays: readonly SettingsWindowDisplayWorkArea[],
  defaults: {
    width: number
    height: number
    minWidth: number
    minHeight: number
  } = SETTINGS_WINDOW_DEFAULTS,
): SettingsWindowBounds {
  const safeWidth =
    Number.isFinite(bounds.width) && bounds.width > 0 ? Math.round(bounds.width) : defaults.width
  const safeHeight =
    Number.isFinite(bounds.height) && bounds.height > 0
      ? Math.round(bounds.height)
      : defaults.height
  const safeX = Number.isFinite(bounds.x) ? Math.round(bounds.x) : 0
  const safeY = Number.isFinite(bounds.y) ? Math.round(bounds.y) : 0
  const normalized: SettingsWindowBounds = {
    x: safeX,
    y: safeY,
    width: Math.max(defaults.minWidth, safeWidth),
    height: Math.max(defaults.minHeight, safeHeight),
  }
  const validDisplays = displays.filter((d) => d.width > 0 && d.height > 0)
  if (validDisplays.length === 0) return normalized

  let best = validDisplays[0]!
  let bestArea = overlapArea(normalized, best)
  for (let i = 1; i < validDisplays.length; i++) {
    const candidate = validDisplays[i]!
    const area = overlapArea(normalized, candidate)
    if (area > bestArea) {
      best = candidate
      bestArea = area
    }
  }

  const maxWidth = Math.max(defaults.minWidth, best.width)
  const maxHeight = Math.max(defaults.minHeight, best.height)
  const width = Math.min(maxWidth, Math.max(defaults.minWidth, normalized.width))
  const height = Math.min(maxHeight, Math.max(defaults.minHeight, normalized.height))
  const maxX = best.x + Math.max(0, best.width - width)
  const maxY = best.y + Math.max(0, best.height - height)
  const x = Math.min(maxX, Math.max(best.x, normalized.x))
  const y = Math.min(maxY, Math.max(best.y, normalized.y))
  return { x, y, width, height }
}

export type SettingsWindowNavState = {
  viewId: string
  entityId?: string
  environmentId: string
  projectId: string
  dirty: boolean
}

export type SettingsWindowNavResult = {
  accepted: boolean
  state: SettingsWindowNavState
}

/** Pure state transition for live Settings window deep-link navigation with dirty-draft protection. */
export function reduceSettingsWindowNavigation(
  state: SettingsWindowNavState,
  nextTarget: SettingsWindowTarget,
  allowDiscard: boolean,
): SettingsWindowNavResult {
  if (state.dirty && !allowDiscard) {
    return { accepted: false, state }
  }
  return {
    accepted: true,
    state: {
      viewId: nextTarget.viewId || state.viewId || 'general',
      entityId: nextTarget.entityId,
      environmentId:
        nextTarget.environmentId !== undefined ? nextTarget.environmentId : state.environmentId,
      projectId: nextTarget.projectId !== undefined ? nextTarget.projectId : state.projectId,
      dirty: false,
    },
  }
}

export type SettingsWindowBridge = {
  open: (target?: SettingsWindowTarget) => Promise<void>
  onNavigate: (listener: (target: SettingsWindowTarget) => void) => () => void
}
