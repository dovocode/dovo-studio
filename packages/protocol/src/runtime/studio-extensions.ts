import { Schema } from 'effect'
import {
  isStudioDataSource,
  studioApiDataFields,
  studioCliDataFields,
} from './studio-data-sources.js'
import { mutableArray, refine, strictStruct } from '../shared/schema.js'

import {
  extensionKeySchema,
  extensionViewComponents,
  extensionViewIssue,
  extensionViewSchema,
} from './studio-extension-views.js'
const label = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100))
const reference = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200))
const revision = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const longText = Schema.String.check(Schema.isMaxLength(4096))
const value = Schema.Union([longText, Schema.Boolean])
const settings = Schema.Record(extensionKeySchema, value)

const common = { id: extensionKeySchema, title: label }
export const extensionViewContributionSchema = strictStruct({
  ...common,
  kind: Schema.Literal('view'),
  placement: Schema.Literals([
    'settings',
    'tool',
    'page',
    'status-bar',
    'diff-lens',
    'decision-card',
  ]),
  view: extensionViewSchema,
})
export const extensionEventHookSchema = strictStruct({
  id: extensionKeySchema,
  event: Schema.Literals([
    'turn.completed',
    'pr.opened',
    'ci.failed',
    'bot.wakeup',
    'approval.requested',
  ]),
  contributionId: extensionKeySchema,
  permission: Schema.Literals(['read-only', 'propose']),
})
export type ExtensionEventHook = typeof extensionEventHookSchema.Type
export const extensionContributionSchema = Schema.Union([
  strictStruct({
    ...common,
    kind: Schema.Literal('studio'),
    destination: Schema.Literals(['tasks', 'terminal', 'browser', 'dashboards', 'jobs', 'pulls']),
  }),
  extensionViewContributionSchema,
  strictStruct({ ...common, ...studioApiDataFields }),
  strictStruct({ ...common, ...studioCliDataFields }),
  strictStruct({ ...common, kind: Schema.Literal('app'), taskId: reference, appId: reference }),
  strictStruct({
    ...common,
    kind: Schema.Literal('tool'),
    taskId: reference,
    server: reference,
    tool: reference,
    arguments: Schema.optionalKey(longText),
    inputs: Schema.optionalKey(Schema.Record(reference, extensionKeySchema)),
  }),
])
const fields = mutableArray(
  strictStruct({ id: extensionKeySchema, title: label, default: value }),
).check(Schema.isMaxLength(16))
const unique = (items: readonly { id: string }[]) =>
  new Set(items.map((item) => item.id)).size === items.length
export const studioExtensionManifestSchema = strictStruct({
  id: extensionKeySchema,
  version: Schema.Literals([1, 2]),
  name: label,
  contributions: refine(
    mutableArray(extensionContributionSchema).check(Schema.isMaxLength(16)),
    unique,
    'Contribution IDs must be unique',
  ),
  settings: Schema.optionalKey(refine(fields, unique, 'Setting IDs must be unique')),
  hooks: Schema.optionalKey(
    refine(
      mutableArray(extensionEventHookSchema).check(Schema.isMaxLength(8)),
      unique,
      'Hook IDs must be unique',
    ),
  ),
}).pipe(
  Schema.check(
    Schema.makeFilter((manifest) => {
      const settings = new Map(manifest.settings?.map((field) => [field.id, field.default]))
      const contributionIds = new Set(manifest.contributions.map((item) => item.id))
      const tools = new Set(
        manifest.contributions.filter((item) => item.kind === 'tool').map((item) => item.id),
      )
      const results = new Set([
        ...tools,
        ...manifest.contributions.filter(isStudioDataSource).map((item) => item.id),
      ])
      const apps = new Set(
        manifest.contributions.filter((item) => item.kind === 'app').map((item) => item.id),
      )
      for (const hook of manifest.hooks ?? []) {
        if (!contributionIds.has(hook.contributionId)) {
          return {
            path: ['hooks', hook.id, 'contributionId'],
            issue: `Unknown contribution "${hook.contributionId}" referenced by hook "${hook.id}"`,
          }
        }
      }
      for (const contribution of manifest.contributions) {
        if (contribution.kind !== 'view') continue
        const issue = extensionViewIssue(contribution.view, settings, tools, results, apps)
        if (issue) return { path: ['contributions', contribution.id, 'view'], issue }
      }
      return true
    }),
  ),
)
export type StudioExtensionManifest = typeof studioExtensionManifestSchema.Type
export type ExtensionContribution = typeof extensionContributionSchema.Type
export type ExtensionSettingValue = typeof value.Type

