import { Schema } from 'effect'
import { isoDateTime, maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'
import { resolveTerminalBrowserOpen } from '../runtime/terminal-browser-open.js'

const widgetIdSchema = maxValue(minValue(Schema.String, 1), 120)
const shortTextSchema = maxValue(minValue(Schema.String, 1), 240)

export const agentWidgetButtonActionSchema = Schema.Union([
  mutableStruct({
    kind: Schema.Literal('open-url'),
    url: maxValue(minValue(Schema.String, 1), 2048),
  }),
  mutableStruct({
    kind: Schema.Literal('send-prompt'),
    taskId: maxValue(minValue(Schema.String, 1), 200),
    prompt: maxValue(minValue(Schema.String, 1), 4000),
  }),
  mutableStruct({
    kind: Schema.Literal('run-automation'),
    flowId: maxValue(minValue(Schema.String, 1), 200),
  }),
])
export type AgentWidgetButtonAction = Schema.Schema.Type<typeof agentWidgetButtonActionSchema>

export const agentWidgetChecklistItemSchema = mutableStruct({
  id: widgetIdSchema,
  label: shortTextSchema,
  checked: Schema.Boolean,
})
export type AgentWidgetChecklistItem = Schema.Schema.Type<typeof agentWidgetChecklistItemSchema>

export const agentWidgetElementSchema = Schema.Union([
  mutableStruct({
    kind: Schema.Literal('text'),
    id: widgetIdSchema,
    text: maxValue(minValue(Schema.String, 1), 500),
    emphasis: Schema.optional(Schema.Literals(['muted', 'normal', 'strong'])),
  }),
  mutableStruct({
    kind: Schema.Literal('button'),
    id: widgetIdSchema,
    label: maxValue(minValue(Schema.String, 1), 80),
    action: agentWidgetButtonActionSchema,
  }),
  mutableStruct({
    kind: Schema.Literal('checklist'),
    id: widgetIdSchema,
    items: maxValue(mutableArray(agentWidgetChecklistItemSchema), 16),
  }),
  mutableStruct({
    kind: Schema.Literal('counter'),
    id: widgetIdSchema,
    label: maxValue(minValue(Schema.String, 1), 80),
    value: Schema.Number.pipe(Schema.check(Schema.isInt())),
    step: Schema.optional(
      Schema.Number.pipe(
        Schema.check(Schema.isInt()),
        Schema.check(Schema.isGreaterThanOrEqualTo(1)),
      ),
    ),
    min: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isInt()))),
    max: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  }),
])
export type AgentWidgetElement = Schema.Schema.Type<typeof agentWidgetElementSchema>

export const agentWidgetSchema = mutableStruct({
  id: widgetIdSchema,
  title: maxValue(minValue(Schema.String, 1), 120),
  subtitle: Schema.optional(maxValue(Schema.String, 180)),
  taskId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  runtimeId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  accentColor: Schema.optional(maxValue(Schema.String, 32)),
  pinnedToHome: Schema.optional(Schema.Boolean),
  elements: maxValue(mutableArray(agentWidgetElementSchema), 16),
  updatedAt: isoDateTime(Schema.String),
})
export type AgentWidget = Schema.Schema.Type<typeof agentWidgetSchema>

export const upsertAgentWidgetRequestSchema = mutableStruct({
  id: widgetIdSchema,
  title: maxValue(minValue(Schema.String, 1), 120),
  subtitle: Schema.optional(maxValue(Schema.String, 180)),
  taskId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  accentColor: Schema.optional(maxValue(Schema.String, 32)),
  pinnedToHome: Schema.optional(Schema.Boolean),
  elements: maxValue(mutableArray(agentWidgetElementSchema), 16),
})
export type UpsertAgentWidgetRequest = Schema.Schema.Type<typeof upsertAgentWidgetRequestSchema>

/** Input schema for the `agent_widgets` MCP tool exposed on `dovo_task`. */
export const agentWidgetsToolInputSchema = mutableStruct({
  action: Schema.Literals(['list', 'upsert', 'delete']),
  id: Schema.optional(widgetIdSchema),
  title: Schema.optional(maxValue(minValue(Schema.String, 1), 120)),
  subtitle: Schema.optional(maxValue(Schema.String, 180)),
  accentColor: Schema.optional(maxValue(Schema.String, 32)),
  pinnedToHome: Schema.optional(Schema.Boolean),
  elements: Schema.optional(maxValue(mutableArray(agentWidgetElementSchema), 16)),
})
export type AgentWidgetsToolInput = Schema.Schema.Type<typeof agentWidgetsToolInputSchema>

