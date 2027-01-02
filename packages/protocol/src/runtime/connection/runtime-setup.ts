import { Schema, Effect, Struct } from 'effect'
import { mutableStruct } from '../../shared/schema.js'
import { resourceSettingsSchema } from '../../shared/resources.js'
import {
  defaultTaskHarness,
  agentSchema,
  taskHarnessSchema,
  projectTaskDefaultsSchema,
  scopedSettingsSchema,
  organizationNameSchema,
  type Repository,
} from '../../workspace.js'
import { titleGenerationSettingsSchema } from '../../tasks/title-generation.js'
import { resolveScopedSettings } from './scoped-settings.js'
import { sharedOrganizationsSchema } from './shared-organizations.js'
import { sharedPinnedTabsSchema } from './shared-pinned-tabs.js'
import { sharedBrowserProfilesSchema } from './shared-browser-profiles.js'
import { sharedOverviewSectionsSchema } from './shared-overview-sections.js'
import { resolveDefaultPermissionPolicy } from '../../auth/permission-policy.js'
import { resolveProviderAccess } from '../../auth/access.js'

export const modelPreferencesSchema = Schema.Record(
  Schema.String,
  mutableStruct({ favorite: Schema.Boolean, disabled: Schema.Boolean }),
)
export const runtimeDefaultsSchema = mutableStruct({
  scopedSettings: Schema.optional(scopedSettingsSchema),
  sharedOrganizations: Schema.optional(sharedOrganizationsSchema),
  sharedPinnedTabs: Schema.optional(sharedPinnedTabsSchema),
  sharedBrowserProfiles: Schema.optional(sharedBrowserProfilesSchema),
  sharedOverviewSections: Schema.optional(sharedOverviewSectionsSchema),
  organizations: Schema.optional(
    Schema.Record(
      Schema.String,
      mutableStruct({
        name: organizationNameSchema,
        resources: Schema.optional(resourceSettingsSchema),
      }),
    ),
  ),
  globalModelPreferencesUpdatedAt: Schema.optional(Schema.Number),
  globalModelPreferences: Schema.optional(modelPreferencesSchema),
  modelPreferenceOverrides: Schema.optional(modelPreferencesSchema),
  modelPreferences: Schema.optional(modelPreferencesSchema),
  modelSelection: projectTaskDefaultsSchema.fields.modelSelection,
  setupCommand: projectTaskDefaultsSchema.fields.setupCommand,
  execution: projectTaskDefaultsSchema.fields.execution,
  worktreeFromOrigin: projectTaskDefaultsSchema.fields.worktreeFromOrigin,
  permission: agentSchema.fields.permission.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => 'full-access' as const)),
  ),
  approvalPolicy: projectTaskDefaultsSchema.fields.approvalPolicy,
  sandboxMode: projectTaskDefaultsSchema.fields.sandboxMode,
  configured: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.sync(() => false))),
  // Ignore unknown keys like the rest of the protocol: a newer runtime's extra field must
  // not break an older client's snapshot, nor a downgraded runtime's stored defaults.
  harness: taskHarnessSchema
    .mapFields(Struct.omit(['resources']))
    .pipe(Schema.withDecodingDefaultType(Effect.sync(() => defaultTaskHarness('codex')))),
})
export const runtimeSetupSchema = mutableStruct({
  defaults: runtimeDefaultsSchema,
  titles: titleGenerationSettingsSchema,
})
export type RuntimeDefaults = Schema.Schema.Type<typeof runtimeDefaultsSchema>
export type RuntimeSetup = Schema.Schema.Type<typeof runtimeSetupSchema>

export const defaultWorktreeFromOrigin = true

/** Copy these settings into a new task; later changes never mutate existing conversations. */
export function resolveTaskDefaults(
  runtime: RuntimeDefaults | undefined,
  repository: Repository | undefined,
) {
  const defaults = resolveScopedSettings(runtime, repository).taskDefaults ?? {}
  const selected = defaults.harness ?? defaultTaskHarness('codex')
  const permission = defaults.permission ?? 'full-access'
  const policy = resolveDefaultPermissionPolicy(selected, defaults)
  return {
    modelSelection: defaults.modelSelection === 'smart' ? ('smart' as const) : undefined,
    setupCommand: repository?.kind ? undefined : defaults.setupCommand,
    ...(defaults.submodules && !repository?.kind ? { submodules: defaults.submodules } : {}),
    harness: {
      ...selected,
      permission: resolveProviderAccess(selected.provider, permission),
      approvalPolicy: policy.approvalPolicy,
      sandboxMode: policy.sandboxMode,
    },
    execution: repository?.kind ? ('main' as const) : (defaults.execution ?? 'main'),
    worktreeFromOrigin: repository?.kind
      ? false
      : (defaults.worktreeFromOrigin ?? defaultWorktreeFromOrigin),
  }
}

/** The effective everyday harness, including shared settings, once explicitly configured. */
export function configuredTaskHarness(runtime: RuntimeDefaults | undefined) {
  const configured =
    runtime?.configured ||
    (runtime?.scopedSettings && resolveScopedSettings(runtime).taskDefaults?.harness)
  return configured ? resolveTaskDefaults(runtime, undefined).harness : undefined
}
