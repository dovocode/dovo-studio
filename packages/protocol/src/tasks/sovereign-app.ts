import { Schema } from 'effect'
import {
  isoDateTime,
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
  strictStruct,
} from '../shared/schema.js'

const id = maxValue(minValue(Schema.String, 1), 200)
const shortText = maxValue(minValue(Schema.String, 1), 300)

export const sovereignAppMigrationSchema = mutableStruct({
  version: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  ),
  name: shortText,
  upSql: maxValue(Schema.String, 16000),
  downSql: maxValue(Schema.String, 16000),
})
export type SovereignAppMigration = Schema.Schema.Type<typeof sovereignAppMigrationSchema>

export const sovereignAppPermissionSchema = mutableStruct({
  kind: Schema.Literals([
    'sqlite',
    'connector_read',
    'connector_write',
    'local_http',
    'bot_trigger',
  ]),
  scope: shortText,
  granted: Schema.Boolean,
})
export type SovereignAppPermission = Schema.Schema.Type<typeof sovereignAppPermissionSchema>

export const sovereignAppVersionSchema = mutableStruct({
  version: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  ),
  bundleHash: maxValue(minValue(Schema.String, 1), 128),
  summary: shortText,
  smokeTestPassed: Schema.Boolean,
  createdAt: isoDateTime(Schema.String),
})
export type SovereignAppVersion = Schema.Schema.Type<typeof sovereignAppVersionSchema>

export const sovereignAppSchema = mutableStruct({
  id,
  slug: maxValue(minValue(Schema.String, 1), 80),
  name: shortText,
  description: maxValue(Schema.String, 2000),
  activeVersion: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  ),
  previousVersion: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(1)),
    ),
  ),
  status: Schema.Literals(['draft', 'running', 'paused', 'rolled_back']),
  pinnedDesktop: Schema.Boolean,
  pinnedMobile: Schema.Boolean,
  databaseFile: shortText,
  uiEntryKind: Schema.Literals(['a2ui', 'html']),
  uiSource: maxValue(Schema.String, 64000),
  migrations: maxValue(mutableArray(sovereignAppMigrationSchema), 64),
  permissions: maxValue(mutableArray(sovereignAppPermissionSchema), 32),
  versions: maxValue(mutableArray(sovereignAppVersionSchema), 64),
  createdAt: isoDateTime(Schema.String),
  updatedAt: isoDateTime(Schema.String),
})
export type SovereignApp = Schema.Schema.Type<typeof sovereignAppSchema>

export const pinnedSovereignAppLinkSchema = mutableStruct({
  id,
  slug: maxValue(minValue(Schema.String, 1), 80),
  name: shortText,
  activeVersion: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  ),
  status: Schema.Literals(['draft', 'running', 'paused', 'rolled_back']),
  pinnedDesktop: Schema.Boolean,
  pinnedMobile: Schema.Boolean,
})
export type PinnedSovereignAppLink = Schema.Schema.Type<typeof pinnedSovereignAppLinkSchema>

export type SovereignAppRollbackPlan =
  | { ok: true; targetVersion: number; downMigrations: SovereignAppMigration[] }
  | { ok: false; reason: string }

/** Compute a deterministic reversible rollback plan mirroring Lean 4 SovereignAppRollback. */
export function planSovereignAppRollback(app: SovereignApp): SovereignAppRollbackPlan {
  if (!app.previousVersion || app.previousVersion >= app.activeVersion) {
    return { ok: false, reason: 'No earlier verified version is available for rollback.' }
  }
  const targetRelease = app.versions.find((v) => v.version === app.previousVersion)
  if (!targetRelease) {
    return { ok: false, reason: `Version ${app.previousVersion} is missing from version history.` }
  }
  if (!targetRelease.smokeTestPassed) {
    return {
      ok: false,
      reason: `Version ${app.previousVersion} did not pass smoke tests and cannot be a rollback target.`,
    }
  }
  const seenMigrationVersions = new Set<number>()
  for (const migration of app.migrations) {
    if (seenMigrationVersions.has(migration.version)) {
      return {
        ok: false,
        reason: `Duplicate migration version ${migration.version} prevents deterministic rollback.`,
      }
    }
    seenMigrationVersions.add(migration.version)
  }
  const downMigrations = [...app.migrations]
    .filter((m) => m.version > app.previousVersion! && m.version <= app.activeVersion)
    .sort((a, b) => b.version - a.version)
  return {
    ok: true,
    targetVersion: app.previousVersion,
    downMigrations,
  }
}

const toolShortText = maxValue(minValue(Schema.String, 1), 400)
const toolLongText = maxValue(minValue(Schema.String, 1), 16000)

export const sovereignAppToolInputSchema = strictStruct({
  action: Schema.Literals([
    'list',
    'read',
    'create',
    'upgrade',
    'rollback',
    'set_pin',
    'delete',
    'launch',
    'query',
  ]),
  appId: Schema.optional(id),
  slug: Schema.optional(maxValue(minValue(Schema.String, 1), 80)),
  name: Schema.optional(toolShortText),
  description: Schema.optional(toolLongText),
  uiEntryKind: Schema.optional(Schema.Literals(['a2ui', 'html'])),
  uiSource: Schema.optional(toolLongText),
  pinnedDesktop: Schema.optional(Schema.Boolean),
  pinnedMobile: Schema.optional(Schema.Boolean),
  summary: Schema.optional(toolShortText),
  sql: Schema.optional(maxValue(minValue(Schema.String, 1), 8000)),
})
export type SovereignAppToolInput = Schema.Schema.Type<typeof sovereignAppToolInputSchema>