export const agentWidgetInteractionSchema = Schema.Union([
  mutableStruct({
    kind: Schema.Literal('button'),
    widgetId: widgetIdSchema,
    elementId: widgetIdSchema,
  }),
  mutableStruct({
    kind: Schema.Literal('toggle-checklist'),
    widgetId: widgetIdSchema,
    elementId: widgetIdSchema,
    itemId: widgetIdSchema,
  }),
  mutableStruct({
    kind: Schema.Literal('step-counter'),
    widgetId: widgetIdSchema,
    elementId: widgetIdSchema,
    delta: Schema.Literals([-1, 1]),
  }),
])
export type AgentWidgetInteraction = Schema.Schema.Type<typeof agentWidgetInteractionSchema>

export type WidgetAuthorizationOutcome =
  | { allowed: true; effect: 'open-url' | 'send-prompt' | 'run-automation' | 'mutate-widget' }
  | {
      allowed: false
      reason:
        | 'unauthenticated'
        | 'unknown-element'
        | 'unsafe-url'
        | 'thread-mismatch'
        | 'missing-thread'
        | 'missing-automation'
    }

/**
 * Pure authorization & safety check for interactive agent-made Home Screen widget actions.
 * Guarantees:
 * - Unauthenticated callers are always rejected.
 * - `send-prompt` buttons can only target the widget's own owning thread (`widget.taskId`).
 * - `open-url` buttons only permit safe `http:`/`https:` URLs (never `javascript:`/`file:`).
 * - `run-automation` requires an existing automation.
 */
export function authorizeAgentWidgetInteraction(input: {
  widget: AgentWidget
  interaction: AgentWidgetInteraction
  authenticated: boolean
  threadExists: boolean
  automationExists: boolean
}): WidgetAuthorizationOutcome {
  if (!input.authenticated) return { allowed: false, reason: 'unauthenticated' }
  const element = input.widget.elements.find((el) => el.id === input.interaction.elementId)
  if (!element) return { allowed: false, reason: 'unknown-element' }

  if (input.interaction.kind === 'toggle-checklist') {
    if (element.kind !== 'checklist') return { allowed: false, reason: 'unknown-element' }
    const { itemId } = input.interaction
    if (!element.items.some((item) => item.id === itemId)) {
      return { allowed: false, reason: 'unknown-element' }
    }
    return { allowed: true, effect: 'mutate-widget' }
  }

  if (input.interaction.kind === 'step-counter') {
    if (element.kind !== 'counter') return { allowed: false, reason: 'unknown-element' }
    return { allowed: true, effect: 'mutate-widget' }
  }

  if (element.kind !== 'button') return { allowed: false, reason: 'unknown-element' }
  const action = element.action
  if (action.kind === 'open-url') {
    const routed = resolveTerminalBrowserOpen({ rawUrl: action.url, hasBrowserWorkspace: true })
    if (routed.route === 'reject') return { allowed: false, reason: 'unsafe-url' }
    return { allowed: true, effect: 'open-url' }
  }
  if (action.kind === 'send-prompt') {
    if (!input.widget.taskId || input.widget.taskId !== action.taskId) {
      return { allowed: false, reason: 'thread-mismatch' }
    }
    if (!input.threadExists) return { allowed: false, reason: 'missing-thread' }
    return { allowed: true, effect: 'send-prompt' }
  }
  if (!input.automationExists) return { allowed: false, reason: 'missing-automation' }
  return { allowed: true, effect: 'run-automation' }
}

/** Pure immutable reducer for local widget state updates (checklist toggles & bounded counters). */
export function applyAgentWidgetMutation(
  widget: AgentWidget,
  interaction: Extract<AgentWidgetInteraction, { kind: 'toggle-checklist' | 'step-counter' }>,
  updatedAt: string,
): AgentWidget {
  return {
    ...widget,
    updatedAt,
    elements: widget.elements.map((element) => {
      if (element.id !== interaction.elementId) return element
      if (interaction.kind === 'toggle-checklist' && element.kind === 'checklist') {
        return {
          ...element,
          items: element.items.map((item) =>
            item.id === interaction.itemId ? { ...item, checked: !item.checked } : item,
          ),
        }
      }
      if (interaction.kind === 'step-counter' && element.kind === 'counter') {
        const step = element.step ?? 1
        const nextRaw = element.value + interaction.delta * step
        const clampedMin = element.min !== undefined ? Math.max(element.min, nextRaw) : nextRaw
        const clamped = element.max !== undefined ? Math.min(element.max, clampedMin) : clampedMin
        return { ...element, value: clamped }
      }
      return element
    }),
  }
}
