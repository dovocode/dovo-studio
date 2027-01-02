import type Database from 'better-sqlite3'
import { Schema } from 'effect'
import {
  decode,
  mutableStruct,
  runtimeDefaultsSchema,
  supportsAccess,
  hasAcpLaunch,
  permissionPolicyIssue,
  sharedSettingsEntrySchema,
  mergeSharedSettings,
  initializeScopedSettings,
  emptySharedOrganizations,
  mergeSharedOrganizations,
  sharedOrganizationsSchema,
  emptySharedPinnedTabs,
  mergeSharedPinnedTabs,
  sharedPinnedTabsSchema,
  sharedPinnedTabsIssue,
  emptySharedBrowserProfiles,
  mergeSharedBrowserProfiles,
  sharedBrowserProfilesSchema,
  sharedBrowserProfilesIssue,
  emptySharedOverviewSections,
  mergeSharedOverviewSections,
  sharedOverviewSectionsSchema,
  sharedSettingsIssue,
  type RuntimeDefaults as RuntimeDefaultsValue,
  type SharedOrganizations,
  type SharedPinnedTabs,
  type SharedBrowserProfiles,
  type SharedOverviewSections,
  type SharedSettingsEntry,
  type TaskHarness,
} from '@dovo/protocol'
import { isDeepStrictEqual } from 'node:util'
import { STATE_MAX_BATCH_BYTES } from '@dovo/durable-connections'
import { environmentSettings } from '@dovo/protocol'
import { HttpError } from '../errors.js'

const defaultsCache = new WeakMap<
  Database.Database,
  {
    value: ReturnType<typeof readDefaults>
    expires: number
    revision: number
  }
>()
let revision = 0
function readDefaults(db: Database.Database) {
  const read = db.prepare('SELECT value FROM documents WHERE id = ?').pluck()
  const defaults = read.get('runtime-defaults')
  const organizations = read.get('organization-settings')
  const sharedOrganizations = read.get('shared-organization-settings')
  const sharedPinnedTabs = read.get('shared-pinned-tabs')
  const sharedBrowserProfiles = read.get('shared-browser-profiles')
  const sharedOverviewSections = read.get('shared-overview-sections')
  return decode(runtimeDefaultsSchema, {
    ...(typeof defaults === 'string' ? JSON.parse(defaults) : {}),
    ...(typeof organizations === 'string' ? { organizations: JSON.parse(organizations) } : {}),
    ...(typeof sharedOrganizations === 'string'
      ? { sharedOrganizations: JSON.parse(sharedOrganizations) }
      : {}),
    ...(typeof sharedPinnedTabs === 'string'
      ? { sharedPinnedTabs: JSON.parse(sharedPinnedTabs) }
      : {}),
    ...(typeof sharedBrowserProfiles === 'string'
      ? { sharedBrowserProfiles: JSON.parse(sharedBrowserProfiles) }
      : {}),
    ...(typeof sharedOverviewSections === 'string'
      ? { sharedOverviewSections: JSON.parse(sharedOverviewSections) }
      : {}),
  })
}