export const studioExtensionPageLinkSchema = strictStruct({
  extensionId: extensionKeySchema,
  pageId: extensionKeySchema,
  title: label,
})
export type StudioExtensionPageLink = typeof studioExtensionPageLinkSchema.Type

export const studioExtensionEntrySchema = strictStruct({
  id: extensionKeySchema,
  revision,
  enabled: Schema.Boolean,
  installed: Schema.optional(studioExtensionManifestSchema),
  draft: Schema.optional(studioExtensionManifestSchema),
  canRollback: Schema.Boolean,
  settings,
  error: Schema.optional(Schema.String),
})
export type StudioExtensionEntry = typeof studioExtensionEntrySchema.Type
export const studioExtensionsListSchema = strictStruct({
  extensions: mutableArray(studioExtensionEntrySchema),
  allowAgentInstall: Schema.optional(Schema.Boolean),
})
export const studioExtensionResultSchema = strictStruct({ extension: studioExtensionEntrySchema })
export const studioExtensionOpenResultSchema = strictStruct({
  contribution: extensionContributionSchema,
})
export const studioExtensionCallResultSchema = strictStruct({ data: Schema.Unknown })

const componentVersion = Schema.Literals([1, 2, 3, 4])
export type StudioExtensionComponentVersion = typeof componentVersion.Type

export const marketplaceDigestSchema = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))
const marketplaceIdentity = { id: extensionKeySchema, digest: marketplaceDigestSchema }
export const marketplaceBindingSchema = strictStruct({
  contributionId: extensionKeySchema,
  taskId: Schema.optionalKey(reference),
  source: reference,
})
export type MarketplaceBinding = typeof marketplaceBindingSchema.Type
export const studioMarketplaceRequestSchema = Schema.Union([
  strictStruct({ action: Schema.Literal('list'), query: Schema.optionalKey(label) }),
  strictStruct({ action: Schema.Literal('read'), ...marketplaceIdentity }),
  strictStruct({ action: Schema.Literal('sources'), taskId: Schema.optionalKey(reference) }),
  strictStruct({
    action: Schema.Literal('stage'),
    ...marketplaceIdentity,
    expectedRevision: revision,
    bindings: mutableArray(marketplaceBindingSchema).check(Schema.isMaxLength(16)),
  }),
])
export type StudioMarketplaceRequest = typeof studioMarketplaceRequestSchema.Type

const edit = { id: extensionKeySchema, expectedRevision: revision }
export const studioExtensionCommandSchema = Schema.Union([
  strictStruct({
    action: Schema.Literal('marketplace'),
    marketplace: studioMarketplaceRequestSchema,
  }),
  strictStruct({
    action: Schema.Literal('list'),
    componentVersion: Schema.optional(componentVersion),
  }),
  strictStruct({
    action: Schema.Literal('catalog'),
    component: Schema.optional(
      refine(
        extensionKeySchema,
        (key) =>
          key === 'manifest' ||
          key === 'marketplace' ||
          Object.hasOwn(extensionViewComponents, key),
        'Unknown component kind',
      ),
    ),
  }),
  strictStruct({ action: Schema.Literal('read'), id: extensionKeySchema }),
  strictStruct({ action: Schema.Literal('agent-install-policy'), enabled: Schema.Boolean }),
  strictStruct({
    action: Schema.Literal('stage'),
    manifest: studioExtensionManifestSchema,
    expectedRevision: revision,
  }),
  strictStruct({ action: Schema.Literal('validate'), manifest: studioExtensionManifestSchema }),
  strictStruct({
    ...edit,
    action: Schema.Literals(['discard', 'enable', 'disable', 'remove']),
  }),
  strictStruct({
    ...edit,
    action: Schema.Literals(['install', 'rollback']),
    componentVersion: Schema.optional(componentVersion),
  }),
  strictStruct({ ...edit, action: Schema.Literal('settings'), settings }),
  strictStruct({
    ...edit,
    action: Schema.Literal('open'),
    contributionId: extensionKeySchema,
    automatic: Schema.optionalKey(Schema.Boolean),
    componentVersion: Schema.optional(componentVersion),
  }),
  strictStruct({
    ...edit,
    action: Schema.Literal('call'),
    contributionId: extensionKeySchema,
    automatic: Schema.optionalKey(Schema.Boolean),
  }),
  strictStruct({
    ...edit,
    action: Schema.Literal('read-data'),
    contributionId: extensionKeySchema,
    automatic: Schema.optionalKey(Schema.Boolean),
  }),
  strictStruct({
    ...edit,
    action: Schema.Literal('pin-page'),
    contributionId: extensionKeySchema,
    pinned: Schema.Boolean,
  }),
])
export type StudioExtensionCommand = typeof studioExtensionCommandSchema.Type
