import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'

/** Cross-device Activity Inbox read/dismissed state sync (#24). */
export const inboxStateSyncSchema = mutableStruct({
  readKeys: maxValue(mutableArray(maxValue(Schema.String, 300)), 2000),
  dismissedKeys: maxValue(mutableArray(maxValue(Schema.String, 300)), 2000),
  updatedAt: Schema.String,
  unreadKeys: Schema.optional(maxValue(mutableArray(maxValue(Schema.String, 300)), 2000)),
  restoredDismissedKeys: Schema.optional(
    maxValue(mutableArray(maxValue(Schema.String, 300)), 2000),
  ),
  replaceDismissed: Schema.optional(Schema.Boolean),
})
export type InboxStateSync = Schema.Schema.Type<typeof inboxStateSyncSchema>

/** Merge local and remote Activity Inbox read/dismissed keys while honoring explicit reversals (#24). */
export function mergeInboxState(
  local: Pick<
    InboxStateSync,
    | 'readKeys'
    | 'dismissedKeys'
    | 'updatedAt'
    | 'unreadKeys'
    | 'restoredDismissedKeys'
    | 'replaceDismissed'
  >,
  remote: Pick<InboxStateSync, 'readKeys' | 'dismissedKeys' | 'updatedAt'>,
): InboxStateSync {
  const readSet = new Set<string>([...remote.readKeys, ...local.readKeys])
  for (const key of local.unreadKeys ?? []) readSet.delete(key)
  const dismissedSet = local.replaceDismissed
    ? new Set<string>(local.dismissedKeys)
    : new Set<string>([...remote.dismissedKeys, ...local.dismissedKeys])
  for (const key of local.restoredDismissedKeys ?? []) dismissedSet.delete(key)
  return {
    readKeys: [...readSet].slice(-2000),
    dismissedKeys: [...dismissedSet].slice(-2000),
    updatedAt: local.updatedAt >= remote.updatedAt ? local.updatedAt : remote.updatedAt,
  }
}

/** One-tap "Send to phone" / "Open on <computer>" thread handoff payload (#26). */
export const threadHandoffRequestSchema = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 200),
  targetDeviceId: Schema.optional(maxValue(Schema.String, 200)),
  targetLabel: Schema.optional(maxValue(Schema.String, 160)),
  note: Schema.optional(maxValue(Schema.String, 400)),
})

export const threadHandoffEventSchema = mutableStruct({
  id: Schema.String,
  runtimeId: Schema.String,
  taskId: Schema.String,
  title: Schema.String,
  fromDevice: Schema.String,
  targetDeviceId: Schema.optional(Schema.String),
  targetLabel: Schema.optional(Schema.String),
  deepLink: Schema.String,
  studioLink: Schema.String,
  createdAt: Schema.String,
})
export type ThreadHandoffEvent = Schema.Schema.Type<typeof threadHandoffEventSchema>

export function formatThreadHandoffLinks(runtimeId: string, taskId: string) {
  return {
    deepLink: `dovo://task/${encodeURIComponent(taskId)}`,
    studioLink: `studio:${runtimeId}:thread:${taskId}`,
  }
}

/** Opt-in cross-device appearance sync payload (#29). */
export const appearanceSyncPayloadSchema = mutableStruct({
  theme: Schema.Literals(['system', 'light', 'dark']),
  themePalette: maxValue(Schema.String, 80),
  threadDensity: Schema.Literals(['minimal', 'compact', 'comfortable']),
  codeTheme: Schema.optional(maxValue(Schema.String, 80)),
  updatedAt: Schema.String,
})
export type AppearanceSyncPayload = Schema.Schema.Type<typeof appearanceSyncPayloadSchema>

/** Aligned density labels across Desktop and Mobile (#29). */
export const THREAD_DENSITY_LABELS = {
  minimal: 'Minimal',
  compact: 'Compact',
  comfortable: 'Comfortable',
} as const

/** Canonical shared descriptions for Inherit, Tune, and Maestro selection modes (#30). */
export const MODEL_SELECTION_DESCRIPTIONS = {
  inherit: 'Keep project or computer defaults without changing harness or model.',
  auto: 'Tune chooses the best model and reasoning within the selected harness before the first turn.',
  smart: 'Maestro chooses both harness and model once from the first prompt.',
} as const

/** Standardized approval scope wording shared across Desktop, Mobile, and Watch (#42). */
export const APPROVAL_SCOPE_COPY = {
  once: 'Allow once',
  session: 'Allow for this thread',
  always: 'Always allow',
  deny: 'Deny',
} as const

export type ApprovalScopeKey = keyof typeof APPROVAL_SCOPE_COPY

export function approvalScopeLabel(scope: ApprovalScopeKey): string {
  return APPROVAL_SCOPE_COPY[scope]
}