/** Shared runtime preferences; task copies stay stable when these defaults change. */
export class RuntimeDefaults {
  constructor(private db: Database.Database) {
    db.exec(
      'CREATE TABLE IF NOT EXISTS shared_state_versions (id TEXT PRIMARY KEY, value TEXT NOT NULL)',
    )
  }
  /** Accepted shared versions survive rapid edits and restarts before a peer can connect. */
  private rememberShared(entries: readonly SharedSettingsEntry[]) {
    for (const entry of entries) {
      const id = JSON.stringify([
        entry.key,
        entry.updatedAt,
        entry.changeId,
        ...(entry.revisions ? [entry.revisions] : []),
      ])
      const previous = this.db
        .prepare('SELECT value FROM shared_state_versions WHERE id=?')
        .pluck()
        .get(id)
      if (
        typeof previous === 'string' &&
        !isDeepStrictEqual(JSON.parse(previous), JSON.parse(JSON.stringify(entry)))
      )
        throw new HttpError(409, 'A shared state version was reused with different data')
      this.db
        .prepare('INSERT OR IGNORE INTO shared_state_versions VALUES (?,?)')
        .run(id, JSON.stringify(entry))
    }
  }
  /** Accepted versions after a sequence, oldest first. `limit` bounds one page. */
  sharedVersions(after = 0, limit = -1) {
    return decode(
      Schema.Array(mutableStruct({ sequence: Schema.Int, value: Schema.String })),
      this.db
        .prepare(
          'SELECT rowid AS sequence,value FROM shared_state_versions WHERE rowid>? ORDER BY rowid LIMIT ?',
        )
        .all(after, limit),
    ).map((row) => ({
      sequence: row.sequence,
      entry: decode(sharedSettingsEntrySchema, JSON.parse(row.value)),
    }))
  }
  mergeShared(entries: readonly SharedSettingsEntry[]) {
    return this.db.transaction(() => {
      const current = this.get()
      const scoped = initializeScopedSettings(current)
      const merged = mergeSharedSettings(scoped.shared, entries)
      this.rememberShared(entries)
      if (!isDeepStrictEqual(merged, scoped.shared))
        this.save({ ...current, scopedSettings: { ...scoped, shared: merged } }, false)
      return merged
    })()
  }
  private cached() {
    // An outer transaction can roll back. Never publish its uncommitted settings
    // into the shared cache, or serve an older cached value inside it.
    if (this.db.inTransaction)
      return { value: readDefaults(this.db), expires: 0, revision: ++revision }
    let cached = defaultsCache.get(this.db)
    if (!cached || cached.expires <= Date.now()) {
      const value = readDefaults(this.db)
      cached = {
        value,
        expires: Date.now() + 15000,
        revision: cached && isDeepStrictEqual(cached.value, value) ? cached.revision : ++revision,
      }
      defaultsCache.set(this.db, cached)
    }
    return cached
  }
  version() {
    return this.cached().revision
  }
  /** Read-only view of the cached defaults for hot paths that do not mutate the object. */
  peek(): Readonly<RuntimeDefaultsValue> {
    return this.cached().value
  }
  get() {
    // Callers historically receive an independent settings object.
    return structuredClone(this.cached().value)
  }
  saveOrganizations(organizations: NonNullable<RuntimeDefaultsValue['organizations']>) {
    this.db
      .prepare(
        'INSERT INTO documents VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value=excluded.value',
      )
      .run('organization-settings', JSON.stringify(organizations))
    defaultsCache.delete(this.db)
  }
  mergeOrganizations(input: SharedOrganizations) {
    for (const entry of input.resources) {
      if (entry.resources?.hooks?.length)
        throw new HttpError(400, 'Configure hooks at the computer or project scope.')
      const issue = sharedSettingsIssue({ resources: entry.resources ?? undefined })
      if (issue) throw new HttpError(400, issue)
    }
    return this.db.transaction(() => {
      const before = this.get().sharedOrganizations ?? emptySharedOrganizations()
      const after = decode(sharedOrganizationsSchema, mergeSharedOrganizations(before, input))
      if (!isDeepStrictEqual(before, after)) {
        const serialized = JSON.stringify(after)
        if (Buffer.byteLength(serialized) > STATE_MAX_BATCH_BYTES)
          throw new HttpError(413, 'Shared organization settings exceed the synchronization limit.')
        this.db
          .prepare(
            'INSERT INTO documents VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value=excluded.value',
          )
          .run('shared-organization-settings', serialized)
        defaultsCache.delete(this.db)
      }
      return after
    })()
  }
  mergePinnedTabs(input: SharedPinnedTabs) {
    const issue = sharedPinnedTabsIssue(input)
    if (issue) throw new HttpError(400, issue)
    return this.db.transaction(() => {
      const before = this.get().sharedPinnedTabs ?? emptySharedPinnedTabs()
      const after = decode(sharedPinnedTabsSchema, mergeSharedPinnedTabs(before, input))
      if (!isDeepStrictEqual(before, after)) {
        const serialized = JSON.stringify(after)
        if (Buffer.byteLength(serialized) > STATE_MAX_BATCH_BYTES)
          throw new HttpError(413, 'Shared pinned tabs exceed the synchronization limit.')
        this.db
          .prepare(
            'INSERT INTO documents VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value=excluded.value',
          )
          .run('shared-pinned-tabs', serialized)
        defaultsCache.delete(this.db)
      }
      return after
    })()
  }
  mergeBrowserProfiles(input: SharedBrowserProfiles) {
    const issue = sharedBrowserProfilesIssue(input)
    if (issue) throw new HttpError(400, issue)
    return this.db.transaction(() => {
      const before = this.get().sharedBrowserProfiles ?? emptySharedBrowserProfiles()
      const after = decode(sharedBrowserProfilesSchema, mergeSharedBrowserProfiles(before, input))
      if (!isDeepStrictEqual(before, after)) {
        const serialized = JSON.stringify(after)
        if (Buffer.byteLength(serialized) > STATE_MAX_BATCH_BYTES)
          throw new HttpError(413, 'Shared browser profiles exceed the synchronization limit.')
        this.db
          .prepare(
            'INSERT INTO documents VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value=excluded.value',
          )
          .run('shared-browser-profiles', serialized)
        defaultsCache.delete(this.db)
      }
      return after
    })()
  }
  mergeOverviewSections(input: SharedOverviewSections) {
    return this.db.transaction(() => {
      const before = this.get().sharedOverviewSections ?? emptySharedOverviewSections()
      const after = decode(sharedOverviewSectionsSchema, mergeSharedOverviewSections(before, input))
      if (!isDeepStrictEqual(before, after)) {
        const serialized = JSON.stringify(after)
        if (Buffer.byteLength(serialized) > STATE_MAX_BATCH_BYTES)
          throw new HttpError(413, 'Shared overview sections exceed the synchronization limit.')
        this.db
          .prepare(
            'INSERT INTO documents VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value=excluded.value',
          )
          .run('shared-overview-sections', serialized)
        defaultsCache.delete(this.db)
      }
      return after
    })()
  }
  save(value: unknown, configure = true) {
    const settings = decode(runtimeDefaultsSchema, value)
    validateDefaultHarness(settings.harness)
    const previous = this.get()
    if (
      previous.scopedSettings &&
      !isDeepStrictEqual(
        environmentSettings({ ...previous, scopedSettings: undefined }),
        environmentSettings({ ...settings, scopedSettings: undefined }),
      )
    ) {
      settings.scopedSettings = {
        ...(settings.scopedSettings ?? previous.scopedSettings),
        environment: {
          ...(settings.scopedSettings ?? previous.scopedSettings).environment,
          taskDefaults: environmentSettings({ ...settings, scopedSettings: undefined })
            .taskDefaults,
        },
      }
    }
    this.db.transaction(() => {
      this.rememberShared(previous.scopedSettings?.shared ?? [])
      this.rememberShared(settings.scopedSettings?.shared ?? [])
      this.db
        .prepare(
          'INSERT INTO documents VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value=excluded.value',
        )
        .run(
          'runtime-defaults',
          JSON.stringify({
            ...settings,
            organizations: undefined,
            sharedOrganizations: undefined,
            sharedPinnedTabs: undefined,
            sharedBrowserProfiles: undefined,
            sharedOverviewSections: undefined,
            configured: configure || settings.configured,
          }),
        )
    })()
    defaultsCache.delete(this.db)
    return this.get()
  }
}

export function validateDefaultHarness(harness: TaskHarness) {
  const issue = permissionPolicyIssue(harness)
  if (issue) throw new HttpError(400, issue)
  if (!supportsAccess(harness.provider, harness.permission))
    throw new HttpError(400, 'The selected provider does not support this access mode')
  if (harness.provider === 'acp' && !hasAcpLaunch(harness))
    throw new HttpError(400, 'Choose an installed ACP agent or enter its executable')
}
